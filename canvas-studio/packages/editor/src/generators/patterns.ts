import { hexToColor, solid, tr, type NodeId, type VectorPath } from '#core';
import type { Editor } from '../editor.ts';
import { patternFrame, patternSize } from './dots.ts';

export type PatternKind = 'stripes' | 'grid' | 'hatch';

export interface PatternSettings {
  kind: PatternKind;
  step: number;
  angle: number;
  thickness: number;
  opacity: number;
  color: string;
}

export const PATTERN_PRESETS = {
  stripes: { angle: 0, thickness: 12 },
  grid: { angle: 0, thickness: 2 },
  hatch: { angle: 45, thickness: 2 },
} satisfies Record<PatternKind, Pick<PatternSettings, 'angle' | 'thickness'>>;

export const DEFAULT_PATTERN: PatternSettings = {
  kind: 'stripes', step: 32, opacity: 35, color: '#454653', ...PATTERN_PRESETS.stripes,
};

export const DEFAULT_PATTERN_SIZE = { width: 1280, height: 720 };

export function patternStyle(settings: PatternSettings, width: number, height: number) {
  // Keep the number of paths bounded even in unusually large frames.
  const step = Math.max(settings.step, Math.ceil(Math.hypot(width, height) / 2000));
  return { step, thickness: Math.min(settings.thickness, step - 1), opacity: settings.opacity / 100 };
}

/** Repeated lines clipped to the rectangle, with the center as a stable origin. */
export function patternPaths(settings: PatternSettings, width: number, height: number): VectorPath[] {
  const { step } = patternStyle(settings, width, height);
  const paths: VectorPath[] = [];
  const angles = settings.kind === 'grid' ? [settings.angle, settings.angle + 90] : [settings.angle];
  for (const degrees of angles) {
    const angle = degrees * Math.PI / 180;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const extent = (Math.abs(dy) * width + Math.abs(dx) * height) / 2;
    const lines = Math.floor(extent / step);
    const alongAxis = (start: number, direction: number, end: number): [number, number] => {
      if (Math.abs(direction) < 1e-10) return [-Infinity, Infinity];
      const a = -start / direction, b = (end - start) / direction;
      return [Math.min(a, b), Math.max(a, b)];
    };
    for (let i = -lines; i <= lines; i++) {
      const x = width / 2 - dy * i * step;
      const y = height / 2 + dx * i * step;
      const [x0, x1] = alongAxis(x, dx, width);
      const [y0, y1] = alongAxis(y, dy, height);
      const start = Math.max(x0, y0), end = Math.min(x1, y1);
      if (end - start <= 1e-7) continue;
      paths.push({
        closed: false,
        points: [start, end].map((t) => ({
          x: Math.max(0, Math.min(width, x + dx * t)),
          y: Math.max(0, Math.min(height, y + dy * t)),
        })),
      });
    }
  }
  return paths;
}

export function insertPattern(editor: Editor, settings: PatternSettings): NodeId | null {
  const doc = editor.doc;
  if (doc.readOnly) return null;
  const frame = patternFrame(editor);
  const { width, height } = patternSize(editor, DEFAULT_PATTERN_SIZE);
  const centre = editor.viewport.screenToWorld({ x: editor.screenSize.width / 2, y: editor.screenSize.height / 2 });
  const parent = frame ?? editor.containerAt(centre);
  const local = editor.toParentSpace(parent, centre);
  const x = frame ? 0 : Math.round(local.x - width / 2);
  const y = frame ? 0 : Math.round(local.y - height / 2);
  const paint = solid(hexToColor(settings.color) ?? hexToColor(DEFAULT_PATTERN.color)!);
  const { thickness, opacity } = patternStyle(settings, width, height);
  const name = tr(settings.kind === 'grid' ? 'Клетка' : settings.kind === 'hatch' ? 'Диагональная штриховка' : 'Полосы');
  const constraints = { horizontal: 'SCALE' as const, vertical: 'SCALE' as const };
  const paths = patternPaths(settings, width, height);
  const id = editor.commit(tr('Вставить узор'), (tx) => {
    const layer = tx.create('FRAME', parent, {
      name, x, y, width, height, fills: [], clipsContent: true,
      ...(frame ? { constraints } : {}),
      ...(doc.get(parent, 'layoutMode') !== 'NONE' ? { positioning: 'ABSOLUTE' as const } : {}),
    }, frame ? { at: 'start' } : { at: 'end' });
    tx.create('VECTOR', layer, {
      name, width, height, vectorPaths: paths, fills: [], strokes: [paint], strokeWeight: thickness,
      strokeCap: 'SQUARE', opacity, constraints,
    });
    return layer;
  });
  editor.setSelection([id]);
  editor.appear([id]);
  return id;
}
