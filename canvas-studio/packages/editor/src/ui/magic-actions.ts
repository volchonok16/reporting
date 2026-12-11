import { lang, tr } from '#core';
import { STICKY_AI_MAX, type TopicGroup } from '../../../core/src/ai-actions.ts';
import { askAiText, writableTexts } from '../ai-text.ts';
import { arrangeStickyGroups, stickyTopicText, topicStickies } from '../board-smart.ts';
import type { Editor } from '../editor.ts';
import { toastAiError } from '../own-ai.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

export async function groupStickiesByTopic(editor: Editor): Promise<void> {
  if (editor.doc.readOnly || editor.works.size) return;
  const doc = editor.doc;
  const page = editor.pageId;
  const ids = topicStickies(editor);
  if (ids.length < 2 || ids.length > STICKY_AI_MAX) {
    editor.toast(tr('Выделите от 2 до {0} стикеров с текстом.', STICKY_AI_MAX));
    return;
  }
  const texts = ids.map((id) => stickyTopicText(editor, id));
  try {
    const { groups } = await editor.track(tr('Определяю темы стикеров…'), ids, askAiText<{ groups: TopicGroup[] }>({
      task: 'stickyTopics', lang, items: texts.map((text, index) => ({ id: String(index), text: text.slice(0, 180) })),
    }));
    if (groups.length < 2) {
      editor.toast(tr('У выделенных стикеров одна общая тема.'));
      return;
    }
    const approved = await openDialog({
      title: tr('Группировка по темам'),
      body: [h('ul', { class: 'magic-result-list' }, ...groups.map((group) => h('li', {}, tr('{0} · {1} шт.', group.title, group.ids.length))))],
      confirm: tr('Создать разделы'),
      cancel: tr('Отмена'),
    });
    if (!approved || editor.doc !== doc || editor.pageId !== page || doc.readOnly) return;
    const selected = new Set(topicStickies(editor));
    if (ids.some((id, index) => !selected.has(id) || stickyTopicText(editor, id) !== texts[index])) {
      editor.toast(tr('Выделение или текст стикеров изменились. Запустите группировку ещё раз.'));
      return;
    }
    arrangeStickyGroups(editor, groups.map((group) => ({ name: group.title, ids: group.ids.map((id) => ids[Number(id)]!) })), tr('Сгруппировать стикеры по темам'));
  } catch (error) {
    toastAiError(editor, error);
  }
}

export async function checkScreenStates(editor: Editor): Promise<void> {
  const [frame, second] = editor.topLevelSelection();
  if (editor.doc.readOnly || editor.works.size) return;
  if (!frame || second || editor.doc.type(frame) !== 'FRAME') {
    editor.toast(tr('Выделите экран с текстовыми слоями.'));
    return;
  }
  const doc = editor.doc;
  const page = editor.pageId;
  const items = writableTexts(editor, [frame]).slice(0, 24).map((id, index) => ({ id: String(index), text: doc.get(id, 'characters').trim().slice(0, 180) }));
  if (!items.length) {
    editor.toast(tr('Выделите экран с текстовыми слоями.'));
    return;
  }
  try {
    const { checks } = await editor.track(tr('Проверяю состояния экрана…'), [frame], askAiText<{ checks: string[] }>({
      task: 'screenStates', lang, screen: doc.get(frame, 'name'), items,
    }));
    if (editor.doc !== doc || editor.pageId !== page || !doc.store.isAlive(frame)) return;
    await openDialog({
      title: tr('Состояния экрана'),
      body: checks.length
        ? [h('p', { class: 'dialog-hint' }, tr('Что стоит проверить в сценарии')), h('ul', { class: 'magic-result-list' }, ...checks.map((check) => h('li', {}, check)))]
        : [h('p', { class: 'dialog-message' }, tr('По тексту экрана дополнительных проверок нет.'))],
      confirm: tr('Готово'),
      cancel: null,
    });
  } catch (error) {
    toastAiError(editor, error);
  }
}
