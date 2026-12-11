// Server files without a network (Figma users' complaint: no internet — no
// work). Every server file this person opens is kept here too, with the
// changes the server has not confirmed yet. Without a network the editor opens
// that copy; the changes wait here (closing the tab does not lose them) and go
// to the server on the next connection — the document core merges them with
// whatever others did meanwhile, like any other operations.
// Also remembered: who was signed in, so the app starts as them while offline.

import { compareTime, deserialize, serialize, type Op } from '#core';
import { newFileId, type Role } from './storage.ts';

const DB = 'canvas-studio-offline';
const STORE = 'files';
const USER_KEY = 'cs.offline.user';

export interface OfflineFile {
  id: string;
  /** Account the copy belongs to (another account on this computer does not see it). */
  userId: string;
  name: string;
  snapshot: string;
  /** Server version the copy started from (the server sends what changed since). */
  version: number;
  role: Role;
  savedAt: number;
  /** Changes not yet confirmed by the server. */
  pending: Op[];
  recovery?: true;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB'));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = fn(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB'));
    });
  } finally {
    db.close();
  }
}

/**
 * How a copy is kept: the unconfirmed changes as one JSON text. IndexedDB
 * clones what it stores on the main thread; thousands of small objects (one
 * big paste) took the tab away for minutes, one string is copied at once.
 */
type Stored = Omit<OfflineFile, 'pending'> & { fileId?: string; pending?: Op[]; pendingText?: string };
const copyKey = (id: string, userId: string) => `${userId}:${id}`;
export const offlineOpKey = ({ time }: Op): string => `${time.session}:${time.counter}`;

const deniedCopies = new Set<string>();
function accessKey(id: string, userId: string): string {
  return `cs.offline.denied.${copyKey(id, userId)}`;
}

function isDenied(id: string, userId: string): boolean {
  const key = accessKey(id, userId);
  try {
    return deniedCopies.has(key) || localStorage.getItem(key) === '1';
  } catch {
    return deniedCopies.has(key);
  }
}

function toStored(file: OfflineFile): Stored {
  const { pending, ...rest } = file;
  return { ...rest, id: copyKey(file.id, file.userId), fileId: file.id, pendingText: JSON.stringify(pending) };
}

function fromStored(stored: Stored): OfflineFile {
  const { pendingText, pending, fileId, ...rest } = stored;
  let ops: Op[] = pending ?? [];
  if (pendingText) {
    try {
      ops = JSON.parse(pendingText) as Op[];
    } catch {
      ops = [];
    }
  }
  return { ...rest, id: fileId ?? rest.id, pending: ops };
}

/** Writes are queued per file, so a slow write never lands after a newer one. */
const queues = new Map<string, Promise<unknown>>();
function queued<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(id) ?? Promise.resolve()).then(fn, fn);
  queues.set(id, next.catch(() => undefined));
  return next;
}

export const offline = {
  async get(id: string, userId: string, strict = false): Promise<OfflineFile | null> {
    if (!strict && isDenied(id, userId)) return null;
    return readCopy(id, userId, strict);
  },
  async accessibleCopy(id: string, userId: string): Promise<OfflineFile | null> {
    if (isDenied(id, userId)) return null;
    const copy = await readCopy(id, userId, true);
    return isDenied(id, userId) ? null : copy;
  },
  deny(id: string, userId: string): void {
    const key = accessKey(id, userId);
    deniedCopies.add(key);
    try {
      localStorage.setItem(key, '1');
    } catch { /* The current tab still remembers the refusal. */ }
  },
  allow(id: string, userId: string): void {
    const key = accessKey(id, userId);
    deniedCopies.delete(key);
    try {
      localStorage.removeItem(key);
    } catch { /* Local browsing remains conservative. */ }
  },
  recoverySnapshot(file: OfflineFile): string {
    const doc = deserialize(file.snapshot);
    doc.applyRemote(file.pending);
    return serialize(doc);
  },
  async revoke(id: string, userId: string): Promise<void> {
    offline.deny(id, userId);
    const key = copyKey(id, userId);
    await queued(key, () => run('readwrite', (store) => {
      const discard = (record: Stored | undefined) => {
        if (!isDenied(id, userId) || record?.userId !== userId || record.recovery) return;
        const file = fromStored(record);
        if (file.pending.length) {
          store.put(toStored({
            ...file, id: `recovery:${newFileId()}`, version: 0, role: 'viewer', recovery: true,
            snapshot: offline.recoverySnapshot(file), pending: [], savedAt: Date.now(),
          }));
        }
        store.delete(record.id);
      };
      const current = store.get(key) as IDBRequest<Stored | undefined>;
      const legacy = store.get(id) as IDBRequest<Stored | undefined>;
      current.onsuccess = () => discard(current.result);
      legacy.onsuccess = () => discard(legacy.result);
      return current;
    })).catch(() => undefined);
  },
  async keepRecovery(userId: string, name: string, snapshot: string): Promise<boolean> {
    try {
      await run('readwrite', (s) => s.put(toStored({
        id: `recovery:${newFileId()}`, userId, name, snapshot, version: 0,
        role: 'viewer', savedAt: Date.now(), pending: [], recovery: true,
      })));
      return true;
    } catch {
      return false;
    }
  },
  /** Changes part of the copy (pending changes, a newer snapshot). */
  update(id: string, userId: string, patch: Pick<OfflineFile, 'snapshot' | 'name' | 'savedAt' | 'pending'> & Partial<Pick<OfflineFile, 'version' | 'role'>>, seed?: Pick<OfflineFile, 'version' | 'role'>, acknowledged: readonly string[] = []): Promise<boolean> {
    const key = copyKey(id, userId);
    return queued(key, async () => {
      const db = await open();
      try {
        return await new Promise<boolean>((resolve, reject) => {
          const transaction = db.transaction(STORE, 'readwrite');
          const store = transaction.objectStore(STORE);
          let written = false;
          transaction.oncomplete = () => resolve(written);
          transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB'));
          const write = (previous: Stored | undefined) => {
            const existing = previous?.userId === userId && !previous.recovery ? fromStored(previous) : null;
            const base = existing ?? seed;
            if (!base) return;
            try {
              const pending = new Map((existing?.pending ?? []).map((op) => [offlineOpKey(op), op]));
              for (const op of patch.pending) pending.set(offlineOpKey(op), op);
              for (const op of acknowledged) pending.delete(op);
              store.put(toStored({ ...base, ...patch, id, userId, pending: [...pending.values()].sort((a, b) => compareTime(a.time, b.time)) }));
              if (previous?.id === id && previous.userId === userId && !previous.recovery) store.delete(id);
              written = true;
            } catch (error) {
              reject(error);
              transaction.abort();
            }
          };
          const current = store.get(key) as IDBRequest<Stored | undefined>;
          current.onsuccess = () => {
            if (current.result) write(current.result);
            else {
              const legacy = store.get(id) as IDBRequest<Stored | undefined>;
              legacy.onsuccess = () => write(legacy.result);
            }
          };
        });
      } finally {
        db.close();
      }
    }).catch(() => false);
  },
  async remove(id: string, userId: string | undefined): Promise<void> {
    if (!userId) return;
    const key = copyKey(id, userId);
    await queued(key, () => run('readwrite', (s) => {
      s.delete(key);
      const legacy = s.get(id) as IDBRequest<Stored | undefined>;
      legacy.onsuccess = () => {
        if (legacy.result?.userId === userId) s.delete(id);
      };
      return legacy;
    })).catch(() => undefined);
  },
  /** Copies of this account, newest first (the file list without a network). */
  async list(userId: string, recoveries = false): Promise<OfflineFile[]> {
    try {
      const all = await run('readonly', (s) => s.getAll() as IDBRequest<Stored[]>);
      const seen = new Set<string>();
      return all.filter((f) => f.userId === userId && Boolean(f.recovery) === recoveries).map(fromStored)
        .filter((f) => f.recovery || !isDenied(f.id, userId))
        .sort((a, b) => b.savedAt - a.savedAt)
        .filter((f) => !seen.has(f.id) && Boolean(seen.add(f.id)));
    } catch {
      return [];
    }
  },
};

async function readCopy(id: string, userId: string, strict: boolean): Promise<OfflineFile | null> {
  try {
    const read = (key: string) => run('readonly', (s) => s.get(key) as IDBRequest<Stored | undefined>);
    const f = await read(copyKey(id, userId)) ?? await read(id);
    return f && f.userId === userId && !f.recovery ? fromStored(f) : null;
  } catch (error) {
    if (strict) throw error;
    return null;
  }
}

/** The account last seen signed in here, to start as it without a network. */
export function rememberUser(user: { id: string; email: string; name: string } | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // not remembered: offline start shows the browser files
  }
}

export function rememberedUser(): { id: string; email: string; name: string } | null {
  try {
    const u = JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as { id?: unknown; email?: unknown; name?: unknown } | null;
    return u && typeof u.id === 'string' && typeof u.email === 'string' ? { id: u.id, email: u.email, name: String(u.name ?? '') } : null;
  } catch {
    return null;
  }
}
