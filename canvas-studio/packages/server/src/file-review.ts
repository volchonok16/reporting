// Approval of a whole mockup or presentation (one round per file): «На
// согласовании», then «Принято» or «На доработке». Asked of one person who
// has the file. Kept next to the frame approvals (files/<id>/file-review.json),
// not in the document, so someone who may only comment can answer. The history
// stays when a round is withdrawn or sent again. Pure functions; the API stores
// the record and tells everyone in the file.

export type FileReviewStatus = 'REVIEW' | 'APPROVED' | 'CHANGES';

export interface FileReviewEvent {
  status: FileReviewStatus | 'WITHDRAWN';
  by: string;
  at: number;
  note?: string;
  /** Who a REVIEW round was sent to. */
  reviewer?: string;
  /** The file version saved when the round was accepted. */
  version?: string;
}

export interface FileReview {
  /** Null after a round was withdrawn: the history remains, nothing is in flight. */
  status: FileReviewStatus | null;
  by: string;
  reviewer: string;
  at: number;
  note?: string;
  approvedAt?: number;
  version?: string;
  history: FileReviewEvent[];
}

export const NOTE_LIMIT = 2000;
const HISTORY_LIMIT = 50;

export class FileReviewError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const STATUSES = new Set<FileReviewStatus>(['REVIEW', 'APPROVED', 'CHANGES']);

export function parseFileReview(text: string | null): FileReview | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as FileReview;
    if (r.status !== null && !STATUSES.has(r.status)) return null;
    if (!Array.isArray(r.history)) return null;
    return r;
  } catch {
    return null;
  }
}

const note = (v: unknown) => {
  const text = String(v ?? '').trim().slice(0, NOTE_LIMIT);
  return text || undefined;
};

/** A round, the first or another after a decision: «На согласовании». The history is kept. */
export function requestFileReview(current: FileReview | null, input: { reviewer: string; note?: unknown }, by: string, now: number): FileReview {
  const reviewer = String(input.reviewer ?? '');
  if (!reviewer) throw new FileReviewError(400, 'Выберите, кому отправить', 'no_reviewer');
  if (reviewer === by) throw new FileReviewError(400, 'Себе отправить нельзя — выберите другого человека', 'self');
  const text = note(input.note);
  const event: FileReviewEvent = { status: 'REVIEW', by, at: now, reviewer, ...(text ? { note: text } : {}) };
  return {
    status: 'REVIEW',
    by,
    reviewer,
    at: now,
    ...(text ? { note: text } : {}),
    history: [...(current?.history ?? []), event].slice(-HISTORY_LIMIT),
  };
}

/** The answer of the person asked: accepted (with the file version) or sent back (with a comment). */
export function decideFileReview(current: FileReview | null, userId: string, verdict: unknown, input: { note?: unknown; version?: string }, now: number): FileReview {
  if (!current || current.status !== 'REVIEW') throw new FileReviewError(400, 'Сейчас файл не на согласовании', 'not_review');
  if (current.reviewer !== userId) throw new FileReviewError(403, 'Ответить может только тот, кому отправили', 'forbidden');
  if (verdict !== 'approved' && verdict !== 'changes') throw new FileReviewError(400, 'Ожидалось «Принять» или «На доработку»', 'bad_verdict');
  const text = note(input.note);
  if (verdict === 'changes' && !text) throw new FileReviewError(400, 'Напишите, что доработать', 'no_note');
  const status: FileReviewStatus = verdict === 'approved' ? 'APPROVED' : 'CHANGES';
  const event: FileReviewEvent = { status, by: userId, at: now, ...(text ? { note: text } : {}), ...(input.version ? { version: input.version } : {}) };
  return {
    status,
    by: current.by,
    reviewer: current.reviewer,
    at: now,
    ...(text ? { note: text } : {}),
    ...(status === 'APPROVED' ? { approvedAt: now, ...(input.version ? { version: input.version } : {}) } : {}),
    history: [...current.history, event].slice(-HISTORY_LIMIT),
  };
}

/** Back from «На согласовании»: the history keeps who withdrew it. */
export function withdrawFileReview(current: FileReview | null, by: string, now: number): FileReview {
  if (!current) throw new FileReviewError(404, 'Согласование не начато', 'not_found');
  if (current.status !== 'REVIEW') throw new FileReviewError(400, 'Отозвать можно, пока файл на согласовании', 'not_review');
  const withdrawn: FileReviewEvent = { status: 'WITHDRAWN', by, at: now };
  return {
    status: null,
    by: current.by,
    reviewer: current.reviewer,
    at: now,
    history: [...current.history, withdrawn].slice(-HISTORY_LIMIT),
  };
}

/** For the client: names instead of ids. */
export function publicFileReview(r: FileReview, names: Map<string, string>): Record<string, unknown> {
  const n = (id: string) => names.get(id) ?? '';
  const person = (id: string) => (id ? { id, name: n(id) } : null);
  return {
    status: r.status,
    by: person(r.by),
    reviewer: person(r.reviewer),
    at: r.at,
    ...(r.note ? { note: r.note } : {}),
    ...(r.approvedAt ? { approvedAt: r.approvedAt } : {}),
    ...(r.version ? { version: r.version } : {}),
    history: r.history.map((e) => ({
      status: e.status,
      by: n(e.by),
      at: e.at,
      ...(e.note ? { note: e.note } : {}),
      ...(e.reviewer ? { reviewer: n(e.reviewer) } : {}),
      ...(e.version ? { version: e.version } : {}),
    })),
  };
}

/** Whose names are needed to show the record. */
export function peopleOfFileReview(r: FileReview): Set<string> {
  const out = new Set<string>();
  if (r.by) out.add(r.by);
  if (r.reviewer) out.add(r.reviewer);
  for (const e of r.history) {
    if (e.by) out.add(e.by);
    if (e.reviewer) out.add(e.reviewer);
  }
  return out;
}
