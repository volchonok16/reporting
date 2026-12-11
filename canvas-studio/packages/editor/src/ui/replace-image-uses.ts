import { owningComponent } from '#components';
import { tr, type ImagePaint, type NodeId, type Paint } from '#core';
import type { Editor } from '../editor.ts';
import { pickImageFiles, readImageFile } from '../images.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

const PAINT_KEYS = ['fills', 'strokes'] as const;
const STYLE_KEYS = { fills: 'fillStyleId', strokes: 'strokeStyleId' } as const;

export async function replaceImageUses(editor: Editor, source: ImagePaint): Promise<void> {
  const { doc } = editor;
  if (doc.readOnly) return;
  const original = (paint: ImagePaint) => paint.crop?.source ?? paint.eraseSource ?? paint.imageHash;
  const matches = (paint: Paint): paint is ImagePaint => paint.type === 'IMAGE' &&
    (paint.imageHash === source.imageHash || original(paint) === original(source));
  const editable = (id: NodeId) => doc.store.isAlive(id) && doc.type(id) !== 'STYLE' && !editor.structureFixed(id) &&
    !owningComponent(doc, id) && !doc.get(id, 'locked') && !doc.store.ancestors(id).some((parent) => doc.get(parent, 'locked'));
  const paints = (id: NodeId) => PAINT_KEYS.filter((key) => !doc.get(id, STYLE_KEYS[key]) && doc.get(id, key).some(matches));
  const rows: { id: NodeId; checkbox: HTMLInputElement; label: HTMLElement }[] = [];
  for (const page of doc.children(doc.rootId)) {
    if (doc.type(page) !== 'PAGE' || doc.get(page, 'slideLayoutPage')) continue;
    doc.store.walk(page, (id) => {
      if (doc.get(id, 'locked') || doc.type(id) === 'COMPONENT') return false;
      if (!editable(id) || !paints(id).length) return;
      const path = [...doc.store.ancestors(id)].reverse().slice(1).map((ancestor) => doc.get(ancestor, 'name'));
      const checkbox = h('input', { type: 'checkbox', checked: editor.selection.includes(id) });
      const label = h('label', {}, checkbox, h('span', {}, [...path, doc.get(id, 'name')].join(' / ')));
      rows.push({ id, checkbox, label });
    });
  }
  if (!rows.length) {
    editor.toast(tr('Нет доступных слоёв с этим изображением'));
    return;
  }

  const title = tr('Заменить изображение в нескольких слоях');
  const selectAll = h('input', { type: 'checkbox' });
  const syncSelectAll = () => {
    const checked = rows.filter(({ checkbox }) => checkbox.checked).length;
    selectAll.checked = checked === rows.length;
    selectAll.indeterminate = checked > 0 && checked < rows.length;
  };
  syncSelectAll();
  selectAll.addEventListener('change', () => {
    for (const { checkbox } of rows) checkbox.checked = selectAll.checked;
  });
  const list = h('div', { class: 'replace-image-uses' }, ...rows.map(({ label }) => label));
  list.addEventListener('change', syncSelectAll);
  await openDialog({
    title,
    body: [h('p', { class: 'dialog-message' }, tr('Отметьте слои, в которых нужно заменить изображение.')),
      h('label', { class: 'replace-image-all' }, selectAll, tr('Выбрать все слои')), list],
    confirm: tr('Выбрать изображение…'),
    cancel: tr('Отмена'),
    focus: () => selectAll,
    validate: () => rows.some(({ checkbox }) => checkbox.checked) ? null : tr('Отметьте хотя бы один слой'),
    submit: async () => {
      const file = (await pickImageFiles())[0];
      if (!file) return null;
      if (file.type.startsWith('video/')) return tr('Выберите файл изображения');
      let image;
      try {
        image = await readImageFile(file);
      } catch {
        return tr('Не удалось открыть изображение: формат не поддерживается браузером');
      }
      if (editor.doc !== doc || doc.readOnly) return null;
      const targets = rows.filter(({ id, checkbox }) => checkbox.checked && editable(id) && paints(id).length);
      if (!targets.length) return tr('Нет доступных слоёв с этим изображением');
      editor.commit(title, (tx) => {
        const imageHash = tx.addBlob(image.bytes, image.mime);
        for (const { id } of targets) {
          for (const key of paints(id)) {
            tx.set(id, key, doc.get(id, key).map((paint) => {
              if (!matches(paint) || paint.imageHash === imageHash) return paint;
              // Crop and eraser history reference the previous bitmap.
              const { crop, eraseSource, ...settings } = paint;
              return { ...settings, imageHash };
            }));
          }
        }
      });
      return null;
    },
  });
}
