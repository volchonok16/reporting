import { tr, type NodeId } from '#core';
import { invert, multiply, transformRect } from '#geometry';
import { textStyleOf } from '#layout';
import type { Editor } from '../editor.ts';
import { h, icon } from './dom.ts';

export class CanvasReview {
  readonly el = h('aside', { class: 'check-panel', hidden: true });
  private readonly editor: Editor;

  constructor(editor: Editor) {
    this.editor = editor;
    editor.events.on('page', () => this.close());
    editor.events.on('document', () => this.close());
  }

  close(): void {
    this.el.hidden = true;
    this.el.replaceChildren();
  }

  private open(title: string, body: HTMLElement): void {
    this.el.setAttribute('aria-label', title);
    this.el.replaceChildren(h('header', { class: 'check-head' }, h('h2', {}, title),
      h('button', { class: 'icon-button', type: 'button', 'aria-label': tr('Закрыть'), onclick: () => this.close() }, icon('close', 14))), body);
    this.el.hidden = false;
  }

  private show(id: NodeId): void {
    if (!this.editor.doc.store.isAlive(id)) return;
    this.editor.setSelection([id]);
    this.editor.zoomToSelection();
  }

  handoff(sharing: { copy: (ids: readonly NodeId[]) => void; describe: () => Promise<string> } | null): void {
    const { doc, measurer, scene } = this.editor;
    const frames = new Set(this.editor.topLevelSelection().filter((id) => doc.type(id) === 'FRAME'));
    if (!frames.size && this.editor.slideStage?.current()) frames.add(this.editor.slideStage.current()!);
    if (!frames.size) return this.editor.toast(tr('Выделите фреймы для передачи.'));
    const roots: NodeId[] = [];
    doc.store.walk(this.editor.pageId, (id) => { if (frames.has(id)) roots.push(id); });
    const body = h('div', { class: 'check-body' });
    for (const root of roots) {
      const group = h('section', { class: 'check-group' }, h('h3', {}, doc.get(root, 'name')));
      const row = (id: NodeId, message: string) => group.append(h('div', { class: 'check-row' },
        h('button', { class: 'check-layer', type: 'button', onclick: () => this.show(id) }, doc.get(id, 'name')),
        h('span', { class: 'hint small' }, message)));
      const inspect = (id: NodeId) => {
        const ancestors = doc.store.ancestors(id);
        if (![id, ...ancestors].every((ancestor) => doc.get(ancestor, 'visible'))) return;
        const name = doc.get(id, 'name');
        if (/^(frame|фрейм|group|группа|rectangle|прямоугольник|text|текст|slide|слайд)(?:\s+\d+)?$/iu.test(name.trim())) row(id, tr('Имя по умолчанию'));
        if (doc.type(id) === 'TEXT' && !doc.get(id, 'textPath')) {
          const style = textStyleOf(doc, id);
          const auto = doc.get(id, 'textAutoResize');
          const width = auto === 'WIDTH_AND_HEIGHT' ? null : doc.get(id, 'width');
          const full = measurer.measure({ ...style, maxLines: 0 }, width);
          const height = doc.get(id, 'height');
          const clipped = ancestors.some((parent) => {
            if (!doc.get(parent, 'clipsContent')) return false;
            const inverse = invert(scene.world(parent));
            if (!inverse) return false;
            const rect = transformRect(multiply(inverse, scene.world(id)), { x: 0, y: 0, width: width ?? full.width, height });
            return rect.x < -1 || rect.y < -1 || rect.x + rect.width > doc.get(parent, 'width') + 1 || rect.y + rect.height > doc.get(parent, 'height') + 1;
          });
          if (clipped || (auto === 'NONE' && full.height > height + 1) || (style.maxLines && full.lines.length > style.maxLines)) row(id, tr('Текст может обрезаться'));
        }
        if ([...doc.get(id, 'fills'), ...doc.get(id, 'strokes')].some((paint) => paint.visible && paint.type === 'IMAGE' && !doc.store.blobs.has(paint.imageHash))) row(id, tr('Графический файл отсутствует'));
      };
      inspect(root);
      doc.store.walk(root, inspect);
      if (group.children.length === 1) group.append(h('p', { class: 'hint small' }, tr('Замечаний нет.')));
      body.append(group);
    }
    if (sharing) {
      const access = h('p', { class: 'hint small', role: 'status' }, tr('Проверяем, кому доступны ссылки…'));
      const copy = h('button', { class: 'text-button primary', type: 'button', disabled: true, onclick: () => sharing.copy(roots) }, tr('Скопировать ссылки ({0})', roots.length));
      body.prepend(h('div', { class: 'check-access' }, access, copy));
      void sharing.describe().then((description) => { access.textContent = description; }).catch(() => {
        access.textContent = tr('Не удалось проверить доступ. Кто может открыть ссылку, зависит от настроек файла.');
      }).finally(() => { copy.disabled = false; });
    }
    else body.prepend(h('p', { class: 'hint small' }, tr('Ссылки доступны для файлов на сервере.')));
    this.open(tr('Подготовить к передаче'), body);
  }

  variableMode(ids: readonly NodeId[], collection: NodeId, mode: string | null, label: string): void {
    const editor = this.editor;
    const { doc, variables } = editor;
    if (doc.readOnly) return;
    const report = variables.previewMode(ids, collection, mode);
    const body = h('div', { class: 'check-body' }, h('p', { class: 'hint' }, label));
    const list = (title: string, layers: NodeId[]) => {
      const group = h('details', { class: 'check-group', open: layers.length > 0 && layers.length <= 12 }, h('summary', {}, title));
      if (layers.length) group.append(h('button', { class: 'text-button', type: 'button', onclick: () => variables.selectUsers(layers) }, tr('Показать на холсте ({0})', layers.length)));
      for (const id of layers.slice(0, 80)) group.append(h('div', { class: 'check-row' },
        h('button', { class: 'check-layer', type: 'button', onclick: () => this.show(id) }, doc.get(id, 'name'))));
      if (layers.length > 80) group.append(h('p', { class: 'hint small' }, tr('…и ещё {0}', layers.length - 80)));
      return group;
    };
    body.append(list(tr('Изменятся значения ({0})', report.changed.length), report.changed),
      list(tr('Есть ручные цвета ({0})', report.manual.length), report.manual),
      h('button', { class: 'text-button primary', type: 'button', onclick: () => {
        if (editor.doc !== doc || !doc.store.isAlive(collection) || ids.some((id) => !doc.store.isAlive(id))) return this.close();
        variables.setMode(ids, collection, mode);
        this.close();
      } }, tr('Применить режим')));
    this.open(tr('Предпросмотр режима переменных'), body);
  }

  colors(variable: NodeId): void {
    const { doc, variables } = this.editor;
    const matches = variables.matchingPagePaints(variable);
    const body = h('div', { class: 'check-body' });
    const selected = new Set<NodeId>();
    const apply = h('button', { class: 'text-button primary', type: 'button', disabled: true, onclick: () => {
      const count = variables.bindMatchingPaints(variable, selected);
      this.close();
      this.editor.toast(tr('Привязано заливок и обводок: {0}', count));
    } }, tr('Привязать отмеченные'));
    if (!matches.length) body.append(h('p', { class: 'hint' }, tr('На странице нет других слоёв с таким цветом.')));
    else {
      const mark = h('input', { type: 'checkbox' });
      const checks = matches.map(({ id, fields }) => {
        const check = h('input', { type: 'checkbox', 'aria-label': doc.get(id, 'name') });
        check.addEventListener('change', () => {
          if (check.checked) selected.add(id);
          else selected.delete(id);
          apply.disabled = !selected.size;
          mark.checked = selected.size === matches.length;
          mark.indeterminate = selected.size > 0 && !mark.checked;
        });
        body.append(h('div', { class: 'check-row' }, h('div', { class: 'check-what' }, check,
          h('button', { class: 'check-layer', type: 'button', onclick: () => this.show(id) }, doc.get(id, 'name')),
          h('span', { class: 'hint small' }, String(fields.length)))));
        return check;
      });
      mark.addEventListener('change', () => {
        selected.clear();
        if (mark.checked) for (const { id } of matches) selected.add(id);
        for (const check of checks) check.checked = mark.checked;
        mark.indeterminate = false;
        apply.disabled = !selected.size;
      });
      body.prepend(h('div', { class: 'check-what' }, h('label', { class: 'checkbox' }, mark, tr('Отметить все ({0})', matches.length)),
        h('button', { class: 'text-button', type: 'button', onclick: () => variables.selectUsers(matches.map(({ id }) => id)) }, tr('Показать на холсте ({0})', matches.length)), apply));
    }
    this.open(tr('Найти такой же цвет'), body);
  }
}
