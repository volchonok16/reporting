import { Document, lang, tr, type NodeId } from '#core';
import { Canvas2DRenderer, SceneGraph } from '#render';
import { SLIDE_BRIEF_MAX, SLIDE_DRAFT_MAX, type DraftSlide } from '../../../core/src/ai-actions.ts';
import { askAiText } from '../ai-text.ts';
import type { Editor } from '../editor.ts';
import { AiMissingError, openAiSettings } from '../own-ai.ts';
import { buildDraftSlides, createSlide, currentTheme, isSlides, slideSize, typeScale, themeStyles } from '../slides.ts';
import { h, icon, sparkles } from './dom.ts';

export function addDraftSlides(editor: Editor, slides: readonly DraftSlide[]): NodeId[] {
  const { doc, pageId } = editor;
  if (!isSlides(doc) || doc.readOnly || !slides.length) return [];
  return editor.commit(tr('Презентация по тексту'), (tx) => buildDraftSlides(doc, tx, pageId, slides, editor.measurer));
}

function draftPreview(editor: Editor, draft: readonly DraftSlide[]): HTMLLIElement[] {
  const source = editor.doc;
  const theme = currentTheme(source);
  const size = slideSize(source, editor.pageId);
  const preview = Document.createEmpty('');
  const page = preview.pages()[0]!;
  const ids = preview.transact((tx) => {
    tx.update(preview.rootId, { slideTheme: theme.id, customSlideThemes: source.get(source.rootId, 'customSlideThemes') });
    themeStyles(preview, tx, theme, typeScale(size));
    const seed = createSlide(preview, tx, page, 'blank');
    tx.update(seed, { width: size.w, height: size.h });
    return buildDraftSlides(preview, tx, page, draft, editor.measurer);
  });
  const renderer = new Canvas2DRenderer(editor.measurer);
  const scene = new SceneGraph(preview, page);
  const scale = 560 / Math.max(size.w, size.h);
  return ids.map((id, index) => {
    const slide = draft[index]!;
    const label = [slide.title, slide.body, ...(slide.cards?.flatMap(({ title, body }) => [title, body]) ?? [])].join('. ');
    const canvas = h('canvas', {
      width: Math.max(1, Math.round(size.w * scale)), height: Math.max(1, Math.round(size.h * scale)),
      role: 'img', 'aria-label': label, title: slide.title,
    });
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(canvas.width / size.w, canvas.height / size.h);
      ctx.translate(-preview.get(id, 'x'), -preview.get(id, 'y'));
      renderer.renderNode(ctx, scene, id, scene.renderBounds(id), scale);
    }
    return h('li', { class: 'sd-slide' }, canvas);
  });
}

const openDrafts = new WeakMap<Editor, HTMLDialogElement>();

export function openSlideDraftDialog(editor: Editor, showSlide: (id: NodeId) => void): void {
  const { doc, pageId } = editor;
  if (doc.readOnly || !isSlides(doc)) return;
  const existing = openDrafts.get(editor);
  if (existing) {
    existing.focus();
    return;
  }
  const previous = document.activeElement as HTMLElement | null;
  const size = slideSize(doc, pageId);
  const theme = currentTheme(doc);
  const heading = h('h2', { id: 'slide-draft-title' }, tr('Презентация по тексту'));
  const close = h('button', { class: 'icon-button', type: 'button', 'aria-label': tr('Закрыть') }, icon('close'));
  const brief = h('textarea', { class: 'dialog-input sd-brief', rows: 7, maxLength: SLIDE_BRIEF_MAX, placeholder: tr('Например: итоги квартала для команды. Ключевые результаты, сложности и планы на следующий квартал.') });
  const count = h('select', { class: 'field-select' }, ...Array.from({ length: SLIDE_DRAFT_MAX - 2 }, (_, i) => h('option', { value: String(i + 3), selected: i === 1 }, String(i + 3))));
  const remaining = h('span', { class: 'dialog-hint' }, tr('{0} из {1} знаков', 0, SLIDE_BRIEF_MAX));
  const generate = h('button', { class: 'text-button primary', type: 'submit', disabled: true }, sparkles(15), tr('Создать черновик'));
  const insert = h('button', { class: 'text-button primary', type: 'button', hidden: true });
  const cancel = h('button', { class: 'text-button', type: 'button' }, tr('Отмена'));
  const settings = h('button', { class: 'text-button', type: 'button', hidden: true, onclick: () => {
    dialog.close();
    openAiSettings();
  } }, tr('Подключить нейросеть…'));
  const status = h('p', { class: 'sd-status', role: 'status', 'aria-live': 'polite' });
  const list = h('ol', { class: 'sd-preview-list', hidden: true });
  const empty = h('div', { class: 'sd-empty' }, icon('page', 28), h('p', {}, tr('Здесь появится черновик слайдов')));
  const dialog = h('dialog', { class: 'dialog slide-draft-dialog', 'aria-labelledby': heading.id });
  const form = h('form', { class: 'sd-form' },
    h('header', { class: 'dialog-header' }, heading, close),
    h('div', { class: 'sd-main' },
      h('div', { class: 'sd-controls' },
        h('label', { class: 'dialog-field' }, h('span', {}, tr('Тема или исходный текст')), brief),
        remaining,
        h('label', { class: 'sd-count' }, h('span', {}, tr('Слайдов')), count),
        h('p', { class: 'dialog-hint' }, tr('Тема «{0}» · {1} × {2}', theme.name, size.w, size.h)),
        h('p', { class: 'dialog-hint' }, tr('Нейросети отправляется только текст из этого поля.')),
      ),
      h('section', { class: 'sd-preview', 'aria-label': tr('Превью слайдов') }, empty, list),
    ),
    h('footer', { class: 'dialog-footer sd-footer' }, status, settings, cancel, generate, insert),
  );
  dialog.append(form);
  let draft: DraftSlide[] = [];
  let job: AbortController | null = null;
  const refresh = () => {
    brief.disabled = count.disabled = !!job;
    generate.disabled = !!job || brief.value.trim().length < 3;
    generate.classList.toggle('primary', !draft.length);
    generate.replaceChildren(sparkles(15), job ? tr('Готовлю слайды…') : draft.length ? tr('Другой вариант') : tr('Создать черновик'));
    insert.hidden = !draft.length;
    insert.disabled = !!job;
    insert.textContent = tr('Добавить слайды ({0})', draft.length);
    list.hidden = !draft.length;
    empty.hidden = !!draft.length;
    remaining.textContent = tr('{0} из {1} знаков', brief.value.length, SLIDE_BRIEF_MAX);
  };
  const clearDraft = () => {
    draft = [];
    list.replaceChildren();
    status.textContent = '';
    status.classList.remove('error');
    settings.hidden = true;
    refresh();
  };
  brief.addEventListener('input', clearDraft);
  count.addEventListener('change', clearDraft);
  form.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.target === brief && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (generate.disabled || job) return;
    const ctl = new AbortController();
    job = ctl;
    status.classList.remove('error');
    status.textContent = tr('Готовлю слайды…');
    settings.hidden = true;
    refresh();
    try {
      const result = await askAiText<{ slides: DraftSlide[] }>({ task: 'slideDraft', lang, brief: brief.value.trim(), count: Number(count.value) }, ctl.signal);
      if (ctl.signal.aborted) return;
      list.replaceChildren(...draftPreview(editor, result.slides));
      draft = result.slides;
      status.textContent = tr('Слайды добавятся в конец презентации.');
    } catch (error) {
      if (ctl.signal.aborted) return;
      status.classList.add('error');
      status.textContent = error instanceof Error ? error.message : String(error);
      settings.hidden = !(error instanceof AiMissingError);
    } finally {
      job = null;
      if (dialog.open) {
        refresh();
        (draft.length ? insert : generate).focus();
      }
    }
  });
  insert.addEventListener('click', () => {
    if (job || !draft.length || editor.doc !== doc || editor.pageId !== pageId || doc.readOnly) return;
    const ids = addDraftSlides(editor, draft);
    dialog.close();
    if (ids.length) requestAnimationFrame(() => showSlide(ids[0]!));
  });
  close.addEventListener('click', () => dialog.close());
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    job?.abort();
    openDrafts.delete(editor);
    dialog.remove();
    previous?.focus({ preventScroll: true });
  }, { once: true });
  openDrafts.set(editor, dialog);
  document.body.append(dialog);
  dialog.showModal();
  brief.focus();
}
