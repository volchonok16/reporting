// Fonts this browser has already imported (an HTML page, a font file, Google
// Fonts). They stay here, so the next file and the next import can use them
// without downloading or asking for the file again. The open document still
// gets its own copy: someone else opening that file does not have this library.

import { base64ToBytes, bytesToBase64 } from '#core';

export interface LibraryFace {
  family: string;
  weight: number;
  italic: boolean;
  weightRange?: string;
  unicodeRange?: string;
  mime: string;
  bytes: Uint8Array;
}

const FACE_LIMIT = 64;
const faces = new Map<string, LibraryFace>();
const urls = new Map<string, { mime: string; bytes: Uint8Array }>();
const registered = new Set<string>();
const listeners = new Set<(families: string[]) => void>();

const DB = 'canvas-studio-fonts';
const FACES = 'faces';
const URLS = 'urls';

export function libraryFaceKey(face: Pick<LibraryFace, 'family' | 'weight' | 'italic' | 'weightRange' | 'unicodeRange'>): string {
  return [face.family.toLowerCase(), face.weight, face.italic ? 1 : 0, face.weightRange ?? '', face.unicodeRange ?? ''].join('\u0000');
}

/** Families kept in this browser, in alphabetical order. */
export function libraryFamilyNames(): string[] {
  return [...new Set([...faces.values()].map((face) => face.family))].sort((a, b) => a.localeCompare(b));
}

/** Faces of one family already stored here. */
export function libraryFaces(family: string): LibraryFace[] {
  const want = family.toLowerCase();
  return [...faces.values()].filter((face) => face.family.toLowerCase() === want);
}

/** A font file previously fetched from this address. */
export async function cachedUrlFont(url: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const known = urls.get(url);
  if (known) return known;
  const row = await idbGet<{ mime: string; data: string }>(URLS, url);
  if (!row?.data) return null;
  try {
    const hit = { mime: row.mime, bytes: base64ToBytes(row.data) };
    urls.set(url, hit);
    return hit;
  } catch {
    return null;
  }
}

/** Remembers a font file fetched from the network, so the next import does not ask again. */
export function rememberUrlFont(url: string, mime: string, bytes: Uint8Array): void {
  const copy = bytes.slice();
  urls.set(url, { mime, bytes: copy });
  void idbPut(URLS, { url, mime, data: bytesToBase64(copy), savedAt: Date.now() });
}

/**
 * Keeps faces in this browser and registers them in the page. Resolves with
 * nothing: registration finishes in the background and tells `onLibraryFonts`.
 */
export function rememberFaces(list: readonly LibraryFace[]): void {
  const added: LibraryFace[] = [];
  for (const face of list) {
    if (!face.family || !face.bytes?.length) continue;
    const key = libraryFaceKey(face);
    if (faces.has(key)) continue;
    const stored = { ...face, bytes: face.bytes.slice() };
    faces.set(key, stored);
    added.push(stored);
  }
  trim();
  if (!added.length) return;
  void persistFaces(added);
  void registerFaces(added).then((families) => {
    if (families.length) for (const fn of listeners) fn(families);
  });
}

/** Calls `fn` when faces saved during this session become available to draw with. */
export function onLibraryFonts(fn: (families: string[]) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Loads what was saved before and registers it. Resolves with the families that became available. */
export async function loadFontLibrary(): Promise<string[]> {
  const rows = await idbAll<FaceRecord>(FACES);
  for (const row of rows) {
    if (!row?.data || !row.family) continue;
    try {
      const face: LibraryFace = {
        family: row.family,
        weight: row.weight,
        italic: row.italic,
        ...(row.weightRange ? { weightRange: row.weightRange } : {}),
        ...(row.unicodeRange ? { unicodeRange: row.unicodeRange } : {}),
        mime: row.mime,
        bytes: base64ToBytes(row.data),
      };
      faces.set(libraryFaceKey(face), face);
    } catch {
      // a record this browser cannot decode is left out
    }
  }
  trim();
  return registerFaces([...faces.values()]);
}

/** Drops the in-memory library. Tests call this so one case does not supply another's fonts. */
export function clearFontLibraryForTests(): void {
  faces.clear();
  urls.clear();
  registered.clear();
}

async function registerFaces(list: readonly LibraryFace[]): Promise<string[]> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return [];
  const added: string[] = [];
  for (const face of list) {
    const key = libraryFaceKey(face);
    if (registered.has(key)) continue;
    registered.add(key);
    try {
      const weight = face.weightRange ?? (face.weight === 0 ? '1 1000' : String(face.weight));
      const style = face.italic ? 'italic' : 'normal';
      const ready = new FontFace(face.family, face.bytes.slice() as BufferSource, {
        weight,
        style,
        ...(face.unicodeRange ? { unicodeRange: face.unicodeRange } : {}),
      });
      await ready.load();
      document.fonts.add(ready);
      added.push(face.family);
    } catch {
      registered.delete(key);
    }
  }
  return [...new Set(added)];
}

function trim(): void {
  if (faces.size <= FACE_LIMIT) return;
  const extra = [...faces.keys()].slice(0, faces.size - FACE_LIMIT);
  for (const key of extra) faces.delete(key);
}

interface FaceRecord {
  id: string;
  family: string;
  weight: number;
  italic: boolean;
  weightRange?: string;
  unicodeRange?: string;
  mime: string;
  data: string;
  savedAt: number;
}

function persistFaces(list: readonly LibraryFace[]): Promise<void> {
  const rows: FaceRecord[] = list.map((face) => ({
    id: libraryFaceKey(face),
    family: face.family,
    weight: face.weight,
    italic: face.italic,
    ...(face.weightRange ? { weightRange: face.weightRange } : {}),
    ...(face.unicodeRange ? { unicodeRange: face.unicodeRange } : {}),
    mime: face.mime,
    data: bytesToBase64(face.bytes),
    savedAt: Date.now(),
  }));
  return idbPutAll(FACES, rows);
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FACES)) db.createObjectStore(FACES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(URLS)) db.createObjectStore(URLS, { keyPath: 'url' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function idbGet<T>(store: string, key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(store, 'readonly');
      const request = tx.objectStore(store).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

async function idbAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    return await new Promise<T[]>((resolve) => {
      const tx = db.transaction(store, 'readonly');
      const request = tx.objectStore(store).getAll();
      request.onsuccess = () => resolve((request.result as T[] | undefined) ?? []);
      request.onerror = () => resolve([]);
    });
  } finally {
    db.close();
  }
}

async function idbPut(store: string, value: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve();
      tx.onabort = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

async function idbPutAll(store: string, values: readonly unknown[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(store, 'readwrite');
      for (const value of values) tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve();
      tx.onabort = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}
