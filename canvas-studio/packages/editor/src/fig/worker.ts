import { serialize, setEnvironmentLanguage, type Lang } from '#core';
import { FigError, readFig } from './archive.ts';
import { convertFig, type FigImportResult } from './convert.ts';

export type FigWorkerResult =
  | { ok: true; board: boolean; snapshot: string; details: Omit<FigImportResult, 'doc'> }
  | { ok: false; invalid: boolean; phase: 'read' | 'convert'; message: string };

const worker = globalThis as unknown as {
  onmessage: ((event: MessageEvent<{ file: File; name: string; locale: Lang }>) => void) | null;
  postMessage: (result: FigWorkerResult) => void;
};

worker.onmessage = async ({ data: { file, name, locale } }) => {
  setEnvironmentLanguage(locale);
  let phase: 'read' | 'convert' = 'read';
  try {
    const archive = await readFig(new Uint8Array(await file.arrayBuffer()));
    const board = archive.kind === 'figjam';
    phase = 'convert';
    const { doc, ...details } = convertFig(archive, name, board);
    worker.postMessage({ ok: true, board, snapshot: serialize(doc), details });
  } catch (error) {
    worker.postMessage({ ok: false, invalid: error instanceof FigError, phase, message: error instanceof Error ? error.message : String(error) });
  }
};
