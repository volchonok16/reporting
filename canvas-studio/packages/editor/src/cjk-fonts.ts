// Chinese, Japanese and Korean text falls back to Noto Sans SC, JP or KR (as in
// Figma), so it looks the same on every computer and for everyone in the file,
// whatever the system has. The faces come from our server (Google Fonts, OFL,
// fetched by the server once — browsers do not go to Google) and only when a
// text in the file needs them: they are a few megabytes each.

import type { ChangeSet, Document, NodeId } from '#core';
import { cjkScriptOf, type CjkScript } from '#layout';

const FAMILY: Record<CjkScript, string> = { SC: 'Noto Sans SC', JP: 'Noto Sans JP', KR: 'Noto Sans KR' };
/** Faces asked for (script and weight), loaded or not: each once. */
const asked = new Set<string>();

/** Which scripts and weights (regular or bold) the texts of the file use. */
export function collectCjkFontChanges(doc: Document, changes: ChangeSet, ids: Set<NodeId>): void {
  for (const id of changes.created) if (doc.type(id) === 'TEXT') ids.add(id);
  const revealed = new Set<NodeId>();
  for (const [id, keys] of changes.updated) {
    if (keys.has('deleted') && doc.store.isAlive(id)) revealed.add(id);
    if (doc.type(id) === 'TEXT' && (keys.has('characters') || keys.has('fontWeight') || keys.has('textRuns'))) ids.add(id);
  }
  // A move out of a deleted subtree can bring its text back into the document.
  if ([...changes.left].some((id) => !doc.store.isAlive(id))) {
    for (const id of changes.moved) if (doc.store.isAlive(id)) revealed.add(id);
  }
  for (const id of revealed) {
    if (doc.store.ancestors(id).some((ancestor) => revealed.has(ancestor))) continue;
    if (doc.type(id) === 'TEXT') ids.add(id);
    doc.store.walk(id, (child) => {
      if (doc.type(child) === 'TEXT') ids.add(child);
    });
  }
}

/** Loads what the file's texts need and not yet asked; calls back with the families that became ready. */
export function loadCjkFonts(doc: Document, ready: (families: string[]) => void, changed?: ReadonlySet<NodeId>): void {
  if (typeof document === 'undefined' || !document.fonts || typeof FontFace === 'undefined') return;
  const needed = new Set<string>();
  const scan = (id: NodeId) => {
    if (doc.type(id) !== 'TEXT') return;
    const script = cjkScriptOf(doc.get(id, 'characters'));
    if (!script) return;
    const weights = [doc.get(id, 'fontWeight'), ...doc.get(id, 'textRuns').map((r) => r.style.fontWeight ?? 0)];
    for (const weight of weights) if (weight > 0) needed.add(`${script}|${weight >= 600 ? 700 : 400}`);
  };
  if (changed) {
    for (const id of changed) if (doc.store.isAlive(id)) scan(id);
  } else {
    for (const page of doc.pages()) doc.store.walk(page, scan);
  }
  for (const key of needed) {
    if (asked.has(key)) continue;
    asked.add(key);
    const [script, weight] = key.split('|') as [CjkScript, string];
    const family = FAMILY[script];
    void fetch(`/api/fonts/google?family=${encodeURIComponent(family)}&weight=${weight}`, { headers: { 'X-CS': '1' } })
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then(async (bytes) => {
        if (!bytes) return;
        const face = new FontFace(family, bytes, { weight });
        await face.load();
        document.fonts.add(face);
        ready([family]);
      })
      .catch(() => {
        // Offline or no such face: the system's fallback stays; asked again next time the editor opens.
        asked.delete(key);
      });
  }
}
