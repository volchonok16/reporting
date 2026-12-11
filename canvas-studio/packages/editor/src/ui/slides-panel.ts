import { exportAction } from './export-controls.ts';
// «Слайды» tab of a presentation (FEAT-157): the slides in order as small
// pictures — a click shows the slide, dragging reorders, the menu duplicates,
// skips or deletes; «+» adds a slide of a layout after the current one; the
// theme restyles every slide; «Слайд / Все слайды» — one slide at a time (held in place,
// as in Figma Slides) or all of them side by side on one canvas.

import { tr, type NodeId, type SlideTheme } from '#core';
import { invert } from '#geometry';
import type { TextMeasurer } from '#layout';
import { Canvas2DRenderer } from '#render';
import type { Editor } from '../editor.ts';
import { applySlideTheme, createSlide, createSlideFromLayout, currentTheme, formatOf, gridBounds, savedSlideLayouts, saveSlideLayout, setSlideFormat, slideFormats, slideIds, slideSize, slideInfo, slideLayouts, slideThemes, type SlideLayout } from '../slides.ts';
import { ContextMenu } from './context-menu.ts';
import { askText, openDialog } from './dialog.ts';
import { h, icon } from './dom.ts';
import { fadeAway } from './motion-ui.ts';
import { PHONE_VIEWPORT_INSET } from './touch.ts';
import { openSlideContents } from './slide-contents.ts';

const THUMB_W = 176;

export type SlidesView = 'slide' | 'grid';

export class SlidesPanel {
  readonly el: HTMLElement;
  private readonly editor: Editor;
  private readonly renderer: Canvas2DRenderer;
  private readonly list: HTMLElement;
  readonly presentButton: HTMLButtonElement;
  buildSettings(body: HTMLElement): void {
    const { editor } = this;
    const { doc } = editor;
    const numbers = h('input', { type: 'checkbox', checked: doc.get(doc.rootId, 'showSlideNumbers'), disabled: doc.readOnly });
    const first = h('input', { type: 'checkbox', checked: doc.get(doc.rootId, 'hideFirstSlideNumber'), disabled: doc.readOnly || !numbers.checked });
    numbers.addEventListener('change', () => {
      editor.commit(tr('Номера слайдов'), (tx) => tx.set(doc.rootId, 'showSlideNumbers', numbers.checked));
      first.disabled = doc.readOnly || !numbers.checked;
    });
    first.addEventListener('change', () => editor.commit(tr('Без номера на первом слайде'), (tx) =>
      tx.set(doc.rootId, 'hideFirstSlideNumber', first.checked)));
    body.append(h('div', { class: 'slide-settings' }, this.themeButton, this.formatButton,
      h('label', {}, numbers, tr('Номера слайдов')),
      h('label', {}, first, tr('Без номера на первом слайде'))));
  }

  private exportFormat: 'pdf' | 'pptx' = 'pdf';
  private readonly themeButton: HTMLButtonElement;
  private readonly formatButton: HTMLButtonElement;
  private readonly viewSeg: HTMLElement;
  private readonly menu = new ContextMenu(document.body);
  private visible = false;
  private current: NodeId | null = null;
  private anchor: NodeId | null = null;
  private range: NodeId[] = [];
  private repaintNotes: (() => void) | null = null;
  beforeNotes: (() => void) | null = null;
  private repaintComparison: (() => void) | null = null;
  private readonly copiedFrom = new Map<NodeId, NodeId>();
  private view: SlidesView = 'slide';
  private thumbs = new Map<NodeId, HTMLCanvasElement>();
  private dirty = new Set<NodeId>();
  private metadata = new Set<NodeId>();
  private all = true;
  private frame = 0;
  private popover: HTMLElement | null = null;
  /** Starts the show from a slide (set by the app). */
  onPresent: ((from: NodeId | null) => void) | null = null;
  /** Exports the slides (set by the app). */
  onExport: ((format: 'pdf' | 'pptx') => void | Promise<void>) | null = null;
  /** The slide on show or the view changed (the notes under the slide follow; set by the app). */
  onStage: ((single: boolean) => void) | null = null;

  createPresentButton(): HTMLButtonElement {
    const button = h('button', { class: 'text-button primary sl-present', type: 'button', 'aria-label': tr('Показ'), title: tr('Показ с текущего слайда (⌘⌥Enter)') }, icon('play', 14), h('span', {}, tr('Показ')));
    button.addEventListener('click', () => this.onPresent?.(this.current));
    return button;
  }

  constructor(editor: Editor, measurer: TextMeasurer) {
    this.editor = editor;
    this.renderer = new Canvas2DRenderer(measurer);
    this.renderer.images.onLoad = (hash) => {
      editor.scene.imageReady(hash);
      for (const id of editor.scene.imageLayers(hash) ?? []) {
        const slide = this.slideOf(id);
        if (slide) this.dirty.add(slide);
      }
      this.repaintComparison?.();
      this.repaintNotes?.();
      this.schedule();
    };
    editor.currentSlide = () => this.currentSlide();
    // The view is on from the start, not only once switched (BUG-133: an opened file showed all slides under «Слайд»).
    if (this.view === 'slide') this.editor.slideStage = { current: () => this.currentSlide(), flip: (step) => this.next(step) };
    const add = h('button', { class: 'text-button sl-add', type: 'button', title: tr('Новый слайд после текущего (раскладка — на выбор)') }, icon('plus', 14), h('span', {}, tr('Добавить слайд')));
    add.addEventListener('click', () => this.openLayouts(add));
    const notes = h('button', { class: 'text-button sl-all-notes', type: 'button', onclick: () => void this.openNotes() }, tr('Все заметки…'));
    this.presentButton = this.createPresentButton();
    this.themeButton = h('button', { class: 'text-button sl-theme', type: 'button' });
    this.themeButton.addEventListener('click', () => this.openThemes(this.themeButton));
    this.formatButton = h('button', { class: 'text-button sl-format', type: 'button', title: tr('Формат слайдов: 16:9, 4:3, квадрат, сторис, A4…') });
    this.formatButton.addEventListener('click', () => this.openFormats(this.formatButton));
    this.viewSeg = h('div', { class: 'segmented with-text sl-view', role: 'radiogroup', 'aria-label': tr('Вид') });
    this.list = h('div', { class: 'sl-list', role: 'listbox', 'aria-label': tr('Слайды'), 'aria-multiselectable': 'true', tabindex: 0 });
    this.list.addEventListener('keydown', (e) => this.onKey(e));
    this.el = h('div', { class: 'slides-panel' }, h('div', { class: 'sl-head' }, add, notes), h('div', { class: 'sl-head' }, this.viewSeg), this.list);
    editor.events.on('change', ({ changes }) => {
      for (const id of changes.touched()) {
        if (id === editor.doc.rootId) {
          this.all = true;
          continue;
        }
        const record = editor.doc.store.record(id);
        const slide = this.slideOf(id) ?? (record?.parent ? this.slideOf(record.parent) : null);
        if (!slide) continue;
        const keys = changes.updated.get(id);
        if (id === slide && keys?.has('slide')) this.metadata.add(slide);
        const pixelsChanged = keys
          ? [...keys].some((key) => id !== slide || !['slide', 'name', 'x', 'y', 'rotation'].includes(key))
          : id !== slide || !changes.moved.has(id);
        if (pixelsChanged || changes.left.has(id)) this.dirty.add(slide);
        if (id === slide && keys?.has('name')) this.metadata.add(slide);
      }
      this.schedule();
    });
    editor.events.on('selection', () => {
      const selected = editor.selection.filter((id) => this.slideOf(id) === id);
      if (selected.length > 1 && selected.length === editor.selection.length) {
        this.range = selected;
        if (!this.current || !selected.includes(this.current)) this.current = selected[0]!;
        if (!this.anchor || !selected.includes(this.anchor)) this.anchor = selected[0]!;
        this.markCurrent();
        return;
      }
      if (editor.selection.length) this.range = [];
      const slide = editor.selection.length ? this.slideOf(editor.selection[0]!) : null;
      if (slide && slide !== this.current) {
        this.current = slide;
        this.markCurrent();
        // A layer of another slide picked (in the layers, by search): that slide comes on show.
        if (this.singleView) this.editor.fitStage();
      } else this.markCurrent();
    });
    editor.events.on('document', () => {
      this.current = this.anchor = null;
      this.range = [];
      this.copiedFrom.clear();
      this.all = true;
      this.list.replaceChildren();
      this.thumbs.clear();
      this.dirty.clear();
      this.metadata.clear();
      this.schedule();
    });
    editor.events.on('page', () => this.schedule());
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) {
      this.schedule();
    }
  }

  /** The slide a layer is on (its top-level frame on the page), or null. */
  slideOf(id: NodeId): NodeId | null {
    const d = this.editor.doc;
    if (!d.store.isAlive(id)) return null;
    let at: NodeId | null = id;
    while (at && d.parent(at) !== this.editor.pageId) at = d.parent(at);
    return at && d.type(at) === 'FRAME' ? at : null;
  }

  /** Whether one slide is on show (the «Слайд» view), not all of them. */
  get singleView(): boolean {
    return this.view === 'slide' && !this.phone;
  }

  /** On a phone the canvas is free, as a design's: a finger scrolls, two zoom (BUG-151); the remembered view is kept for elsewhere. */
  private phone = false;

  setPhone(phone: boolean): void {
    if (phone === this.phone) return;
    this.phone = phone;
    if (phone) this.closePopover();
    this.applyView();
  }

  currentSlide(): NodeId | null {
    const slides = slideIds(this.editor.doc, this.editor.pageId);
    if (this.current && slides.includes(this.current)) return this.current;
    return slides[0] ?? null;
  }

  // ---------- drawing ----------

  private schedule(): void {
    if (!this.visible || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.redraw(this.all);
    });
  }

  private redraw(all: boolean): void {
    if (!this.visible) return;
    const d = this.editor.doc;
    const slides = slideIds(d, this.editor.pageId);
    if (this.range.some((id) => !slides.includes(id))) {
      const restored = this.range.map((id) => slides.includes(id) ? id : this.copiedFrom.get(id));
      this.range = slides.filter((id) => restored.includes(id));
      if (this.current && !slides.includes(this.current)) this.current = this.range[0] ?? null;
      if (this.anchor && !slides.includes(this.anchor)) this.anchor = this.range[0] ?? null;
    }
    const rows = new Map([...this.list.children].map((row) => [(row as HTMLElement).dataset.id, row as HTMLElement]));
    const currentOrder = [...rows.keys()];
    const listChanged = slides.length !== currentOrder.length || slides.some((id, i) => id !== currentOrder[i]);
    if (listChanged) {
      const live = new Set(slides);
      for (const id of this.thumbs.keys()) if (!live.has(id)) this.thumbs.delete(id);
      this.list.replaceChildren(...slides.map((id, i) => rows.get(id) ?? this.item(id, i)));
      for (const [i, row] of [...this.list.children].entries()) row.querySelector('.sl-num')!.textContent = String(i + 1);
      this.markCurrent();
    }
    if (all || listChanged) this.drawHead();
    for (const id of this.metadata) {
      const row = rows.get(id);
      if (row) this.syncItemMetadata(id, row);
    }
    for (const id of all ? slides : this.dirty) {
      const canvas = this.thumbs.get(id);
      if (canvas) this.paint(id, canvas);
    }
    this.all = false;
    this.dirty.clear();
    this.metadata.clear();
  }

  private syncItemMetadata(id: NodeId, item: HTMLElement): void {
    const info = slideInfo(this.editor.doc, id);
    item.classList.toggle('skipped', Boolean(info.skip));
    item.title = info.skip ? tr('Пропускается при показе') : this.editor.doc.get(id, 'name');
    const frame = item.querySelector('.sl-frame')!;
    const skip = frame.querySelector('.sl-skip');
    const notes = frame.querySelector('.sl-has-notes');
    if (info.skip && !skip) frame.append(h('span', { class: 'sl-skip' }, icon('eyeOff', 12)));
    else if (!info.skip) skip?.remove();
    if (info.notes && !notes) frame.append(h('span', { class: 'sl-has-notes', title: tr('Есть заметки') }, icon('note', 12)));
    else if (!info.notes) notes?.remove();
  }

  private item(id: NodeId, i: number): HTMLElement {
    const canvas = this.thumbs.get(id) ?? h('canvas', { class: 'sl-thumb' });
    this.thumbs.set(id, canvas);
    this.dirty.add(id);
    const item = h(
      'div',
      { class: 'sl-item', role: 'option', draggable: 'true', 'data-id': id },
      h('span', { class: 'sl-num' }, String(i + 1)),
      h('span', { class: 'sl-frame' }, canvas),
    );
    this.syncItemMetadata(id, item);
    item.addEventListener('click', (e) => {
      this.list.focus({ preventScroll: true });
      this.show(id, e.shiftKey);
    });
    item.addEventListener('dblclick', () => this.onPresent?.(id));
    item.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!this.range.includes(id)) this.show(id);
      this.menu.open(e.clientX, e.clientY, this.slideMenu(id));
    });
    item.addEventListener('dragstart', (e) => {
      if (!this.range.includes(id)) this.show(id);
      e.dataTransfer?.setData('application/x-simmetrika-slide', id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      item.classList.add('dragging');
    });
    item.addEventListener('dragend', () => item.classList.remove('dragging'));
    item.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('application/x-simmetrika-slide')) return;
      e.preventDefault();
      const r = item.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      item.classList.toggle('drop-before', !after);
      item.classList.toggle('drop-after', after);
    });
    item.addEventListener('dragleave', () => item.classList.remove('drop-before', 'drop-after'));
    item.addEventListener('drop', (e) => {
      const moved = e.dataTransfer?.getData('application/x-simmetrika-slide');
      const after = item.classList.contains('drop-after');
      item.classList.remove('drop-before', 'drop-after');
      if (!moved || this.editor.doc.readOnly) return;
      e.preventDefault();
      const slides = slideIds(this.editor.doc, this.editor.pageId);
      const group = this.range.includes(moved) ? slides.filter((slide) => this.range.includes(slide)) : slides.filter((slide) => slide === moved);
      if (!group.length || group.includes(id)) return;
      this.editor.commit(tr('Порядок слайдов'), (tx) => {
        let previous = after ? id : null;
        for (const slide of group) {
          tx.move(slide, this.editor.pageId, previous ? { after: previous } : { before: id });
          previous = slide;
        }
      });
    });
    return item;
  }

  /** The slide drawn small: the same drawing as the canvas, at the thumbnail's scale. */
  private paint(id: NodeId, canvas: HTMLCanvasElement, width = THUMB_W): void {
    const d = this.editor.doc;
    if (!d.store.isAlive(id)) return;
    const w = d.get(id, 'width');
    const hgt = d.get(id, 'height');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const k = width / Math.max(1, w);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(hgt * k * dpr);
    canvas.style.aspectRatio = `${w} / ${hgt}`;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const scene = this.editor.scene;
    const inv = invert(scene.world(id));
    if (!inv) return;
    ctx.setTransform(k * dpr, 0, 0, k * dpr, 0, 0);
    ctx.transform(inv.a, inv.b, inv.c, inv.d, inv.e, inv.f);
    this.renderer.renderNode(ctx, scene, id, scene.renderBounds(id), k * dpr);
  }

  private markCurrent(): void {
    this.onStage?.(this.singleView);
    const current = this.currentSlide();
    for (const el of this.list.querySelectorAll<HTMLElement>('.sl-item')) {
      const on = el.dataset.id === current;
      el.classList.toggle('current', on);
      const selected = on || this.range.includes(el.dataset.id ?? '');
      el.classList.toggle('range-selected', selected && !on);
      el.setAttribute('aria-selected', String(selected));
      if (on) el.scrollIntoView({ block: 'nearest' });
    }
  }

  private drawHead(): void {
    const theme = currentTheme(this.editor.doc);
    const size = slideSize(this.editor.doc, this.editor.pageId);
    this.formatButton.replaceChildren(formatPicture(size, 14), h('span', {}, formatOf(size)?.name ?? `${size.w}×${size.h}`), icon('chevronDown', 12));
    this.themeButton.replaceChildren(h('span', { class: 'sl-theme-dots' }, ...[theme.bg, theme.accent, theme.text].map((c) => h('span', { style: { background: c } }))), h('span', {}, tr('Тема: {0}', theme.name)), icon('chevronDown', 12));
    this.viewSeg.replaceChildren(
      ...([
        ['slide', tr('Слайд'), tr('Работа с одним слайдом: он закреплён и занимает весь холст, прокрутка листает слайды')],
        ['grid', tr('Все слайды'), tr('Все слайды рядом на одном полотне: сравнить их, переставить перетаскиванием')],
      ] as const).map(([value, label, hint]) => {
        const on = this.view === value;
        const b = h('button', { class: `segment${on ? ' active' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(on), title: hint }, label);
        b.addEventListener('click', () => this.setView(value));
        return b;
      }),
    );
  }

  // ---------- actions ----------

  /**
   * Shows a slide. In «Слайд» the view fits it and nothing is selected — the slide is the paper,
   * its settings are on the right while nothing is; in «Все слайды» it is selected, to be dragged.
   */
  show(id: NodeId, extend = false): void {
    const slides = slideIds(this.editor.doc, this.editor.pageId);
    const anchor = this.anchor ?? this.currentSlide();
    const from = anchor ? slides.indexOf(anchor) : -1;
    const to = slides.indexOf(id);
    if (extend && from >= 0 && to >= 0 && from !== to) {
      this.anchor = anchor;
      this.current = id;
      this.range = slides.slice(Math.min(from, to), Math.max(from, to) + 1);
      this.editor.setSelection(this.singleView ? [] : this.range);
      this.markCurrent();
      if (this.singleView) this.editor.fitStage();
      return;
    }
    const hadRange = this.range.length > 0;
    this.range = [];
    this.anchor = extend ? anchor : id;
    this.current = id;
    this.markCurrent();
    if (this.singleView) {
      if (hadRange || this.editor.selection.some((s) => this.slideOf(s) !== id)) this.editor.setSelection([]);
      this.editor.fitStage();
    } else {
      this.editor.setSelection([id]);
    }
  }

  setView(view: SlidesView): void {
    this.view = view;
    this.applyView();
  }

  private applyView(): void {
    const single = this.singleView;
    // «Слайд»: the slide is the paper and the view keeps to it; «Все слайды» (and a phone): the canvas is free.
    this.editor.slideStage = single ? { current: () => this.currentSlide(), flip: (step) => this.next(step) } : null;
    this.onStage?.(single);
    this.drawHead();
    const slides = slideIds(this.editor.doc, this.editor.pageId);
    const current = this.currentSlide();
    if (this.phone && current) {
      // The slide across the screen, the others a finger away.
      this.editor.zoomToBounds(this.editor.scene.bounds(current), 16, PHONE_VIEWPORT_INSET);
    } else if (!single && slides.length) {
      this.editor.zoomToBounds(gridBounds(slides.length, slideSize(this.editor.doc, this.editor.pageId)), 56);
    } else if (current) this.show(current);
  }

  /** The remembered view: the first (current) slide, or all of them. */
  viewState(): { mode: SlidesView; current: NodeId | null } {
    return { mode: this.view, current: this.currentSlide() };
  }

  restoreView(state?: ReturnType<SlidesPanel['viewState']>): void {
    if (state) this.current = state.current && this.editor.isSlide(state.current) && this.slideOf(state.current) === state.current
      && this.editor.doc.pageOf(state.current) === this.editor.pageId ? state.current : null;
    this.setView(state?.mode ?? this.view);
  }

  next(step: 1 | -1, extend = false): void {
    const slides = slideIds(this.editor.doc, this.editor.pageId);
    const at = slides.indexOf(this.currentSlide() ?? '');
    const to = slides[Math.max(0, Math.min(slides.length - 1, at + step))];
    if (to) this.show(to, extend);
  }

  async insertContents(): Promise<void> {
    const { editor } = this;
    const { doc } = editor;
    if (doc.readOnly || !slideIds(doc, editor.pageId).length) return;
    const id = await openSlideContents(editor, this.currentSlide());
    if (id && editor.doc === doc) this.show(id);
  }

  addSlide(layout: SlideLayout | { saved: NodeId }, after = this.currentSlide()): void {
    const editor = this.editor;
    if (editor.doc.readOnly) return;
    const doc = editor.doc;
    if (typeof layout !== 'string' && !savedSlideLayouts(doc).includes(layout.saved)) return;
    let made = '';
    editor.commit(tr('Новый слайд'), (tx) => {
      made = typeof layout === 'string'
        ? createSlide(doc, tx, editor.pageId, layout, after)
        : createSlideFromLayout(doc, tx, editor.pageId, layout.saved, after);
    });
    if (made) requestAnimationFrame(() => this.show(made));
  }

  duplicate(id: NodeId): void {
    const editor = this.editor;
    if (this.range.includes(id)) {
      const originals = slideIds(editor.doc, editor.pageId).filter((slide) => this.range.includes(slide));
      const last = originals.at(-1)!;
      let copies: NodeId[] = [];
      editor.commit(tr('Дублировать'), (tx) => {
        let previous = last;
        copies = editor.duplicateInPlace(tx, originals);
        for (const copy of copies) {
          tx.move(copy, editor.pageId, { after: previous });
          previous = copy;
        }
      }, () => this.singleView ? [] : copies);
      copies.forEach((copy, i) => this.copiedFrom.set(copy, originals[i]!));
      this.range = copies;
      this.current = this.anchor = copies[0] ?? null;
      this.markCurrent();
      if (this.singleView) editor.fitStage();
      return;
    }
    const [copy] = editor.duplicate([id]);
    if (copy) requestAnimationFrame(() => this.show(copy));
  }

  remove(id: NodeId): void {
    const editor = this.editor;
    if (editor.doc.readOnly) return;
    const slides = slideIds(editor.doc, editor.pageId);
    const removed = slides.filter((slide) => this.range.includes(id) ? this.range.includes(slide) : slide === id);
    if (!removed.length) return;
    const first = slides.indexOf(removed[0]!);
    const last = slides.indexOf(removed.at(-1)!);
    const next = slides[last + 1] ?? slides[first - 1] ?? null;
    editor.commit(removed.length > 1 ? tr('Удалить слайды') : tr('Удалить слайд'), (tx) => {
      for (const slide of removed) tx.delete(slide);
    });
    this.range = [];
    this.current = this.anchor = next;
    if (next) this.show(next);
    else this.markCurrent();
  }

  deleteFromList(event: KeyboardEvent): boolean {
    if (!this.list.contains(event.target as Node) || this.menu.isOpen) return false;
    const id = this.currentSlide();
    if (id && !event.repeat && !this.editor.doc.readOnly) this.remove(id);
    return true;
  }

  toggleSkip(id: NodeId): void {
    const info = slideInfo(this.editor.doc, id);
    this.editor.commit(info.skip ? tr('Показывать слайд') : tr('Пропускать слайд'), (tx) => tx.set(id, 'slide', { ...info, skip: !info.skip }));
  }

  private async saveLayout(id: NodeId): Promise<void> {
    const { editor } = this;
    const doc = editor.doc;
    const title = tr('Сохранить как раскладку…');
    const name = await askText({ title, label: tr('Название'), value: doc.get(id, 'name'), maxLength: 60, confirm: tr('Сохранить') });
    if (!name || editor.doc !== doc || doc.readOnly || !editor.isSlide(id)) return;
    editor.commit(title, (tx) => saveSlideLayout(doc, tx, id, name));
  }

  private async removeLayout(layouts: NodeId[]): Promise<void> {
    const { editor } = this;
    const doc = editor.doc;
    const select = h('select', { class: 'dialog-input' }, ...layouts.map((id) =>
      h('option', { value: id }, doc.get(id, 'name'))));
    const title = tr('Удалить раскладку…');
    const ok = await openDialog({
      title,
      body: [h('label', { class: 'dialog-field' }, h('span', {}, tr('Раскладка')), select)],
      confirm: tr('Удалить'),
      cancel: tr('Отмена'),
      focus: () => select,
    });
    if (!ok || editor.doc !== doc || doc.readOnly || !savedSlideLayouts(doc).includes(select.value)) return;
    editor.commit(title, (tx) => tx.delete(select.value));
  }

  private async openNotes(): Promise<void> {
    const { editor } = this;
    const { doc, pageId } = editor;
    if (doc.readOnly) return;
    this.beforeNotes?.();
    const title = tr('Все заметки докладчика');
    const searchLabel = tr('Поиск по заметкам и названиям слайдов');
    const search = h('input', { class: 'dialog-input', type: 'search', placeholder: searchLabel, 'aria-label': searchLabel });
    const empty = h('p', { role: 'status' }, tr('Слайды не найдены'));
    const rows = slideIds(doc, pageId).map((id, index) => {
      const initial = slideInfo(doc, id).notes;
      const name = `${index + 1}. ${doc.get(id, 'name')}`;
      const canvas = h('canvas', { 'aria-hidden': 'true' });
      const field = h('textarea', { class: 'dialog-input', rows: 4, 'aria-label': name });
      field.value = initial;
      const row = h('section', { class: 'sl-notes-row' }, h('div', {}, canvas, h('p', {}, name)), field);
      return { id, initial, name, canvas, field, row };
    });
    const list = h('div', { class: 'sl-notes-list' }, ...rows.map(({ row }) => row), empty);
    const repaint = () => {
      if (editor.doc !== doc) return;
      for (const { id, canvas, row } of rows) {
        if (!row.hidden && doc.store.isAlive(id)) this.paint(id, canvas, 144);
      }
    };
    const filter = () => {
      const query = search.value.trim().toLocaleLowerCase();
      for (const { name, field, row } of rows) {
        row.hidden = !name.toLocaleLowerCase().includes(query) && !field.value.toLocaleLowerCase().includes(query);
        field.disabled = row.hidden;
      }
      empty.hidden = rows.some(({ row }) => !row.hidden);
      repaint();
    };
    search.addEventListener('input', filter);
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') event.preventDefault();
    });
    this.repaintNotes = repaint;
    filter();
    try {
      await openDialog({
        title, body: [h('div', { class: 'sl-notes-dialog' }, search, list)],
        confirm: tr('Сохранить'), cancel: tr('Отмена'), focus: () => search,
        submit: async () => {
          if (editor.doc !== doc || doc.readOnly) return null;
          const current = new Set(slideIds(doc, pageId));
          const edited = rows.filter(({ id, initial, field }) => current.has(id) && field.value !== initial);
          if (!edited.length) return null;
          editor.commit(title, (tx) => {
            for (const { id, field } of edited) tx.set(id, 'slide', { ...slideInfo(doc, id), notes: field.value });
          });
          return null;
        },
      });
    } finally {
      if (this.repaintNotes === repaint) this.repaintNotes = null;
    }
  }

  private async compareSlides(first: NodeId): Promise<void> {
    const doc = this.editor.doc;
    const ids = slideIds(doc, this.editor.pageId);
    if (!ids.includes(first) || ids.length < 2) return;
    const label = (id: NodeId) => `${ids.indexOf(id) + 1}. ${doc.get(id, 'name')}`;
    const second = h('select', { class: 'dialog-input', 'aria-label': tr('Второй слайд') }, ...ids.filter((id) => id !== first).map((id) =>
      h('option', { value: id }, label(id))));
    const paired = this.range.length === 2 && this.range.includes(first) ? this.range.find((id) => id !== first) : undefined;
    second.value = paired ?? ids[ids.indexOf(first) + 1] ?? ids[ids.indexOf(first) - 1]!;
    const left = h('canvas', { role: 'img', 'aria-label': label(first) });
    const right = h('canvas', { role: 'img' });
    const paint = () => {
      if (this.editor.doc !== doc) return;
      this.paint(first, left, 640);
      this.paint(second.value, right, 640);
      right.setAttribute('aria-label', label(second.value));
    };
    second.addEventListener('change', paint);
    this.repaintComparison = paint;
    paint();
    try {
      await openDialog({
        title: tr('Сравнить слайды'),
        body: [h('div', { class: 'sl-compare' },
          h('section', {}, h('p', {}, label(first)), left),
          h('section', {}, second, right),
        )],
        confirm: tr('Закрыть'),
        cancel: null,
        role: 'dialog',
        focus: () => second,
      });
    } finally {
      if (this.repaintComparison === paint) this.repaintComparison = null;
    }
  }

  private slideMenu(id: NodeId) {
    const info = slideInfo(this.editor.doc, id);
    const ro = this.editor.doc.readOnly;
    return [
      { kind: 'action' as const, label: tr('Показ с этого слайда'), run: () => this.onPresent?.(id) },
      { kind: 'action' as const, label: tr('Сравнить слайды…'), disabled: slideIds(this.editor.doc, this.editor.pageId).length < 2, run: () => void this.compareSlides(id) },
      { kind: 'separator' as const },
      { kind: 'submenu' as const, label: tr('Новый слайд после'), disabled: ro, items: [
        ...slideLayouts().map((l) => ({ kind: 'action' as const, label: l.name, run: () => this.addSlide(l.id, id) })),
        ...savedSlideLayouts(this.editor.doc).map((saved) => ({ kind: 'action' as const, label: this.editor.doc.get(saved, 'name'), run: () => this.addSlide({ saved }, id) })),
      ] },
      { kind: 'action' as const, label: tr('Сохранить как раскладку…'), disabled: ro, run: () => void this.saveLayout(id) },
      { kind: 'action' as const, label: tr('Дублировать'), shortcut: '⌘D', disabled: ro, run: () => this.duplicate(id) },
      { kind: 'action' as const, label: info.skip ? tr('Показывать при показе') : tr('Пропускать при показе'), disabled: ro, run: () => this.toggleSkip(id) },
      { kind: 'separator' as const },
      { kind: 'action' as const, label: this.range.includes(id) ? tr('Удалить слайды') : tr('Удалить слайд'), shortcut: 'Delete', disabled: ro, run: () => this.remove(id) },
    ];
  }

  private onKey(e: KeyboardEvent): void {
    const id = this.currentSlide();
    if (!id) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') this.next(1, e.shiftKey);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') this.next(-1, e.shiftKey);
    else if (mod && e.code === 'KeyD' && !this.editor.doc.readOnly) this.duplicate(id);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  // ---------- popovers ----------

  private closePopover(): void {
    fadeAway(this.popover);
    this.popover?.remove();
    this.popover = null;
    this.popoverCleanup?.();
    this.popoverCleanup = null;
  }

  private popoverCleanup: (() => void) | null = null;

  private openPopover(anchor: HTMLElement, content: HTMLElement): void {
    if (this.popover) return this.closePopover();
    const pop = h('div', { class: 'sl-popover' }, content);
    document.body.append(pop);
    this.popover = pop;
    const position = () => {
      if (!anchor.getClientRects().length || getComputedStyle(anchor).visibility === 'hidden') {
        this.closePopover();
        return;
      }
      const r = anchor.getBoundingClientRect();
      pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left))}px`;
      pop.style.top = `${Math.max(8, Math.min(innerHeight - pop.offsetHeight - 8, r.bottom + 6))}px`;
    };
    const outside = (e: Event) => {
      if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) this.closePopover();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this.closePopover();
      anchor.focus({ preventScroll: true });
    };
    addEventListener('pointerdown', outside, true);
    addEventListener('keydown', onKey, true);
    addEventListener('resize', position);
    this.popoverCleanup = () => {
      removeEventListener('pointerdown', outside, true);
      removeEventListener('keydown', onKey, true);
      removeEventListener('resize', position);
    };
    position();
    if (this.popover === pop) pop.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  private openLayouts(anchor: HTMLElement): void {
    if (this.editor.doc.readOnly) return;
    const theme = currentTheme(this.editor.doc);
    const grid = h(
      'div',
      { class: 'sl-layouts', role: 'menu', 'aria-label': tr('Раскладка нового слайда') },
      ...slideLayouts().map((l) => {
        const b = h('button', { class: 'sl-layout', type: 'button', role: 'menuitem' }, layoutPicture(l.id, theme), h('span', {}, l.name));
        b.addEventListener('click', () => {
          this.closePopover();
          anchor.focus({ preventScroll: true });
          this.addSlide(l.id);
        });
        return b;
      }),
    );
    const doc = this.editor.doc;
    const layouts = savedSlideLayouts(doc);
    const saved = layouts.map((id) => {
      const canvas = h('canvas', { class: 'sl-layout-preview', 'aria-hidden': 'true' });
      this.paint(id, canvas);
      return h('button', {
        class: 'sl-layout', type: 'button', role: 'menuitem', onclick: () => {
          this.closePopover();
          anchor.focus({ preventScroll: true });
          this.addSlide({ saved: id });
        },
      }, canvas, h('span', {}, doc.get(id, 'name')));
    });
    const extra = layouts.length ? [
      h('div', { class: 'new-kind-title' }, tr('Свои раскладки')),
      h('div', { class: 'sl-layouts', role: 'menu', 'aria-label': tr('Свои раскладки') }, ...saved),
      h('button', { type: 'button', class: 'text-button wide', onclick: () => {
        this.closePopover();
        anchor.focus({ preventScroll: true });
        void import('./slides-from-table.ts').then(({ openSlidesFromTable }) =>
          openSlidesFromTable(this.editor, this.currentSlide(), (id) => this.show(id)));
      } }, tr('Создать слайды из таблицы…')),
      h('button', { type: 'button', class: 'text-button wide', onclick: () => {
        this.closePopover();
        anchor.focus({ preventScroll: true });
        void this.removeLayout(layouts);
      } }, tr('Удалить раскладку…')),
    ] : [];
    const contents = !doc.readOnly && slideIds(doc, this.editor.pageId).length ? h('button', {
      type: 'button', class: 'text-button wide sl-insert-contents', onclick: () => {
        this.closePopover();
        anchor.focus({ preventScroll: true });
        void this.insertContents();
      },
    }, icon('note', 14), tr('Вставить оглавление…')) : null;
    this.openPopover(anchor, h('div', {}, h('div', { class: 'new-kind-title' }, tr('Новый слайд')), grid, ...extra,
      contents ? h('div', { class: 'sl-additional-layouts' }, contents) : null));
  }

  private openFormats(anchor: HTMLElement): void {
    const now = slideSize(this.editor.doc, this.editor.pageId);
    const list = h(
      'div',
      { class: 'sl-formats', role: 'menu', 'aria-label': tr('Формат слайдов') },
      ...slideFormats().map((f) => {
        const on = f.size.w === now.w && f.size.h === now.h;
        const b = h('button', { class: `sl-format-item${on ? ' on' : ''}`, type: 'button', role: 'menuitemradio', 'aria-checked': String(on), disabled: this.editor.doc.readOnly }, h('span', { class: 'sl-format-pic' }, formatPicture(f.size, 28)), h('span', { class: 'sl-format-text' }, h('strong', {}, f.name), h('span', {}, `${f.hint} · ${f.size.w}×${f.size.h}`)));
        b.addEventListener('click', () => {
          this.closePopover();
          setSlideFormat(this.editor, f.size);
          this.all = true;
          this.schedule();
          requestAnimationFrame(() => this.restoreView());
        });
        return b;
      }),
    );
    this.openPopover(anchor, h('div', {}, h('div', { class: 'new-kind-title' }, tr('Формат: слайды подстроятся целиком')), list));
  }

  buildExport(body: HTMLElement): void {
    body.append(
      exportAction({
        label: tr('Экспортировать'),
        formats: [{ value: 'pdf', label: 'PDF' }, { value: 'pptx', label: 'PowerPoint (PPTX)' }],
        current: () => this.exportFormat,
        onFormatChange: (format) => { this.exportFormat = format; },
        run: (format) => this.onExport?.(format),
        error: (message) => this.editor.toast(message, 'error'),
      }),
    );
  }

  private openThemes(anchor: HTMLElement): void {
    const doc = this.editor.doc;
    const now = currentTheme(doc);
    const grid = h(
      'div',
      { class: 'sl-themes', role: 'menu', 'aria-label': tr('Тема презентации') },
      ...slideThemes(doc).map((t) => {
        const b = h('button', { class: `sl-theme-card${t.id === now.id ? ' on' : ''}`, type: 'button', role: 'menuitemradio', 'aria-checked': String(t.id === now.id), disabled: this.editor.doc.readOnly }, themePicture(t), h('span', {}, t.name));
        b.addEventListener('click', () => {
          this.closePopover();
          applySlideTheme(this.editor, t);
        });
        return b;
      }),
    );
    const themeAction = (label: string, glyph: string, editing: boolean) => h('button', {
      class: 'text-button wide',
      type: 'button',
      onclick: () => {
        this.closePopover();
        anchor.focus();
        void this.editTheme(now, editing);
      },
    }, icon(glyph, 14), h('span', {}, label));
    const actions = doc.readOnly ? [] : [
      themeAction(tr('Создать тему…'), 'plus', false),
      ...(doc.get(doc.rootId, 'customSlideThemes').some((theme) => theme.id === now.id)
        ? [themeAction(tr('Редактировать тему…'), 'pencil', true)] : []),
    ];
    this.openPopover(anchor, h('div', {}, h('div', { class: 'new-kind-title' }, tr('Тема: цвета и шрифты всех слайдов')), grid, ...actions));
  }

  private async editTheme(base: SlideTheme, editing: boolean): Promise<void> {
    const doc = this.editor.doc;
    const name = h('input', { class: 'dialog-input', type: 'text', value: editing ? base.name : '', maxLength: 60 });
    const label = (text: string, input: HTMLElement) => h('label', { class: 'dialog-field' }, h('span', {}, text), input);
    const colors = [
      ['bg', tr('Фон')], ['surface', tr('Поверхность')], ['text', tr('Текст')],
      ['muted', tr('Второстепенный текст')], ['accent', tr('Акцент')],
    ] as const;
    const swatches = colors.map(([role, title]) => {
      const input = h('input', { class: 'dialog-input slide-theme-color', type: 'color', value: base[role] });
      return { role, input, field: label(title, input) };
    });
    const heading = h('input', { class: 'dialog-input', type: 'text', value: base.heading, maxLength: 100 });
    const body = h('input', { class: 'dialog-input', type: 'text', value: base.body, maxLength: 100 });
    const weight = h('select', { class: 'dialog-input' }, ...Array.from({ length: 9 }, (_, i) => {
      const value = (i + 1) * 100;
      return h('option', { value: String(value), selected: value === base.headingWeight }, String(value));
    }));
    const ok = await openDialog({
      title: editing ? tr('Редактировать тему…') : tr('Создать тему…'),
      body: [
        label(tr('Название'), name),
        h('div', { class: 'grid-2' }, ...swatches.map(({ field }) => field)),
        h('div', { class: 'grid-2' }, label(tr('Шрифт заголовков'), heading), label(tr('Шрифт текста'), body)),
        label(tr('Начертание заголовков'), weight),
      ],
      confirm: tr('Сохранить и применить'),
      cancel: tr('Отмена'),
      focus: () => name,
      validate: () => !name.value.trim() ? tr('Введите название') : !heading.value.trim() || !body.value.trim() ? tr('Введите названия обоих шрифтов') : null,
    });
    if (!ok || this.editor.doc !== doc || doc.readOnly) return;
    const theme: SlideTheme = {
      ...base,
      id: editing ? base.id : `custom-${crypto.randomUUID()}`,
      name: name.value.trim(),
      heading: heading.value.trim(),
      body: body.value.trim(),
      headingWeight: Number(weight.value),
    };
    for (const { role, input } of swatches) theme[role] = input.value;
    applySlideTheme(this.editor, theme, { saveCustom: true });
  }
}

/** A theme as a small slide: its background, a heading line in its font, the accent. */
function themePicture(t: SlideTheme): HTMLElement {
  return h(
    'span',
    { class: 'sl-theme-pic', style: { background: t.bg, color: t.text } },
    h('span', { class: 'sl-theme-aa', style: { fontFamily: `"${t.heading}", system-ui`, fontWeight: String(t.headingWeight) } }, 'Аа'),
    h('span', { class: 'sl-theme-bar', style: { background: t.accent } }),
    h('span', { class: 'sl-theme-line', style: { background: t.muted } }),
  );
}

/** A layout as a sketch in the theme's colours (16 : 9). */
function layoutPicture(layout: SlideLayout, t: SlideTheme): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 96 54');
  svg.setAttribute('aria-hidden', 'true');
  const r = (x: number, y: number, w: number, hh: number, fill: string, rx = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="${rx}" fill="${fill}"/>`;
  const body = {
    title: r(8, 20, 1.5, 12, t.accent, 0.5) + r(12, 20, 52, 6, t.text) + r(12, 29, 34, 3, t.muted),
    section: r(8, 20, 16, 2, t.accent) + r(8, 25, 56, 7, t.text),
    titleText: r(8, 8, 46, 5, t.text) + r(8, 18, 60, 2.5, t.muted) + r(8, 23, 54, 2.5, t.muted) + r(8, 28, 40, 2.5, t.muted),
    twoColumns: r(8, 8, 36, 5, t.text) + r(8, 18, 20, 3, t.accent) + r(8, 24, 36, 2, t.muted) + r(8, 28, 30, 2, t.muted) + r(52, 18, 20, 3, t.accent) + r(52, 24, 36, 2, t.muted) + r(52, 28, 30, 2, t.muted),
    imageText: r(0, 0, 48, 54, t.surface, 0) + r(54, 18, 32, 5, t.text) + r(54, 27, 34, 2, t.muted) + r(54, 31, 28, 2, t.muted),
    threeCards: r(8, 6, 40, 5, t.text) + [0, 1, 2].map((i) => r(8 + i * 27.3, 16, 25, 32, t.surface, 2) + r(11 + i * 27.3, 20, 8, 4, t.accent)).join(''),
    quote: r(8, 8, 6, 8, t.accent) + r(12, 20, 64, 4, t.text) + r(12, 26, 50, 4, t.text) + r(12, 36, 30, 2, t.muted),
    bigNumber: r(8, 12, 36, 16, t.accent, 2) + r(8, 33, 50, 3, t.text) + r(8, 39, 30, 2, t.muted),
    blank: '',
  }[layout];
  svg.innerHTML = `<rect width="96" height="54" rx="3" fill="${t.bg}" stroke="rgba(0,0,0,.12)"/>${body}`;
  return svg;
}

/** A format as a small rectangle of its proportions. */
function formatPicture(size: { w: number; h: number }, box: number): HTMLElement {
  const k = box / Math.max(size.w, size.h);
  return h('span', { class: 'sl-format-rect', style: { width: `${Math.max(4, Math.round(size.w * k))}px`, height: `${Math.max(4, Math.round(size.h * k))}px` } });
}
