import { tr, type NodeId } from '#core';
import { createInstance } from '#components';
import type { Editor } from '../editor.ts';
import { slideIds } from '../slides.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

function sourceOf(editor: Editor): { layer: NodeId; slide: NodeId; shared: boolean } | null {
  const { doc } = editor;
  if (doc.readOnly || editor.selection.length !== 1) return null;
  let layer = editor.selection[0]!;
  if (doc.get(layer, 'sharedSlideCopy')) layer = doc.get(layer, 'mainComponent') ?? layer;
  if (!doc.store.isAlive(layer)) return null;
  const slide = doc.parent(layer);
  if (!slide || !editor.isSlide(slide) || doc.get(slide, 'locked') || !editor.canTransform(layer)) return null;
  const type = doc.type(layer);
  if (type === 'COMPONENT') return { layer, slide, shared: doc.get(layer, 'sharedSlideElement') };
  if (type === 'COMPONENT_SET' || doc.get(layer, 'isMask') || doc.get(layer, 'slideNumberLabel')) return null;
  let nestedComponent = false;
  doc.store.walk(layer, (id) => {
    if (doc.type(id) === 'COMPONENT' || doc.type(id) === 'COMPONENT_SET') nestedComponent = true;
    return !nestedComponent;
  });
  return nestedComponent ? null : { layer, slide, shared: false };
}

export function canShareSlideElement(editor: Editor): boolean {
  return sourceOf(editor) !== null && slideIds(editor.doc, editor.pageId).length > 1;
}

export async function openSharedSlideElement(editor: Editor): Promise<void> {
  const initial = sourceOf(editor);
  if (!initial) return;
  const { doc, pageId } = editor;
  const copies = (slide: NodeId, source: NodeId) => doc.children(slide).filter((id) =>
    doc.type(id) === 'INSTANCE' && doc.get(id, 'mainComponent') === source && doc.get(id, 'sharedSlideCopy'));
  const destinations = slideIds(doc, pageId).filter((id) => id !== initial.slide);
  const title = tr('Общий элемент слайдов');
  const controls = destinations.map((id) => {
    const checked = initial.shared && copies(id, initial.layer).length > 0;
    const field = h('input', { type: 'checkbox', checked, disabled: doc.get(id, 'locked') || copies(id, initial.layer).some((copy) => doc.get(copy, 'locked')) });
    return { id, checked, field, label: h('label', {}, field, h('span', {}, doc.get(id, 'name'))) };
  });
  await openDialog({
    title,
    body: [h('p', { class: 'dialog-message' }, tr('Отметьте слайды для связанных копий. Исходный элемент остаётся на слайде «{0}».', doc.get(initial.slide, 'name'))),
      h('div', { class: 'slide-contents-options' }, ...controls.map(({ label }) => label))],
    confirm: tr('Применить'), cancel: tr('Отмена'),
    submit: async () => {
      if (editor.doc !== doc || doc.readOnly || editor.pageId !== pageId) return null;
      const source = sourceOf(editor);
      if (!source || source.layer !== initial.layer || source.slide !== initial.slide) return tr('Исходный слой изменился. Откройте настройки заново.');
      const changes = controls.filter(({ id, field, checked }) => !field.disabled && field.checked !== checked && editor.isSlide(id) && !doc.get(id, 'locked'));
      if (!changes.length) return initial.shared ? null : tr('Отметьте хотя бы один слайд.');
      const selected = editor.selection[0]!;
      let main = source.layer;
      editor.commit(title, (tx) => {
        if (doc.type(main) !== 'COMPONENT') main = editor.wrapInComponent(tx, [main]);
        tx.set(main, 'sharedSlideElement', true);
        for (const { id, field } of changes) {
          const existing = copies(id, main);
          if (!field.checked) {
            for (const copy of existing) if (!doc.get(copy, 'locked')) tx.delete(copy);
          } else if (!existing.length) {
            createInstance(doc, tx, main, id, {
              x: doc.get(main, 'x'), y: doc.get(main, 'y'), rotation: doc.get(main, 'rotation'), sharedSlideCopy: true,
            });
          }
        }
      }, () => [selected === source.layer ? main : selected]);
      return null;
    },
  });
}
