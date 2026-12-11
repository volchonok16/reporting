import { tr } from '#core';
import { newCloudId, type FileBackend } from './cloud.ts';
import { newFileId } from './storage.ts';

/** Opens a stored file in the editor. */
export function fileUrl(id: string): string {
  return `./?file=${encodeURIComponent(id)}`;
}

/** A copy of a stored file next to it, with "(копия)" in the name (inside the document too). */
export async function duplicateIn(backend: FileBackend, id: string): Promise<string | null> {
  const stored = await backend.load(id);
  if (!stored) return null;
  const copyName = tr('{0} (копия)', stored.name);
  const snapshot = JSON.parse(stored.snapshot) as { nodes: { parent: string | null; props: { name?: string } }[] };
  const root = snapshot.nodes.find((n) => n.parent === null);
  if (root) root.props.name = copyName;
  const entry = (await backend.list()).find((f) => f.id === id);
  // Next to the original — unless it is in a team where this person only views: then to Drafts.
  const projectId = entry?.role === 'viewer' || entry?.role === 'commenter' ? null : (entry?.projectId ?? null);
  const copyId = backend.kind === 'cloud' ? newCloudId() : newFileId();
  await backend.save({ ...stored, id: copyId, name: copyName, snapshot: JSON.stringify(snapshot), savedAt: Date.now(), projectId });
  return copyId;
}

/** What an import from Figma brought, shown when the new file opens. */
export const IMPORT_NOTE = 'cs.import-note';
