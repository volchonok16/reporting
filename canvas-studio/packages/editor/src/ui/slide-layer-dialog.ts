import { tr, type NodeId } from '#core';
import type { Editor } from '../editor.ts';
import { applySlideAlignment, applySlideAppearance, slideColorFills, slideLayerTargets } from '../slides.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

export async function openSlideLayerDialog(editor: Editor, source: NodeId, slide: NodeId, kind: 'geometry' | 'appearance'): Promise<void> {
  const doc = editor.doc;
  if (doc.readOnly || !doc.store.isAlive(source)) return;
  const appearance = kind === 'appearance';
  const firstAllowed = !appearance || doc.type(source) === 'TEXT';
  const secondAllowed = !appearance || slideColorFills(doc, source).length > 0;
  if (!firstAllowed && !secondAllowed) {
    editor.toast(tr('У слоя нет текстового оформления или цветной заливки.'));
    return;
  }
  const targets = slideLayerTargets(editor, source, slide, kind);
  if (!targets.length) {
    editor.toast(tr('На других слайдах нет подходящих слоёв.'));
    return;
  }

  const check = () => h('input', { type: 'checkbox', checked: true });
  const label = (input: HTMLInputElement, text: string) => h('label', { class: 'dialog-check' }, input, h('span', {}, text));
  const first = check();
  const second = check();
  const firstLabel = appearance ? tr('Типографика') : tr('Позиция');
  const secondLabel = appearance ? tr('Цвет заливки') : tr('Размер');
  const operation = appearance ? tr('Применить оформление к похожим слоям') : tr('Выровнять слои на слайдах');
  const showPage = doc.pages().length > 1;
  const choices = targets.map((target) => {
    const input = check();
    const prefix = showPage ? `${doc.get(target.page, 'name')} · ` : '';
    return { ...target, input, row: label(input, `${prefix}${target.index + 1}. ${doc.get(target.slide, 'name')} · ${doc.get(target.layer, 'name')}`) };
  });

  await openDialog({
    title: appearance ? tr('Применить оформление к похожим слоям…') : tr('Перенести позицию и размер…'),
    body: [
      h('p', { class: 'dialog-hint' }, tr('Образец: «{0}». Выберите, что перенести и на какие слайды.', doc.get(source, 'name'))),
      h('div', { class: 'grid-2' }, firstAllowed ? label(first, firstLabel) : null, secondAllowed ? label(second, secondLabel) : null),
      h('div', { class: 'slide-layer-targets', role: 'group', 'aria-label': tr('Слайды для правки') }, ...choices.map(({ row }) => row)),
    ],
    confirm: tr('Применить'),
    cancel: tr('Отмена'),
    focus: () => firstAllowed ? first : second,
    submit: async () => {
      const selected = choices.filter(({ input }) => input.checked);
      if (!selected.length) return tr('Выберите хотя бы один слайд.');
      const firstChecked = firstAllowed && first.checked;
      const secondChecked = secondAllowed && second.checked;
      if (!firstChecked && !secondChecked) return tr('Выберите хотя бы одно свойство.');
      if (editor.doc !== doc || doc.readOnly) return tr('Файл недоступен для правок.');
      const current = new Map(slideLayerTargets(editor, source, slide, kind).map((target) => [target.slide, target]));
      if (selected.some(({ slide, layer }) => current.get(slide)?.layer !== layer)) {
        return tr('Слои изменились. Откройте окно заново.');
      }
      if (appearance && secondChecked && !slideColorFills(doc, source).length) {
        return tr('Заливка образца изменилась. Откройте окно заново.');
      }
      const updated = selected.map(({ slide }) => current.get(slide)!);
      editor.commit(operation, (tx) => {
        if (appearance) applySlideAppearance(doc, tx, source, updated, { typography: firstChecked, color: secondChecked });
        else applySlideAlignment(editor, tx, source, slide, updated, { position: firstChecked, size: secondChecked });
      });
      editor.toast(tr('Обновлено слайдов: {0}', updated.length));
      return null;
    },
  });
}
