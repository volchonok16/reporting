import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardTextOf } from '#components';
import { ApproximateTextMeasurer } from '#layout';
import { askText, checkAnswer, parseAnswer, parseTextRequest } from '../../core/src/ai-text.ts';
import type { DraftSlide } from '../../core/src/ai-actions.ts';
import { createBoardDocument, createSticky } from '../src/board.ts';
import { arrangeStickyGroups, topicStickies } from '../src/board-smart.ts';
import { Editor } from '../src/editor.ts';
import { createSlidesDocument, setSlideFormat, slideIds, slideSize } from '../src/slides.ts';
import { smartActions } from '../src/smart.ts';
import { addDraftSlides } from '../src/ui/slide-draft-dialog.ts';

test('Magic validates short answers and resolves references only from the request', () => {
  const items = [{ id: '0', text: 'Вход' }, { id: '1', text: 'Поиск' }, { id: '2', text: 'Выход' }];
  const board = parseTextRequest({ task: 'stickyTopics', items })!;
  assert.equal(checkAnswer(board, { groups: [{ title: 'Вход и выход', ids: ['0', '2'] }] }), null);
  assert.deepEqual(checkAnswer(board, { groups: [{ title: 'Учётная запись', ids: ['0', '2', '2'] }, { title: 'Поиск', ids: ['1', '2', '9'] }] }), {
    groups: [{ title: 'Учётная запись', ids: ['0', '2'] }, { title: 'Поиск', ids: ['1'] }],
  });
  const summary = parseTextRequest({ task: 'testSummary', items })!;
  assert.equal(checkAnswer(summary, { findings: [{ text: 'Без основания', ids: ['9'] }] }), null);
  assert.deepEqual(checkAnswer(summary, { findings: [{ text: 'Вывод', ids: ['1', '9'] }] }), { findings: [{ text: 'Вывод', ids: ['1'] }] });
  assert.deepEqual(checkAnswer(summary, { findings: [] }), { findings: [] });
  const deck = parseTextRequest({ task: 'slideDraft', brief: 'План запуска', count: 3 })!;
  assert.equal(checkAnswer(deck, { slides: [{ title: 'План запуска', body: 'Три этапа' }] }), null);
});

test('Magic presentation draft appends editable themed slides as one undo step', () => {
  const doc = createSlidesDocument('Итоги');
  const editor = new Editor(doc, new ApproximateTextMeasurer());
  const page = editor.pageId;
  const before = slideIds(doc, page);
  assert.ok(smartActions(editor).actions.some(({ command }) => command === 'smart.slideDraft'));
  const slides = addDraftSlides(editor, [
    { title: 'Итоги', body: 'Для команды' },
    { title: 'Запуск', body: 'Данные за квартал' },
    { title: 'Дальше', body: 'Следующий шаг' },
  ]);
  assert.deepEqual(slideIds(doc, page), [...before, ...slides]);
  const text = doc.children(slides[1]!).filter((id) => doc.type(id) === 'TEXT');
  assert.deepEqual(text.map((id) => doc.get(id, 'characters')), ['Запуск', 'Данные за квартал']);
  assert.ok(doc.get(text[0]!, 'textStyleId'));
  assert.equal(doc.get(slides[1]!, 'width'), slideSize(doc, page).w);
  editor.undo();
  assert.deepEqual(slideIds(doc, page), before);
});

test('Presentation from the Simmetrika brief renders varied editable layouts in a portrait file', async () => {
  const brief = 'Сделай красивую презентацию аналога фигмы simmetrika.online';
  const req = parseTextRequest({ task: 'slideDraft', brief, count: 4 })!;
  const modelAnswer = { slides: [
    { title: 'simmetrika.online', body: 'Графический редактор для совместной работы' },
    { title: 'Дизайн прямо в браузере', body: 'Создавайте макеты в браузере.', layout: 'feature' },
    { title: 'Работа над дизайном в команде', body: 'Два способа работать вместе', layout: 'cards', cards: [
      { title: 'Общий файл', body: 'Работайте над одним макетом.' },
      { title: 'Обсуждение', body: 'Согласовывайте решения вместе.' },
    ] },
    { title: 'Начните с первого макета', body: 'Откройте simmetrika.online.', layout: 'statement' },
  ] };
  const response = await askText({ url: 'https://example.test/v1', key: 'test', model: 'test' }, req, new AbortController().signal,
    async (_url, options) => {
      const { messages } = JSON.parse(String(options?.body));
      if (messages[0].content.includes('Classify')) return Response.json({ choices: [{ message: { content: 'ALLOW' } }] });
      assert.match(messages[0].content, /visually varied/);
      assert.ok(messages[1].content.includes(brief));
      return Response.json({ choices: [{ message: { content: JSON.stringify(modelAnswer) } }] });
    });
  const answer = checkAnswer(req, parseAnswer(response)!) as { slides: DraftSlide[] };
  assert.deepEqual(answer.slides, modelAnswer.slides);
  const doc = createSlidesDocument('Simmetrika');
  const editor = new Editor(doc, new ApproximateTextMeasurer());
  setSlideFormat(editor, { w: 1080, h: 1920 });
  const slides = addDraftSlides(editor, answer.slides);
  const layers = slides.map((id) => doc.children(id));
  assert.ok(layers[0]!.some((id) => doc.type(id) === 'ELLIPSE'));
  assert.ok(layers[1]!.filter((id) => doc.type(id) === 'RECTANGLE').length > 3);
  assert.deepEqual(layers[2]!.filter((id) => doc.type(id) === 'TEXT').map((id) => doc.get(id, 'characters')),
    ['Работа над дизайном в команде', 'Два способа работать вместе', 'Общий файл', 'Работайте над одним макетом.', 'Обсуждение', 'Согласовывайте решения вместе.']);
  for (const layer of layers.flat().filter((id) => doc.type(id) === 'TEXT')) {
    assert.ok(doc.get(layer, 'x') + doc.get(layer, 'width') <= 1080);
    assert.ok(doc.get(layer, 'y') + doc.get(layer, 'height') <= 1920);
  }
});

test('Magic board groups checked selections in named sections and can undo the move', () => {
  const doc = createBoardDocument('Доска');
  const editor = new Editor(doc, new ApproximateTextMeasurer());
  const a = createSticky(editor, { x: 200, y: 200 });
  const b = createSticky(editor, { x: 500, y: 200 });
  editor.commit('Тексты', (tx) => {
    tx.set(boardTextOf(doc, a)!, 'characters', 'Регистрация');
    tx.set(boardTextOf(doc, b)!, 'characters', 'Поиск');
  });
  editor.setSelection([a, b]);
  assert.deepEqual(topicStickies(editor), [a, b]);
  assert.equal(smartActions(editor).actions[0]?.command, 'smart.stickyTopics');
  arrangeStickyGroups(editor, [{ name: 'Аккаунт', ids: [a] }, { name: 'Навигация', ids: [b] }], 'Сгруппировать');
  assert.equal(doc.get(doc.parent(a)!, 'name'), 'Аккаунт');
  assert.equal(doc.get(doc.parent(b)!, 'name'), 'Навигация');
  editor.undo();
  assert.equal(doc.parent(a), editor.pageId);
  assert.equal(doc.parent(b), editor.pageId);
});

test('AI text and notes preserve edits made while the model is answering', async () => {
  const { writeNotes, writeTexts } = await import('../src/ai-text.ts');
  const doc = createSlidesDocument('Concurrent AI edits');
  const editor = new Editor(doc, new ApproximateTextMeasurer());
  const slide = slideIds(doc, editor.pageId)[0]!;
  const [title, subtitle] = doc.children(slide).filter((id) => doc.type(id) === 'TEXT') as [string, string];
  const confirm = async () => true;
  let duringRequest = () => {};
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const { task } = JSON.parse(String(options?.body));
    duringRequest();
    return Response.json(task === 'texts' ? { texts: { '0': 'AI title', '1': 'AI subtitle' } } : { notes: 'AI notes' });
  };
  try {
    duringRequest = () => editor.commit('Manual edit', (tx) => tx.set(title, 'characters', 'Manual title'));
    assert.equal(await writeTexts(editor, [slide], '', confirm), 1);
    assert.equal(doc.get(title, 'characters'), 'Manual title');
    assert.equal(doc.get(subtitle, 'characters'), 'AI subtitle');
    duringRequest = () => editor.commit('Concurrent note', (tx) => tx.set(slide, 'slide', { notes: 'New shared note' }));
    await assert.rejects(writeNotes(editor, slide, '', () => true, confirm), /Заметки изменились/);
    assert.equal(doc.get(slide, 'slide')?.notes, 'New shared note');
    duringRequest = () => {};
    await assert.rejects(writeNotes(editor, slide, 'New shared note', () => false, confirm), /Заметки изменились/);
    assert.equal(doc.get(slide, 'slide')?.notes, 'New shared note');
    await writeNotes(editor, slide, 'New shared note', () => true, confirm);
    assert.equal(doc.get(slide, 'slide')?.notes, 'AI notes');
  } finally {
    globalThis.fetch = fetchBefore;
  }
});
