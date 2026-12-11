// Import from Figma: a .fig ("File → Save local copy" in Figma) becomes a new
// file. Reading, decompressing and converting all happen in the browser.

import { deserialize, lang, LIMITS, tr, type Document, type FigImportReport, type NodeId } from '#core';
import { refreshBoard } from '#components';
import { CanvasTextMeasurer } from '#render';
import { embedGoogleFamilies } from '../fonts.ts';
import { isFontAvailable } from '../ui/font-picker.ts';
import { FigError, readFig } from './archive.ts';
import { convertFig, type FigImportResult } from './convert.ts';
import type { FigWorkerResult } from './worker.ts';

/** A .fig by its name or its first bytes (a ZIP or "fig-kiwi"). */
export async function isFigFile(file: File): Promise<boolean> {
  if (/\.(fig|jam)$/i.test(file.name)) return true;
  const head = new TextDecoder().decode(new Uint8Array(await file.slice(0, 8).arrayBuffer()));
  return head === 'fig-kiwi' || head === 'fig-jam.';
}

export interface FigImport {
  doc: Document;
  report: FigImportReport;
}

export type { FigImportReport } from '#core';

function readError(invalid: boolean, message: string): Error {
  return new Error(invalid ? tr('Это не файл Figma или он повреждён. Сохраните его в Figma заново: «Файл → Сохранить локальную копию».') : tr('Не удалось прочитать файл Figma: {0}', message));
}

async function importInWorker(file: File, name: string): Promise<FigWorkerResult | null> {
  if (typeof Worker === 'undefined') return null;
  const extension = new URL(import.meta.url).pathname.endsWith('.ts') ? 'ts' : 'js';
  let worker: Worker;
  try {
    worker = new Worker(new URL(`./worker.${extension}`, import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  try {
    return await new Promise<FigWorkerResult | null>((resolve) => {
      worker.onmessage = (event: MessageEvent<FigWorkerResult>) => resolve(event.data);
      worker.onerror = (event) => { event.preventDefault(); resolve(null); };
      worker.onmessageerror = () => resolve(null);
      try { worker.postMessage({ file, name, locale: lang }); } catch { resolve(null); }
    });
  } finally {
    worker.terminate();
  }
}

async function convertFile(file: File, name: string): Promise<{ board: boolean; result: FigImportResult }> {
  const worker = await importInWorker(file, name);
  if (worker?.ok) return { board: worker.board, result: { ...worker.details, doc: deserialize(worker.snapshot) } };
  if (worker && !worker.ok) throw worker.phase === 'read' ? readError(worker.invalid, worker.message) : new Error(worker.message);
  let archive;
  try {
    archive = await readFig(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    throw readError(error instanceof FigError, error instanceof Error ? error.message : String(error));
  }
  const board = archive.kind === 'figjam';
  return { board, result: convertFig(archive, name, board) };
}

export async function importFig(file: File): Promise<FigImport> {
  const name = file.name.replace(/\.(fig|jam)$/i, '') || tr('Из Figma');
  const { board, result } = await convertFile(file, name);
  const pages = result.doc.pages().length;
  const parts = board && result.board
    ? [tr('Импортирована доска FigJam: стикеров — {0}, фигур — {1}, связей — {2}.', result.board.stickies, result.board.shapes, result.board.connectors)]
    : [tr('Импортировано из Figma: страниц — {0}, слоёв — {1}.', pages, result.count)];
  // Stickies fit their text, shapes their outline, connectors their ends: the board pass over everything.
  if (board) result.doc.transact((tx) => refreshBoard(result.doc, tx, new CanvasTextMeasurer()), { undoable: false });
  if (result.components > 0 || result.instances > 0) parts.push(tr('Компонентов: {0}, экземпляров: {1}. Связи и переопределения сохранены.', result.components, result.instances));
  if (result.styles > 0) parts.push(tr('Стилей: {0}, слои к ним привязаны.', result.styles));
  const collections = result.doc.collections();
  if (collections.length > 0) {
    const variables = collections.reduce((sum, id) => sum + result.doc.children(id).length, 0);
    parts.push(tr('Переменных: {0}, коллекций: {1}.', variables, collections.length));
  }
  const issues: FigImportReport['issues'] = [];
  if (result.unlinked > 0) issues.push({ message: tr('Экземпляров без компонента в файле: {0}. Они остались пустыми рамками.', result.unlinked), layers: result.unlinkedLayers });
  for (const [kind, count] of result.skipped) issues.push({ message: tr('Не перенесено: {0} · {1}', kind, count), layers: [] });
  if (result.missingImages > 0) issues.push({ message: tr('Картинок нет в файле: {0}. На их месте серая заливка.', result.missingImages), layers: [...result.missingImageLayers] });
  const lacking = [...result.fonts].filter((f) => !isFontAvailable(f));
  // Fonts this computer lacks come from Google Fonts when it has them: embedded, the text looks as in Figma for everyone.
  const google = lacking.length ? await embedGoogleFamilies(result.doc, lacking, false) : { embedded: [], missing: [], failed: [] };
  if (google.embedded.length > 0) parts.push(tr('Шрифты загружены из Google Fonts и встроены в файл: {0}.', google.embedded.join(', ')));
  const missing = [...google.missing, ...google.failed];
  if (missing.length > 0) {
    const families = new Set(missing);
    const layers: NodeId[] = [];
    for (const page of result.doc.pages()) result.doc.store.walk(page, (id) => {
      if (result.doc.type(id) === 'TEXT' && (families.has(result.doc.get(id, 'fontFamily')) ||
          result.doc.get(id, 'textRuns').some((run) => run.style.fontFamily && families.has(run.style.fontFamily)))) layers.push(id);
    });
    issues.push({ message: tr('Нет шрифтов на этом компьютере: {0}. Текст показан заменой, шрифт можно встроить в файл.', missing.join(', ')), layers });
  }
  const report = { summary: parts, issues: issues.map((issue) => ({ ...issue, layers: issue.layers.slice(0, LIMITS.items) })) };
  result.doc.transact((tx) => tx.set(result.doc.rootId, 'figImportReport', report), { undoable: false });
  return { doc: result.doc, report };
}
