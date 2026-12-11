import { tr, type GuideLine } from '#core';
import type { Editor } from '../editor.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

export async function openDeckGuides(editor: Editor): Promise<void> {
  const { doc } = editor;
  if (doc.readOnly) return;
  const root = doc.rootId;
  const margin = (key: 'deckGuideMarginX' | 'deckGuideMarginY') =>
    h('input', { class: 'dialog-input', type: 'number', min: 0, step: 'any', value: doc.get(root, key) });
  const x = margin('deckGuideMarginX');
  const y = margin('deckGuideMarginY');
  const lines = (axis: GuideLine['axis']) => h('input', {
    class: 'dialog-input', type: 'text', placeholder: '25 50 75',
    value: doc.get(root, 'deckGuides').filter((line) => line.axis === axis).map((line) => line.offset).join(' '),
  });
  const columns = lines('X');
  const rows = lines('Y');
  const enabled = h('input', { type: 'checkbox', checked: doc.get(root, 'showDeckGuides') });
  const field = (name: string, input: HTMLInputElement) => h('label', { class: 'dialog-field' }, h('span', {}, tr(name)), input);
  const parse = (input: HTMLInputElement) => [...new Set(input.value.trim().split(/[\s;]+/).filter(Boolean).map((n) => Number(n.replace(',', '.'))))].sort((a, b) => a - b);
  const title = tr('Направляющие презентации');
  await openDialog({
    title,
    body: [
      h('label', {}, enabled, ' ', tr('Показывать направляющие')),
      h('p', { class: 'dialog-message' }, tr('Введите позиции линий в процентах через пробел. Поля отсчитываются от каждого края.')),
      field('Поля слева и справа, %', x), field('Поля сверху и снизу, %', y),
      field('Вертикальные линии, %', columns), field('Горизонтальные линии, %', rows),
    ],
    confirm: tr('Сохранить'), cancel: tr('Отмена'), focus: () => x,
    submit: async () => {
      if (editor.doc !== doc || doc.readOnly) return null;
      const mx = x.value === '' && !x.validity.badInput ? 0 : x.valueAsNumber;
      const my = y.value === '' && !y.validity.badInput ? 0 : y.valueAsNumber;
      if ([mx, my].some((n) => !Number.isFinite(n) || n < 0 || n >= 50)) return tr('Размер поля должен быть не меньше 0 % и меньше 50 %.');
      const guides: GuideLine[] = [
        ...parse(columns).map((offset) => ({ axis: 'X' as const, offset })),
        ...parse(rows).map((offset) => ({ axis: 'Y' as const, offset })),
      ];
      if (guides.length > 48 || guides.some(({ offset }) => !Number.isFinite(offset) || offset <= 0 || offset >= 100)) {
        return tr('Укажите до 48 линий между 0 и 100 %.');
      }
      editor.commit(title, (tx) => tx.update(root, {
        showDeckGuides: enabled.checked, deckGuideMarginX: mx, deckGuideMarginY: my, deckGuides: guides,
      }));
      return null;
    },
  });
}
