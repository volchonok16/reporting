import type { Document, NodeId, Warp } from '#core';
import { canExtrude, extrusionBack, flattenPaths, perspectiveProjector, projectedArea, squareToQuad, type Point } from '#geometry';
import { nodePaths } from '#layout';

export function extrusionPaint(doc: Document, id: NodeId, warp: Warp) {
  if (warp.type === 'PERSPECTIVE' && warp.sideColor) return { color: warp.sideColor, opacity: 1 };
  const paint = doc.get(id, 'fills').findLast((p) => p.visible && p.opacity > 0);
  const color = paint?.type === 'SOLID' ? paint.color : paint && 'stops' in paint ? paint.stops[0]?.color : undefined;
  return { color: color ?? { r: 0.5, g: 0.53, b: 0.58, a: 1 }, opacity: paint?.opacity ?? 1 };
}

export function extrusionOf(doc: Document, id: NodeId, warp: Warp) {
  if (warp.type !== 'PERSPECTIVE' || !warp.orientation || !canExtrude(doc.type(id))) return null;
  const back = extrusionBack(warp);
  const w = doc.get(id, 'width'), h = doc.get(id, 'height');
  if (!back || w <= 0 || h <= 0) return null;

  const frontMap = squareToQuad(warp.corners);
  const backMap = squareToQuad(back);
  const frontVisible = projectedArea(warp.corners) > 0;
  const capVisible = frontVisible || projectedArea(back) < 0;
  const map = frontVisible ? frontMap : backMap;
  const depth = perspectiveProjector(warp.orientation);
  const base = warp.orientationBase ? squareToQuad(warp.orientationBase) : (x: number, y: number) => ({ x, y });
  const at = (project: typeof frontMap, p: Point) => {
    const q = project(p.x / w, p.y / h);
    return { x: q.x * w, y: q.y * h };
  };
  const outlines = flattenPaths(nodePaths(doc, id), 0.2).filter((path) => path.closed && path.points.length >= 3);
  const areas = outlines.map(({ points }) => projectedArea(points));
  const exterior = areas.reduce((largest, area) => Math.abs(area) > Math.abs(largest) ? area : largest, 0);
  const cap = capVisible ? outlines.map(({ points }) => points.map((p) => at(map, p))) : [];
  const walls = outlines.flatMap(({ points }) => {
    const contour = exterior < 0 ? [...points].reverse() : points;
    const front = contour.map((p) => at(frontMap, p));
    const rear = contour.map((p) => at(backMap, p));
    const z = contour.map((p) => depth(base(p.x / w, p.y / h)).cameraDepth);
    return contour.flatMap((_, i) => {
      const j = (i + 1) % contour.length;
      const face = [front[j]!, front[i]!, rear[i]!, rear[j]!];
      if (projectedArea(face) <= 1e-7) return [];
      const dx = front[j]!.x - front[i]!.x, dy = front[j]!.y - front[i]!.y;
      const light = (dx - dy) / (Math.SQRT2 * (Math.hypot(dx, dy) || 1));
      return [{ points: face, depth: (z[i]! + z[j]!) / 2, shade: 0.71 + 0.17 * light }];
    });
  });
  walls.sort((a, b) => a.depth - b.depth);
  return { map, cap, walls, capVisible };
}
