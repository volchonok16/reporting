// A fading dot grid: equal circles, dimmer toward one side or the centre.
// The same settings always give the same grid. Circles of one opacity share a
// vector, so a dense grid stays a handful of layers.

import { hexToColor, isFrameLike, solid, tr, type NodeId, type VectorPath } from '#core';
import type { Editor } from '../editor.ts';

export type DotFade = 'none' | 'down' | 'up' | 'left' | 'right' | 'out' | 'in';

export interface DotSettings {
  /** Circles across the width, 4–36. Rows follow the same step. */
  columns: number;
  /** Diameter as a share of the step, 15–95. */
  size: number;
  fade: DotFade;
  /** How far the fade goes, 0–100. 0 — every dot alike. */
  strength: number;
  /** #RRGGBB */
  color: string;
  width: number;
  height: number;
}

export const DEFAULT_DOTS: DotSettings = {
  columns: 14,
  size: 42,
  fade: 'down',
  strength: 70,
  color: '#1C1C1C',
  width: 1280,
  height: 720,
};

export const DOT_FADES: readonly DotFade[] = ['none', 'down', 'up', 'left', 'right', 'out', 'in'];

export function patternFrame(editor: Editor): NodeId | null {
  const [id] = editor.selection;
  return id && editor.selection.length === 1 && isFrameLike(editor.doc.type(id)) && editor.acceptsChildren(id) && !editor.doc.get(id, 'locked') && !editor.isInstanceLayer(id) ? id : null;
}

export function patternSize(editor: Editor, fallback: { width: number; height: number }): { width: number; height: number } {
  const frame = patternFrame(editor);
  return frame ? { width: Math.max(1, editor.doc.get(frame, 'width')), height: Math.max(1, editor.doc.get(frame, 'height')) } : fallback;
}

const KAPPA = 0.5522847498;
const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A circle as four cubic curves, in the node's own space. */
export function circlePath(cx: number, cy: number, r: number): VectorPath {
  const k = r * KAPPA;
  const p = (x: number, y: number, ix: number, iy: number, ox: number, oy: number) => ({
    x: round2(x), y: round2(y), in: { x: round2(ix), y: round2(iy) }, out: { x: round2(ox), y: round2(oy) },
  });
  return {
    closed: true,
    points: [
      p(cx, cy - r, cx - k, cy - r, cx + k, cy - r),
      p(cx + r, cy, cx + r, cy - k, cx + r, cy + k),
      p(cx, cy + r, cx + k, cy + r, cx - k, cy + r),
      p(cx - r, cy, cx - r, cy + k, cx - r, cy - k),
    ],
  };
}

export interface Dot {
  x: number;
  y: number;
  r: number;
  /** 0–1, after the fade. */
  opacity: number;
}

/** Where each dot sits. A very tall frame is thinned so the grid stays under about 1800 dots. */
export function dotLayout(s: DotSettings): Dot[] {
  const width = Math.max(1, s.width);
  const height = Math.max(1, s.height);
  const columns = clamp(Math.round(s.columns), 4, 36);
  const cap = 1800;
  const gap = Math.max(width / columns, Math.sqrt(width * height / cap), height / cap);
  const cols = Math.max(1, Math.min(columns, Math.floor(width / gap + 1e-9)));
  const rows = Math.max(1, Math.min(Math.floor(cap / cols), Math.floor(height / gap + 1e-9)));
  const r = (Math.min(gap, width, height) * clamp(s.size, 15, 95)) / 200;
  const x0 = cols === 1 ? width / 2 : (width - (cols - 1) * gap) / 2;
  const y0 = rows === 1 ? height / 2 : (height - (rows - 1) * gap) / 2;
  const strength = clamp(s.strength, 0, 100) / 100;
  const dots: Dot[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const nx = cols === 1 ? 0.5 : i / (cols - 1);
      const ny = rows === 1 ? 0.5 : j / (rows - 1);
      const bright = brightness(s.fade, nx, ny);
      const opacity = 1 - strength * (1 - bright);
      if (opacity < 0.08) continue;
      dots.push({ x: round2(x0 + i * gap), y: round2(y0 + j * gap), r: round2(r), opacity: Math.round(opacity * 12) / 12 });
    }
  }
  return dots;
}

/** 1 — full dot, 0 — gone. */
function brightness(fade: DotFade, nx: number, ny: number): number {
  const dist = Math.min(1, Math.hypot(nx - 0.5, ny - 0.5) / Math.hypot(0.5, 0.5));
  switch (fade) {
    case 'down': return 1 - ny;
    case 'up': return ny;
    case 'right': return 1 - nx;
    case 'left': return nx;
    case 'out': return 1 - dist;
    case 'in': return dist;
    default: return 1;
  }
}

export interface DotBand {
  opacity: number;
  paths: VectorPath[];
}

/** Dots gathered into a few opacities, so the canvas gets a few vectors rather than one layer per dot. */
export function dotBands(s: DotSettings): DotBand[] {
  const bands = new Map<number, VectorPath[]>();
  for (const dot of dotLayout(s)) {
    const list = bands.get(dot.opacity) ?? [];
    list.push(circlePath(dot.x, dot.y, dot.r));
    bands.set(dot.opacity, list);
  }
  return [...bands.entries()].sort((a, b) => a[0] - b[0]).map(([opacity, paths]) => ({ opacity, paths }));
}

/**
 * Puts the grid on the canvas: a clipping frame «Точки». With a frame selected it
 * fills that frame, behind everything in it, and stretches with it; otherwise —
 * in the middle of the view.
 */
export function insertDots(editor: Editor, s: DotSettings): NodeId | null {
  const d = editor.doc;
  if (d.readOnly) return null;
  const inFrame = patternFrame(editor);
  let parent: NodeId;
  let origin: { x: number; y: number };
  let width = s.width;
  let height = s.height;
  if (inFrame) {
    parent = inFrame;
    width = d.get(inFrame, 'width');
    height = d.get(inFrame, 'height');
    origin = { x: 0, y: 0 };
  } else {
    const centre = editor.viewport.screenToWorld({ x: editor.screenSize.width / 2, y: editor.screenSize.height / 2 });
    parent = editor.containerAt(centre);
    const local = editor.toParentSpace(parent, centre);
    origin = { x: Math.round(local.x - width / 2), y: Math.round(local.y - height / 2) };
  }
  const bands = dotBands({ ...s, width, height });
  if (bands.length === 0) return null;
  const color = hexToColor(s.color) ?? hexToColor(DEFAULT_DOTS.color)!;
  const scale = { horizontal: 'SCALE' as const, vertical: 'SCALE' as const };
  let top: NodeId | null = null;
  editor.commit(
    tr('Сетка точек'),
    (tx) => {
      top = tx.create(
        'FRAME',
        parent,
        {
          name: tr('Сетка точек'),
          x: origin.x,
          y: origin.y,
          width,
          height,
          fills: [],
          clipsContent: true,
          ...(inFrame ? { constraints: scale } : {}),
          ...(inFrame && d.get(parent, 'layoutMode') !== 'NONE' ? { positioning: 'ABSOLUTE' as const } : {}),
        },
        inFrame ? { at: 'start' } : { at: 'end' },
      );
      for (const band of bands) {
        tx.create('VECTOR', top!, {
          name: bands.length === 1 ? tr('Сетка точек') : tr('Сетка точек {0}%', Math.round(band.opacity * 100)),
          x: 0,
          y: 0,
          width,
          height,
          vectorPaths: band.paths,
          fills: [solid(color)],
          strokes: [],
          opacity: band.opacity,
          constraints: scale,
        });
      }
    },
    () => (top ? [top] : []),
  );
  if (top) editor.appear([top]);
  return top;
}
