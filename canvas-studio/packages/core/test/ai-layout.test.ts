import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BATCH_STYLE_EXAMPLE, clearLayoutReviewCache, EmptyLayoutError, layoutImageUrl, layoutInstructions, layoutMessage, layoutModelSeesImages, RESTRICTED_TOPIC, streamLayout, type AiConfig } from '../src/ai-layout.ts';
import { askText, checkAnswer, coverVisualSkips, parseAnswer, parseTextRequest } from '../src/ai-text.ts';

const config: AiConfig = { url: 'https://gateway.example/', key: 'test', model: 'test', deepSeekThinking: true };
const request = { prompt: 'Мокап оператора связи', width: 1440, height: 900 };

test('HTML references and style examples have distinct roles in layout requests', () => {
  const message = layoutMessage({ ...request, files: [
    { name: 'Референс.HTML', text: '<main>Слайд 7</main>' },
    { name: BATCH_STYLE_EXAMPLE, text: 'color: #FF3495' },
  ] });
  assert.match(message, /HTML design reference: Референс\.HTML[\s\S]+Слайд 7/);
  assert.match(message, /Style choices already made[\s\S]+#FF3495/);
  const instructions = layoutInstructions(request.width, false, undefined, request.height, true);
  assert.match(instructions, /keep its slide structure and order/);
  assert.doesNotMatch(instructions, /use a header with navigation/);
  const editInstructions = layoutInstructions(request.width, true, undefined, request.height, true);
  assert.match(editInstructions, /preserve the target dimensions and structure/);
  assert.match(editInstructions, /reuse the relevant colors/);
  const focusedSlide = layoutInstructions(1920, true, { w: 1920, h: 1080 });
  assert.match(focusedSlide, /<<<<<<< SEARCH/);
  assert.match(focusedSlide, /Preserve all existing content and table rows/);
  const slideEdit = layoutInstructions(1920, true, { w: 1920, h: 1080 }, undefined, false, true);
  assert.match(slideEdit, /ONE complete HTML document/);
  assert.match(slideEdit, /Keep every table row/);
  assert.match(slideEdit, /Do not invent a company style/);
  assert.match(slideEdit, /not a brief to restyle/);
  assert.match(slideEdit, /Never paint a block of rows black/);
  assert.doesNotMatch(slideEdit, /t2/);
  assert.doesNotMatch(slideEdit, /<<<<<<< SEARCH/);
  assert.deepEqual(coverVisualSkips('сделай корп стиль', ['заголовок', null]), ['заголовок', 'Выполни запрос на этом слайде: сделай корп стиль. Факты, числа и формулировки не меняй.']);
  assert.deepEqual(coverVisualSkips('На слайде 2 поменяй фон', [null, 'сменить фон']), [null, 'сменить фон']);
  assert.deepEqual(coverVisualSkips('убери повтор', [null, 'итог']), [null, 'итог']);
});

test('a presentation edit is planned in slide order before sending per-slide context', async () => {
  const brief = 'Убери повторы, сохрани сроки';
  const slides = ['1. Цель: автоматизация', '2. Сроки: 10 мая', '3. Вывод: автоматизация'];
  const req = parseTextRequest({ task: 'slideEditPlan', brief, slides });
  assert.equal(req?.task, 'slideEditPlan');
  assert.ok(req);
  const sent: { messages: { content: string }[] }[] = [];
  const result = { guidance: 'Общий срок 10 мая', edits: ['Оставить формулировку цели здесь', null, 'Подвести итог без повтора цели'] };
  const raw = await askText(config, req, new AbortController().signal, async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    const content = sent.length === 1 ? 'ALLOW' : JSON.stringify(result);
    return Response.json({ choices: [{ message: { content } }] });
  });
  assert.match(sent[0]!.messages[0]!.content, /change to the selected layout/);
  assert.match(sent[1]!.messages[0]!.content, /The brief is the instruction/);
  assert.deepEqual(JSON.parse(sent[1]!.messages[1]!.content).slides, slides);
  assert.deepEqual(checkAnswer(req, parseAnswer(raw)!), result);
  assert.equal(checkAnswer(req, { ...result, edits: [null] }), null);
  assert.equal(checkAnswer(req, { ...result, edits: ['', null, 'Правка'] }), null);

  const slideContext = JSON.stringify({ guidance: result.guidance, edit: result.edits[0], neighbors: [slides[1]] });
  const layout = { ...request, prompt: brief, base: '<main>Цель: автоматизация</main>', slide: { w: 1440, h: 900 }, slideContext };
  const message = layoutMessage(layout);
  assert.ok(message.includes(slideContext));
  assert.ok(message.indexOf(slideContext) < message.indexOf(`Change request, follow it exactly: ${brief}`));
  assert.ok(!layoutMessage({ ...layout, base: undefined }).includes(slideContext));
});

function upstream(finish: 'length' | 'content_filter') {
  const sent: { stream: boolean; thinking: { type: string } }[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push(body);
    if (!body.stream) return Response.json({ choices: [{ message: { content: 'ALLOW' } }] });
    if (body.thinking.type === 'enabled') return new Response([
      { choices: [{ delta: { reasoning_content: 'Internal reasoning only' } }] },
      { choices: [{ delta: {}, finish_reason: finish }] },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]');
    return new Response('data: {"choices":[{"delta":{"content":"<!DOCTYPE html><html></html>"}}]}\n\ndata: [DONE]');
  };
  return { sent, fetcher };
}

test('Flash accepts a picture and Pro does not', () => {
  assert.equal(layoutModelSeesImages('deepseek-v4-flash'), true);
  assert.equal(layoutModelSeesImages('deepseek-flash'), true);
  assert.equal(layoutModelSeesImages('deepseek-v4-pro'), false);
  assert.equal(layoutModelSeesImages('deepseek-reasoner'), false);
  assert.equal(layoutImageUrl('data:image/jpeg;base64,aaaa'), true);
  assert.equal(layoutImageUrl('https://example.com/a.png'), false);
  assert.equal(layoutImageUrl('data:image/svg+xml;base64,aaaa'), false);
});

test('a layout request with a picture sends it as an image part', async () => {
  clearLayoutReviewCache();
  const url = `data:image/png;base64,${'A'.repeat(80)}`;
  const sent: { stream?: boolean; messages: { role: string; content: unknown }[] }[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    const body = sent.at(-1)!;
    if (!body.stream) return Response.json({ choices: [{ message: { content: 'ALLOW' } }] });
    return new Response('data: {"choices":[{"delta":{"content":"<!DOCTYPE html><html></html>"}}]}\n\ndata: [DONE]');
  };
  let html = '';
  for await (const part of streamLayout(config, { ...request, images: [{ name: 'screen.png', url }] }, new AbortController().signal, fetcher)) html += part;
  assert.equal(html, '<!DOCTYPE html><html></html>');
  assert.equal(typeof sent[0]!.messages[1]!.content, 'string');
  assert.match(String(sent[0]!.messages[1]!.content), /reference image/);
  const content = sent[1]!.messages[1]!.content as { type: string; text?: string; image_url?: { url: string; detail: string } }[];
  assert.equal(content[0]!.type, 'text');
  assert.match(content[0]!.text ?? '', /screen\.png/);
  assert.equal(content[1]!.type, 'image_url');
  assert.equal(content[1]!.image_url?.url, url);
  assert.equal(content[1]!.image_url?.detail, 'high');
  assert.match(String(sent[1]!.messages[0]!.content), /reference images/);
});

test('DeepSeek retries an empty layout once without thinking, after one topic review', async () => {
  clearLayoutReviewCache();
  const { sent, fetcher } = upstream('length');
  let html = '';
  for await (const part of streamLayout(config, request, new AbortController().signal, fetcher)) html += part;
  assert.equal(html, '<!DOCTYPE html><html></html>');
  assert.deepEqual(sent.map(({ stream, thinking }) => [stream, thinking.type]), [
    [false, 'disabled'], [true, 'enabled'], [true, 'disabled'],
  ]);
});

test('a provider content filter produces a moderation result without a retry', async () => {
  clearLayoutReviewCache();
  const { sent, fetcher } = upstream('content_filter');
  let result = '';
  for await (const part of streamLayout(config, request, new AbortController().signal, fetcher)) result += part;
  assert.equal(result, RESTRICTED_TOPIC);
  assert.equal(sent.length, 2);
});

test('an edit starts without DeepSeek thinking and reviews the same brief once', async () => {
  clearLayoutReviewCache();
  const sent: { stream?: boolean; thinking?: { type: string }; max_tokens?: number }[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { stream?: boolean; thinking?: { type: string }; max_tokens?: number };
    sent.push(body);
    if (!body.stream) return Response.json({ choices: [{ message: { content: 'ALLOW' } }] });
    return new Response('data: {"choices":[{"delta":{"content":"<!DOCTYPE html><html></html>"}}]}\n\ndata: [DONE]');
  };
  const edit = { ...request, base: '<main>Было</main>' };
  let first = '';
  for await (const part of streamLayout(config, edit, new AbortController().signal, fetcher)) first += part;
  let second = '';
  for await (const part of streamLayout(config, edit, new AbortController().signal, fetcher)) second += part;
  assert.equal(first, '<!DOCTYPE html><html></html>');
  assert.equal(second, first);
  assert.deepEqual(sent.map(({ stream, thinking }) => [!!stream, thinking?.type]), [
    [false, 'disabled'], [true, 'disabled'], [true, 'disabled'],
  ]);
  assert.deepEqual(sent.filter((body) => body.stream).map((body) => body.max_tokens), [8000, 8000]);
  let slideTokens = 0;
  for await (const part of streamLayout(config, { ...edit, slide: { w: 1920, h: 1080 } }, new AbortController().signal, fetcher)) void part;
  slideTokens = sent.filter((body) => body.stream).at(-1)!.max_tokens!;
  assert.equal(slideTokens, 16000);
});

test('an edit cut off by the token limit is continued once', async () => {
  clearLayoutReviewCache();
  let streams = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { stream?: boolean; messages?: unknown[] };
    if (!body.stream) return Response.json({ choices: [{ message: { content: 'ALLOW' } }] });
    streams++;
    const content = streams === 1 ? '<<<<<<< SEARCH\nold\n=======' : '\nnew\n>>>>>>> REPLACE';
    const finish = streams === 1 ? 'length' : 'stop';
    if (streams === 2) assert.equal(body.messages?.length, 4);
    const events = [
      { choices: [{ delta: { content } }] },
      { choices: [{ delta: {}, finish_reason: finish }] },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n');
  };
  let html = '';
  for await (const part of streamLayout(config, { ...request, base: '<main>old</main>' }, new AbortController().signal, fetcher)) html += part;
  assert.equal(html, '<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE');
  assert.equal(streams, 2);
});

test('an edit cut off by the token limit is rejected when nothing closed', async () => {
  clearLayoutReviewCache();
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { stream?: boolean };
    if (!body.stream) return Response.json({ choices: [{ message: { content: 'ALLOW' } }] });
    return new Response('data: {"choices":[{"delta":{"content":"<<<<<<< SEARCH\\n"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n');
  };
  await assert.rejects(
    (async () => {
      for await (const part of streamLayout(config, { ...request, base: '<main></main>' }, new AbortController().signal, fetcher)) part;
    })(),
    (error: unknown) => error instanceof EmptyLayoutError && error.reason === 'length',
  );
});
