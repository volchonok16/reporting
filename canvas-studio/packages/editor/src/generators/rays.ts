// Rays and a spiral: wedges from a clear middle, or one spiral band.
// Drawn past the frame's corners and clipped, so a slide is covered edge to edge.

import { hexToColor, solid, tr, type NodeId, type VectorPath, type VectorPoint } from '#core';
import type { Editor } from '../editor.ts';
import { patternFrame } from './dots.ts';

export type RayKind = 'rays' | 'spiral';

export interface RaySettings {
  kind: RayKind;
  /** Wedges, 6–36. */
  count: number;
  /** Spiral turns, 1–5. */
  turns: number;
  /** Degrees, clockwise from the right. */
  rotation: number;
  /** Rays: empty share of each wedge, 0–70. */
  gap: number;
  /** Spiral: relative band thickness, 8–45. */
  thickness: number;
  /** Clear middle, as a share of the radius, 0–75. */
  hole: number;
  /** #RRGGBB */
  color: string;
  width: number;
  height: number;
}

export const DEFAULT_RAYS: RaySettings = {
  kind: 'rays',
  count: 16,
  turns: 2,
  rotation: 0,
  gap: 40,
  thickness: 16,
  hole: 32,
  color: '#F2C14E',
  width: 1280,
  height: 720,
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The contours in the area's own space. Rays — one closed wedge each. A spiral — one band. */
export function rayPaths(s: RaySettings): VectorPath[] {
  const w = Math.max(1, s.width);
  const h = Math.max(1, s.height);
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.hypot(w, h) / 2;
  const inner = radius * (clamp(s.hole, 0, 75) / 100);
  const rot = (s.rotation * Math.PI) / 180;
  if (s.kind === 'spiral') return [spiral(cx, cy, inner, radius, rot, s.turns, s.thickness)];
  const count = clamp(Math.round(s.count), 6, 36);
  const slice = (Math.PI * 2) / count;
  const span = slice * (1 - clamp(s.gap, 0, 70) / 100);
  const paths: VectorPath[] = [];
  for (let i = 0; i < count; i++) {
    const a0 = rot + i * slice + (slice - span) / 2;
    paths.push(wedge(cx, cy, inner, radius, a0, a0 + span));
  }
  return paths;
}

function wedge(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): VectorPath {
  const steps = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 14)));
  const at = (r: number, a: number): VectorPoint => ({ x: round2(cx + Math.cos(a) * r), y: round2(cy + Math.sin(a) * r) });
  const points: VectorPoint[] = [];
  const outer = r1 / Math.cos((a1 - a0) / (2 * steps));
  for (let i = 0; i <= steps; i++) points.push(at(outer, a0 + ((a1 - a0) * i) / steps));
  if (r0 < 1) points.push(at(0, 0));
  else for (let i = steps; i >= 0; i--) points.push(at(r0, a0 + ((a1 - a0) * i) / steps));
  return { closed: true, points };
}

function spiral(cx: number, cy: number, r0: number, r1: number, rot: number, turns: number, thickness: number): VectorPath {
  const n = clamp(Math.round(turns), 1, 5);
  const maxA = n * Math.PI * 2;
  const steps = n * 72;
  const band = ((r1 - r0) / (n + 1)) * (clamp(thickness, 8, 45) / 50);
  const growth = r1 - r0 - band;
  const at = (r: number, a: number): VectorPoint => ({ x: round2(cx + Math.cos(a) * r), y: round2(cy + Math.sin(a) * r) });
  const points: VectorPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    points.push(at(r0 + growth * t + band, rot + t * maxA));
  }
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    points.push(at(r0 + growth * t, rot + t * maxA));
  }
  return { closed: true, points };
}

/**
 * Puts the rays on the canvas: a clipping frame «Лучи». With a frame selected it
 * fills that frame, behind everything in it, and stretches with it; otherwise —
 * in the middle of the view.
 */
export function insertRays(editor: Editor, s: RaySettings): NodeId | null {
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
  const paths = rayPaths({ ...s, width, height });
  const color = hexToColor(s.color) ?? hexToColor(DEFAULT_RAYS.color)!;
  const scale = { horizontal: 'SCALE' as const, vertical: 'SCALE' as const };
  const name = s.kind === 'spiral' ? tr('Спираль') : tr('Лучи');
  let top: NodeId | null = null;
  editor.commit(
    tr('Лучи'),
    (tx) => {
      top = tx.create(
        'FRAME',
        parent,
        {
          name,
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
      tx.create('VECTOR', top!, {
        name,
        x: 0,
        y: 0,
        width,
        height,
        vectorPaths: paths,
        fills: [solid(color)],
        strokes: [],
        constraints: scale,
      });
    },
    () => (top ? [top] : []),
  );
  if (top) editor.appear([top]);
  return top;
}
