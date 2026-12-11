// A layout from a description (FEAT-172), the editor's side: the server asks
// the language model (packages/server/src/ai-layout.ts) and passes its page on
// as it is written; here the text is gathered and the HTML is cut out of it,
// for the HTML import to turn into layers. A layout is changed the same way:
// its page goes along with the request (pictures as short placeholders — the
// model need not read megabytes of base64), the changed page comes back.

import { tr } from '#core';
import { answerKind, INVALID_LAYOUT_MESSAGE, layoutModelSeesImages, RESTRICTED_TOPIC_MESSAGE, streamLayout } from '../../../core/src/ai-layout.ts';
import { AiMissingError, ownAiForRequest, ownAiMessage, ownTransport, type OwnAiSettings } from '../own-ai.ts';

/** Bound the editor's wait even if the transport or settings lookup does not settle on abort. */
export async function runLayoutStep<T>(
  parent: AbortSignal,
  timeout: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  parent.throwIfAborted();
  const ctl = new AbortController();
  const abort = () => ctl.abort(parent.reason);
  const timer = setTimeout(() => ctl.abort(new DOMException(
    tr('Нейросеть не успела ответить. Повторите неудавшиеся правки.'), 'TimeoutError',
  )), timeout);
  parent.addEventListener('abort', abort, { once: true });
  try {
    const interrupted = new Promise<never>((_, reject) => {
      ctl.signal.addEventListener('abort', () => reject(ctl.signal.reason), { once: true });
    });
    const result = await Promise.race([interrupted, run(ctl.signal)]);
    ctl.signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', abort);
  }
}

/** The HTML in an answer: models sometimes add a word before it or wrap it in ``` fences. */
export function extractHtml(text: string): string {
  const start = text.search(/<!doctype html|<html[\s>]/i);
  let html = start >= 0 ? text.slice(start) : text.replace(/^[\s\S]*?```(?:html)?\s*/i, '');
  const end = html.search(/<\/html>/i);
  if (end >= 0) html = html.slice(0, end + 7);
  else html = html.replace(/```[\s\S]*$/, '');
  return html.trim();
}

/** What the model is busy with, by the latest thing in its text: for the caption under the waiting preview. */
const STAGES: [RegExp, string][] = [
  [/<style/gi, tr('Подбираю цвета и шрифты…')],
  [/border-radius/gi, tr('Скругляю углы…')],
  [/box-shadow/gi, tr('Кладу мягкие тени…')],
  [/gradient\(/gi, tr('Смешиваю градиенты…')],
  [/display:\s*grid/gi, tr('Расчерчиваю сетку…')],
  [/@media/gi, tr('Думаю о маленьких экранах…')],
  [/<body/gi, tr('Начинаю вёрстку…')],
  [/<header|class="[^"]*header/gi, tr('Рисую шапку…')],
  [/<nav/gi, tr('Расставляю меню…')],
  [/<h1/gi, tr('Пишу главный заголовок…')],
  [/<button|class="[^"]*btn/gi, tr('Добавляю кнопки…')],
  [/<svg/gi, tr('Рисую иконки…')],
  [/<img|class="[^"]*(?:photo|image|img)/gi, tr('Ставлю картинки…')],
  [/class="[^"]*card/gi, tr('Раскладываю карточки…')],
  [/<table/gi, tr('Заполняю таблицу…')],
  [/<form|<input/gi, tr('Собираю форму…')],
  [/<footer|class="[^"]*footer/gi, tr('Подвал — почти готово…')],
];

export function layoutStage(text: string): string {
  let best = tr('Продумываю, что будет на экране…');
  let at = -1;
  for (const [re, caption] of STAGES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let last = -1;
    while ((m = re.exec(text))) last = m.index;
    if (last > at) {
      at = last;
      best = caption;
    }
  }
  return best;
}

/** While the model changes a layout: what the status line says in turn, so the wait is not dull. */
export function workPhrases(): string[] {
  return [
    tr('Не дышать: работают маги.'),
    tr('Двигаем пиксели силой мысли…'),
    tr('Нейросеть закатала рукава…'),
    tr('Ищем, куда спрятался нужный отступ…'),
    tr('Уговариваем кнопки стать круглее…'),
    tr('Шепчем макету правильные слова…'),
    tr('Подкручиваем винтики в CSS…'),
    tr('Тише, нейросеть сосредоточилась…'),
    tr('Переставляем блоки, как мебель…'),
    tr('Сверяемся с внутренним дизайнером…'),
    tr('Рисуем, стираем, снова рисуем…'),
    tr('Кофе налит, правка в пути…'),
  ];
}

/** The line being written now, for the ticker under the waiting preview. */
export function lastCodeLine(text: string): string {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (line && line !== '```html' && line !== '```') return line.length > 90 ? `${line.slice(0, 90)}…` : line;
  }
  return '';
}

/**
 * Spaces in the copy match any spaces in the page, including none, and a line
 * break after a tag matches a copy that glued the tags together. The model
 * rarely reproduces the page's whitespace, and a miss left the old rules in place.
 */
function loosePattern(text: string): RegExp {
  const parts = text.trim().split(/\s+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/>/g, '>\\s*'));
  return new RegExp(parts.join('\\s*'));
}

export interface EditResult {
  html: string;
  /** Blocks applied, and those whose SEARCH was not found in the page. */
  applied: number;
  missed: number;
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g;

/** What a tag does to the nesting: +1 opens an element, −1 closes one, 0 neither (void, «/>», a comment). */
function tagStep(m: RegExpExecArray): number {
  if (!m[2] || m[3] || VOID_TAGS.has(m[2].toLowerCase())) return 0;
  return m[1] ? -1 : 1;
}

/** Elements a piece of a page leaves open (less than zero — closes ones opened before it). */
function tagBalance(text: string): number {
  let n = 0;
  for (const m of text.matchAll(TAG)) n += tagStep(m);
  return n;
}

/** Where the piece of the page from `start` (now to `end`) has `target` elements open — past the closing tags that follow; −1 if it never does. */
function extendTo(html: string, start: number, end: number, target: number): number {
  let open = tagBalance(html.slice(start, end));
  const re = new RegExp(TAG.source, 'g');
  re.lastIndex = end;
  for (let m = re.exec(html); m && open > target; m = re.exec(html)) {
    open += tagStep(m);
    if (open === target) return m.index + m[0].length;
  }
  return -1;
}

/** Each place the piece is in the page: exactly, or else with other spacing. */
function occurrences(html: string, search: string): { start: number; end: number; loose: boolean }[] {
  const out: { start: number; end: number; loose: boolean }[] = [];
  for (let at = html.indexOf(search); at >= 0; at = html.indexOf(search, at + 1)) out.push({ start: at, end: at + search.length, loose: false });
  if (out.length) return out;
  const re = new RegExp(loosePattern(search).source, 'g');
  for (const m of html.matchAll(re)) out.push({ start: m.index, end: m.index + m[0].length, loose: true });
  return out;
}

/**
 * The model's answer to a change request applied to the page: «<<<<<<< SEARCH … ======= …
 * >>>>>>> REPLACE» blocks, each found exactly (or with other spacing) and replaced. An answer
 * that is a whole page after all is taken as it is; null — neither (nothing usable came).
 *
 * The blocks are found in the page as it was and in page order, as the model is asked to give
 * them: a piece that is there more than once is the one after the previous block (not always the
 * first on the page, which put the change into another section), and a block never finds the
 * text another block has just put in. A block whose SEARCH is only the first line of a section
 * while its REPLACE is the whole new section takes the old section to its end — else the new one
 * came on top of the old one's content. A block that would still break the nesting is not applied.
 */
export { redrawSlide as deckRedraw } from '../../../core/src/ai-layout.ts';

function factTokens(html: string): string[] {
  const text = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').toLowerCase();
  return [...new Set(text.match(/[a-zа-яё0-9][a-zа-яё0-9._-]{2,}/gi) ?? [])];
}

/** The redraw kept the rows: the long ids stay, and a share of the words stays. */
function keepsFacts(page: string, next: string): boolean {
  const origin = factTokens(page);
  const numbers = origin.filter((token) => /\d/.test(token) && token.length >= 4);
  const words = origin.filter((token) => !/\d/.test(token) && token.length >= 6);
  const got = new Set(factTokens(next));
  const numbersOk = numbers.length < 2 || numbers.filter((token) => got.has(token)).length / numbers.length >= 0.5;
  const wordsOk = words.length < 4 || words.filter((token) => got.has(token)).length / words.length >= 0.25;
  // The row ids are the check. Wording may be tightened when those ids stayed.
  if (numbers.length >= 2) return numbersOk && wordsOk;
  return wordsOk;
}

/**
 * A slide comes back as a whole page. The layer export is longer than a clean
 * slide, so length is not the test. A page that dropped the rows is refused.
 * A closed <main> is enough: the model often skips the outer html tags.
 */
export function takeSlideRewrite(page: string, answer: string): EditResult | null {
  let html = extractHtml(answer);
  if (!/<\/html>/i.test(html)) {
    const main = html.match(/<main\b[\s\S]*<\/main>/i);
    if (!main) return null;
    html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${main[0]}</body></html>`;
  }
  if (!/<(main|body|table)[\s>]/i.test(html)) return null;
  if (!keepsFacts(page, html)) return null;
  return { html, applied: 1, missed: 0 };
}

export function applyEdits(page: string, answer: string, strict = false): EditResult | null {
  // Markers only as whole lines: a CSS comment like «/* ===== Меню ===== */» is not a divider.
  const blocks = [...answer.replace(/\r\n/g, '\n').matchAll(/^<{5,}[ \t]*SEARCH[ \t]*\n([\s\S]*?)\n?^={5,}[ \t]*\n([\s\S]*?)\n?^>{5,}[ \t]*REPLACE[ \t]*$/gm)];
  if (!blocks.length) {
    // A whole page, however much shorter than the layer export. A fragment is not a page.
    return takeSlideRewrite(page, answer);
  }
  const edits = blocks.map(([, search, replace]) => ({ search: search!, replace: replace! }));
  // Blocks that open and close as many elements together as apart (an opening tag removed in one, its closing in another) are taken as they are.
  const consistent = edits.reduce((n, e) => n + tagBalance(e.search) - tagBalance(e.replace), 0) === 0;
  const done: { start: number; end: number; text: string }[] = [];
  const left: typeof edits = [];
  let missed = 0;
  let cursor = 0;
  for (const e of edits) {
    if (!e.search.trim()) {
      missed++;
      continue;
    }
    const free = occurrences(page, e.search).filter((o) => !done.some((d) => o.start < d.end && d.start < o.end));
    if (strict && free.length !== 1) {
      missed++;
      continue;
    }
    const at = free.find((o) => o.start >= cursor) ?? free[0];
    if (!at) {
      left.push(e);
      continue;
    }
    const text = at.loose ? e.replace.trim() : e.replace;
    let end = at.end;
    const want = tagBalance(text);
    const has = tagBalance(page.slice(at.start, end));
    if (want !== has && !consistent) {
      if (strict) return null;
      end = want < has ? extendTo(page, at.start, end, want) : -1;
      if (end < 0 || done.some((d) => at.start < d.end && d.start < end)) {
        missed++;
        continue;
      }
    }
    done.push({ start: at.start, end, text });
    cursor = end;
  }
  let html = page;
  for (const d of [...done].sort((a, b) => b.start - a.start)) html = html.slice(0, d.start) + d.text + html.slice(d.end);
  let applied = done.length;
  // Not in the page as it was: perhaps in what an earlier block put in (only where it is once).
  for (const e of left) {
    const at = occurrences(html, e.search);
    if (at.length !== 1) {
      missed++;
      continue;
    }
    html = html.slice(0, at[0]!.start) + (at[0]!.loose ? e.replace.trim() : e.replace) + html.slice(at[0]!.end);
    applied++;
  }
  return { html, applied, missed };
}

/** Reject truncated, partial and unsolicited full-page responses for focused edits. */
export function acceptLayoutEdit(page: string, answer: string, allowRewrite: boolean): EditResult | null {
  const markers = [...answer.matchAll(/^<{5,}[ \t]*SEARCH[ \t]*$/gm)].length;
  if (!markers) return allowRewrite ? takeSlideRewrite(page, answer) : null;
  const result = applyEdits(page, answer, true);
  if (!result || result.missed || result.applied !== markers || result.html === page || tagBalance(result.html) !== tagBalance(page)) return null;
  return result;
}

/** Pictures (data: URLs) in a page become «cs-img:N» placeholders; `restore` puts them back into the model's answer. */
export function packPictures(html: string): { html: string; restore: (answer: string) => string } {
  const pictures: string[] = [];
  const packed = compactMarkup(html).replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, (url) => {
    let i = pictures.indexOf(url);
    if (i < 0) i = pictures.push(url) - 1;
    return `cs-img:${i}`;
  });
  return { html: packed, restore: (answer) => answer.replace(/cs-img:(\d+)/g, (m, n: string) => pictures[Number(n)] ?? m) };
}

/**
 * Comments and indentation are not part of the design. Tags stay on their own lines:
 * the edit format asks the model to copy lines, and a page glued into one line
 * made those copies miss, so a restyle applied only halfway and left extra rules.
 */
export function compactMarkup(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

/** Colors and the rules that set them, not the whole previous answer. Later slides were receiving that answer in full. */
export function styleDigest(answer: string): string {
  const applied = answer.replace(/^<{5,}[ \t]*SEARCH[ \t]*\n[\s\S]*?\n?^={5,}[ \t]*\n/gm, '');
  const css = [...applied.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1] ?? '').join('\n');
  const source = (css || applied).replace(/\/\*[\s\S]*?\*\//g, '');
  const colors = [...new Set([...source.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]{1,40}\)/g)].map((match) => match[0]))].slice(0, 12);
  const rules = source.split('}')
    .map((rule) => rule.replace(/border-(?:top|right|bottom|left)\s*:[^;}]*/gi, '').replace(/\s+/g, ' ').trim())
    .filter((rule) => /(?:^|[^\w-])(?:color|background|font|padding|gap|radius)\b/i.test(rule))
    .slice(0, 20);
  return [colors.length ? `colors: ${colors.join(', ')}` : '', rules.join('\n')].filter(Boolean).join('\n').slice(0, 1500);
}

/** A layer's name from the description: its first words. */
export function promptName(prompt: string): string {
  const line = prompt.trim().split('\n')[0]!.replace(/\s+/g, ' ');
  if (line.length <= 40) return line;
  const cut = line.slice(0, 40);
  const space = cut.lastIndexOf(' ');
  return `${(space > 20 ? cut.slice(0, space) : cut).replace(/[\s,.;:—-]+$/, '')}…`;
}

/**
 * Asks the server for a page by the description (with `base` — that page
 * changed by it); `onText` gets the whole text so far each time a piece comes.
 * `slide` — the size to use for each slide in a presentation.
 * Resolves with the final text.
 */
export async function generateLayout(prompt: string, width: number, signal: AbortSignal, onText: (text: string) => void, base?: string, files: { name: string; text: string }[] = [], slide?: { w: number; h: number }, height?: number, slideContext?: string, images: { name: string; url: string }[] = []): Promise<string> {
  const own = await ownAiForRequest();
  signal.throwIfAborted();
  if (own) return ownLayout(own, prompt, width, signal, onText, base, files, slide, height, slideContext, images);
  let res: Response;
  try {
    res = await fetch('/api/ai/layout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CS': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, width, base, files, slide, height, slideContext, ...(images.length ? { images } : {}) }),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(tr('Нет связи с сервером Симметрики'));
  }
  if (!res.ok) {
    if (res.status === 401) throw new AiMissingError(tr('Макеты по описанию делает нейросеть. Войдите в аккаунт или укажите свою нейросеть в Настройках.'));
    // No server (the macOS app, a file host) or one without a neural network.
    if (res.status === 404) throw new AiMissingError();
    const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
    if (res.status === 503 && body?.error === 'ai_off') throw new AiMissingError();
    if (body?.error === 'restricted_topic') throw new Error(tr(RESTRICTED_TOPIC_MESSAGE));
    if (body?.error === 'invalid_layout') throw new Error(tr(INVALID_LAYOUT_MESSAGE));
    throw new Error(body?.message ?? tr('Сервер ответил ошибкой {0}', res.status));
  }
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    onText(text);
  }
  return text + decoder.decode();
}

/** The same, asked of the person's own neural network directly (own-ai.ts): the server's checks done here. */
async function ownLayout(own: OwnAiSettings, prompt: string, width: number, signal: AbortSignal, onText: (text: string) => void, base: string | undefined, files: { name: string; text: string }[], slide: { w: number; h: number } | undefined, height: number | undefined, slideContext: string | undefined, images: { name: string; url: string }[]): Promise<string> {
  if (prompt.trim().length < 3) throw new Error(tr('Опишите экран хотя бы парой слов'));
  const { config, fetcher } = ownTransport(own);
  if (images.length && !layoutModelSeesImages(config.model)) throw new Error(tr('Эта нейросеть не видит картинки. Для картинок нужна модель, которая их принимает, например DeepSeek Flash.'));
  let text = '';
  let kind: ReturnType<typeof answerKind> = null;
  try {
    let done = true;
    for await (const piece of streamLayout(config, { prompt: prompt.trim(), width: slide?.w ?? width, base, files, slide, height, slideContext, ...(images.length ? { images } : {}) }, signal, fetcher)) {
      text += piece;
      kind ??= answerKind(text, false);
      if (kind === 'off_topic' || kind === 'restricted_topic' || kind === 'other') {
        done = false;
        break;
      }
      if (kind === 'layout') onText(text);
    }
    if (done) kind ??= answerKind(text, true);
  } catch (error) {
    if (signal.aborted) throw error;
    // Too late for an error once the page has begun: the import takes a cut page too.
    if (kind !== 'layout') throw new Error(ownAiMessage(error));
  }
  if (kind === 'restricted_topic') throw new Error(tr(RESTRICTED_TOPIC_MESSAGE));
  if (kind === 'other' && text.trim()) throw new Error(tr(INVALID_LAYOUT_MESSAGE));
  if (kind === 'off_topic')
    throw new Error(base ? tr('Я помогаю только с этим макетом. Скажите, что в нём поправить, например «сделай кнопки синими».') : tr('Я помогаю только с макетами и презентациями: экраны, страницы, слайды. Опишите, что должно быть на экране, например «лендинг кофейни с меню и ценами».'));
  if (!text.trim()) throw new Error(tr('Нейросеть не ответила. Попробуйте ещё раз.'));
  onText(text);
  return text;
}
