import { tr, type NodeId } from '#core';
import type { DiagramView } from '../diagram/view.ts';
import type { Editor } from '../editor.ts';
import { screens } from '../prototype/model.ts';
import { slideIds } from '../slides.ts';
import { h, icon } from './dom.ts';
import type { SlidesPanel } from './slides-panel.ts';
import { PHONE_VIEWPORT_INSET } from './touch.ts';

export class PhoneViewport {
  readonly el: HTMLElement;
  private readonly editor: Editor;
  private readonly diagram: DiagramView | null;
  private readonly slides: SlidesPanel | null;
  private readonly zoom: HTMLElement;
  private readonly picker: HTMLSelectElement | null;

  constructor(
    editor: Editor,
    diagram: DiagramView | null,
    slides: SlidesPanel | null,
    board: boolean,
  ) {
    this.editor = editor;
    this.diagram = diagram;
    this.slides = slides;
    this.el = h('div', { class: 'phone-viewport', role: 'group', 'aria-label': tr('Управление просмотром'), hidden: true });
    const button = (label: string, glyph: string, run: () => void) =>
      h('button', { class: 'icon-button', type: 'button', 'aria-label': label, title: label, onclick: run }, icon(glyph, 18));
    this.zoom = h('span', { class: 'phone-viewport-zoom' });
    this.el.append(
      button(tr('Отдалить'), 'minus', () => this.step(-1)), this.zoom,
      button(tr('Приблизить'), 'plus', () => this.step(1)),
      button(tr('Общий вид'), 'fit', () => diagram ? diagram.fit() : editor.zoomToFit(PHONE_VIEWPORT_INSET)),
    );
    this.picker = board || diagram ? null : h('select', { class: 'phone-view-picker', 'aria-label': tr(slides ? 'Слайды' : 'Экраны') });
    if (this.picker) {
      const picker = this.picker;
      picker.addEventListener('change', () => {
        const id = picker.value;
        picker.value = '';
        if (!id || !editor.doc.store.isAlive(id)) return;
        const page = editor.doc.pageOf(id);
        if (page && page !== editor.pageId) editor.setPage(page);
        if (slides) slides.show(id);
        else editor.setSelection([]);
        editor.zoomToBounds(editor.scene.bounds(id), 16, PHONE_VIEWPORT_INSET);
      });
      this.el.append(picker);
    }
    editor.events.on('viewport', () => this.syncZoom());
    editor.events.on('document', () => this.refreshTargets());
    editor.events.on('page', () => this.refreshTargets());
    editor.events.on('change', ({ changes }) => {
      if (!this.picker || this.el.hidden) return;
      if (changes.structural || [...changes.updated.values()].some((keys) => keys.has('name') || keys.has('visible'))) this.refreshTargets();
    });
  }

  show(visible: boolean): void {
    this.el.hidden = !visible;
    this.refreshTargets();
    this.syncZoom();
  }

  syncZoom(): void {
    if (this.el.hidden) return;
    const percent = Math.round((this.diagram?.zoomLevel ?? this.editor.viewport.zoom) * 100);
    this.zoom.textContent = `${percent}%`;
  }

  private step(direction: 1 | -1): void {
    if (this.diagram) this.diagram.zoomStep(direction);
    else this.editor.zoomStep(direction);
  }

  private refreshTargets(): void {
    if (!this.picker || this.el.hidden) return;
    const doc = this.editor.doc;
    const visible = (id: NodeId): boolean => {
      for (let node: NodeId | null = id; node; node = doc.parent(node)) {
        if (!doc.get(node, 'visible')) return false;
      }
      return true;
    };
    const labels = (ids: NodeId[]) => ids.filter(visible).map((id) =>
      h('option', { value: id }, doc.get(id, 'name')));
    const groups = this.slides ? labels(slideIds(doc, this.editor.pageId)) : doc.pages().flatMap((page) => {
      const options = labels(screens(doc, page));
      return options.length ? [h('optgroup', { label: doc.get(page, 'name') }, ...options)] : [];
    });
    this.picker.hidden = groups.length === 0;
    this.picker.replaceChildren(h('option', { value: '', disabled: true, selected: true }, tr(this.slides ? 'Слайды' : 'Экраны')), ...groups);
  }
}
