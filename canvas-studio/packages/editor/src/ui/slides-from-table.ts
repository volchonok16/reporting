import { tr, type NodeId } from '#core';
import type { Editor } from '../editor.ts';
import { createSlideFromLayout, savedSlideLayouts, slideIds } from '../slides.ts';
import { tableFromDelimitedFile } from '../tables.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

export async function openSlidesFromTable(editor: Editor, after: NodeId | null, show: (id: NodeId) => void): Promise<void> {
  const { doc, pageId } = editor;
  const layouts = savedSlideLayouts(doc).map((id) => {
    const fields: NodeId[] = [];
    doc.store.walk(id, (layer) => {
      if (!doc.get(layer, 'visible') || doc.type(layer) === 'INSTANCE') return false;
      if (doc.type(layer) === 'TEXT') fields.push(layer);
    });
    return { id, fields };
  }).filter(({ fields }) => fields.length > 0);
  if (doc.readOnly || !layouts.length) {
    if (!doc.readOnly) editor.toast(tr('Сохраните раскладку с текстовыми слоями.'));
    return;
  }

  const title = tr('Создать слайды из таблицы…');
  const layout = h('select', { class: 'dialog-input' }, ...layouts.map(({ id }) =>
    h('option', { value: id }, doc.get(id, 'name'))));
  const data = h('textarea', { class: 'dialog-input', rows: 5, spellcheck: false, placeholder: tr('Вставьте ячейки из Excel или Google Sheets') });
  const headers = h('input', { type: 'checkbox', checked: true });
  const mapping = h('div', { class: 'slide-layer-targets' });
  const summary = h('p', { class: 'dialog-hint', role: 'status' });
  const field = (label: string, input: HTMLElement) => h('label', { class: 'dialog-field' }, h('span', {}, label), input);
  let columns = new Map<NodeId, HTMLSelectElement>();
  let rows: string[][] = [];
  let previousLayout = layout.value;
  const refresh = () => {
    const previous = previousLayout === layout.value ? columns : new Map<NodeId, HTMLSelectElement>();
    previousLayout = layout.value;
    const raw = tableFromDelimitedFile(data.value, true);
    const header = headers.checked ? raw.shift() ?? [] : [];
    rows = raw.filter((row) => row.some((value) => value.trim()));
    const width = rows.reduce((max, row) => Math.max(max, row.length), header.length);
    columns = new Map();
    const selected = layouts.find(({ id }) => id === layout.value);
    mapping.replaceChildren(...(selected?.fields ?? []).filter(() => width > 0).map((id) => {
      const name = doc.get(id, 'name');
      const select = h('select', { class: 'dialog-input', 'aria-label': name },
        h('option', { value: '' }, tr('Оставить как в раскладке')),
        ...Array.from({ length: width }, (_, index) =>
          h('option', { value: String(index) }, header[index]?.trim() || tr('Столбец {0}', index + 1))));
      const guess = header.findIndex((value) => value.trim().toLowerCase() === name.trim().toLowerCase());
      select.value = previous.get(id)?.value ?? (guess < 0 ? '' : String(guess));
      if (select.selectedIndex < 0) select.value = '';
      columns.set(id, select);
      return field(name, select);
    }));
    summary.textContent = tr('Будет создано слайдов: {0}', rows.length);
  };
  layout.addEventListener('change', refresh);
  data.addEventListener('input', refresh);
  headers.addEventListener('change', refresh);
  refresh();

  let first: NodeId | null = null;
  const ok = await openDialog({
    title,
    body: [field(tr('Раскладка'), layout), field(tr('Данные таблицы'), data),
      h('label', { class: 'dialog-check' }, headers, h('span', {}, tr('Первая строка — заголовки столбцов'))),
      summary, mapping],
    confirm: tr('Создать слайды'),
    cancel: tr('Отмена'),
    focus: () => data,
    submit: async () => {
      if (editor.doc !== doc || doc.readOnly || editor.pageId !== pageId || !savedSlideLayouts(doc).includes(layout.value)) {
        return tr('Раскладка или страница изменилась. Откройте окно заново.');
      }
      if (!rows.length) return tr('Вставьте хотя бы одну строку данных.');
      const fields = [...columns].filter(([, select]) => select.value !== '');
      if (!fields.length) return tr('Сопоставьте хотя бы один слой со столбцом.');
      if (fields.some(([id]) => !doc.store.isAlive(id) || !doc.store.ancestors(id).includes(layout.value))) {
        return tr('Раскладка или страница изменилась. Откройте окно заново.');
      }
      editor.commit(tr('Создать слайды из таблицы'), (tx) => {
        let previous = after && slideIds(doc, pageId).includes(after) ? after : slideIds(doc, pageId).at(-1) ?? null;
        for (const row of rows) {
          const values = new Map(fields.map(([id, select]) => [id, row[Number(select.value)] ?? '']));
          previous = createSlideFromLayout(doc, tx, pageId, layout.value, previous, values);
          first ??= previous;
        }
      });
      return null;
    },
  });
  if (ok && first && editor.doc === doc && editor.pageId === pageId) show(first);
}
