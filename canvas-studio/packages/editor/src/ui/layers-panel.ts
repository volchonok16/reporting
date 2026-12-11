// Left panel: pages and the layer tree (spec 9.1).
// Top of the list = top-most layer, as in every design tool.

import { tr } from '#core';
import type { MenuItem } from './context-menu.ts';
import { base64ToBytes, type NodeId } from '#core';
import type { Editor } from '../editor.ts';
import { SHAPE_KINDS } from '../board.ts';
import { IS_MAC } from '../keyboard.ts';
import { clear, h, icon, typeIcon } from './dom.ts';
import { switchLayout } from '../keyboard.ts';

type DropZone = 'before' | 'after' | 'inside';

const BOOLEAN_ICONS = { UNION: 'union', SUBTRACT: 'subtract', INTERSECT: 'intersect', EXCLUDE: 'exclude' } as const;

export type LeftTab = 'layers' | 'assets' | 'comments' | 'slides';
export type TabContent = { el: HTMLElement; setVisible(visible: boolean): void };

export class LayersPanel {
  readonly el: HTMLElement;
  private readonly editor: Editor;
  private readonly pagesEl: HTMLElement;
  private readonly treeEl: HTMLElement;
  private readonly namePreview: HTMLElement;
  private namePreviewFrame = 0;
  private readonly collapsed = new Set<NodeId>();
  private rows = new Map<NodeId, HTMLElement>();
  private windowRange: { start: number; end: number } | null = null;
  private readonly beforeRows = h('div', { class: 'tree-spacer', 'aria-hidden': 'true' });
  private readonly afterRows = h('div', { class: 'tree-spacer', 'aria-hidden': 'true' });
  /**
   * The tree as a flat list (collapsed branches left out). Only the rows in
   * view (and a margin) are in the DOM: a file with tens of thousands of
   * layers made tens of thousands of rows the browser laid out for minutes.
   */
  private flat: { id: NodeId; depth: number }[] = [];
  private tree = false;
  private searchIds: Set<NodeId> | null = null;
  private readonly searchText = new Map<NodeId, string>();
  private keyboardLayer: NodeId | null = null;
  private scroller: HTMLElement | null = null;
  private windowFrame = 0;
  /** Picture thumbnails by image hash (images never change under a hash). */
  private readonly thumbUrls = new Map<string, string>();
  private frame = 0;
  private renaming: NodeId | null = null;
  /** Opens the context menu for layer rows; set by the app. */
  onMenu: ((clientX: number, clientY: number) => void) | null = null;
  /** Right click on a page: the app opens its menu with these items. */
  onPageMenu: ((clientX: number, clientY: number, items: MenuItem[]) => void) | null = null;
  /** The last click on a page: a second one on the same page soon after renames it (the list is redrawn in between). */
  private pageClick: { page: NodeId; at: number } | null = null;
  private draggingPage: NodeId | null = null;
  /** A page to rename on the next drawing of the list (the list is redrawn a frame after a page switch). */
  private renamingPage: NodeId | null = null;
  private dragging: NodeId[] | null = null;
  private dragSource: HTMLElement | null = null;
  private dragScrollFrame = 0;
  private dragScrollSpeed = 0;
  private lastClicked: NodeId | null = null;
  /** Search and type filter of the layers list. */
  private readonly search: HTMLInputElement;
  private readonly filter: HTMLSelectElement;
  /** Collapses or expands the whole tree (whichever is the more useful now). */
  private readonly foldAll: HTMLButtonElement;
  private readonly hiddenSelection: HTMLElement;
  private readonly hiddenSelectionStatus: HTMLElement;
  private readonly returnToResults: HTMLButtonElement;
  private previousResults: { query: string; filter: string; scrollTop: number } | null = null;
  /** Switches the left panel between layers and assets. */
  showTab: (tab: LeftTab) => void = () => undefined;
  activeTab: LeftTab = 'layers';
  onTabChange: () => void = () => {};

  constructor(editor: Editor, assets?: TabContent, comments?: TabContent, slides?: TabContent) {
    this.editor = editor;
    this.pagesEl = h('div', { class: 'pages', role: 'listbox', 'aria-label': tr('Страницы') });
    this.treeEl = h('div', { class: 'layer-tree', role: 'tree', tabindex: 0, 'aria-label': tr('Слои'), 'aria-multiselectable': 'true' });
    this.namePreview = h('div', { class: 'layer-name-preview', popover: 'manual', 'aria-hidden': 'true' });
    this.treeEl.addEventListener('focus', () => {
      this.keyboardLayer = editor.selection.find((id) => this.rows.has(id)) ?? this.keyboardLayer;
      this.syncTreeFocus();
    });
    this.treeEl.addEventListener('keydown', (e) => this.onTreeKey(e));
    this.treeEl.addEventListener('blur', () => this.namePreview.hidePopover());
    const addPage = h('button', { class: 'icon-button', type: 'button', title: tr('Добавить страницу'), onclick: () => editor.addPage() }, icon('plus'));
    // Tabs: layers of the page / assets of the file.
    const layersTab = h('button', { class: 'panel-tab active', type: 'button', role: 'tab', 'aria-selected': 'true' }, tr('Слои'));
    // A presentation: its slides first (FEAT-157).
    const slidesTab = h('button', { class: 'panel-tab', type: 'button', role: 'tab', 'aria-selected': 'false' }, tr('Слайды'));
    const assetsTab = h('button', { class: 'panel-tab', type: 'button', role: 'tab', 'aria-selected': 'false', title: tr('Компоненты файла: повторяющиеся элементы — кнопки, карточки') }, tr('Компоненты'));
    // Three words do not fit the panel: comments are an icon at the right end of the tabs.
    const commentsTab = h('button', { class: 'panel-tab panel-tab-icon', type: 'button', role: 'tab', 'aria-selected': 'false', title: tr('Комментарии'), 'aria-label': tr('Комментарии') }, icon('comment'));
    // Search by name or text, filter by kind.
    this.search = h('input', { class: 'layers-search', type: 'search', placeholder: tr('Найти слой'), spellcheck: false, 'aria-label': tr('Поиск слоёв') });
    this.filter = h(
      'select',
      { class: 'layers-filter', 'aria-label': tr('Тип слоёв'), title: tr('Тип слоёв') },
      ...FILTERS.map((f) => h('option', { value: f.value }, f.label)),
    );
    const filterChanged = () => {
      this.previousResults = null;
      if (this.scroller) this.scroller.scrollTop = 0;
      this.render();
    };
    this.search.addEventListener('input', filterChanged);
    this.filter.addEventListener('change', filterChanged);
    this.search.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        this.search.value = '';
        this.filter.value = '';
        filterChanged();
        this.search.blur();
      }
      if (e.key === 'Enter') {
        // Enter selects every match.
        const ids = [...(this.searchIds ?? this.rows.keys())];
        if (ids.length > 0) editor.setSelection(ids);
      }
    });
    this.foldAll = h('button', { class: 'icon-button layers-fold', type: 'button', onclick: () => (this.anyOpen() ? this.collapseAll() : this.expandAll()) });
    const searchBar = h('div', { class: 'layers-search-bar' }, icon('search', 14), this.search, h('div', { class: 'select-wrap' }, this.filter), this.foldAll);
    this.hiddenSelectionStatus = h('span', { role: 'status' });
    this.hiddenSelection = h('div', { class: 'layers-hidden-selection', hidden: true },
      this.hiddenSelectionStatus,
      h('button', { class: 'text-button', type: 'button', onclick: () => this.revealSelection() }, tr('Показать выделение')),
    );
    this.returnToResults = h('button', { class: 'text-button layers-return-results', type: 'button', hidden: true, onclick: () => {
      const previous = this.previousResults;
      if (!previous) return;
      this.previousResults = null;
      this.search.value = previous.query;
      this.filter.value = previous.filter;
      this.render();
      if (this.scroller) this.scroller.scrollTop = previous.scrollTop;
      this.treeEl.focus({ preventScroll: true });
    } }, tr('Вернуться к результатам'));
    const body = h('div', { class: 'tab-body' }, this.hiddenSelection, this.treeEl);
    // UI-008: the pages fold to one line with the current page, as in Figma; remembered, folded at first.
    let folded = true;
    try {
      folded = localStorage.getItem('cs.pagesFolded') !== '0';
    } catch {
      // folded
    }
    this.pagesTitle = h('span', { class: 'pages-title' });
    const fold = h(
      'button',
      { class: 'pages-fold', type: 'button', 'aria-expanded': String(!folded), title: tr('Показать или скрыть список страниц') },
      icon('chevronRight', 12),
      this.pagesTitle,
    );
    const pagesSection = h('section', { class: `panel-section pages-section${folded ? ' folded' : ''}` }, h('header', { class: 'section-header' }, h('h3', {}, fold), addPage), this.pagesEl);
    fold.addEventListener('click', () => {
      folded = pagesSection.classList.toggle('folded');
      fold.setAttribute('aria-expanded', String(!folded));
      this.pagesFolded = folded;
      this.render();
      try {
        localStorage.setItem('cs.pagesFolded', folded ? '1' : '0');
      } catch {
        // not remembered
      }
    });
    this.pagesFolded = folded;
    const show = (wanted: LeftTab) => {
      const tab: LeftTab = (wanted === 'assets' && !assets) || (wanted === 'comments' && !comments) || (wanted === 'slides' && !slides) ? 'layers' : wanted;
      this.activeTab = tab;
      for (const [id, button] of [['slides', slidesTab], ['layers', layersTab], ['assets', assetsTab], ['comments', commentsTab]] as const) {
        button.classList.toggle('active', tab === id);
        button.setAttribute('aria-selected', String(tab === id));
      }
      pagesSection.hidden = tab === 'assets' || tab === 'slides';
      clear(body);
      if (tab === 'slides') body.append(slides!.el);
      else if (tab === 'assets') body.append(assets!.el);
      else if (tab === 'comments') body.append(comments!.el);
      else body.append(this.hiddenSelection, this.treeEl);
      searchBar.hidden = tab !== 'layers';
      this.returnToResults.hidden = tab !== 'layers' || !this.previousResults;
      assets?.setVisible(tab === 'assets');
      comments?.setVisible(tab === 'comments');
      slides?.setVisible(tab === 'slides');
      this.onTabChange();
    };
    layersTab.addEventListener('click', () => show('layers'));
    assetsTab.addEventListener('click', () => show('assets'));
    commentsTab.addEventListener('click', () => show('comments'));
    slidesTab.addEventListener('click', () => show('slides'));
    this.el = h(
      'aside',
      { class: 'panel layers-panel', 'aria-label': tr('Страницы, слои и ресурсы') },
      h('div', { class: 'panel-tabs', role: 'tablist' }, slides ? slidesTab : null, layersTab, assets ? assetsTab : null, comments ? commentsTab : null),
      pagesSection,
      this.returnToResults,
      searchBar,
      (this.scroller = h('section', { class: 'panel-section grow layers-scroll' }, body)),
    );
    if (slides) show('slides');
    this.showTab = show;
    editor.events.on('change', ({ changes }) => {
      let relevant = changes.structural;
      if (relevant) this.searchText.clear();
      const searching = Boolean(this.search.value.trim());
      for (const [id, keys] of changes.updated) {
        if (keys.has('name') || keys.has('characters')) this.searchText.delete(id);
        if (keys.has('name') || keys.has('visible') || keys.has('locked') || keys.has('layoutMode') ||
          (searching && keys.has('characters')) ||
          (this.filter.value === 'IMAGE' && keys.has('fills')) ||
          (this.filter.value === 'READY' && keys.has('devStatus'))) relevant = true;
      }
      if (relevant) this.schedule();
    });
    editor.events.on('selection', (sel) => {
      // A layer picked on the canvas is the anchor of the next Shift+click range.
      if (sel.length === 1) this.lastClicked = sel[0]!;
      this.syncSelection(true);
    });
    editor.events.on('page', () => {
      this.previousResults = null;
      this.searchText.clear();
      this.schedule();
    });
    editor.events.on('focus', () => this.schedule());
    editor.events.on('document', () => {
      this.searchText.clear();
      this.schedule();
    });
    editor.events.on('overlay', () => this.syncHover());
    this.el.append(this.namePreview);
    this.scroller?.addEventListener('dragover', (e) => {
      if (!this.dragging || !this.scroller) return;
      const { top, bottom } = this.scroller.getBoundingClientRect();
      const edge = 36;
      this.dragScrollSpeed = Math.round((Math.max(0, e.clientY - bottom + edge) - Math.max(0, top + edge - e.clientY)) / 3);
      if (this.dragScrollSpeed && !this.dragScrollFrame) this.dragScrollFrame = requestAnimationFrame(this.scrollDuringDrag);
    });
    this.scroller?.addEventListener('dragleave', (e) => {
      const bounds = this.scroller?.getBoundingClientRect();
      if (!bounds || e.clientX <= bounds.left || e.clientX >= bounds.right || e.clientY <= bounds.top || e.clientY >= bounds.bottom) this.dragScrollSpeed = 0;
    });
    this.scroller?.addEventListener('scroll', () => {
      this.scheduleNamePreview();
      if ((!this.tree && !this.searchIds) || this.windowFrame) return;
      this.windowFrame = requestAnimationFrame(() => {
        this.windowFrame = 0;
        this.renderWindow();
      });
    });
    this.render();
  }

  /** Starts renaming the first selected layer (Mod+R). */
  rename(): void {
    const id = this.editor.selection[0];
    if (!id) return;
    this.renaming = id;
    this.render();
  }

  private schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  private pagesTitle!: HTMLElement;
  private pagesFolded = true;
  /** The layer just opened or closed by its arrow: the arrow turns, the opened layers fade in — this render only (UI-011). */
  private turned: { id: NodeId; open: boolean } | null = null;

  private render(): void {
    const editor = this.editor;
    const doc = editor.doc;
    const scrollTop = this.tree || this.searchIds ? this.scroller?.scrollTop : undefined;
    // Folded: the header names the current page; open: it is the list's title.
    this.pagesTitle.textContent = this.pagesFolded ? doc.get(editor.pageId, 'name') : tr('Страницы');
    clear(this.pagesEl);
    for (const page of doc.pages()) {
      const active = page === editor.pageId;
      const item = h(
        'div',
        { class: `page-item${active ? ' active' : ''}`, role: 'option', 'aria-selected': String(active), tabindex: 0, draggable: !doc.readOnly },
        icon('page', 14),
        h('span', { class: 'label' }, doc.get(page, 'name')),
      );
      item.addEventListener('click', () => {
        const now = performance.now();
        const again = this.pageClick?.page === page && now - this.pageClick.at < 450;
        this.pageClick = again ? null : { page, at: now };
        editor.setPage(page);
        if (again && !doc.readOnly) this.renamePageAt(page);
      });
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') editor.setPage(page);
        if (e.key === 'F2') this.renamePageAt(page);
      });
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        editor.setPage(page);
        const ro = doc.readOnly;
        this.onPageMenu?.(e.clientX, e.clientY, [
          { kind: 'action', label: tr('Переименовать'), disabled: ro, run: () => this.renamePageAt(page) },
          { kind: 'action', label: tr('Дублировать страницу'), disabled: ro, run: () => editor.duplicatePage(page) },
          { kind: 'separator' },
          { kind: 'action', label: tr('Удалить страницу'), disabled: ro || doc.pages().length <= 1, run: () => editor.deletePage(page) },
        ]);
      });
      // Order of pages: drag one above or below another.
      item.addEventListener('dragstart', (e) => {
        this.draggingPage = page;
        e.dataTransfer?.setData('text/plain', doc.get(page, 'name'));
      });
      item.addEventListener('dragend', () => {
        this.draggingPage = null;
        for (const el of this.pagesEl.children) el.classList.remove('drop-before', 'drop-after');
      });
      item.addEventListener('dragover', (e) => {
        if (!this.draggingPage || this.draggingPage === page) return;
        e.preventDefault();
        const r = item.getBoundingClientRect();
        const before = e.clientY < r.top + r.height / 2;
        item.classList.toggle('drop-before', before);
        item.classList.toggle('drop-after', !before);
      });
      item.addEventListener('dragleave', () => item.classList.remove('drop-before', 'drop-after'));
      item.addEventListener('drop', (e) => {
        const moving = this.draggingPage;
        if (!moving || moving === page) return;
        e.preventDefault();
        const r = item.getBoundingClientRect();
        const others = doc.pages().filter((p) => p !== moving);
        const at = others.indexOf(page) + (e.clientY < r.top + r.height / 2 ? 0 : 1);
        this.draggingPage = null;
        editor.movePage(moving, at);
      });
      this.pagesEl.append(item);
      if (this.renamingPage === page) {
        this.renamingPage = null;
        this.startRename(item.querySelector('.label') as HTMLElement, page);
      }
    }

    this.treeEl.removeAttribute('aria-activedescendant');
    for (const row of [...this.treeEl.children]) {
      if (row === this.dragSource) this.removeWindowRow(this.dragSource);
      else row.remove();
    }
    this.rows.clear();
    this.windowRange = null;
    this.searchIds = null;
    const query = this.search.value.trim().toLowerCase();
    const kind = this.filter.value;
    this.returnToResults.hidden = !this.previousResults || Boolean(query || kind) || !this.treeEl.isConnected;
    this.hiddenSelection.hidden = true;
    this.syncFoldButton(Boolean(query || kind));
    if (query || kind) {
      this.tree = false;
      this.renderMatches(query, kind, scrollTop);
      return;
    }
    // Focus view: the focused frame alone (step 7).
    const focus = editor.focusFrame && doc.store.isAlive(editor.focusFrame) ? editor.focusFrame : null;
    const children = focus ? [focus] : [...doc.children(editor.pageId)].reverse();
    if (children.length === 0) {
      this.tree = false;
      this.treeEl.append(h('p', { class: 'hint' }, tr('На странице пока пусто. Нарисуйте фрейм (F) или прямоугольник (R).')));
      return;
    }
    // Top-most first, as on the canvas.
    this.flat = [];
    const visit = (id: NodeId, depth: number) => {
      this.flat.push({ id, depth });
      // A repeat group shows its own layers; the copies it makes are not edited by hand.
      if (!this.collapsed.has(id)) for (const child of [...doc.children(id)].reverse()) if (!doc.get(child, 'repeatCopy')) visit(child, depth + 1);
    };
    for (const id of children) visit(id, 0);
    this.tree = true;
    this.renderWindow(scrollTop);
  }

  /** Where the tree starts inside the scrolling section. */
  private treeTop(): number {
    const scroller = this.scroller!;
    const start = this.beforeRows.parentElement === this.treeEl ? this.beforeRows : this.treeEl;
    return start.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  }

  /** The rows in view (and a margin around), with spacers for the rest. */
  private renderWindow(scrollTop?: number): void {
    if (!this.tree && !this.searchIds) return;
    const scroller = this.scroller!;
    const total = this.flat.length;
    if (this.windowRange === null) {
      // Give the scroll container its full height before restoring its position.
      this.beforeRows.style.height = '0px';
      this.afterRows.style.height = `${total * ROW}px`;
      this.treeEl.append(this.beforeRows, this.afterRows);
      if (scrollTop !== undefined) scroller.scrollTop = scrollTop;
    }
    const top = this.treeTop();
    const view = Math.max(scroller.clientHeight, 600);
    const first = Math.floor((scroller.scrollTop - top) / ROW);
    const start = Math.min(total, Math.max(0, first - MARGIN));
    const end = Math.min(total, Math.max(start, first) + Math.ceil(view / ROW) + MARGIN);
    if (this.windowRange?.start === start && this.windowRange.end === end) return;
    this.windowRange = { start, end };
    this.beforeRows.style.height = `${start * ROW}px`;
    this.afterRows.style.height = `${(total - end) * ROW}px`;
    const visible = this.flat.slice(start, end);
    const ids = new Set(visible.map(({ id }) => id));
    for (const [id, row] of this.rows) if (!ids.has(id)) this.removeWindowRow(row);
    const nextRows = new Map<NodeId, HTMLElement>();
    for (const { id, depth } of visible) {
      nextRows.set(id, this.rows.get(id) ?? (this.searchIds ? this.renderMatch(id) : this.renderNode(id, depth)));
    }
    let anchor: HTMLElement = this.afterRows;
    for (const row of [...nextRows.values()].reverse()) {
      if (row.parentElement !== this.treeEl) this.treeEl.insertBefore(row, anchor);
      anchor = row;
    }
    this.rows = nextRows;
    this.syncSelection(false);
    this.syncHover();
  }

  private removeWindowRow(row: HTMLElement): void {
    if (row !== this.dragSource) {
      row.remove();
      return;
    }
    // Native drag ends if the source leaves the DOM.
    row.classList.add('layer-drag-source');
    row.setAttribute('aria-hidden', 'true');
    row.removeAttribute('id');
  }

  /** Search results: a flat list of matching layers with their path (FR-LAY search). */
  private renderMatches(query: string, kind: string, scrollTop?: number): void {
    const editor = this.editor;
    const doc = editor.doc;
    const alt = switchLayout(query);
    const filter = FILTERS.find((f) => f.value === kind);
    const matches: NodeId[] = [];
    doc.store.walk(editor.pageId, (id) => {
      if (filter && filter.value && !filter.types.includes(doc.type(id)) && !(filter.value === 'IMAGE' && doc.get(id, 'fills').some((p) => p.type === 'IMAGE'))) return;
      // Status filter (FR-CNV-071).
      if (filter?.value === 'READY' && doc.get(id, 'devStatus') !== 'READY_FOR_DEV') return;
      if (query) {
        let text = this.searchText.get(id);
        if (text === undefined) {
          text = `${doc.get(id, 'name')} ${doc.type(id) === 'TEXT' ? doc.get(id, 'characters') : ''}`.toLowerCase();
          this.searchText.set(id, text);
        }
        if (!text.includes(query) && !text.includes(alt)) return;
      }
      matches.push(id);
    });
    // Images are paints, not a layer type: check them separately.
    const shown = filter?.value === 'IMAGE' ? matches.filter((id) => doc.get(id, 'fills').some((p) => p.type === 'IMAGE')) : matches;
    this.treeEl.append(h('div', { class: 'layers-found' }, shown.length > 0 ? tr('Найдено: {0}. Enter — выделить все', shown.length) : tr('Ничего не найдено')));
    this.flat = shown.slice(0, 500).map((id) => ({ id, depth: 0 }));
    this.searchIds = new Set(this.flat.map(({ id }) => id));
    this.renderWindow(scrollTop);
    if (shown.length > 500) this.treeEl.append(h('p', { class: 'hint small' }, tr('…и ещё {0}. Уточните поиск.', shown.length - 500)));
  }

  private renderMatch(id: NodeId): HTMLElement {
    const { editor } = this;
    const { doc } = editor;
    const parents = doc.store
      .ancestors(id)
      .filter((a) => a !== editor.pageId && doc.type(a) !== 'PAGE' && doc.type(a) !== 'DOCUMENT')
      .reverse()
      .map((a) => doc.get(a, 'name'));
    const name = doc.get(id, 'name');
    const path = [...parents, name].join(' → ');
    const row = h(
      'div',
      { class: 'layer-row found', role: 'treeitem', dataset: { id, abbreviatedPath: String(parents.length > 2) }, title: path, 'aria-label': path },
      this.iconForLayer(id),
      h('span', { class: 'label' }, h('span', { class: 'layer-result-name' }, name), parents.length ? h('span', { class: 'layer-path' }, parents.slice(-2).join(' → ')) : null),
    );
    this.bindSelect(row, id);
    row.addEventListener('dblclick', () => editor.zoomToSelection());
    row.addEventListener('mouseenter', () => editor.setHover(id));
    row.addEventListener('mouseleave', () => editor.setHover(null));
    this.renameRenderedLayer(id, row.querySelector<HTMLElement>('.label')!);
    return row;
  }

  revealSelection(): void {
    if (!this.editor.selection.length) return;
    this.showTab('layers');
    if (this.search.value || this.filter.value) {
      this.previousResults = { query: this.search.value, filter: this.filter.value, scrollTop: this.scroller?.scrollTop ?? 0 };
      this.search.value = '';
      this.filter.value = '';
      this.render();
    }
    this.syncSelection(true);
    this.treeEl.focus({ preventScroll: true });
  }

  /** Collapses every layer of the page to its top level (Alt+L, as in Figma). */
  collapseAll(): void {
    this.showTab('layers');
    for (const id of this.editor.doc.children(this.editor.pageId)) this.setSubtree(id, false);
    this.render();
  }

  /** Expands every layer of the page (Shift+Alt+L). */
  expandAll(): void {
    this.showTab('layers');
    this.collapsed.clear();
    this.render();
    this.syncSelection(true);
  }

  /** Whether any top-level layer is expanded: then the button collapses, otherwise it expands. */
  private anyOpen(): boolean {
    const doc = this.editor.doc;
    const roots = this.editor.focusFrame ? [this.editor.focusFrame] : doc.children(this.editor.pageId);
    return roots.some((id) => this.hasBranches(id) && !this.collapsed.has(id));
  }

  private hasBranches(id: NodeId): boolean {
    const doc = this.editor.doc;
    return doc.children(id).some((child) => !doc.get(child, 'repeatCopy'));
  }

  private syncFoldButton(filtered: boolean): void {
    const roots = this.editor.focusFrame ? [this.editor.focusFrame] : this.editor.doc.children(this.editor.pageId);
    this.foldAll.disabled = filtered || !roots.some((id) => this.hasBranches(id));
    const open = this.anyOpen();
    const title = open ? tr('Свернуть все ветки дерева слоёв') : tr('Развернуть все ветки дерева слоёв');
    this.foldAll.title = `${title} (${open ? (IS_MAC ? '⌥L' : 'Alt+L') : IS_MAC ? '⇧⌥L' : 'Shift+Alt+L'})`;
    this.foldAll.setAttribute('aria-label', title);
    clear(this.foldAll);
    this.foldAll.append(icon(open ? 'collapseAll' : 'expandAll', 16));
  }

  /** Puts the cursor in the layer search (palette: "Найти слой"). */
  focusSearch(): void {
    this.showTab('layers');
    this.search.focus();
    this.search.select();
  }

  private renderNode(id: NodeId, depth: number): HTMLElement {
    const editor = this.editor;
    const doc = editor.doc;
    const type = doc.type(id);
    const kids = doc.children(id);
    const hasKids = kids.length > 0;
    const open = hasKids && !this.collapsed.has(id);
    const visible = doc.get(id, 'visible');
    const locked = doc.get(id, 'locked');

    const toggle = h(
      'button',
      {
        class: `tree-toggle${this.turned?.id === id ? (this.turned.open ? ' turn-open' : ' turn-close') : ''}`,
        type: 'button',
        tabindex: -1,
        'aria-label': open ? tr('Свернуть') : tr('Развернуть'),
        style: { visibility: hasKids ? 'inherit' : 'hidden' },
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          if (e.altKey) this.setSubtree(id, !open);
          else if (open) this.collapsed.add(id);
          else this.collapsed.delete(id);
          this.turned = { id, open: !open };
          this.render();
          this.turned = null;
        },
      },
      icon(open ? 'chevronDown' : 'chevronRight', 12),
    );
    const name = doc.get(id, 'name');
    const label = h('span', { class: 'label', title: name }, name);
    const eye = h(
      'button',
      { class: `row-action${visible ? '' : ' on'}`, type: 'button', tabindex: -1, title: visible ? tr('Скрыть') : tr('Показать'), onclick: (e: MouseEvent) => {
        e.stopPropagation();
        editor.commit(tr('Видимость'), (tx) => tx.set(id, 'visible', !visible));
      } },
      icon(visible ? 'eye' : 'eyeOff', 14),
    );
    const lock = h(
      'button',
      { class: `row-action${locked ? ' on' : ''}`, type: 'button', tabindex: -1, title: locked ? tr('Открепить') : tr('Закрепить'), onclick: (e: MouseEvent) => {
        e.stopPropagation();
        editor.commit(tr('Закрепление'), (tx) => tx.set(id, 'locked', !locked));
      } },
      icon(locked ? 'lock' : 'unlock', 14),
    );
    const row = h(
      'div',
      {
        class: `layer-row type-${type.toLowerCase().replace('_', '-')}${visible ? '' : ' hidden-layer'}${editor.isInstanceLayer(id) ? ' in-instance' : ''}${this.turned?.open && id !== this.turned.id && doc.store.ancestors(id).includes(this.turned.id) ? ' row-in' : ''}`,
        role: 'treeitem',
        'aria-label': name,
        'aria-level': String(depth + 1),
        'aria-expanded': hasKids ? String(open) : undefined,
        draggable: true,
        // Deep nesting: after six levels each step is narrower, so names stay readable.
        style: { paddingLeft: `min(${8 + Math.min(depth, 6) * 14 + Math.max(0, depth - 6) * 5}px, 33%)` },
        dataset: { id },
      },
      toggle,
      this.iconForLayer(id),
      label,
      this.effectBadges(id),
      lock,
      eye,
    );
    this.bindSelect(row, id);
    row.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.startRename(label, id);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // On a Mac, Ctrl+click arrives as a context menu: it adds to the selection (as Ctrl does on Windows);
      // a real right click (button 2, or two fingers on a trackpad) opens the menu.
      if (IS_MAC && e.ctrlKey && e.button === 0) return;
      if (!editor.selection.includes(id)) editor.setSelection([id]);
      this.onMenu?.(e.clientX, e.clientY);
    });
    row.addEventListener('mouseenter', () => editor.setHover(id));
    row.addEventListener('mouseleave', () => editor.setHover(null));
    this.attachDrag(row, id);
    this.renameRenderedLayer(id, label);
    return row;
  }

  private renameRenderedLayer(id: NodeId, label: HTMLElement): void {
    if (this.renaming !== id) return;
    this.renaming = null;
    queueMicrotask(() => {
      if (label.isConnected) this.startRename(label, id);
    });
  }

  private iconForLayer(id: NodeId): HTMLElement {
    const { doc } = this.editor;
    if (doc.get(id, 'isMask')) {
      return h('span', { class: 'type-icon mask', title: tr('Маска: обрезает слои над собой в этой группе') }, icon('mask', 14));
    }
    const type = doc.type(id);
    const layout = doc.get(id, 'layoutMode');
    const badge = (name: string) => h('span', { class: 'type-icon' }, icon(name, 14));
    if (doc.get(id, 'table')) return badge('table');
    const board = doc.get(id, 'board');
    switch (board?.kind) {
      case 'STICKY': return badge('sticky');
      case 'SHAPE': return badge(SHAPE_KINDS.find(({ shape }) => shape === board.shape)?.icon ?? 'shapes');
      case 'CONNECTOR': return badge('connector');
      case 'STAMP': return badge('stamp');
      case 'MARKER': return badge('marker');
      case 'LINK': return badge('link');
      case 'CODE': return badge('code');
      case 'TAPE': return badge('tape');
    }
    if (type === 'BOOLEAN_OPERATION') return badge(BOOLEAN_ICONS[doc.get(id, 'booleanOp')]);
    if (type === 'LINE') {
      const start = doc.get(id, 'startCap');
      const end = doc.get(id, 'endCap');
      if (start === 'ARROW' || start === 'LINE_ARROW' || end === 'ARROW' || end === 'LINE_ARROW') return badge('arrow');
    }
    const hasChildren = doc.children(id).length > 0;
    if (!hasChildren && (type === 'RECTANGLE' || (type === 'FRAME' && layout === 'NONE'))) {
      const thumbnail = this.thumbOf(id);
      if (thumbnail) return thumbnail;
    }
    // HTML cursors and dividers can be thin painted boxes. Keep their layout
    // behavior while showing the stroke the user sees on the canvas.
    if ((type === 'FRAME' || type === 'RECTANGLE') && layout === 'NONE' && !hasChildren) {
      const width = doc.get(id, 'width');
      const height = doc.get(id, 'height');
      const thickness = Math.min(width, height);
      if (thickness > 0 && thickness <= 6 && Math.max(width, height) >= thickness * 4 &&
          [...doc.get(id, 'fills'), ...doc.get(id, 'strokes')].some((paint) => paint.visible && paint.opacity > 0)) {
        return badge(width >= height ? 'lineHorizontal' : 'lineVertical');
      }
    }
    const frameTitle = type === 'FRAME' ? {
      NONE: tr('Фрейм'),
      HORIZONTAL: tr('Фрейм · горизонтальное авторазмещение'),
      VERTICAL: tr('Фрейм · вертикальное авторазмещение'),
      GRID: tr('Фрейм · сетка авторазмещения'),
    }[layout] : undefined;
    return h('span', { class: 'type-icon', title: frameTitle }, typeIcon(type));
  }

  /** A picture layer shows its picture instead of a type icon. */
  private thumbOf(id: NodeId): HTMLElement | null {
    const doc = this.editor.doc;
    const paint = doc.get(id, 'fills').find((p) => p.visible && p.type === 'IMAGE');
    if (!paint || paint.type !== 'IMAGE') return null;
    // A video: the play sign (as Figma marks a video layer), not a picture.
    if (doc.store.blobs.get(paint.imageHash)?.mime.startsWith('video/')) return h('span', { class: 'type-icon', title: tr('Видео') }, icon('play'));
    let url = this.thumbUrls.get(paint.imageHash);
    if (!url) {
      const blob = doc.store.blobs.get(paint.imageHash);
      if (!blob) return null;
      url = URL.createObjectURL(new Blob([base64ToBytes(blob.data) as BlobPart], { type: blob.mime }));
      this.thumbUrls.set(paint.imageHash, url);
    }
    return h('span', { class: 'type-icon layer-thumb' }, h('img', { src: url, alt: '', draggable: false }));
  }

  /** Effects right in the row (shadow, blur), so they are seen without opening the properties. */
  private effectBadges(id: NodeId): HTMLElement | string {
    const effects = this.editor.doc.get(id, 'effects').filter((e) => e.visible);
    if (!effects.length) return '';
    const shadow = effects.filter((e) => e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW').length;
    const blur = effects.filter((e) => e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR').length;
    const names = [
      shadow ? tr('тень{0}', shadow > 1 ? ` ×${shadow}` : '') : '',
      blur ? tr('размытие') : '',
      effects.some((e) => e.type === 'NOISE') ? tr('шум') : '',
      effects.some((e) => e.type === 'GLASS') ? tr('Стекло') : '',
      effects.some((e) => e.type === 'TEXTURE') ? tr('Текстура') : '',
    ].filter(Boolean);
    const label = tr('Эффекты: {0}', names.join(', '));
    return h('span', { class: 'layer-effects', role: 'img', title: label, 'aria-label': label }, 'fx');
  }

  private setSubtree(id: NodeId, open: boolean): void {
    const doc = this.editor.doc;
    const visit = (n: NodeId) => {
      if (open) this.collapsed.delete(n);
      else this.collapsed.add(n);
      for (const c of doc.children(n)) visit(c);
    };
    visit(id);
  }

  /**
   * Selection happens on press, as in Figma — not on click: Safari turns
   * Shift+click on a draggable row into extending the text selection and the
   * click never comes, and on a Mac Ctrl+click is a context menu, not a click.
   */
  private bindSelect(row: HTMLElement, id: NodeId): void {
    row.id = `layer-tree-item-${id}`;
    row.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return;
      this.keyboardLayer = id;
      this.syncTreeFocus();
      const modifier = e.shiftKey || e.metaKey || e.ctrlKey;
      // No text selection and no drag while picking several layers. Safari extends a text selection
      // across the whole panel on Shift+click even so: drop any text selection on every press.
      if (modifier) e.preventDefault();
      window.getSelection()?.removeAllRanges();
      // A plain press on an already selected layer keeps the selection, so several layers can be dragged.
      if (!modifier && this.editor.selection.includes(id) && this.editor.selection.length > 1) {
        row.addEventListener('click', () => this.onClick(new MouseEvent('click'), id), { once: true });
        return;
      }
      this.onClick(e, id);
    });
  }

  private onClick(e: MouseEvent, id: NodeId): void {
    const editor = this.editor;
    // ⌘ on a Mac, Ctrl elsewhere; Ctrl+click on a Mac works too (see the context menu handler).
    const mod = e.metaKey || e.ctrlKey;
    const order = this.flat.map((f) => f.id);
    if (e.shiftKey && this.lastClicked && order.includes(this.lastClicked)) {
      // Range selection in list order.
      const a = order.indexOf(this.lastClicked);
      const b = order.indexOf(id);
      const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      // As in Figma: Shift selects the range from the last clicked layer; with Mod it adds to the selection.
      editor.setSelection(mod ? [...new Set([...editor.selection, ...range])] : range);
      return;
    } else if (mod || e.shiftKey) {
      editor.toggleSelection(id);
    } else {
      editor.setSelection([id]);
    }
    this.lastClicked = id;
  }

  /** Renames a page in place, once the list is drawn again. */
  private renamePageAt(page: NodeId): void {
    this.renamingPage = page;
    this.schedule();
  }

  private startRename(label: HTMLElement, id: NodeId): void {
    const doc = this.editor.doc;
    const inTree = this.treeEl.contains(label);
    const input = h('input', { class: 'rename-input', type: 'text', value: doc.get(id, 'name'), spellcheck: false });
    label.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (save && value && value !== doc.get(id, 'name')) this.editor.commit(tr('Переименовать'), (tx) => tx.set(id, 'name', value));
      else this.render();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      finish(e.key === 'Enter');
      if (inTree) {
        this.treeEl.focus({ preventScroll: true });
        this.keyboardLayer = id;
        this.syncTreeFocus();
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  private attachDrag(row: HTMLElement, id: NodeId): void {
    const editor = this.editor;
    row.addEventListener('dragstart', (e) => {
      this.dragging = editor.selection.includes(id) ? editor.topLevelSelection() : [id];
      // Layers of an instance keep the component's order.
      if (this.dragging.some((m) => editor.isInstanceLayer(m))) {
        e.preventDefault();
        this.dragging = null;
        editor.toast(tr('Порядок слоёв копии задаёт компонент'));
        return;
      }
      e.dataTransfer?.setData('text/plain', id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      this.dragSource = row;
    });
    row.addEventListener('dragend', () => {
      this.dragging = null;
      this.dragSource = null;
      this.dragScrollSpeed = 0;
      if (row.classList.contains('layer-drag-source')) row.remove();
      this.clearDropMarks();
    });
    row.addEventListener('dragover', (e) => {
      if (!this.dragging) return;
      const zone = this.zone(e, row, id);
      if (!zone) return;
      e.preventDefault();
      this.clearDropMarks();
      row.classList.add(`drop-${zone}`);
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after', 'drop-inside'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dragScrollSpeed = 0;
      const moving = this.dragging;
      const zone = this.zone(e, row, id);
      this.clearDropMarks();
      if (!moving || !zone) return;
      const doc = editor.doc;
      editor.commit(tr('Переместить слой'), (tx) => {
        // The list is shown top-most first, so "before" in the list means "after" in paint order.
        for (const m of moving) {
          if (zone === 'inside') editor.reparentKeepingPosition(tx, m, id, { at: 'end' });
          else {
            const parent = doc.parent(id)!;
            const position = zone === 'before' ? { after: id } : { before: id };
            if (doc.parent(m) === parent) tx.move(m, parent, position);
            else editor.reparentKeepingPosition(tx, m, parent, position);
          }
        }
      });
    });
  }

  private readonly scrollDuringDrag = (): void => {
    this.dragScrollFrame = 0;
    const scroller = this.scroller;
    if (!this.dragging || !scroller || !this.dragScrollSpeed) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += this.dragScrollSpeed;
    if (scroller.scrollTop !== before) this.dragScrollFrame = requestAnimationFrame(this.scrollDuringDrag);
  };

  private zone(e: DragEvent, row: HTMLElement, id: NodeId): DropZone | null {
    const moving = this.dragging ?? [];
    if (moving.some((m) => this.editor.doc.store.isAncestorOrSelf(m, id))) return null;
    const rect = row.getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    const doc = this.editor.doc;
    const canInside = this.editor.acceptsChildren(id) && !(doc.type(id) === 'COMPONENT_SET' && moving.some((m) => doc.type(m) !== 'COMPONENT'));
    const parent = doc.parent(id);
    const canBeside = parent !== null && !this.editor.isInstanceLayer(id) && this.editor.acceptsChildren(parent);
    if (canInside && (!canBeside || (y > 0.25 && y < 0.75))) return 'inside';
    if (!canBeside) return null;
    return y < 0.5 ? 'before' : 'after';
  }

  private clearDropMarks(): void {
    for (const r of this.rows.values()) r.classList.remove('drop-before', 'drop-after', 'drop-inside');
  }

  /** Highlights selected rows; expands and scrolls to them (FR-LYR-006). */
  private syncSelection(reveal: boolean): void {
    const editor = this.editor;
    const selected = new Set(editor.selection);
    let needsRender = false;
    if (reveal && this.tree) {
      for (const id of editor.selection) {
        for (const a of editor.doc.store.ancestors(id)) {
          if (this.collapsed.delete(a)) needsRender = true;
        }
      }
    }
    // Expanding re-renders the rows; the scroll below still has to bring the layer into view (BUG-061).
    if (needsRender) this.render();
    // A structural re-render may be pending (rAF-scheduled) while reveal runs synchronously — the
    // selected layer may not be in `flat` yet (e.g. just created). Flush it now so findIndex works.
    if (reveal && this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.render();
    }
    this.syncTreeFocus();
    const hiddenCount = this.searchIds ? editor.selection.filter((id) => !this.searchIds!.has(id)).length : 0;
    this.hiddenSelection.hidden = hiddenCount === 0;
    const status = hiddenCount ? tr('В списке нет выбранных слоёв: {0}', hiddenCount) : '';
    if (this.hiddenSelectionStatus.textContent !== status) this.hiddenSelectionStatus.textContent = status;
    for (const [id, row] of this.rows) {
      row.classList.toggle('selected', selected.has(id));
      row.setAttribute('aria-selected', String(selected.has(id)));
      const parentSelected = selected.size > 0 && editor.doc.store.ancestors(id).some((a) => selected.has(a));
      row.classList.toggle('child-of-selected', parentSelected && !selected.has(id));
    }
    if (reveal && editor.selection.length > 0) {
      const last = editor.selection[editor.selection.length - 1]!;
      if ((this.tree || this.searchIds) && this.scroller) {
        // The row may not be in the DOM: scroll by its place in the list.
        const index = this.flat.findIndex((f) => f.id === last);
        if (index < 0) return;
        const scroller = this.scroller;
        const y = this.treeTop() + index * ROW;
        const top = scroller.scrollTop;
        const bottom = top + scroller.clientHeight;
        if (y < top) scroller.scrollTop = y;
        else if (y + ROW > bottom) scroller.scrollTop = y + ROW - scroller.clientHeight;
        if (!this.rows.has(last)) this.renderWindow();
      } else this.rows.get(last)?.scrollIntoView({ block: 'nearest' });
    }
  }

  private syncTreeFocus(): void {
    this.scheduleNamePreview();
    const current = this.keyboardLayer && this.rows.get(this.keyboardLayer);
    const row = current || this.rows.values().next().value;
    if (!row) {
      this.treeEl.removeAttribute('aria-activedescendant');
      return;
    }
    this.keyboardLayer = row.dataset.id ?? null;
    for (const item of this.rows.values()) item.classList.toggle('keyboard-current', item === row);
    this.treeEl.setAttribute('aria-activedescendant', row.id);
  }

  private scheduleNamePreview(): void {
    if (this.namePreviewFrame || document.activeElement !== this.treeEl) return;
    this.namePreviewFrame = requestAnimationFrame(() => {
      this.namePreviewFrame = 0;
      const id = this.keyboardLayer;
      const row = id && this.rows.get(id);
      const labels = row ? row.querySelectorAll<HTMLElement>(row.classList.contains('found') ? '.layer-result-name, .layer-path' : '.label') : [];
      const needsPreview = row && (row.dataset.abbreviatedPath === 'true' || Array.from(labels).some((label) => label.scrollWidth > label.clientWidth));
      const bounds = row ? row.getBoundingClientRect() : null;
      const view = this.scroller?.getBoundingClientRect();
      if (!row || !id || !this.treeEl.matches(':focus-visible') || !needsPreview || !bounds || !view ||
          bounds.bottom <= view.top || bounds.top >= view.bottom) {
        this.namePreview.hidePopover();
        return;
      }
      this.namePreview.textContent = row.title || this.editor.doc.get(id, 'name');
      this.namePreview.showPopover();
      const { width, height } = this.namePreview.getBoundingClientRect();
      this.namePreview.style.left = `${Math.max(8, Math.min(bounds.right + 6, window.innerWidth - width - 8))}px`;
      this.namePreview.style.top = `${Math.max(8, Math.min(bounds.top, window.innerHeight - height - 8))}px`;
    });
  }

  private onTreeKey(e: KeyboardEvent): void {
    if (e.target !== this.treeEl || e.ctrlKey || e.metaKey || e.altKey) return;
    const ids = this.tree || this.searchIds ? this.flat.map(({ id }) => id) : [];
    if (!ids.length) return;
    const at = Math.max(0, this.keyboardLayer ? ids.indexOf(this.keyboardLayer) : 0);
    const id = ids[at]!;
    const doc = this.editor.doc;
    let next = at;
    switch (e.key) {
      case 'ArrowDown': next = Math.min(at + 1, ids.length - 1); break;
      case 'ArrowUp': next = Math.max(at - 1, 0); break;
      case 'Home': next = 0; break;
      case 'End': next = ids.length - 1; break;
      case 'ArrowRight':
        if (this.tree && this.collapsed.delete(id)) this.render();
        else if (this.tree && doc.parent(ids[at + 1] ?? '') === id) next += 1;
        break;
      case 'ArrowLeft': {
        if (this.tree && doc.children(id).length && !this.collapsed.has(id)) {
          this.collapsed.add(id);
          this.render();
        } else {
          const parent = this.tree ? ids.indexOf(doc.parent(id) ?? '') : -1;
          if (parent >= 0) next = parent;
        }
        break;
      }
      case 'Enter':
      case ' ':
        this.editor.setSelection(e.shiftKey ? [...new Set([...this.editor.selection, id])] : [id]);
        break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    const target = ids[next]!;
    this.keyboardLayer = target;
    if ((this.tree || this.searchIds) && this.scroller && !this.rows.has(target)) {
      this.scroller.scrollTop = this.treeTop() + next * ROW;
      this.renderWindow();
    }
    this.syncTreeFocus();
    this.rows.get(target)?.scrollIntoView({ block: 'nearest' });
  }

  private syncHover(): void {
    for (const [id, row] of this.rows) row.classList.toggle('hovered', id === this.editor.hover);
  }
}

/** Height of a layer row (as in the styles) and how many rows are kept above and below the view. */
const ROW = 28;
const MARGIN = 30;

/** Kinds for the layer filter. */
const FILTERS: { value: string; label: string; types: string[] }[] = [
  { value: '', label: tr('Все'), types: [] },
  { value: 'FRAME', label: tr('Фреймы'), types: ['FRAME'] },
  { value: 'SECTION', label: tr('Секции'), types: ['SECTION'] },
  { value: 'READY', label: tr('Готово к разработке'), types: ['SECTION'] },
  { value: 'COMPONENT', label: tr('Компоненты'), types: ['COMPONENT', 'COMPONENT_SET', 'INSTANCE'] },
  { value: 'GROUP', label: tr('Группы'), types: ['GROUP', 'BOOLEAN_OPERATION'] },
  { value: 'TEXT', label: tr('Текст'), types: ['TEXT'] },
  { value: 'SHAPE', label: tr('Фигуры'), types: ['RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'VECTOR'] },
  { value: 'IMAGE', label: tr('Изображения'), types: ['RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR', 'FRAME'] },
];
