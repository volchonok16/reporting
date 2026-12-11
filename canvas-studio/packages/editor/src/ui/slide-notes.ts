// Speaker notes occupy a collapsible strip along the bottom of the slide view.

import { tr, type NodeId } from '#core';
import type { Editor } from '../editor.ts';
import { slideInfo } from '../slides.ts';
import { h, icon, sparkles } from './dom.ts';
import { clearTextDraft, readTextDraft, rememberTextDraft } from './text-draft.ts';

const KEY = 'cs.slides.notes';
const MIN_H = 64;
/** Dragged lower than this, the card hides, px. */
const HIDE_AT = 40;
const TAB_H = 32;
const GAP = 8;

interface Saved {
  open: boolean;
  height: number;
}

function saved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    return { open: v?.open ?? false, height: Math.max(MIN_H, Number(v?.height) || 120) };
  } catch {
    return { open: false, height: 120 };
  }
}

export class SlideNotesBar {
  readonly el: HTMLElement;
  private readonly editor: Editor;
  private readonly area: HTMLElement;
  private readonly text: HTMLTextAreaElement;
  private readonly tab: HTMLElement;
  /** ✦ — the model writes the notes by the slide's texts (or completes those there are). */
  private readonly magic: HTMLButtonElement;
  private readonly state = saved();
  private doc: Editor['doc'];
  private readonly draftsChecked = new Set<NodeId>();
  private slide: NodeId | null = null;
  private loadedNotes = '';
  private shown = false;
  private allowed = true;
  private timer = 0;
  private readonly current: () => NodeId | null;
  private readonly fileKey: () => string;

  /** `area` — the canvas area: the bar's height is set on it, so the canvas ends above the bar. */
  constructor(editor: Editor, area: HTMLElement, current: () => NodeId | null, fileKey: () => string) {
    this.editor = editor;
    this.doc = editor.doc;
    this.area = area;
    area.style.setProperty('--notes-tab-h', `${TAB_H}px`);
    this.current = current;
    this.fileKey = fileKey;
    this.text = h('textarea', {
      class: 'sn-text',
      id: 'speaker-notes-text',
      placeholder: tr('Заметки докладчика: что сказать на этом слайде. Видны только вам, в окне докладчика при показе'),
      'aria-label': tr('Заметки докладчика'),
      spellcheck: true,
    }) as HTMLTextAreaElement;
    // Typing is one step a pause: not a step per letter.
    this.text.addEventListener('input', () => {
      this.rememberDraft();
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.flush(), 700);
    });
    this.text.addEventListener('blur', () => this.flush());
    // Keys go to the text, not to the canvas shortcuts; Esc leaves it.
    this.text.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.text.blur();
    });
    const label = tr('Заметки докладчика');
    // The tab: dragged — the height (down to the end hides the card); clicked — hides or shows it.
    this.tab = h('div', {
      class: 'sn-tab',
      role: 'button',
      'aria-controls': 'speaker-notes-text',
      tabindex: 0,
    }, icon('chevronUp', 14), h('span', {}, label));
    this.tab.addEventListener('pointerdown', (e) => this.dragHeight(e));
    this.tab.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') this.setOpen(!this.state.open);
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const up = e.key === 'ArrowUp';
        if (!this.state.open) {
          if (up) this.setOpen(true);
        } else if (!up && this.state.height <= MIN_H) this.setOpen(false);
        else {
          this.state.height = Math.min(this.maxHeight(), Math.max(MIN_H, this.state.height + (up ? 16 : -16)));
          this.remember();
          this.layout();
        }
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    this.magic = h('button', { class: 'icon-button sn-magic', type: 'button', title: tr('Написать заметку нейросетью'), 'aria-label': tr('Написать заметку нейросетью'), onclick: () => void this.writeNotes() }, sparkles(20)) as HTMLButtonElement;
    // While the model writes: lines of a note drawing themselves over the field, as the layout preview does.
    const line = (width: number) => h('div', { class: 'hi-sk sn-sk-line', style: { width: `${width}%` } });
    const waiting = h('div', { class: 'sn-waiting', 'aria-hidden': 'true' }, h('div', { class: 'sn-waiting-caption' }, sparkles(14), tr('Нейросеть пишет заметку…')), line(92), line(84), line(96), line(60));
    this.el = h('section', { class: 'slide-notes-bar', id: 'speaker-notes', 'aria-label': tr('Заметки докладчика') }, this.tab, this.text, waiting, this.magic);
    editor.events.on('change', ({ changes }) => {
      if (this.slide && changes.updated.get(this.slide)?.has('slide') && this.text.value === this.loadedNotes) {
        if (slideInfo(editor.doc, this.slide).notes !== this.loadedNotes) clearTextDraft(this.draftKey(this.slide));
        this.load();
      }
      if (this.slide && !editor.doc.store.isAlive(this.slide)) this.refresh();
    });
    editor.events.on('document', () => this.refresh());
    window.addEventListener('resize', () => this.layout());
  }

  /** Shown in the «Слайд» view only; follows the slide on show. */
  setShown(shown: boolean): void {
    this.shown = shown;
    this.refresh();
  }

  setAllowed(allowed: boolean): void {
    this.allowed = allowed;
    this.refresh();
  }

  /** The slide on show may have changed: its notes come in (what was typed is kept first). */
  refresh(): void {
    const next = this.shown && this.allowed ? this.current() : null;
    if (next !== this.slide || this.doc !== this.editor.doc) {
      if (this.doc === this.editor.doc) this.flush();
      else {
        clearTimeout(this.timer);
        this.draftsChecked.clear();
      }
      this.doc = this.editor.doc;
      this.slide = next;
      this.load();
      this.restoreDraft();
    }
    this.layout();
  }

  private load(): void {
    const d = this.editor.doc;
    this.loadedNotes = this.slide && d.store.isAlive(this.slide) ? slideInfo(d, this.slide).notes : '';
    this.text.value = this.loadedNotes;
    this.text.disabled = d.readOnly || !this.slide;
    this.magic.hidden = d.readOnly || !this.slide;
    this.drawTab();
  }

  private async writeNotes(): Promise<void> {
    const slide = this.slide;
    if (!slide || this.magic.disabled) return;
    this.flush();
    const doc = this.editor.doc;
    const notes = this.text.value;
    this.magic.disabled = true;
    this.el.classList.add('sn-busy');
    this.el.setAttribute('aria-busy', 'true');
    try {
      const { writeNotes } = await import('../ai-text.ts');
      if (this.editor.doc !== doc || this.slide !== slide) return;
      await writeNotes(this.editor, slide, notes, () => this.slide !== slide || this.text.value === notes);
    } catch (error) {
      const { toastAiError } = await import('../own-ai.ts');
      toastAiError(this.editor, error);
    } finally {
      this.magic.disabled = false;
      this.el.classList.remove('sn-busy');
      this.el.removeAttribute('aria-busy');
    }
  }

  flush(): void {
    clearTimeout(this.timer);
    const d = this.editor.doc;
    const slide = this.slide;
    if (!slide || d !== this.doc || d.readOnly || !d.store.isAlive(slide)) return;
    if (this.text.value === this.loadedNotes) return;
    const info = slideInfo(d, slide);
    this.loadedNotes = this.text.value;
    if (this.loadedNotes !== info.notes) this.editor.commit(tr('Заметки слайда'), (tx) => tx.set(slide, 'slide', { ...info, notes: this.loadedNotes }));
    this.drawTab();
  }

  private draftKey(slide: NodeId): string {
    return `cs.slides.notes-draft:${this.fileKey()}:${slide}`;
  }

  /** The document save can be interrupted by navigation. Keep the text for a reload of this tab. */
  private rememberDraft(): void {
    const slide = this.slide;
    if (!slide || this.editor.doc !== this.doc || this.doc.readOnly) return;
    rememberTextDraft(this.draftKey(slide), this.loadedNotes, this.text.value);
  }

  private restoreDraft(): void {
    const slide = this.slide;
    if (!slide || this.draftsChecked.has(slide)) return;
    const doc = this.editor.doc;
    queueMicrotask(() => {
      if (this.editor.doc !== doc || this.slide !== slide || doc.readOnly || !this.allowed) return;
      this.draftsChecked.add(slide);
      const key = this.draftKey(slide);
      const draft = readTextDraft(key);
      if (!draft) return;
      if (draft.text === this.loadedNotes || (draft.base !== this.loadedNotes && draft.previous !== this.loadedNotes)) {
        clearTextDraft(key);
        return;
      }
      this.text.value = draft.text;
      this.flush();
    });
  }

  private drawTab(): void {
    const has = this.text.value.trim().length > 0;
    this.el.classList.toggle('has-notes', has);
    this.tab.title = this.state.open
      ? tr('Заметки докладчика: потяните, чтобы изменить высоту, вниз до конца или щелчок — скрыть')
      : has
        ? tr('Заметки докладчика (есть): потяните вверх или щёлкните, чтобы открыть')
        : tr('Заметки докладчика: потяните вверх или щёлкните, чтобы открыть');
    this.tab.setAttribute('aria-label', this.tab.title);
    this.tab.setAttribute('aria-expanded', String(this.state.open));
    this.magic.title = has ? tr('Дополнить заметки по слайду — нейросеть') : tr('Написать заметки по слайду — нейросеть');
    this.magic.setAttribute('aria-label', this.magic.title);
  }

  private setOpen(open: boolean): void {
    this.state.open = open;
    this.remember();
    this.layout();
    if (open && !this.text.disabled) this.text.focus();
    else this.tab.focus();
  }

  private maxHeight(): number {
    return Math.max(MIN_H, Math.round(this.area.clientHeight * 0.6));
  }

  private layout(): void {
    const on = this.shown && !!this.slide;
    const open = this.state.open;
    this.el.hidden = !on;
    this.area.classList.toggle('with-notes', on);
    const dock = this.area.querySelector<HTMLElement>('.tool-dock');
    const bottomDock = dock?.dataset.place !== 'left' && dock?.dataset.place !== 'top';
    const height = open ? Math.min(this.state.height, this.maxHeight()) : TAB_H;
    this.area.style.setProperty('--notes-h', `${on ? height : 0}px`);
    this.area.style.setProperty('--notes-dock', `${height + GAP}px`);
    this.el.classList.toggle('folded', !open);
    this.text.hidden = !open;
    this.drawTab();
    const pad = (this.editor.constructor as typeof Editor).STAGE_PADDING;
    const controls = bottomDock ? (dock?.offsetHeight ?? 48) + GAP : 0;
    const inset = on ? Math.max(0, height + GAP + controls - pad) : 0;
    if (inset !== this.editor.stageInset) {
      const whole = this.editor.stageFitted();
      this.editor.stageInset = inset;
      if (whole) this.editor.fitStage();
      else this.editor.requestViewport();
    }
  }

  /** Drags the height by the tab; down to the end the card hides, up from a hidden one it comes out. A click toggles. */
  private dragHeight(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const tab = this.tab;
    tab.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = this.state.open ? this.state.height : 0;
    const wasOpen = this.state.open;
    const keep = this.state.height;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - startY) < 3) return;
      moved = true;
      const want = startH + startY - ev.clientY;
      this.state.open = want >= HIDE_AT;
      // Hidden, the card keeps the height it had: it comes back to it on a click.
      this.state.height = this.state.open ? Math.round(Math.min(this.maxHeight(), Math.max(MIN_H, want))) : keep;
      this.layout();
    };
    const up = () => {
      tab.removeEventListener('pointermove', move);
      tab.removeEventListener('pointerup', up);
      tab.removeEventListener('pointercancel', up);
      if (!moved) this.setOpen(!wasOpen);
      else {
        this.remember();
        if (this.state.open && !wasOpen) this.text.focus();
      }
    };
    tab.addEventListener('pointermove', move);
    tab.addEventListener('pointerup', up);
    tab.addEventListener('pointercancel', up);
  }

  private remember(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch {
      // Not remembered — the next time it opens shown, 120 px high.
    }
  }
}
