import { tr } from '#core';
import { coverVisualSkips, parseTextRequest, SLIDE_PLAN_MAX, TEXT_MAX, type SlideEditPlan } from '../../../core/src/ai-text.ts';
import { askAiText } from '../ai-text.ts';
import { parseHtml } from './prepare.ts';

export async function planSlideEdits(
  brief: string,
  boards: readonly { name: string; html: string }[],
  attachments: readonly { name: string; text: string }[],
  signal: AbortSignal,
): Promise<(string | null)[]> {
  if (boards.length > SLIDE_PLAN_MAX) throw new Error(tr('За один раз можно проанализировать до {0} слайдов.', SLIDE_PLAN_MAX));
  const references = attachments.map(({ name, text }) => `${name}: ${text.slice(0, 2000)}`).join('\n').slice(0, 2000);
  const names = boards.map(({ name }, index) => `${index + 1}. ${name.replace(/\s+/g, ' ').slice(0, 60)}`);
  const texts = boards.map(({ html }) => {
    const colors = [...new Set([...html.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((match) => match[0].toLowerCase()))].slice(0, 8);
    const { body } = parseHtml(html);
    for (const element of body.querySelectorAll('script, style, template, [hidden], [aria-hidden="true"]')) element.remove();
    const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.replace(/\s+/g, ' ').trim();
      if (text) parts.push(text);
    }
    const look = colors.length ? `Цвета сейчас: ${colors.join(', ')}. ` : '';
    return look + parts.join(' ');
  });
  const request = { task: 'slideEditPlan', brief, references, slides: names };
  // Bound the serialized request while preserving every slide, including those with little text.
  let low = 0;
  let high = TEXT_MAX;
  while (low < high) {
    const limit = Math.ceil((low + high) / 2);
    const slides = names.map((name, i) => `${name}\n${texts[i]!.slice(0, limit)}`);
    if (JSON.stringify({ ...request, slides }).length <= TEXT_MAX) low = limit;
    else high = limit - 1;
  }
  request.slides = names.map((name, i) => `${name}\n${texts[i]!.slice(0, low)}`);
  if (!parseTextRequest(request)) throw new Error(tr('Не удалось подготовить презентацию к анализу. Сократите описание правок.'));
  const { guidance, edits: planned } = await askAiText<SlideEditPlan>(request, signal);
  const edits = coverVisualSkips(brief, planned);
  return edits.map((edit, i) => {
    if (edit === null) return null;
    const neighbors = [i - 1, i + 1].filter((index) => index >= 0 && index < boards.length)
      .map((index) => ({ original: request.slides[index]!.slice(0, 400), plannedEdit: edits[index] }));
    return JSON.stringify({ slide: names[i], guidance, edit, neighbors });
  });
}
