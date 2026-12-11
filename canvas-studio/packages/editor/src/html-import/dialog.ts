// "Import HTML" window (FEAT-036): the "HTML to Layers" Figma plugin, built
// into the editor. Choose an .html file or a whole site folder (pictures, CSS
// and fonts are picked up from it), or paste code; the
// page renders in a live preview; "Import" turns it into editable layers on
// the current page. Or describe a screen in words (FEAT-172, the ✦ menu): a
// language model on the server writes the page, the preview grows as it comes.
// The page can then be changed in words ("Доработать"), and so can a layout
// already on the canvas (✦ → «Изменить по описанию»): its HTML goes to the
// model with the request, the changed page takes the layer's place.

import { AiMissingError, openAiSettings, ownAi, toastAiError } from '../own-ai.ts';
import { Document as CanvasDocument, inMacApp, lang, tr, type NodeId } from '#core';
import { Editor } from '../editor.ts';
import { clear, h, icon } from '../ui/dom.ts';
import { acceptLayoutEdit, compactMarkup, deckRedraw, extractHtml, generateLayout, lastCodeLine, layoutStage, packPictures, promptName, runLayoutStep, styleDigest } from './ai.ts';
import { BATCH_STYLE_EXAMPLE, DATA_FILES_MAX, FILES_MAX, isHtmlReference, LAYOUT_IMAGES_MAX, layoutImageUrl } from '../../../core/src/ai-layout.ts';
import { layoutImage, readAttachment, type Attachment } from './attachments.ts';
import { layoutDraftStorage } from '../storage.ts';
import { embedHtmlFonts, buildHtmlFrames, buildHtmlImport, layoutSignature, replaceHtmlFrames, type HtmlFrameImport, type PlainTextEdit } from './build.ts';
import { completeImportFonts } from './font-css.ts';
import { createPreparer, parseHtml, readFileBuf } from './prepare.ts';
import { capturePage, fitSourceViewport, previewRegions, renderPage, slideRect, type SlideRect } from './sandbox.ts';
import { Canvas2DRenderer, CanvasTextMeasurer, renderThumbnail } from '#render';
import { registerEmbeddedFonts } from '../fonts.ts';
import { isSlides, slideSize } from '../slides.ts';
import { planSlideEdits } from './slide-plan.ts';

interface Picked {
  path: string;
  file: File;
  buf?: ArrayBuffer;
}

const WIDTHS = [
  { label: tr('Десктоп — 1440 × 900'), w: 1440, h: 900 },
  { label: tr('Ноутбук — 1280 × 800'), w: 1280, h: 800 },
  { label: tr('Планшет — 768 × 1024'), w: 768, h: 1024 },
  { label: tr('Телефон — 390 × 844'), w: 390, h: 844 },
];
const MAX_FILE = 60 * 1024 * 1024;
type Mode = 'file' | 'paste' | 'prompt';
type Viewport = { w: number; h: number };
type LayoutVersion = { html: string; name: string; size: Viewport | null; artboards?: Artboard[]; selectedBoard?: number };
type Artboard = { html: string; name: string; target?: LayoutEdit; failure?: string; retryHtml?: string; applied?: boolean };
interface LayoutDraft {
  prompt: string;
  refine: string;
  width: string;
  version: LayoutVersion;
  previous: LayoutVersion[];
  later: LayoutVersion[];
  excluded: number[];
  batchPrompt: string;
  batchStyleExample?: string;
  batchPlan?: (string | null)[];
  attachments: Attachment[];
  images?: { name: string; url: string }[];
  edits: LayoutEdit[];
  applied: NodeId[];
  consent: boolean;
}
/** A layout on the canvas to change by a description. */
export interface LayoutEdit {
  id: NodeId;
  signature?: string;
  /** The layer as a page, edge to edge (html-export.ts, bare). */
  html: string;
  width: number;
  height: number;
  name?: string;
}
const EXAMPLES = [
  tr('Лендинг кофейни: шапка с меню, большой первый экран, три карточки напитков, отзывы, подвал'),
  tr('Экран входа в мобильный банк: логотип, телефон, код из СМС, кнопка «Войти»'),
  tr('Дашборд продаж: боковое меню, четыре карточки с цифрами, график по месяцам, таблица последних заказов'),
  tr('Айдентика кофейни: знак, палитра, типографика и упаковка на отдельных фреймах'),
];
const SLIDE_EXAMPLES = [
  tr('Итоги квартала: три ключевых результата и один следующий шаг'),
  tr('Сравнение тарифов: два предложения, цены и основные различия'),
  tr('План запуска: три этапа от подготовки до релиза'),
];
/** While the model writes, the preview is redrawn so often: a redraw takes ~15 ms, the model adds ~220 characters a second. */
const GROW_MS = 1000;
// Leave the provider's own deadlines time to return a more specific error.
const BATCH_PLAN_MS = 70_000;
const BATCH_LAYOUT_MS = 250_000;
/** Matches the server: three edits of existing pages at once, not eleven in a row. */
const EDIT_AT_ONCE = 3;
const isHtml = (p: string) => /\.x?html?$/i.test(p);

/**
 * Windows closed while the model writes: hidden, not stopped (30 October). The model
 * finishes in the background; the same window opens again with the page, ready to import.
 */
const background = new Set<HtmlImportDialog>();

async function readEntry(entry: FileSystemEntry, prefix: string, out: Picked[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ path: prefix + file.name, file });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    let batch: FileSystemEntry[];
    do {
      batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      for (const e of batch) await readEntry(e, `${prefix}${entry.name}/`, out);
    } while (batch.length);
  }
}

export class HtmlImportDialog {
  private readonly editor: Editor;
  private readonly overlay: HTMLElement;
  private readonly returnFocus: HTMLElement | null;
  private readonly preview: HTMLElement;
  private readonly status: HTMLElement;
  private readonly batchProgress: HTMLProgressElement;
  private readonly batchProgressLabel: HTMLElement;
  private readonly batchActivity: HTMLElement;
  private readonly importButton: HTMLButtonElement;
  private readonly fileInfo: HTMLElement;
  private readonly code: HTMLTextAreaElement;
  private readonly width: HTMLSelectElement;
  private readonly options: Record<'autoLayout' | 'scroll' | 'expand' | 'simplify', HTMLInputElement>;
  private mode: Mode = 'file';
  private readonly prompt: HTMLTextAreaElement;
  private readonly generateButton: HTMLButtonElement;
  private readonly allowAiTransfer: HTMLInputElement;
  private readonly title: HTMLElement;
  /** The page the model wrote for the description (whole or so far). */
  private generated = '';
  private generatedName = '';
  /** The model is writing: stops it when the window is closed. */
  private importing: AbortController | null = null;
  private readonly cancelImport: HTMLButtonElement;
  private readonly cancelGeneration: HTMLButtonElement;
  private generating: AbortController | null = null;
  /** A layout on the canvas being changed by a description: its layer, the page it exports to, its size. */
  private readonly edit: LayoutEdit | null;
  private readonly edits: LayoutEdit[];
  private readonly refineInput: HTMLTextAreaElement;
  private readonly refineButton: HTMLButtonElement;
  private readonly refineAllButton: HTMLButtonElement;
  private readonly backButton: HTMLButtonElement;
  private readonly forwardButton: HTMLButtonElement;
  private readonly artboardPicker: HTMLSelectElement;
  private artboards: Artboard[] = [];
  private readonly includeBoard: HTMLInputElement;
  private readonly boardControls: HTMLElement;
  private readonly copyButton: HTMLButtonElement;
  private readonly compareButton: HTMLButtonElement;
  private readonly changesToggle: HTMLInputElement;
  private readonly changesLabel: HTMLElement;
  private comparisonTask: AbortController | null = null;
  private viewBefore = false;
  private generatedSize: Viewport | null = null;
  private readonly refineBox: HTMLElement;
  /** Files for the model (a table of prices, a text), already as text. */
  private attachments: Attachment[] = [];
  /** Pictures of the screen. Sent as image parts, not as text. */
  private images: { name: string; url: string }[] = [];
  /** The chips of the files: under the description and in «Доработать словами», the same list. */
  private readonly filesLists: HTMLElement[] = [];
  private versions: LayoutVersion[] = [];
  private laterVersions: LayoutVersion[] = [];
  /** While the page has no body yet: a sketch of a page drawing itself, what the model is busy with, the line it writes. */
  private waiting: { caption: HTMLElement; code: HTMLElement } | null = null;
  private files: Picked[] = [];
  private selected: Picked | null = null;
  private fileRead = 0;
  private frame: HTMLIFrameElement | null = null;
  private frameKey = '';
  private previewTask: AbortController | null = null;
  private preparedImport: HtmlFrameImport | null = null;
  private paintPreview: (() => void) | null = null;
  /** In a presentation: the page's block drawn as a slide — the preview shows only it, as only it is imported (BUG-136). */
  private crop: SlideRect | null = null;
  private readonly note: HTMLElement;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private token = 0;

  private readonly draftScope: string;
  private readonly draftKey: string;
  private writingDraft: Promise<unknown> = Promise.resolve();
  private loadingDraft = false;
  private dirtyDraft = false;
  private draftVersionDuringStream: LayoutVersion | null = null;
  private readonly discardDraftButton: HTMLButtonElement;
  private readonly retryBoardButton: HTMLButtonElement;
  private readonly retryBatchButton: HTMLButtonElement;
  private readonly boardError: HTMLElement;
  private batchPrompt = '';
  private batchStyleExample?: string;
  private batchPlan?: (string | null)[];
  /** What the main button says while a deck is being edited, instead of «Колдуем…». */
  private batchButtonLabel = '';
  /** Artboard index the model is writing now; the menu marks it «сейчас». */
  private batchActive: number | null = null;
  /** Slides whose request is in flight. A deck edit runs several at once. */
  private batchBusy = new Set<number>();
  /** While a batch runs, the preview follows that slide until the person picks another. */
  private batchFollow = true;
  private readonly appliedTargets = new Set<NodeId>();

  static async latestDraft(scope: string): Promise<LayoutDraft | undefined> {
    try {
      const key = await layoutDraftStorage.load<string>(scope + ':latest');
      return key ? await layoutDraftStorage.load<LayoutDraft>(key) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Opens the window — or the one hidden while the model writes for the same layout (or a new one). */
  static open(editor: Editor, start: Mode = 'file', edit: LayoutEdit | LayoutEdit[] | null = null, scope?: string): HtmlImportDialog {
    const ids = (Array.isArray(edit) ? edit : edit ? [edit] : []).map(({ id }) => id);
    for (const d of background) {
      if (d.editor === editor && (!scope || d.draftScope === scope) && ids.length === d.edits.length && ids.every((id, index) => id === d.edits[index]?.id)) {
        d.show();
        return d;
      }
    }
    return new HtmlImportDialog(editor, start, edit, scope);
  }

  constructor(editor: Editor, start: Mode = 'file', input: LayoutEdit | LayoutEdit[] | null = null, scope?: string) {
    this.editor = editor;
    this.edits = Array.isArray(input) ? input : input ? [input] : [];
    this.draftScope = scope ?? `layout-draft:${editor.fileId ?? editor.doc.rootId}:${editor.pageId}`;
    this.draftKey = this.draftScope + ':' + JSON.stringify(this.edits.map(({ id }) => id).sort());
    const edit = this.edit = this.edits[0] ?? null;
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (edit) start = 'prompt';
    const inPresentation = isSlides(editor.doc);
    const slideOnly = !edit && start === 'prompt' && inPresentation;
    this.status = h('p', { class: 'hi-status', role: 'status' });
    this.batchProgressLabel = h('p', { class: 'hi-batch-title', role: 'status' });
    this.batchProgress = h('progress', { hidden: true, 'aria-label': tr('Прогресс пакетной правки') });
    this.batchActivity = h('p', { class: 'hi-batch-detail', hidden: true });
    this.importButton = h('button', { class: 'text-button primary', type: 'button', disabled: true, onclick: () => void this.run() }, tr('Импортировать'));
    this.preview = h('div', { class: 'hi-preview' }, this.emptyPreview());
    this.artboardPicker = h('select', { class: 'share-select hi-artboards', hidden: true, 'aria-label': tr('Фреймы в превью') });
    this.includeBoard = h('input', { type: 'checkbox', checked: true });
    this.includeBoard.addEventListener('change', () => {
      const board = this.artboardPicker.selectedOptions[0];
      if (board) board.dataset.excluded = this.includeBoard.checked ? '' : 'true';
      this.refresh();
      this.saveDraft();
    });
    this.artboardPicker.addEventListener('change', () => {
      this.viewBefore = false;
      if (this.generating) {
        this.batchFollow = this.batchActive == null || this.artboardPicker.selectedIndex === this.batchActive;
        void this.growPreview(this.generating);
        this.saveDraft();
        return;
      }
      this.schedule(0);
      this.saveDraft();
    });
    this.boardControls = h('label', { class: 'hi-check', hidden: true }, this.includeBoard, this.edits.length > 1 ? tr('Применить к этому фрейму') : tr('Включить в импорт'));
    this.copyButton = h('button', { class: 'text-button', type: 'button', hidden: !edit || this.edits.length > 1, onclick: () => void this.run(true) }, tr('Добавить как копию'));
    this.compareButton = h('button', { class: 'text-button', type: 'button', hidden: true, onclick: () => {
      this.viewBefore = !this.viewBefore;
      this.schedule(0);
    } }, tr('Показать до'));
    this.changesToggle = h('input', { type: 'checkbox', checked: true });
    this.changesToggle.addEventListener('change', () => void this.drawChanges());
    this.changesLabel = h('label', { class: 'hi-check', hidden: true }, this.changesToggle, tr('Подсветить изменения'));
    this.retryBoardButton = h('button', { class: 'text-button', type: 'button', hidden: true, onclick: () =>
      void this.generateBatch(this.batchPrompt, this.artboardPicker.selectedIndex) }, tr('Повторить правку'));
    this.retryBatchButton = h('button', { class: 'text-button', type: 'button', hidden: true, onclick: () =>
      void this.generateBatch(this.batchPrompt, null) }, tr('Повторить неудавшиеся'));
    this.boardError = h('p', { class: 'hi-note hi-board-error', role: 'status', hidden: true });
    this.discardDraftButton = h('button', { class: 'link-button hi-discard-draft', type: 'button', hidden: true, onclick: () => void this.discardDraft() }, tr('Удалить черновик'));
    this.note = h('p', { class: 'hi-note' }, this.noteText());
    // Where the description goes: the person's own neural network (own-ai.ts) or our server with its limit.
    this.allowAiTransfer = h('input', { type: 'checkbox', class: 'hi-ai-transfer', checked: true });
    this.allowAiTransfer.addEventListener('change', () => {
      if (!this.allowAiTransfer.checked) this.generating?.abort();
      this.refresh();
      this.saveDraft();
    });
    const policy = `${inMacApp ? 'https://simmetrika.online' : ''}${lang === 'en' ? '/en/privacy#ai' : '/privacy#ai'}`;
    const transfer = h('label', { class: 'hi-check' }, this.allowAiTransfer, h('span', {},
      h('strong', {}, tr('Разрешаю отправить данные провайдеру ИИ')),
      h('small', {}, inPresentation
        ? tr('Передаются описание, картинки, текст вложений и HTML редактируемых слайдов. При пакетной правке также передаются названия и текст слайдов для общего анализа.')
        : tr('Передаются описание, картинки, текст вложений и HTML текущего макета при доработке.')),
    ));
    const privacy = h('p', { class: 'hi-privacy' }, tr('Описание, картинки и прикреплённые файлы обрабатываются на сервере Симметрики. До 20 макетов в сутки.'));
    const serverNote = privacy.textContent;
    const where = () =>
      void ownAi().then((own) => {
        privacy.textContent = own ? tr('Описание, картинки и файлы уходят в вашу нейросеть ({0}), оплата по вашему ключу.', own.model) : serverNote;
      });
    where();
    // Set or switched off in «Настройки» over this window: the line follows.
    const onAi = () => (privacy.isConnected ? where() : removeEventListener('cs:ai', onAi));
    addEventListener('cs:ai', onAi);

    // Source: file/folder or pasted code.
    const fileInput = h('input', { type: 'file', multiple: true, hidden: true });
    const dirInput = h('input', { type: 'file', hidden: true });
    dirInput.setAttribute('webkitdirectory', '');
    const fromInput = (input: HTMLInputElement) => [...(input.files ?? [])].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
    fileInput.addEventListener('change', () => void this.setFiles(fromInput(fileInput)));
    dirInput.addEventListener('change', () => void this.setFiles(fromInput(dirInput)));
    this.fileInfo = h('p', { class: 'hi-file', hidden: true });
    const drop = h(
      'div',
      { class: 'hi-drop' },
      icon('page', 22),
      h('strong', {}, tr('Перетащите .html или папку сайта')),
      h('span', {}, tr('Картинки, CSS и шрифты из папки. Скрипты и сетевые ресурсы отключены.')),
      h('div', { class: 'hi-drop-buttons' }, h('button', { class: 'text-button', type: 'button', onclick: () => fileInput.click() }, tr('Выбрать файлы')), h('button', { class: 'text-button', type: 'button', onclick: () => dirInput.click() }, tr('Выбрать папку'))),
      fileInput,
      dirInput,
    );
    for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
    for (const t of ['dragleave', 'drop']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); });
    drop.addEventListener('drop', (e) => void this.onDrop(e as DragEvent));
    this.code = h('textarea', { class: 'hi-code', placeholder: tr('Вставьте HTML-код страницы, например ответ нейросети'), spellcheck: false });
    this.code.addEventListener('input', () => this.schedule(700));
    const filePane = h('div', { class: 'hi-pane' }, drop, this.fileInfo);
    const codePane = h('div', { class: 'hi-pane', hidden: true }, this.code, h('small', {}, tr('Скрипты и сетевые ресурсы отключены.')));

    // A description in words: the model writes the page.
    this.prompt = h('textarea', {
      class: 'hi-code hi-prompt',
      'aria-label': inPresentation ? tr('Описание слайда') : tr('Описание экрана'),
      placeholder: inPresentation ? tr('О чём слайд? Укажите главную мысль, ключевые данные и желаемый стиль. Можно приложить картинку.') : tr('Опишите экран или приложите картинку: что на нём, для кого, в каком стиле'),
      maxLength: 4000,
    });
    this.prompt.addEventListener('input', () => { this.refresh(); this.saveDraft(); });
    this.prompt.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void this.generate();
      }
    });
    this.generateButton = h('button', { class: 'text-button primary hi-generate', type: 'button', disabled: true, onclick: () => void this.generate() }, tr('Создать макет'));
    const examples = h('div', { class: 'hi-examples' }, ...(inPresentation ? SLIDE_EXAMPLES : EXAMPLES).map((text) => h('button', { class: 'hi-example', type: 'button', title: text, onclick: () => {
      this.prompt.value = text;
      this.prompt.focus({ preventScroll: true });
      this.refresh();
      this.saveDraft();
    } }, text.split(':')[0]!)));
    // Changing the page in words: shown once there is a page.
    this.refineInput = h('textarea', {
      class: 'hi-code hi-prompt hi-refine',
      'aria-label': inPresentation ? tr('Правки слайда') : tr('Правки макета'),
      placeholder: inPresentation
        ? tr('Например: сократите заголовок, выделите главную цифру, замените фон.')
        : tr('Что поправить? Например: шапку сделать тёмной, добавить четвёртую карточку, кнопки скруглить сильнее'),
      maxLength: 4000,
    });
    this.refineInput.addEventListener('input', () => { this.refresh(); this.saveDraft(); });
    this.refineInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void this.generate(true);
      }
    });
    this.refineButton = h('button', { class: 'text-button primary hi-generate', type: 'button', disabled: true, onclick: () => void this.generate(true) }, tr('Доработать'));
    this.refineAllButton = h('button', { class: 'text-button hi-generate', type: 'button', hidden: true, onclick: () => void this.generate(true, true) }, tr('Доработать все фреймы'));
    this.backButton = h('button', { class: 'text-button hi-back', type: 'button', hidden: true, onclick: () => this.switchVersion(-1) }, tr('Вернуть прежний'));
    this.forwardButton = h('button', { class: 'text-button hi-back', type: 'button', hidden: true, onclick: () => this.switchVersion(1) }, tr('Следующий вариант'));
    this.refineBox = h('div', { class: 'hi-refine-box', hidden: !edit }, h('strong', { class: 'hi-refine-title' }, edit ? tr('Что изменить в макете') : tr('Доработать словами')), this.refineInput, h('div', { class: 'hi-refine-buttons' }, this.refineButton, this.refineAllButton));
    // Files: data and texts for the layout, read here into text.
    const attachInput = h('input', { type: 'file', multiple: true, hidden: true, accept: '.png,.jpg,.jpeg,.gif,.webp,.xlsx,.xlsm,.csv,.tsv,.txt,.md,.json,.xml,.docx,.pptx,.html,.htm,.yaml,.yml' });
    attachInput.addEventListener('change', () => {
      void this.attach([...(attachInput.files ?? [])]);
      attachInput.value = '';
    });
    const attachRow = () => {
      const list = h('div', { class: 'hi-files' });
      this.filesLists.push(list);
      return h(
        'div',
        { class: 'hi-attach' },
        h('button', { class: 'text-button hi-attach-button', type: 'button', title: tr('Прикрепите картинку, HTML-референс, текст или таблицу'), onclick: () => attachInput.click() }, icon('document', 14), h('span', {}, tr('Прикрепить файл'))),
        h('span', { class: 'hi-attach-hint' }, tr('или перетащите сюда')),
        list,
      );
    };
    // A change in words takes files too (30 October: there was the button only under the description).
    this.refineBox.insertBefore(attachRow(), this.refineBox.lastElementChild);
    const promptPane = h(
      'div',
      { class: 'hi-pane', hidden: true },
      attachInput,
      ...(edit ? [] : [this.prompt, examples, attachRow(), this.generateButton]),
      this.refineBox,
      h('div', { class: 'hi-consent' }, transfer, privacy,
        h('p', { class: 'hi-privacy' }, h('a', { href: policy, target: '_blank', rel: 'noopener noreferrer' }, tr('Как обрабатываются данные для ИИ')))),

    );
    const tabFile = h('button', { class: 'auth-tab active', type: 'button', role: 'tab' }, tr('Файлы'));
    const tabCode = h('button', { class: 'auth-tab', type: 'button', role: 'tab' }, tr('Вставить код'));
    const tabPrompt = h('button', { class: 'auth-tab', type: 'button', role: 'tab' }, tr('По описанию'));
    this.title = h('h2', { id: `hi-title-${Math.random().toString(36).slice(2)}` }, tr('Импорт HTML'));
    // How the page becomes layers: for a page of one's own. A page by the model is written to our rules —
    // the right choice is always the same, so its windows show none (29 October: «зачем там чекбоксы?»).
    const optionsBox = h('div', { class: 'hi-options' });
    const intro = h('p', { class: 'share-muted' });
    const setMode = (m: Mode) => {
      this.mode = m;
      optionsBox.hidden = m === 'prompt';
      // A slide by a description is made in the slide's size: the width of a screen means nothing there.
      widthLabel.hidden = m !== 'prompt' || this.slidePrompt();
      intro.textContent = this.edit
        ? tr('Опишите правку и сравните варианты в превью.')
        : m === 'prompt'
          ? this.slidePrompt()
            ? tr('Создайте слайд или серию слайдов в формате презентации ({0} × {1}).', slideSize(this.editor.doc, this.editor.pageId).w, slideSize(this.editor.doc, this.editor.pageId).h)
            : tr('Опишите один макет или набор связанных фреймов, например айдентику компании.')
          : tr('Превращает HTML-страницу в редактируемые слои: фреймы, текст, картинки, SVG-иконки, градиенты и тени.');
      tabFile.classList.toggle('active', m === 'file');
      tabCode.classList.toggle('active', m === 'paste');
      tabPrompt.classList.toggle('active', m === 'prompt');
      filePane.hidden = m !== 'file';
      codePane.hidden = m !== 'paste';
      promptPane.hidden = m !== 'prompt';
      this.title.textContent = this.edit ? tr('Изменить по описанию') : m === 'prompt' ? (this.slidePrompt() ? tr('Слайд по описанию') : tr('Макет по описанию')) : tr('Импорт HTML');
      this.note.textContent = this.noteText();
      this.schedule(50);
      if (m === 'prompt' && this.generating) this.showWaiting();
      else if (m === 'prompt') void this.restoreDraft();
    };
    tabFile.addEventListener('click', () => setMode('file'));
    tabCode.addEventListener('click', () => setMode('paste'));
    tabPrompt.addEventListener('click', () => setMode('prompt'));

    // Settings.
    this.width = h('select', { class: 'share-select hi-width', 'aria-label': tr('Размер макета') });
    WIDTHS.forEach((w, i) => this.width.append(h('option', { value: String(i) }, w.label)));
    this.width.addEventListener('change', () => this.saveDraft());
    this.width.addEventListener('change', () => this.schedule(100));
    const widthLabel = h('label', { class: 'share-setting' }, h('span', {}, tr('Размер макета')), this.width);
    const check = (label: string, hint: string, checked: boolean) => {
      const input = h('input', { type: 'checkbox', checked });
      return { input, el: h('label', { class: 'hi-check' }, input, h('span', {}, h('strong', {}, label), h('small', {}, hint))) };
    };
    const al = check(tr('Адаптивная раскладка'), tr('Строки на flex и блоки друг под другом станут адаптивной раскладкой: кнопки подстроятся под текст'), false);
    const scroll = check(tr('Прокрутить страницу'), tr('Проявит блоки, которые появляются при прокрутке'), false);
    const expand = check(tr('Развернуть панели с прокруткой'), tr('Для приложений: возьмёт всё содержимое, а не первый экран'), false);
    const simplify = check(tr('Упростить структуру'), tr('Уберёт пустые обёртки без фона, рамок и обрезки; почти равные отступы (до 4 px) станут одним промежутком'), false);
    this.options = { autoLayout: al.input, scroll: scroll.input, expand: expand.input, simplify: simplify.input };
    optionsBox.append(al.el, scroll.el, expand.el, simplify.el);
    for (const input of Object.values(this.options)) input.addEventListener('change', () => this.schedule(0));

    this.cancelImport = h('button', { class: 'text-button', type: 'button', hidden: true, onclick: () => this.importing?.abort() }, tr('Отменить импорт'));
    this.cancelGeneration = h('button', { class: 'text-button', type: 'button', hidden: true, onclick: () => this.generating?.abort() }, tr('Остановить генерацию'));
    const close = h('button', { class: 'icon-button', type: 'button', title: tr('Закрыть (Esc)'), 'aria-label': tr('Закрыть'), onclick: () => this.close() }, icon('close'));
    const dialog = h(
      'div',
      { class: `dialog hi-dialog${slideOnly || edit ? ' hi-slide-prompt' : ''}${edit ? ' hi-edit-dialog' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': this.title.id },
      h('header', { class: 'dialog-header' }, this.title, close),
      h(
        'div',
        { class: 'hi-body' },
        h(
          'div',
          { class: 'hi-side' },
          intro,
          edit || slideOnly ? null : h('div', { class: 'auth-tabs', role: 'tablist' }, tabFile, tabCode, tabPrompt),
          filePane,
          codePane,
          edit ? null : widthLabel,
          promptPane,
          optionsBox,
        ),
        h('div', { class: 'hi-main' },
          h('div', { class: 'hi-preview-controls' }, this.backButton, this.forwardButton, this.artboardPicker, this.boardControls, this.compareButton, this.changesLabel, this.retryBoardButton, this.retryBatchButton, this.discardDraftButton),
          this.boardError,
          h('div', { class: 'hi-batch-progress' }, this.batchProgressLabel, this.batchProgress, this.batchActivity),
          this.preview, this.note),
      ),
      h('footer', { class: 'dialog-footer hi-footer' }, this.status, this.cancelGeneration, this.cancelImport, this.copyButton, this.importButton),
    );
    this.overlay = h('div', { class: 'dialog-overlay hi-overlay' }, dialog);
    const overAttachment = (event: DragEvent) => {
      if (this.mode !== 'prompt' || !event.dataTransfer || !Array.from(event.dataTransfer.types).includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      dialog.classList.add('hi-attachment-drag');
    };
    this.overlay.addEventListener('dragenter', overAttachment);
    this.overlay.addEventListener('dragover', overAttachment);
    this.overlay.addEventListener('dragleave', (event) => {
      if (!(event.relatedTarget instanceof Node) || !this.overlay.contains(event.relatedTarget)) {
        dialog.classList.remove('hi-attachment-drag');
      }
    });
    this.overlay.addEventListener('drop', (event) => {
      dialog.classList.remove('hi-attachment-drag');
      const files = event.dataTransfer?.files;
      if (this.mode !== 'prompt' || !files?.length) return;
      event.preventDefault();
      event.stopPropagation();
      void this.attach([...files]);
    });
    this.overlay.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlay && !this.busy) this.close();
    });
    dialog.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.close();
    });
    document.body.append(this.overlay);
    addEventListener('resize', this.fit);
    if (edit) {
      if (this.edits.length > 1) this.useVersion({ html: edit.html, size: null, name: '', artboards: this.edits.map((target) => ({
        html: target.html, name: target.name ?? editor.doc.get(target.id, 'name'), target,
      })) });
      this.generated = edit.html;
      this.generatedName = '';
      this.importButton.textContent = tr('Заменить макет');
    }
    setMode(start);
    if (start !== 'file') {
      (edit ? this.refineInput : start === 'prompt' ? this.prompt : this.code).focus({ preventScroll: true });
    }
  }

  private async restoreDraft(): Promise<void> {
    if (this.dirtyDraft || this.loadingDraft) return;
    this.loadingDraft = true;
    this.refresh();
    try {
      const draft = await layoutDraftStorage.load<LayoutDraft>(this.draftKey);
      if (!draft || !this.overlay.isConnected || this.dirtyDraft) return;
      const sameTargets = draft.edits.length === this.edits.length && draft.edits.every((old) =>
        this.edits.some((edit) => edit.id === old.id && edit.html === old.html && edit.width === old.width && edit.height === old.height));
      this.prompt.value = draft.prompt;
      this.refineInput.value = draft.refine;
      this.allowAiTransfer.checked = draft.consent;
      this.width.value = draft.width;
      this.attachments = draft.attachments;
      this.images = Array.isArray(draft.images)
        ? draft.images.filter((image): image is { name: string; url: string } => !!image && typeof image === 'object' && typeof image.name === 'string' && typeof image.url === 'string' && layoutImageUrl(image.url)).slice(0, LAYOUT_IMAGES_MAX)
        : [];
      this.showFiles();
      if (sameTargets) {
        for (const id of draft.applied ?? []) this.appliedTargets.add(id);
        this.versions = draft.previous;
        this.laterVersions = draft.later;
        this.batchPrompt = draft.batchPrompt;
        this.batchStyleExample = draft.batchStyleExample;
        this.batchPlan = draft.batchPlan;
        this.useVersion(draft.version);
        for (const i of draft.excluded) {
          const option = this.artboardPicker.options[i];
          if (option) option.dataset.excluded = 'true';
        }
        this.refineBox.hidden = !this.edit && !this.generated;
        this.setStatus(tr('Черновик восстановлен.'));
      } else this.setStatus(tr('Исходные слои изменились. Из черновика восстановлены описание и вложения.'));
      const incomplete = this.incompleteReference();
      if (incomplete) this.setStatus(tr('Прикрепите «{0}» заново: в черновике сохранилось только начало файла.', incomplete.name), true);
      this.dirtyDraft = true;
      this.schedule(0);
    } catch {
      // Generation still works when the browser cannot open local storage.
    } finally {
      this.loadingDraft = false;
      this.refresh();
    }
  }

  private saveDraft(fromGeneration = false): void {
    if (this.mode !== 'prompt' && !fromGeneration) return;
    if (!this.prompt.value.trim() && !this.refineInput.value.trim() && !this.attachments.length && !this.images.length && !this.versions.length && !this.laterVersions.length
      && !this.artboards.some((board) => board.failure) && (this.edit || !this.generated)) return;
    this.dirtyDraft = true;
    const draft: LayoutDraft = {
      prompt: this.prompt.value, refine: this.refineInput.value, width: this.width.value,
      version: this.draftVersionDuringStream ?? this.currentVersion(), previous: this.versions.slice(-8), later: this.laterVersions.slice(-8),
      excluded: [...this.artboardPicker.options].flatMap((option, i) => option.dataset.excluded === 'true' ? [i] : []),
      batchPrompt: this.batchPrompt, batchStyleExample: this.batchStyleExample, batchPlan: this.batchPlan,
      edits: this.edits, applied: [...this.appliedTargets], attachments: this.attachments, images: this.images, consent: this.allowAiTransfer.checked,
    };
    this.writingDraft = this.writingDraft.then(async () => {
      await layoutDraftStorage.save(this.draftKey, this.draftScope + ':latest', draft);
    }).catch(() => {
      if (this.overlay.isConnected) this.setStatus(tr('Не удалось сохранить черновик в браузере.'), true);
    });
    this.discardDraftButton.hidden = false;
  }

  private async discardDraft(close = true): Promise<void> {
    if (close && (this.generating || this.busy)) return;
    this.dirtyDraft = false;
    await this.writingDraft;
    try {
      await layoutDraftStorage.remove(this.draftKey, this.draftScope + ':latest');
    } catch {
      if (close) return this.setStatus(tr('Не удалось удалить черновик.'), true);
    }
    if (close) this.close();
  }

  /** While the model writes, the window only hides: the work goes on, reopening shows it. */
  close(): void {
    if (this.importing) {
      this.importing.abort();
      return;
    }
    if (this.generating) {
      this.overlay.hidden = true;
      background.add(this);
      this.returnFocus?.focus({ preventScroll: true });
      return;
    }
    this.comparisonTask?.abort();
    this.previewTask?.abort();
    if (this.timer) clearTimeout(this.timer);
    background.delete(this);
    removeEventListener('resize', this.fit);
    this.overlay.remove();
    this.returnFocus?.focus({ preventScroll: true });
  }

  private show(): void {
    if (!this.overlay.hidden) return;
    this.overlay.hidden = false;
    // The preview was not drawn while hidden (no size to fit): drawn now.
    if (this.mode === 'prompt' && this.generating && !this.frame?.isConnected) this.showWaiting();
    else if (this.mode === 'prompt' && this.generated && !this.frame?.isConnected) void this.growPreview(null);
    else this.fit();
    (this.importButton.disabled ? this.refineInput : this.importButton).focus({ preventScroll: true });
  }

  private setStatus(text: string, error = false): void {
    this.status.textContent = text;
    this.status.classList.toggle('error', error);
  }

  private async onDrop(e: DragEvent): Promise<void> {
    // Take everything from the event at once: Safari closes access after an await.
    const flat: Picked[] = [...(e.dataTransfer?.files ?? [])].map((f) => ({ path: f.name, file: f }));
    const entries = [...(e.dataTransfer?.items ?? [])].map((i) => i.webkitGetAsEntry?.() ?? null).filter((x): x is FileSystemEntry => !!x);
    const dirs = entries.filter((en) => en.isDirectory);
    if (!dirs.length) return this.setFiles(flat);
    const out = flat.filter((f) => !dirs.some((d) => d.name === f.path));
    try {
      for (const d of dirs) await readEntry(d, '', out);
    } catch {
      // what was read is used
    }
    await this.setFiles(out);
  }

  private async setFiles(list: Picked[]): Promise<void> {
    const request = ++this.fileRead;
    this.selected = null;
    this.schedule(0);
    this.setStatus(list.length ? tr('Читаю файлы…') : '');
    await Promise.all(list.filter((f) => f.file.size <= MAX_FILE).map(async (f) => {
      try {
        f.buf = await readFileBuf(f.file);
      } catch {
        // reported below if it is the page itself
      }
    }));
    if (request !== this.fileRead || !this.overlay.isConnected) return;
    this.files = list;
    const pages = list.filter((f) => isHtml(f.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length || (/(^|\/)index\.x?html?$/i.test(a.path) ? -1 : 1));
    this.selected = pages[0] ?? null;
    if (!this.selected) {
      this.fileInfo.hidden = true;
      this.setStatus(list.length ? tr('Среди выбранных файлов нет .html') : '', list.length > 0);
      this.schedule(0);
      return;
    }
    const assets = list.length - pages.length;
    this.fileInfo.hidden = false;
    this.fileInfo.textContent = `${this.selected.path}${assets ? tr(' и ещё файлов: {0}', assets) : ''}`;
    this.setStatus('');
    this.schedule(10);
  }

  private hasSource(): boolean {
    if (this.mode === 'prompt') return !this.generating && this.generated.length > 0;
    return this.mode === 'paste' ? this.code.value.trim().length > 0 : !!this.selected?.buf;
  }

  private importLabel(multiple: boolean, selected: number): string {
    if (this.edits.length > 1) return tr('Применить правки ({0})', selected);
    if (this.edit) return tr('Заменить макет');
    if (this.slidePrompt()) return multiple ? tr('Добавить слайды ({0})', selected) : tr('Добавить слайд');
    return multiple ? tr('Импортировать фреймы ({0})', selected) : tr('Импортировать');
  }

  private refresh(): void {
    // A layout from the canvas: nothing to replace until it was changed.
    this.cancelImport.hidden = !this.importing;
    this.cancelGeneration.hidden = !this.generating;
    this.preview.setAttribute('aria-busy', String(!!this.generating || this.busy || !!this.previewTask));
    const comparison = this.comparison();
    if (!comparison) this.viewBefore = false;
    this.compareButton.hidden = !comparison;
    this.compareButton.textContent = this.viewBefore ? tr('Показать после') : tr('Показать до');
    this.compareButton.disabled = this.busy || !!this.generating;
    this.changesLabel.hidden = !comparison || this.viewBefore;
    this.changesToggle.disabled = this.busy || !!this.generating;
    const multiple = this.mode === 'prompt' && this.artboards.length > 1;
    const selected = multiple ? this.artboards.filter((board, index) => this.canApplyBoard(board) && this.artboardPicker.options[index]?.dataset.excluded !== 'true').length : 1;
    this.importButton.textContent = this.importLabel(multiple, selected);
    this.boardControls.hidden = !multiple;
    this.includeBoard.checked = this.artboardPicker.selectedOptions[0]?.dataset.excluded !== 'true';
    const activeBoard = this.artboards[this.artboardPicker.selectedIndex];
    const applicable = !!activeBoard && this.canApplyBoard(activeBoard);
    this.includeBoard.checked = applicable && this.includeBoard.checked;
    this.includeBoard.disabled = this.busy || !!this.generating || !applicable;
    this.importButton.disabled = this.loadingDraft || !selected || this.busy || !!this.generating || !this.hasSource() || (this.mode !== 'prompt' && !this.preparedImport) || (!!this.edit && !this.versions.length);
    this.copyButton.disabled = this.importButton.disabled;
    const aiBlocked = this.loadingDraft || this.busy || !!this.generating || !this.allowAiTransfer.checked || !!this.incompleteReference();
    const hasFailures = this.artboards.some((board) => board.failure && !board.applied);
    this.retryBoardButton.hidden = !activeBoard?.failure || !!activeBoard.applied;
    this.retryBatchButton.hidden = !hasFailures;
    this.retryBoardButton.disabled = this.retryBatchButton.disabled = aiBlocked || !this.batchPrompt;
    this.boardError.hidden = !!this.generating || !activeBoard?.failure;
    this.boardError.textContent = activeBoard?.failure ?? '';
    this.discardDraftButton.hidden = !this.dirtyDraft || this.mode !== 'prompt';
    this.discardDraftButton.disabled = this.busy || !!this.generating;
    this.refineButton.disabled = aiBlocked || !this.generated || this.refineInput.value.trim().length < 3;
    this.refineAllButton.hidden = !multiple || this.edits.length > 1;
    this.refineAllButton.disabled = this.refineButton.disabled;
    const slides = this.isSlideBatch();
    const refineAll = slides ? tr('Доработать все слайды') : tr('Доработать все фреймы');
    this.refineAllButton.textContent = refineAll;
    this.refineButton.classList.toggle('primary', !this.slidePrompt());
    this.refineButton.textContent = this.generating && this.refineInput.value.trim() ? (this.batchButtonLabel || tr('Колдуем…'))
      : this.edits.length > 1 ? refineAll
      : multiple ? slides ? tr('Доработать выбранный слайд') : tr('Доработать выбранный фрейм') : tr('Доработать');
    this.backButton.hidden = this.mode !== 'prompt' || !this.versions.length;
    this.forwardButton.hidden = this.mode !== 'prompt' || !this.laterVersions.length;
    const browsingSlides = !!this.generating && !!this.batchButtonLabel && this.artboards.length > 1;
    this.backButton.disabled = this.forwardButton.disabled = this.busy || !!this.generating;
    this.artboardPicker.disabled = this.busy || (!!this.generating && !browsingSlides);
    this.artboardPicker.hidden = this.mode !== 'prompt' || this.artboards.length < 2;
    this.width.disabled = this.busy || !!this.generating;
    this.generateButton.disabled = aiBlocked || this.generationPrompt().length < 3;
    this.generateButton.classList.toggle('primary', !this.slidePrompt() || !this.generated);
    this.generateButton.textContent = this.generating ? tr('Колдуем…') : this.generated ? tr('Другой вариант') : this.slidePrompt() ? tr('Создать слайд') : tr('Создать макет');
  }

  /** The model writes the page for the description; the preview grows as the text comes. */
  /** Reads chosen files into text for the model; a file that cannot be read says why. */
  private pictureFile(file: File): boolean {
    return /\.(png|jpe?g|gif|webp)$/i.test(file.name) || /^image\/(png|jpeg|gif|webp)$/.test(file.type);
  }

  private otherPicture(file: File): boolean {
    return /^image\//.test(file.type) || /\.(svg|hei[cf]|bmp|tiff?|avif|ico)$/i.test(file.name);
  }

  private async attach(files: File[]): Promise<void> {
    for (const file of files) {
      try {
        if (this.pictureFile(file)) {
          if (file.size > 20 * 1024 * 1024) throw new Error(tr('«{0}» больше 20 МБ. Сожмите картинку и приложите её снова.', file.name));
          const name = file.name || 'image';
          const kept = this.images.filter((item) => item.name !== name);
          if (kept.length >= LAYOUT_IMAGES_MAX) throw new Error(tr('Картинок можно приложить не больше {0}', LAYOUT_IMAGES_MAX));
          const image = await layoutImage(file);
          this.images = [...kept.filter((item) => item.name !== image.name), image];
          this.setStatus(tr('«{0}» уйдёт в нейросеть как картинка.', image.name));
          continue;
        }
        if (this.otherPicture(file)) throw new Error(tr('«{0}»: нейросеть видит картинки PNG, JPEG, GIF и WebP.', file.name));
        if (file.size > 30 * 1024 * 1024) throw new Error(tr('«{0}» больше 30 МБ', file.name));
        const a = await readAttachment(file.name, new Uint8Array(await readFileBuf(file)));
        const other = this.attachments.filter((x) => x.name !== a.name);
        const next = [...other, a];
        const total = next.reduce((n, x) => n + x.text.length, 0);
        const data = next.reduce((n, x) => n + (isHtmlReference(x.name) ? 0 : x.text.length), 0);
        if (total > FILES_MAX || data > DATA_FILES_MAX) throw new Error(tr('«{0}» не поместился: нейросеть прочтёт до {1} тыс. знаков из всех файлов вместе', file.name, (total > FILES_MAX ? FILES_MAX : DATA_FILES_MAX) / 1000));
        this.attachments = next;
        this.setStatus(a.cut ? tr('«{0}» длинный, нейросеть прочтёт начало, {1} тыс. знаков', a.name, Math.round(a.text.length / 1000)) : '');
      } catch (error) {
        this.setStatus(error instanceof Error ? error.message : String(error), true);
      }
    }
    this.showFiles();
    this.refresh();
    this.saveDraft();
  }

  private showFiles(): void {
    const chip = (name: string, title: string, remove: () => void) => h(
      'span',
      { class: 'hi-file-chip', title },
      h('span', { class: 'hi-file-name' }, name),
      h('button', { class: 'hi-file-remove', type: 'button', title: tr('Убрать файл'), 'aria-label': tr('Убрать файл'), onclick: () => {
        remove();
        this.showFiles();
        this.saveDraft();
        this.refresh();
      } }, '×'),
    );
    for (const list of this.filesLists) list.replaceChildren(
      ...this.images.map((image) => chip(image.name, image.name, () => { this.images = this.images.filter((item) => item !== image); })),
      ...this.attachments.map((a) => chip(a.name, a.text.slice(0, 400), () => { this.attachments = this.attachments.filter((x) => x !== a); })),
    );
  }

  private currentVersion(): LayoutVersion {
    return { html: this.generated, name: this.generatedName, size: this.generatedSize, artboards: this.artboards, selectedBoard: this.artboardPicker.selectedIndex };
  }

  private useVersion(version: LayoutVersion): void {
    this.viewBefore = false;
    this.generated = version.html;
    this.generatedName = version.name;
    this.generatedSize = version.size;
    this.code.value = this.edit && !this.versions.length ? '' : version.html;
    this.artboards = (version.artboards ?? []).map((board) => board.target && this.appliedTargets.has(board.target.id) ? { ...board, applied: true, failure: undefined } : board);
    if (!version.artboards && !this.edit && /data-cs-frame/i.test(version.html)) {
      const doc = parseHtml(version.html);
      const roots = [...doc.body.children].filter((el) => el.matches('main[data-cs-frame]'));
      this.artboards = roots.map((root, index) => {
        const copy = doc.cloneNode(true) as Document;
        copy.body.replaceChildren(root.cloneNode(true));
        const name = root.getAttribute('data-cs-frame')?.trim() || tr('Фрейм {0}', index + 1);
        copy.title = name;
        return { name, html: '<!doctype html>' + copy.documentElement.outerHTML };
      });
    }
    const previousOptions = [...this.artboardPicker.options];
    this.artboardPicker.replaceChildren(...this.artboards.map((board, index) => {
      const { name } = board;
      const option = h('option', { value: String(index), 'data-board-name': name }, this.queueLabel(board, index));
      if (version.artboards && previousOptions[index]?.dataset.boardName === name) option.dataset.excluded = previousOptions[index]?.dataset.excluded ?? '';
      return option;
    }));
    this.artboardPicker.selectedIndex = Math.max(0, Math.min(this.artboards.length - 1, version.selectedBoard ?? 0));
  }

  private switchVersion(direction: -1 | 1): void {
    if (this.generating || this.busy) return;
    const from = direction < 0 ? this.versions : this.laterVersions;
    const to = direction < 0 ? this.laterVersions : this.versions;
    const version = from.pop();
    if (!version) return;
    to.push(this.currentVersion());
    this.useVersion(version);
    this.setStatus(this.edit && !this.versions.length ? tr('Это макет как он есть на холсте.') : '');
    this.refresh();
    if (direction < 0 && this.backButton.hidden) this.forwardButton.focus();
    if (direction > 0 && this.forwardButton.hidden) this.backButton.focus();
    void this.growPreview(null);
    this.saveDraft();
  }

  private assertCurrentTarget(target: LayoutEdit): void {
    const { doc, pageId } = this.editor;
    if (!doc.store.isAlive(target.id) || doc.pageOf(target.id) !== pageId) throw new Error(tr('Исходный макет больше не доступен.'));
    if (target.signature && layoutSignature(doc, target.id) !== target.signature) {
      throw new Error(tr('Исходный макет изменился. Запустите правку ещё раз.'));
    }
  }

  private plainTextEdits(target: LayoutEdit, html: string): PlainTextEdit[] | null {
    const doc = this.editor.doc;
    const before = parseHtml(compactMarkup(target.html));
    const after = parseHtml(compactMarkup(html));
    const next = new Map([...after.querySelectorAll('p[data-cs-layer]')].map((el) => [el.getAttribute('data-cs-layer'), el]));
    const changes: PlainTextEdit[] = [];
    for (const old of before.querySelectorAll('p[data-cs-layer]')) {
      const id = old.getAttribute('data-cs-layer')!;
      const updated = next.get(id);
      if (!updated || old.childElementCount || updated.childElementCount || old.textContent === updated.textContent) continue;
      if (!doc.store.isAlive(id) || doc.type(id) !== 'TEXT' || !doc.store.ancestors(id).includes(target.id) ||
          doc.get(id, 'characters') !== old.textContent || doc.get(id, 'textRuns').length) return null;
      changes.push({ id, before: old.textContent ?? '', after: updated.textContent ?? '' });
      updated.textContent = old.textContent;
    }
    return changes.length && before.documentElement.outerHTML === after.documentElement.outerHTML ? changes : null;
  }

  private canApplyBoard(board: Artboard): boolean {
    return !board.applied && (!board.target || board.html !== board.target.html);
  }

  private isSlideBatch(): boolean {
    if (this.artboards.length < 2) return false;
    if (isSlides(this.editor.doc)) return true;
    return this.artboards.every(({ target }) => target ? this.editor.isSlide(target.id) : this.slidePrompt());
  }

  /** Menu text while a batch runs: the slide in hand, the ones still waiting, then real failures. */
  private queueLabel(board: Artboard, index: number): string {
    const { name, failure, applied } = board;
    if (applied) return tr('{0} — применено', name);
    if (this.generating && (index === this.batchActive || this.batchBusy.has(index))) return tr('{0} — сейчас', name);
    if (this.generating && failure === tr('Правка не завершена.')) return tr('{0} — в очереди', name);
    if (failure) return tr('{0} — не удалось', name);
    return name;
  }

  private paintQueue(): void {
    for (const [index, board] of this.artboards.entries()) {
      const option = this.artboardPicker.options[index];
      if (option) option.textContent = this.queueLabel(board, index);
    }
  }

  /** Status the person can see without guessing: title, detail, bar, button, and the line under the preview. */
  private reportBatch(title: string, detail: string, done: number, total: number, indeterminate = false, log = ''): void {
    this.batchButtonLabel = title;
    this.batchProgressLabel.textContent = title;
    this.batchActivity.textContent = log || detail;
    this.batchProgress.hidden = this.batchActivity.hidden = false;
    this.batchProgress.max = Math.max(1, total);
    if (indeterminate) this.batchProgress.removeAttribute('value');
    else this.batchProgress.value = done;
    this.setStatus(detail ? `${title}. ${detail}` : title);
    this.note.textContent = detail || title;
    if (this.waiting) {
      this.waiting.caption.textContent = title;
      this.waiting.code.textContent = detail;
    }
    if (this.refineInput.value.trim()) this.refineButton.textContent = title;
    this.paintQueue();
  }

  private async generateBatch(prompt: string, retry?: number | null): Promise<void> {
    if (!prompt || !this.allowAiTransfer.checked || this.busy || this.generating || this.loadingDraft || this.incompleteReference()) return;
    const previous = this.currentVersion();
    const indexes = this.artboards.flatMap((board, index) => !board.applied && (retry === undefined || (board.failure && (retry === null || index === retry))) ? [index] : []);
    if (!indexes.length) return;
    const ctl = new AbortController();
    this.generating = ctl;
    this.batchPrompt = prompt;
    this.batchFollow = true;
    if (retry === undefined) {
      this.batchStyleExample = undefined;
      this.batchPlan = undefined;
    }
    const presentation = this.isSlideBatch();
    const queued = new Set(indexes);
    this.useVersion({ ...previous, artboards: this.artboards.map((board, index) => queued.has(index)
      ? { ...board, failure: tr('Правка не завершена.'), retryHtml: retry !== undefined ? board.retryHtml ?? board.html : board.html }
      : board) });
    this.saveDraft();
    this.viewBefore = false;
    this.comparisonTask?.abort();
    if (this.timer) clearTimeout(this.timer);
    this.token++;
    const slideName = (name: string) => {
      const clean = name.replace(/\s+/g, ' ').trim();
      return clean.length > 42 ? `${clean.slice(0, 42)}…` : clean;
    };
    const stepTitle = (position: number, name: string) => presentation
      ? tr('Слайд {0} из {1} · {2}', position + 1, indexes.length, slideName(name))
      : tr('Правка {0} из {1} · {2}', position + 1, indexes.length, slideName(name));
    const redraw = presentation && deckRedraw(prompt);
    const planning = presentation && !redraw && !this.batchPlan;
    this.batchButtonLabel = planning
      ? tr('Читаю слайды · {0}', this.artboards.length)
      : stepTitle(0, this.artboards[indexes[0]!]?.name ?? '');
    this.refresh();
    let activeStarted = performance.now();
    const clockFrom = (t0: number) => {
      const elapsed = Math.floor((performance.now() - t0) / 1000);
      return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
    };
    type Job = { phase: 'queue' | 'wait' | 'write' | 'done' | 'skip' | 'fail'; chars: number; note: string; t0: number };
    const jobs: Job[] = indexes.map(() => ({ phase: 'queue', chars: 0, note: '', t0: 0 }));
    const jobLog = () => indexes.map((index, position) => {
      const job = jobs[position]!;
      const name = slideName(this.artboards[index]!.name);
      const elapsed = job.t0 ? clockFrom(job.t0) : '';
      const label = job.phase === 'queue' ? tr('в очереди')
        : job.phase === 'wait' ? tr('жду модель · {0}', elapsed)
        : job.phase === 'write' ? tr('модель пишет · {0} знаков · {1}', job.chars, elapsed)
        : job.phase === 'done' ? (job.note || tr('готово'))
        : job.phase === 'skip' ? tr('без правок')
        : (job.note || tr('не вышло'));
      return `${position + 1}. ${name} — ${label}`;
    }).join('\n');
    const finishedCount = () => jobs.filter((job) => job.phase === 'done' || job.phase === 'skip' || job.phase === 'fail').length;
    let planningNow = planning;
    const renderJobs = () => {
      if (ctl.signal.aborted && planningNow) {
        this.reportBatch(tr('Читаю слайды · {0}', this.artboards.length), tr('Останавливаем генерацию…'), 0, indexes.length, true);
        return;
      }
      if (planningNow) {
        this.reportBatch(
          tr('Читаю слайды · {0}', this.artboards.length),
          tr('Раскладываю ваш запрос по слайдам. Сами слайды пока не меняю · {0}', clockFrom(activeStarted)),
          0, indexes.length, true,
        );
        return;
      }
      const done = finishedCount();
      const busy = indexes.filter((index) => this.batchBusy.has(index)).map((index) => slideName(this.artboards[index]!.name));
      const title = tr('Правки · {0} из {1}', done, indexes.length);
      const detail = busy.length
        ? tr('Сейчас: {0}. Готовый слайд открывается в списке сверху.', busy.join(', '))
        : tr('Готовые слайды — в списке сверху.');
      this.reportBatch(title, detail, done, indexes.length, false, jobLog());
    };
    const tick = setInterval(renderJobs, 1000);
    renderJobs();
    let changed = 0;
    let failed = 0;
    let skipped = 0;
    let stopped: string | undefined;
    const attachments = this.attachments.map(({ name, text }) => ({ name, text }));
    const remaining = FILES_MAX - attachments.reduce((total, file) => total + file.text.length, 0);
    const commit = (index: number, html: string, failure: string | undefined, base: string, follow: boolean) => {
      if (failure) failed++;
      const board = this.artboards[index]!;
      if (html !== board.html) {
        if (!changed) {
          this.versions.push(previous);
          this.laterVersions = [];
        }
        changed++;
      }
      const artboards = this.artboards.map((item, i) => i === index ? { ...item, html, failure, retryHtml: failure ? base : undefined } : item);
      const viewing = follow && this.batchFollow ? index : this.artboardPicker.selectedIndex;
      this.useVersion({ ...this.currentVersion(), artboards, selectedBoard: viewing });
      if (html !== board.html && !this.overlay.hidden && this.artboardPicker.selectedIndex === index) void this.growPreview(ctl);
      this.saveDraft();
    };
    const editOne = async (position: number, index: number): Promise<void> => {
      const board = this.artboards[index]!;
      const target = board.target;
      const base = retry !== undefined ? board.retryHtml ?? board.html : board.html;
      const job = jobs[position]!;
      if (stopped || ctl.signal.aborted) {
        job.phase = 'fail';
        job.note = stopped || tr('Генерация остановлена.');
        commit(index, board.html, job.note, base, false);
        renderJobs();
        return;
      }
      const slideContext = presentation ? this.batchPlan?.[index] : undefined;
      if (slideContext === null) {
        skipped++;
        job.phase = 'skip';
        commit(index, board.html, undefined, base, false);
        renderJobs();
        return;
      }
      job.phase = 'wait';
      job.t0 = performance.now();
      this.batchBusy.add(index);
      this.batchActive = index;
      if (this.batchFollow && this.batchBusy.size === 1) this.artboardPicker.selectedIndex = index;
      renderJobs();
      let html = board.html;
      let failure: string | undefined;
      try {
        ctl.signal.throwIfAborted();
        const packed = packPictures(base);
        const size = target ? { w: Math.round(target.width), h: Math.round(target.height) } : this.viewport();
        const example = this.batchStyleExample;
        const slide = (isSlides(this.editor.doc) || (target ? this.editor.isSlide(target.id) : this.slidePrompt())) ? size : undefined;
        const files = !slide && example && example.length <= remaining ? [...attachments, { name: BATCH_STYLE_EXAMPLE, text: example }] : attachments;
        const answer = await runLayoutStep(ctl.signal, BATCH_LAYOUT_MS, (signal) =>
          generateLayout(prompt, size.w, signal, (text) => {
            if (signal.aborted) return;
            job.chars = text.length;
            if (text.trim()) job.phase = 'write';
            renderJobs();
          }, packed.html, files, slide, size.h, redraw ? undefined : slideContext ?? undefined, this.images));
        ctl.signal.throwIfAborted();
        const result = acceptLayoutEdit(packed.html, answer, !!slide && redraw);
        if (!result?.applied) throw new Error(slide ? tr('Нейросеть вернула слайд не целиком. Повторите правку.') : tr('Нейросеть не вернула применимых правок.'));
        const next = packed.restore(result.html);
        if (!/<(body|div|main|section|header)[\s>]/i.test(next) || next === base) throw new Error(slide ? tr('Нейросеть вернула слайд не целиком. Повторите правку.') : tr('Нейросеть не вернула применимых правок.'));
        if (result.missed) failure = tr('Не удалось применить часть правок ({0}).', result.missed);
        const digest = !slide && !failure && !this.batchStyleExample ? styleDigest(next) : '';
        if (digest && digest.length <= remaining) this.batchStyleExample = digest;
        html = next;
      } catch (error) {
        failure = ctl.signal.aborted ? tr('Генерация остановлена.') : error instanceof Error ? error.message : String(error);
        if (error instanceof AiMissingError) stopped = failure;
      } finally {
        this.batchBusy.delete(index);
      }
      job.phase = failure && html === board.html ? 'fail' : 'done';
      job.note = failure ?? tr('готово');
      commit(index, html, failure, base, false);
      renderJobs();
    };
    try {
        if (presentation && !redraw && !this.batchPlan) {
          planningNow = true;
          activeStarted = performance.now();
          renderJobs();
          try {
            this.batchPlan = await runLayoutStep(ctl.signal, BATCH_PLAN_MS,
              (signal) => planSlideEdits(prompt, this.artboards, attachments, signal));
            this.saveDraft();
          } catch (error) {
            stopped = ctl.signal.aborted ? tr('Генерация остановлена.') : error instanceof Error ? error.message : String(error);
          }
          planningNow = false;
        }
        let cursor = 0;
        const workers = Array.from({ length: Math.min(EDIT_AT_ONCE, indexes.length) }, async () => {
          for (;;) {
            const position = cursor++;
            if (position >= indexes.length) return;
            await editOne(position, indexes[position]!);
          }
        });
        await Promise.all(workers);
      if (!stopped && retry === undefined && this.refineInput.value.trim() === prompt) this.refineInput.value = '';
      const outcome = stopped
        ? `${stopped} ${tr('Обновлено: {0} из {1}.', changed, indexes.length)}`
        : skipped ? tr('Обновлено: {0} из {1}. Без правок по плану: {2}. С ошибками: {3}.', changed, indexes.length, skipped, failed)
        : tr('Обновлено: {0} из {1}. С ошибками: {2}.', changed, indexes.length, failed);
      this.setStatus(outcome, !changed && failed > 0 && !ctl.signal.aborted);
      if (this.overlay.hidden) this.editor.toast(outcome, !changed && failed > 0 && !ctl.signal.aborted ? 'error' : 'info');
    } finally {
      clearInterval(tick);
      this.batchActive = null;
      this.batchBusy.clear();
      this.batchFollow = true;
      this.batchButtonLabel = '';
      this.batchProgressLabel.textContent = '';
      this.batchProgress.hidden = this.batchActivity.hidden = true;
      this.generating = null;
      this.paintQueue();
      this.note.textContent = this.noteText();
      this.refresh();
      this.saveDraft();
      if (!this.overlay.hidden) {
        void this.growPreview(null);
        if (!this.overlay.contains(document.activeElement)) this.refineInput.focus({ preventScroll: true });
      }
    }
  }

  private generationPrompt(): string {
    const prompt = this.prompt.value.trim();
    if (prompt.length >= 3) return prompt;
    if (!prompt && this.images.length) return tr('Собери по приложенной картинке такой же редактируемый макет: те же блоки, тексты, цвета и расположение.');
    return prompt || (this.attachments.some(({ name, cut }) => !cut && isHtmlReference(name))
      ? tr('Создай макет по приложенному HTML-референсу.')
      : '');
  }

  private incompleteReference(): Attachment | undefined {
    return this.attachments.find(({ name, cut }) => cut && isHtmlReference(name));
  }

  private async generate(refine = false, all = false): Promise<void> {
    const prompt = refine ? this.refineInput.value.trim() : this.generationPrompt();
    if (!this.allowAiTransfer.checked || this.busy || this.generating || this.loadingDraft || this.incompleteReference() || prompt.length < 3 || (refine && !this.generated)) return;
    if (refine && (all || this.edits.length > 1)) return this.generateBatch(prompt);
    const boardIndex = this.artboardPicker.selectedIndex;
    const board = refine && this.artboards.length > 1 ? this.artboards[boardIndex] : undefined;
    let base: string | undefined;
    let restore = (text: string) => text;
    if (refine) {
      const packed = packPictures(board?.html ?? this.generated);
      base = packed.html;
      restore = packed.restore;
    }
    const attachments = this.attachments.map(({ name, text }) => ({ name, text }));
    let missed = 0;
    let blocks = 0;
    const previous = this.currentVersion();
    const previousBoard = this.artboardPicker.value;
    const ctl = new AbortController();
    this.generating = ctl;
    this.viewBefore = false;
    this.comparisonTask?.abort();
    if (this.timer) clearTimeout(this.timer);
    this.token++;
    if (!refine) {
      this.draftVersionDuringStream = previous;
      this.generated = '';
      this.artboards = [];
      this.generatedName = promptName(this.prompt.value.trim() || this.attachments.find(({ name }) => isHtmlReference(name))?.name.replace(/\.html?$/i, '') || prompt);
      this.generatedSize = this.selectedViewport();
    }
    this.refresh();
    const started = performance.now();
    const clock = () => {
      const elapsed = Math.floor((performance.now() - started) / 1000);
      return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
    };
    let latest = '';
    const say = () => {
      const time = clock();
      const blocks = (latest.match(/^<{5,}[ \t]*SEARCH/gm) ?? []).length;
      const caption = refine
        ? (blocks
          ? tr('Модель пишет правку · блоков: {0}, знаков: {1} · {2}', blocks, latest.length, time)
          : tr('Жду правку от модели · {0}. Макет пока прежний.', time))
        : (latest ? `${layoutStage(latest)} · ${time}` : tr('Жду первый ответ модели · {0}', time));
      this.setStatus(caption);
      if (this.waiting) {
        this.waiting.caption.textContent = caption;
        this.waiting.code.textContent = latest ? lastCodeLine(latest) : '';
      }
    };
    const turn = setInterval(say, 1000);
    say();
    this.showWaiting(refine);
    let shown = 0;
    let drawing: Promise<void> | null = null;
    const grow = () => {
      if (drawing || Date.now() - shown < GROW_MS || this.mode !== 'prompt') return;
      shown = Date.now();
      if (this.overlay.hidden) return;
      drawing = this.growPreview(ctl).finally(() => (drawing = null));
    };
    try {
      // Pass the presentation format for slide generation and edits.
      const slide = isSlides(this.editor.doc) && (!this.edit || this.editor.isSlide(this.edit.id)) ? this.viewport() : undefined;
      const text = await generateLayout(prompt, this.viewport().w, ctl.signal, (so) => {
        latest = so;
        if (refine) {
          say();
          return;
        }
        this.generated = extractHtml(so);
        say();
        // Something to see only once the page has content past its styles.
        if (/<body[^>]*>[\s\S]*<(div|header|section|main|nav|h1)/i.test(this.generated)) grow();
      }, base, attachments, slide, this.viewport().h, undefined, this.images);
      clearInterval(turn);
      ctl.signal.throwIfAborted();
      let html: string;
      if (refine) {
        const result = acceptLayoutEdit(base!, text, !!slide && deckRedraw(prompt));
        if (!result) throw new Error(tr('Нейросеть не вернула полной применимой правки. Исходный макет сохранён.'));
        missed = result.missed;
        blocks = result.applied;
        html = restore(result.html);
      } else {
        html = extractHtml(text);
        if (/<body[\s>]/i.test(html) && this.generatedSize && !slide && !attachments.some(({ name }) => isHtmlReference(name))) {
          const doc = parseHtml(html);
          const size = this.generatedSize;
          const style = doc.createElement('style');
          style.textContent = `body > main { box-sizing: border-box; width: 100%; max-width: none; min-height: ${size.h}px; }`;
          doc.head.append(style);
          html = '<!doctype html>' + doc.documentElement.outerHTML;
        }
      }
      if (!/<(body|div|main|section|header)[\s>]/i.test(html)) throw new Error(refine ? tr('Нейросеть ответила не макетом. Опишите правку иначе.') : tr('Нейросеть ответила не макетом. Опишите экран иначе.'));
      if (previous.html) this.versions.push(previous);
      this.laterVersions = [];
      if (board) {
        const artboards = previous.artboards!.map((item, index) => index === boardIndex ? { ...item, html, failure: undefined, retryHtml: undefined } : item);
        this.useVersion({ ...previous, artboards });
      } else this.useVersion({ ...this.currentVersion(), html, artboards: undefined });
      if (refine) this.refineInput.value = '';
      this.refineBox.hidden = false;
      this.draftVersionDuringStream = null;
      this.saveDraft(true);
      this.setStatus(
        missed
          ? tr('Сделана часть правки: {0} из {1} мест нейросеть не нашла. Проверьте превью или скажите точнее.', missed, blocks)
          : this.edit
            ? tr('Готово. Проверьте превью и нажмите «Заменить макет» или поправьте ещё.')
            : this.slidePrompt()
              ? this.artboards.length > 1 ? tr('Слайды готовы. Просмотрите их перед добавлением.') : tr('Слайд готов. Добавьте его в презентацию или доработайте.')
              : refine
              ? tr('Правка готова. Импортируйте или поправьте ещё.')
              : tr('Готово. Проверьте превью и нажмите «Импортировать» или доработайте словами.'),
      );
      await drawing;
      if (this.overlay.hidden) {
        this.frame = null;
        this.editor.toast(this.edit ? tr('Правка макета готова: выделите его и снова откройте ✦ → «Изменить по описанию».') : this.slidePrompt()
          ? tr('Слайд готов: откройте «Магия» → «Слайд по описанию».')
          : tr('Макет готов: откройте ✦ → «Макет по описанию» и нажмите «Импортировать».'));
        return;
      }
      await this.growPreview(null);
      this.generating = null;
      this.refresh();
      if (this.mode === 'prompt') this.importButton.focus();
    } catch (error) {
      clearInterval(turn);
      this.draftVersionDuringStream = null;
      this.useVersion(previous);
      if (previousBoard) this.artboardPicker.value = previousBoard;
      this.waiting = null;
      await drawing;
      if (this.mode === 'prompt') {
        if (previous.html && !this.overlay.hidden) await this.growPreview(null);
        else this.preview.replaceChildren(this.emptyPreview());
      }
      if (ctl.signal.aborted) {
        this.setStatus(tr('Генерация остановлена.'));
        return;
      }
      if (error instanceof AiMissingError && !previous.html && this.mode === 'prompt') {
        // Not a slip of the person's to read in a small red line: what is missing and the way to it, in the middle.
        this.setStatus('');
        this.preview.replaceChildren(
          h(
            'div',
            { class: 'hi-ai-missing', role: 'alert' },
            h('h3', {}, tr('Нейросеть не подключена')),
            h('p', {}, error.message),
            h('p', { class: 'hi-ai-missing-note' }, tr('Подойдёт DeepSeek, OpenAI, OpenRouter или любой сервис с API как у OpenAI. Ключ хранится только на этом компьютере.')),
            h('button', { class: 'text-button primary', type: 'button', onclick: () => openAiSettings() }, tr('Подключить нейросеть…')),
          ),
        );
        if (this.overlay.hidden) toastAiError(this.editor, error, tr('Макет по описанию: '));
        return;
      }
      this.setStatus(error instanceof Error ? error.message : String(error), true);
      if (this.overlay.hidden) this.editor.toast(tr('Макет по описанию: {0}', error instanceof Error ? error.message : String(error)), 'error');
    } finally {
      clearInterval(turn);
      if (this.generating === ctl) this.generating = null;
      this.refresh();
      if (ctl.signal.aborted && !this.overlay.hidden && !this.overlay.contains(document.activeElement)) {
        (refine ? this.refineInput : this.prompt).focus({ preventScroll: true });
      }
    }
  }

  /** A new slide by a description: the model makes it in the presentation's slide size (no width to choose). */
  private slidePrompt(): boolean {
    return !this.edit && this.mode === 'prompt' && isSlides(this.editor.doc);
  }

  private emptyPreview(): HTMLElement {
    return h('p', { class: 'hi-empty' }, isSlides(this.editor.doc) ? tr('Здесь появится превью слайда') : tr('Здесь появится превью страницы'));
  }

  private viewport(): Viewport {
    return (this.mode === 'prompt' && this.generatedSize) || this.selectedViewport();
  }

  private selectedViewport(): Viewport {
    const target = this.artboards[this.artboardPicker.selectedIndex]?.target ?? this.edit;
    if (target) return { w: Math.round(target.width), h: Math.round(target.height) };
    if (this.slidePrompt()) {
      const size = slideSize(this.editor.doc, this.editor.pageId);
      return { w: Math.round(size.w), h: Math.round(size.h) };
    }
    const p = WIDTHS[Number(this.width.value)] ?? WIDTHS[0]!;
    return { w: p.w, h: p.h };
  }

  private key(): string {
    const v = this.viewport();
    const src = `g:${this.generated.length}:${this.generatedName}`;
    return `${src}|${v.w}|${v.h}|${this.token}|${this.artboardPicker.value}|${this.viewBefore}`;
  }

  private async source(): Promise<{ html: string; name: string } | null> {
    if (this.mode === 'prompt') {
      if (!this.generated) return null;
      const board = this.artboards[Number(this.artboardPicker.value)];
      return { html: await createPreparer([], null).prepareHtml((this.viewBefore ? this.comparison() : null) ?? board?.html ?? this.generated, ''), name: board?.name ?? this.generatedName };
    }
    if (this.mode === 'paste') {
      const code = this.code.value;
      if (!code.trim()) return null;
      return { html: await createPreparer([], null).prepareHtml(code, ''), name: tr('Вставленный HTML') };
    }
    const sel = this.selected;
    if (!sel?.buf) return null;
    const prep = createPreparer(this.files, sel);
    const raw = await prep.readText(sel);
    return { html: await prep.prepareHtml(raw, sel.path), name: sel.path.split('/').pop()!.replace(/\.x?html?$/i, '') };
  }

  private comparison(): string | null {
    if (this.mode !== 'prompt') return null;
    const previous = this.versions.at(-1);
    const index = this.artboardPicker.selectedIndex;
    const board = this.artboards[index];
    const before = board ? previous?.artboards?.[index]?.html ?? board.target?.html : previous?.html;
    return before && before !== (board?.html ?? this.generated) ? before : null;
  }

  private async drawChanges(): Promise<void> {
    this.comparisonTask?.abort();
    const frame = this.frame;
    const inner = frame?.parentElement;
    inner?.querySelector('.hi-diff')?.remove();
    const before = this.comparison();
    if (!before || !frame || !inner || !frame.isConnected || this.viewBefore || !this.changesToggle.checked || this.busy) return;
    const ctl = this.comparisonTask = new AbortController();
    const host = h('div', { class: 'hi-preview-inner hi-preview-next', 'aria-hidden': 'true' });
    this.preview.append(host);
    try {
      const size = this.viewport();
      const old = await renderPage(host, await createPreparer([], null).prepareHtml(before, ''), size.w, size.h, ctl.signal);
      const [current, baseline] = await Promise.all([previewRegions(frame, ctl.signal), previewRegions(old, ctl.signal)]);
      if (ctl.signal.aborted || this.frame !== frame) return;
      const earlier = new Map(baseline.map((region) => [region.key, region]));
      const changes: SlideRect[] = [];
      for (const region of current) {
        const prev = earlier.get(region.key);
        earlier.delete(region.key);
        if (!prev || prev.hash !== region.hash || Math.abs(prev.x - region.x) > 1 || Math.abs(prev.y - region.y) > 1
          || Math.abs(prev.w - region.w) > 1 || Math.abs(prev.h - region.h) > 1) changes.push(region);
      }
      changes.push(...earlier.values());
      const crop = this.crop ?? { x: 0, y: 0, w: size.w, h: size.h };
      const layer = h('div', { class: 'hi-diff', 'aria-hidden': 'true' });
      for (const region of changes.slice(0, 150)) {
        layer.append(h('span', { style: {
          left: `${(region.x - crop.x) * 100 / crop.w}%`, top: `${(region.y - crop.y) * 100 / crop.h}%`,
          width: `${region.w * 100 / crop.w}%`, height: `${region.h * 100 / crop.h}%`,
        } }));
      }
      inner.append(layer);
    } catch {
      // The before/after preview remains usable if measurements are unavailable.
    } finally {
      host.remove();
    }
  }

  /** Re-renders the preview a moment after the source or the width changed. */
  private schedule(ms: number): void {
    this.comparisonTask?.abort();
    this.previewTask?.abort();
    this.previewTask = null;
    this.preparedImport = null;
    this.paintPreview = null;
    this.token++;
    this.refresh();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.renderPreview();
    }, ms);
  }

  /** The sketch of a page drawing itself, in the preview's place, at the screen's proportions. */
  private showWaiting(refine = !!this.edit): void {
    const v = this.viewport();
    const slide = this.slidePrompt() || (!!this.edit && this.editor.isSlide(this.edit.id));
    const box = this.preview.getBoundingClientRect();
    const s = Math.max(0, Math.min((box.width - 16) / v.w, (box.height - 72) / v.h, 1));
    const block = (cls: string, ...children: HTMLElement[]) => h('div', { class: `hi-sk ${cls}` }, ...children);
    const sheet = h(
      'div',
      { class: `hi-wait-sheet${v.w <= 480 ? ' mobile' : ''}`, style: { width: `${Math.round(v.w * s)}px`, height: `${Math.round(v.h * s)}px` } },
      slide ? null : block('hi-sk-bar', block('hi-sk-logo'), block('hi-sk-pill'), block('hi-sk-pill'), block('hi-sk-pill')),
      block('hi-sk-hero', block('hi-sk-line wide'), block('hi-sk-line'), ...(slide ? [] : [block('hi-sk-button')])),
      h('div', { class: 'hi-sk-row' }, block('hi-sk-card'), block('hi-sk-card'), block('hi-sk-card')),
      block('hi-sk-line wide'),
      block('hi-sk-line'),
    );
    const caption = h('p', { class: 'hi-wait-caption' }, refine ? tr('Применяем правку к макету…') : layoutStage(''));
    const code = h('code', { class: 'hi-wait-code' });
    this.waiting = { caption, code };
    this.frame = null;
    this.preview.replaceChildren(h('div', { class: 'hi-wait' }, sheet, caption, code));
  }

  /**
   * Draws the page so far (or the whole one) in a new frame hidden behind the
   * current preview and swaps them only when it is ready: no blank flashes
   * while the model writes. `ctl` — the generation it belongs to.
   */
  private async growPreview(ctl: AbortController | null): Promise<void> {
    const token = ++this.token;
    const src = await this.source();
    if (token !== this.token || !src || (ctl && this.generating !== ctl) || this.mode !== 'prompt') return;
    const v = this.viewport();
    const inner = h('div', { class: 'hi-preview-inner hi-preview-next' });
    this.preview.append(inner);
    try {
      const frame = await renderPage(inner, src.html, v.w, v.h, ctl?.signal);
      if (token !== this.token || this.mode !== 'prompt' || ctl?.signal.aborted || (ctl && this.generating !== ctl) || !inner.isConnected) {
        inner.remove();
        return;
      }
      for (const el of [...this.preview.children]) if (el !== inner) el.remove();
      inner.classList.remove('hi-preview-next');
      this.waiting = null;
      this.frame = frame;
      this.frameKey = this.key();
      this.crop = null;
      await this.findSlide(frame);
      this.fit();
      if (!ctl) void this.drawChanges();
    } catch {
      // A page cut mid-tag may not render: the previous picture stays.
      inner.remove();
    }
  }

  private async renderImportPreview(): Promise<void> {
    const ctl = new AbortController();
    const { signal } = ctl;
    this.previewTask = ctl;
    this.refresh();
    const host = h('div', { class: 'hi-preview-inner hi-capture-host', 'aria-hidden': 'true', inert: true });
    this.preview.replaceChildren(this.emptyPreview(), host);
    try {
      const src = await this.source();
      signal.throwIfAborted();
      if (!src) return;
      this.setStatus(tr('Подготавливаю HTML…'));
      // Responsive documents without a fixed viewport start at the desktop reference size.
      const frame = await renderPage(host, src.html, WIDTHS[0]!.w, WIDTHS[0]!.h, signal);
      await fitSourceViewport(frame, signal);
      const o = this.options;
      const result = await capturePage(frame, {
        name: src.name, delay: 0, scroll: o.scroll.checked, expand: o.expand.checked,
        simplify: o.simplify.checked, autoLayout: o.autoLayout.checked, spacers: o.autoLayout.checked,
      }, (status) => this.setStatus(status), signal);
      const fonts = await completeImportFonts(result.tree, result.fonts, src.html);
      signal.throwIfAborted();
      const imported: HtmlFrameImport = { tree: result.tree, images: result.images, name: src.name, fonts };
      const sourceDoc = this.editor.doc;
      const doc = CanvasDocument.createEmpty(src.name);
      const measurer = new CanvasTextMeasurer();
      const editor = new Editor(doc, measurer);
      const slides = isSlides(sourceDoc);
      if (slides) {
        const size = slideSize(sourceDoc, this.editor.pageId);
        doc.transact((tx) => {
          tx.update(doc.rootId, {
            fileKind: 'SLIDES',
            slideTheme: sourceDoc.get(sourceDoc.rootId, 'slideTheme'),
            customSlideThemes: sourceDoc.get(sourceDoc.rootId, 'customSlideThemes'),
          });
          tx.create('FRAME', editor.pageId, { width: size.w, height: size.h });
        });
      }
      if (fonts.length) {
        doc.transact((tx) => embedHtmlFonts(editor, tx, [imported]));
        await registerEmbeddedFonts(doc);
      }
      signal.throwIfAborted();
      const { id } = buildHtmlFrames(editor, [imported]);
      if (!id) throw new Error(tr('Ошибка разбора страницы'));
      const target = slides ? doc.children(editor.pageId).at(-1)! : id;
      const canvas = h('canvas', { class: 'hi-import-preview', role: 'img', 'aria-label': tr('Превью страницы') });
      const renderer = new Canvas2DRenderer(measurer);
      const paint = () => {
        const { clientWidth, clientHeight } = this.preview;
        if (clientWidth > 16 && clientHeight > 16) renderThumbnail(renderer, editor.scene, target, canvas, clientWidth, clientHeight, 8);
      };
      paint();
      await renderer.images.settled();
      signal.throwIfAborted();
      this.preview.replaceChildren(canvas);
      this.paintPreview = paint;
      paint();
      this.preparedImport = imported;
      this.setStatus('');
    } catch (error) {
      if (!signal.aborted) this.setStatus(tr('Не получилось показать страницу: {0}', error instanceof Error ? error.message : String(error)), true);
    } finally {
      host.remove();
      if (this.previewTask === ctl) {
        this.previewTask = null;
        this.refresh();
      }
    }
  }

  private async renderPreview(): Promise<void> {
    if (this.busy || (this.mode === 'prompt' && this.generating)) return;
    if (this.mode !== 'prompt') return this.renderImportPreview();
    const token = ++this.token;
    try {
      const src = await this.source();
      if (token !== this.token) return;
      if (!src) {
        this.frame = null;
        clear(this.preview);
        this.preview.append(this.emptyPreview());
        return;
      }
      const v = this.viewport();
      const inner = h('div', { class: 'hi-preview-inner' });
      this.preview.replaceChildren(inner);
      const frame = await renderPage(inner, src.html, v.w, v.h);
      if (token !== this.token) return;
      await this.findSlide(frame);
      if (token !== this.token) return;
      this.frame = frame;
      this.frameKey = this.key();
      this.fit();
      void this.drawChanges();
    } catch (error) {
      if (token === this.token) this.setStatus(tr('Не получилось показать страницу: {0}', error instanceof Error ? error.message : String(error)), true);
    }
  }

  private noteText(): string {
    if (this.edits.length > 1) return tr('Просмотрите результат для каждого фрейма и отметьте, какие правки применить.');
    if (this.mode !== 'prompt' && isSlides(this.editor.doc)) return tr('На превью — слайд в формате презентации.');
    if (!isSlides(this.editor.doc)) return tr('Проверьте превью перед импортом. Скрипты и сетевые ресурсы отключены.');
    if (this.slidePrompt()) return tr('После добавления текст и оформление можно редактировать.');
    // A slide changed in place: no new slide comes.
    if (this.edit && this.editor.isSlide(this.edit.id)) return tr('Слайд изменится на месте: его слои заменятся тем, что в превью, а заметки, место в презентации и тема останутся.');
    return this.crop
      ? tr('В презентацию попадёт слайд со страницы, как в превью, без фона вокруг. Он станет новым слайдом в формате презентации.')
      : tr('Страница станет новым слайдом: она впишется в формат презентации целиком.');
  }

  /** In a presentation: finds the page's block drawn as a slide (the preview then shows only it). */
  private async findSlide(frame: HTMLIFrameElement, signal?: AbortSignal): Promise<void> {
    this.crop = null;
    if (isSlides(this.editor.doc)) {
      const size = slideSize(this.editor.doc, this.editor.pageId);
      this.crop = await slideRect(frame, size.w / size.h, signal);
      // A slide lower than the first screen: the frame is made tall enough to show it.
      if (this.crop && this.crop.y + this.crop.h > frame.offsetHeight) frame.style.height = `${Math.ceil(this.crop.y + this.crop.h)}px`;
    }
    if (!this.generating || !this.batchButtonLabel) this.note.textContent = this.noteText();
  }

  /** Scales the page frame to fit the preview area (in a presentation — the page's slide only). */
  private readonly fit = (): void => {
    if (this.paintPreview) return this.paintPreview();
    const frame = this.frame;
    const inner = frame?.parentElement;
    if (!frame || !inner || this.overlay.hidden) return;
    const box = this.preview.getBoundingClientRect();
    const crop = this.crop;
    if (crop) {
      const k = Math.min((box.width - 16) / crop.w, (box.height - 16) / crop.h, 1);
      inner.style.width = `${Math.round(crop.w * k)}px`;
      inner.style.height = `${Math.round(crop.h * k)}px`;
      frame.style.transform = `translate(${-crop.x * k}px, ${-crop.y * k}px) scale(${k})`;
      return;
    }
    const v = this.viewport();
    const s = Math.min((box.width - 16) / v.w, (box.height - 16) / v.h, 1);
    inner.style.width = `${Math.round(v.w * s)}px`;
    inner.style.height = `${Math.round(v.h * s)}px`;
    frame.style.transform = `scale(${s})`;
  };

  private async run(copy = false): Promise<void> {
    if (this.importButton.disabled || this.busy || !this.hasSource()) return;
    this.comparisonTask?.abort();
    if (this.timer) clearTimeout(this.timer);
    if (this.viewBefore) this.token++;
    this.viewBefore = false;
    const ctl = new AbortController();
    this.importing = ctl;
    this.busy = true;
    this.refresh();
    this.cancelImport.focus({ preventScroll: true });
    this.setStatus(tr('Подготавливаю HTML…'));
    try {
      const imported = this.preparedImport;
      if (imported && this.mode !== 'prompt') {
        const { count } = buildHtmlFrames(this.editor, [imported]);
        this.editor.zoomToSelection();
        const undo = /Mac/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
        this.editor.toast(tr('Импортировано слоёв: {0}. Отменить — {1}.', count, undo));
        this.importing = null;
        this.close();
        return;
      }
      if (this.mode !== 'prompt') return;
      const src = await this.source();
      ctl.signal.throwIfAborted();
      if (!src) throw new Error(tr('Нет HTML для импорта'));
      const capture = (frame: HTMLIFrameElement, name: string) => capturePage(frame, {
        delay: 0, name,
        scroll: false, simplify: true, expand: true, autoLayout: true, spacers: true,
      }, (text) => this.setStatus(text), ctl.signal);
      const v = this.viewport();
      let count: number;
      let keepDraft = false;
      if (this.artboards.length > 1) {
        const frames: (HtmlFrameImport & { target?: NodeId })[] = [];
        const textEdits: PlainTextEdit[] = [];
        const targets: LayoutEdit[] = [];
        const host = h('div', { class: 'hi-preview-inner hi-preview-next', 'aria-hidden': 'true' });
        this.preview.append(host);
        try {
          for (const [index, board] of this.artboards.entries()) {
            if (!this.canApplyBoard(board) || this.artboardPicker.options[index]?.dataset.excluded === 'true') continue;
            if (board.target) {
              this.assertCurrentTarget(board.target);
              targets.push(board.target);
              const native = this.plainTextEdits(board.target, board.html);
              if (native) {
                textEdits.push(...native);
                continue;
              }
            }
            const html = await createPreparer([], null).prepareHtml(board.html, '');
            const frame = await renderPage(host, html, board.target ? Math.round(board.target.width) : v.w, board.target ? Math.round(board.target.height) : v.h, ctl.signal);
            const result = await capture(frame, board.name);
            const fonts = await completeImportFonts(result.tree, result.fonts ?? [], html);
            frames.push({ tree: result.tree, images: result.images, fonts, name: board.name, source: board.html, target: board.target?.id });
          }
        } finally {
          host.remove();
        }
        ctl.signal.throwIfAborted();
        for (const target of targets) this.assertCurrentTarget(target);
        ({ count } = this.edits.length > 1
          ? replaceHtmlFrames(this.editor, frames.flatMap((frame) => frame.target ? [{ ...frame, target: frame.target }] : []), textEdits)
          : buildHtmlFrames(this.editor, frames));
        if (this.edits.length > 1) {
          for (const target of targets) this.appliedTargets.add(target.id);
          const remaining = this.artboards.findIndex((board) => board.target && !this.appliedTargets.has(board.target.id) && (board.failure || this.canApplyBoard(board)));
          keepDraft = remaining >= 0;
          if (keepDraft) this.useVersion({ ...this.currentVersion(), selectedBoard: remaining });
        }
      } else {
        if (this.edit && !copy) this.assertCurrentTarget(this.edit);
        const source = this.artboards[0]?.html ?? this.generated;
        const native = this.edit && !copy && source ? this.plainTextEdits(this.edit, source) : null;
        if (native) ({ count } = replaceHtmlFrames(this.editor, [], native));
        else {
          if (!this.frame || !this.frame.isConnected || this.frameKey !== this.key()) {
            this.setStatus(tr('Рендерю страницу…'));
            const inner = h('div', { class: 'hi-preview-inner' });
            this.preview.replaceChildren(inner);
            this.frame = await renderPage(inner, src.html, v.w, v.h, ctl.signal);
            await this.findSlide(this.frame, ctl.signal);
            ctl.signal.throwIfAborted();
            this.frameKey = this.key();
            this.fit();
          }
          const result = await capture(this.frame, src.name);
          this.setStatus(tr('Подключаю шрифты…'));
          const fonts = await completeImportFonts(result.tree, result.fonts ?? [], src.html);
          this.setStatus(tr('Создаю слои: {0}…', result.stats.nodes));
          await new Promise((resolve) => setTimeout(resolve, 20));
          ctl.signal.throwIfAborted();
          if (this.edit) this.assertCurrentTarget(this.edit);
          if (copy && this.edit) {
            const name = tr('{0} — вариант', this.editor.doc.get(this.edit.id, 'name'));
            ({ count } = buildHtmlFrames(this.editor, [{ ...result, name, source, fonts }], this.edit.id));
          } else ({ count } = buildHtmlImport(this.editor, result.tree, result.images, src.name, this.edit?.id, source, fonts));
        }
      }
      this.editor.zoomToSelection();
      const undo = /Mac/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
      this.editor.toast(copy ? tr('Вариант добавлен как копия.') : this.edit ? tr('Макет изменён. Вернуть как было — {0}.', undo) : tr('Импортировано слоёв: {0}. Отменить — {1}.', count, undo));
      this.importing = null;
      if (keepDraft) {
        this.saveDraft();
        this.setStatus(tr('Отмеченные правки применены. Остальные остались в черновике.'));
        await this.growPreview(null);
      } else {
        await this.discardDraft(false);
        this.close();
      }
    } catch (error) {
      if (ctl.signal.aborted) {
        this.preview.replaceChildren();
        this.frame = null;
        this.setStatus(tr('Импорт отменён'));
        this.schedule(0);
      } else {
        this.setStatus(tr('Ошибка: {0}', error instanceof Error ? error.message : String(error)), true);
      }
    } finally {
      this.importing = null;
      this.busy = false;
      this.refresh();
      if (this.overlay.isConnected && !this.importButton.disabled) this.importButton.focus({ preventScroll: true });
    }
  }
}
