// A diagram file (FEAT-090): an ordinary document whose root holds the
// diagram — its kind, its one text and the look. Saving,
// versions, sharing and editing together work as for any file.

import { colorToHex, Document, hexToColor, tr, type DiagramOffsets, type DiagramSpec } from '#core';
import { fromOklch, toOklch } from '../color-math.ts';
import type { DiagramMapNode } from './engine.ts';

export function isDiagram(doc: Document): boolean {
  return doc.get(doc.rootId, 'fileKind') === 'DIAGRAM';
}

export function defaultDiagramSpec(): DiagramSpec {
  return { layout: 'radial', theme: 'soft', font: 'system', direction: 'lr', spacing: {}, offsets: {} };
}

/** The diagram of a document, with defaults for anything missing. */
export function diagramSpec(doc: Document): DiagramSpec {
  const spec = doc.get(doc.rootId, 'diagram');
  return { ...defaultDiagramSpec(), ...(spec ?? {}) };
}

/** A new diagram file, no text yet; its kind is chosen when it is first opened, unless given. */
export function createDiagramDocument(name: string, layout?: string): Document {
  const doc = Document.createEmpty(name);
  doc.transact((tx) => {
    tx.update(doc.rootId, { fileKind: 'DIAGRAM', diagram: layout ? { ...defaultDiagramSpec(), layout } : { ...defaultDiagramSpec(), fresh: true } });
    tx.set(doc.pages()[0]!, 'name', tr('Схема'));
  });
  doc.clearHistory();
  return doc;
}

/** Text families of the layouts (the same syntax shares one text). */
const FAMILY: Record<string, string> = { radial: 'tree', classic: 'tree', horizontal: 'tree', rollout: 'rollout', lanes: 'rollout', ribbon: 'rollout' };

export function diagramFamily(layout: string): string {
  return FAMILY[layout] ?? layout;
}

/** The background of a diagram drawn light or dark (the canvas under it, exported pictures). */
export function diagramBackground(dark: boolean): string {
  return dark ? '#1e1e1e' : '#ffffff';
}

/**
 * Eight colours from one (a brand's): the same lightness and chroma, hues a
 * fixed step apart, ordered so that neighbours differ (branches next to each
 * other are told apart). The colour itself comes first.
 */
export function paletteFrom(hex: string): string[] {
  const base = hexToColor(hex);
  if (!base) return [];
  const { l, c, h } = toOklch(base);
  const L = Math.min(0.78, Math.max(0.55, l));
  const C = Math.min(0.19, Math.max(0.09, c));
  return [0, 3, 6, 1, 4, 7, 2, 5].map((k, i) => (i === 0 ? colorToHex(base).slice(0, 7) : colorToHex(fromOklch({ l: L, c: C, h: (h + k * 45) % 360 })).slice(0, 7)));
}

/** DocPlan's font names (diagrams made before any family could be chosen) as families. */
const OLD_FONTS: Record<string, string> = { system: 'system-ui', arial: 'Arial', georgia: 'Georgia', times: 'Times New Roman', verdana: 'Verdana', trebuchet: 'Trebuchet MS', mono: 'Courier New' };

/** The font family of a diagram ('system-ui' — as the interface). */
export function diagramFontFamily(spec: DiagramSpec): string {
  return OLD_FONTS[spec.font] ?? (spec.font || 'system-ui');
}

/** The text written, or null — none yet. */
export function diagramText(spec: DiagramSpec): string | null {
  const text = spec.text ?? spec.texts?.[diagramFamily(spec.layout)];
  return typeof text === 'string' ? text : null;
}

/** The diagram with `text` as its one text (the texts per family of an older file are dropped). */
export function withDiagramText(spec: DiagramSpec, text: string | null): DiagramSpec {
  const { texts: _texts, text: _text, ...rest } = spec;
  return text === null ? rest : { ...rest, text };
}

/** Whether a kind draws the text written for another (one syntax family). */
export function sameDiagramText(a: string, b: string): boolean {
  return diagramFamily(a) === diagramFamily(b);
}

/** Keep offsets with matched map nodes when their positional SVG ids change. */
export function remapMapOffsets(spec: DiagramSpec, parseMap: (text: string) => DiagramMapNode | null, before: string, after: string): DiagramSpec {
  if (before === after || diagramFamily(spec.layout) !== 'tree') return spec;
  const layouts = Object.keys(spec.offsets).filter((layout) => diagramFamily(layout) === 'tree' && Object.keys(spec.offsets[layout]!.nodes).length > 0);
  if (layouts.length === 0) return spec;
  const oldRoot = parseMap(before);
  const newRoot = parseMap(after);
  const offsets = { ...spec.offsets };
  const nodesByLayout = layouts.map((layout) => {
    const nodes: DiagramOffsets['nodes'] = {};
    offsets[layout] = { nodes };
    return [spec.offsets[layout]!.nodes, nodes] as const;
  });

  function visit(oldNode: DiagramMapNode, newNode: DiagramMapNode, oldPath: string, newPath: string): void {
    for (const [oldNodes, newNodes] of nodesByLayout) {
      const offset = oldNodes[oldPath];
      if (offset) newNodes[newPath] = offset;
    }
    const previous = oldNode.children;
    const next = newNode.children;
    if (previous.length === next.length) {
      const changed = previous.filter((node, i) => node.text !== next[i]!.text);
      // A single rename at the same position. Other sibling changes need a label match.
      if (changed.length <= 1) {
        previous.forEach((node, i) => visit(node, next[i]!, `${oldPath}.${i}`, `${newPath}.${i}`));
        return;
      }
    }
    const uniquePositions = (siblings: readonly DiagramMapNode[]) => {
      const positions = new Map<string, number>();
      siblings.forEach((node, i) => positions.set(node.text, positions.has(node.text) ? -1 : i));
      return positions;
    };
    const oldPositions = uniquePositions(previous);
    const newPositions = uniquePositions(next);
    for (const [label, oldIndex] of oldPositions) {
      const newIndex = newPositions.get(label) ?? -1;
      if (oldIndex >= 0 && newIndex >= 0) visit(previous[oldIndex]!, next[newIndex]!, `${oldPath}.${oldIndex}`, `${newPath}.${newIndex}`);
    }
  }

  if (oldRoot && newRoot) visit(oldRoot, newRoot, '0', '0');
  return { ...spec, offsets };
}

// ---------- moving a branch of a map in its text (FEAT-092) ----------

const INDENT = '    ';

/** Indent of a line in columns (a tab is four). */
const indentOf = (line: string) => (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, INDENT).length;

/** Lines [i, end) of a tree text: the line and everything nested deeper under it (no trailing blank lines). */
function branchEnd(lines: readonly string[], i: number): number {
  const base = indentOf(lines[i]!);
  let j = i + 1;
  while (j < lines.length && (lines[j]!.trim() === '' || indentOf(lines[j]!) > base)) j++;
  while (j > i + 1 && lines[j - 1]!.trim() === '') j--;
  return j;
}

/**
 * Moves the branch at line `from` (1-based, with its nested lines) under the
 * line `to` as its last child. Null — not possible (into itself, the root).
 */
export function moveBranch(text: string, from: number, to: number): string | null {
  const lines = text.split('\n');
  const f = from - 1;
  const t = to - 1;
  if (f < 0 || t < 0 || f >= lines.length || t >= lines.length || f === t) return null;
  const fEnd = branchEnd(lines, f);
  if (t >= f && t < fEnd) return null;
  const shift = indentOf(lines[t]!) + INDENT.length - indentOf(lines[f]!);
  const block = lines.slice(f, fEnd).map((line) => {
    if (line.trim() === '') return line;
    const width = Math.max(0, indentOf(line) + shift);
    return ' '.repeat(width) + line.replace(/^[ \t]*/, '');
  });
  const rest = [...lines.slice(0, f), ...lines.slice(fEnd)];
  const t2 = t > f ? t - (fEnd - f) : t;
  const at = branchEnd(rest, t2);
  rest.splice(at, 0, ...block);
  return rest.join('\n');
}



const MAP_ID = /^[\p{L}\p{N}_-]+$/u;
const MAP_ID_SUFFIX = /(\s+\[@(?:id|ид)\s+)([\p{L}\p{N}_-]+)(\]\s*)$/iu;
const MAP_LINK = /^(\s*@(?:link|связь)\s+)([\p{L}\p{N}_-]+)(\s*->\s*)([\p{L}\p{N}_-]+)(\s*)$/iu;

export function renameMapId(text: string, root: DiagramMapNode, sourceLine: number, next: string): string | null {
  if (!MAP_ID.test(next)) return null;
  const nodes: DiagramMapNode[] = [];
  const visit = (node: DiagramMapNode) => {
    nodes.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  const old = nodes.find((node) => node.sourceLine === sourceLine)?.referenceId;
  if (!old || nodes.some((node) => node.referenceId === next) || nodes.filter((node) => node.referenceId === old).length !== 1) return null;
  return text.split('\n').map((line, index) => {
    if (index + 1 === sourceLine) return line.replace(MAP_ID_SUFFIX, (_, prefix, _id, suffix) => prefix + next + suffix);
    return line.replace(MAP_LINK, (_, prefix, from, separator, to, suffix) =>
      prefix + (from === old ? next : from) + separator + (to === old ? next : to) + suffix);
  }).join('\n');
}
