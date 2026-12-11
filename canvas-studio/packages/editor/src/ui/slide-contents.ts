import { tr, type NodeId } from '#core';
import type { Editor } from '../editor.ts';
import { insertSlideContents, slideIds, slideInfo } from '../slides.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

export async function openSlideContents(editor: Editor, after: NodeId | null): Promise<NodeId | null> {
  const { doc, pageId } = editor;
  if (doc.readOnly) return null;
  const rows = slideIds(doc, pageId).map((id, index) => {
    const skipped = !!slideInfo(doc, id).skip;
    const initial = doc.get(id, 'slideChapter');
    const field = h('input', { type: 'checkbox', checked: initial, disabled: skipped });
    const label = h('label', {}, field, h('span', {},
      `${index + 1}. ${doc.get(id, 'name')}`, skipped ? ` (${tr('Скрыт в показе')})` : ''));
    return { id, initial, field, label };
  });
  const title = tr('Вставить оглавление');
  let inserted: NodeId | null = null;
  await openDialog({
    title,
    body: [h('p', { class: 'dialog-message' }, tr('Отметьте слайды, с которых начинаются главы. Пункты оглавления открывают эти слайды в режиме показа.')),
      h('div', { class: 'slide-contents-options' }, ...rows.map(({ label }) => label))],
    confirm: tr('Вставить оглавление'), cancel: tr('Отмена'),
    focus: () => rows.find(({ field }) => !field.disabled)?.field ?? null,
    submit: async () => {
      if (editor.doc !== doc || editor.pageId !== pageId || doc.readOnly) return null;
      const slides = slideIds(doc, pageId);
      const marked = new Map(rows.filter(({ field, initial }) => !field.disabled && field.checked !== initial).map(({ id, field }) => [id, field.checked]));
      const chapters = slides.filter((id) => !slideInfo(doc, id).skip && (marked.get(id) ?? doc.get(id, 'slideChapter')));
      if (!chapters.length) return tr('Отметьте хотя бы один слайд.');
      inserted = editor.commit(title, (tx) => {
        for (const id of slides) {
          const checked = marked.get(id);
          if (checked !== undefined && !slideInfo(doc, id).skip) tx.set(id, 'slideChapter', checked);
        }
        return insertSlideContents(doc, tx, pageId, chapters, after && slides.includes(after) ? after : null);
      });
      return null;
    },
  });
  return inserted;
}
