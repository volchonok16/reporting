// Export of a diagram (FEAT-090), as DocPlan's menu had it: SVG, PNG with the
// background or without it, a PDF the same size as the PNG, and the text.
// Plus one of our own: the SVG on the clipboard, which a design takes as layers.
// The picture is prepared by DocPlan's own code (engine.exportSvg): framed by
// what is drawn, the renderers' background rect dropped for "no background",
// SVG filters dropped (they blur blocks in a PNG).
import { cssString } from '#core';

import type { Document } from '#core';
import { PdfBuilder } from '#render';
import { embeddedFonts } from '../fonts.ts';
import { FILE_THUMBNAIL_SIZE } from '../storage.ts';
import type { DiagramEngine } from './engine.ts';

/** @font-face of a family kept in the file: a picture made into a PNG does not see the page's fonts. */
export function fontFaceCss(doc: Document, family: string): string {
  const faces: string[] = [];
  for (const f of embeddedFonts(doc)) {
    if (f.family !== family) continue;
    const blob = doc.store.blobs.get(f.hash);
    if (!blob) continue;
    faces.push(`@font-face{font-family:${cssString(family)};src:url(data:${blob.mime};base64,${blob.data});font-weight:${f.weight === 0 ? '1 1000' : f.weight};font-style:${f.italic ? 'italic' : 'normal'}}`);
  }
  return faces.join('');
}

export interface PreparedSvg {
  svgString: string;
  w: number;
  h: number;
}

/** The picture ready for a file: with `background`, or transparent when it is null. */
export function prepareSvg(engine: DiagramEngine, svg: SVGSVGElement, background: string, transparent: boolean, fontCss = ''): PreparedSvg {
  const p = engine.exportSvg(svg, { background, transparent });
  // What the editor adds for itself (the caret's line, nodes picked to move) is not part of the picture.
  const svgString = (fontCss ? p.svgString.replace(/<svg\b[^>]*>/, (open) => `${open}<style>${fontCss}</style>`) : p.svgString).replace(/\s?\b(is-source-line-active|is-selected|dg-relation-dim|dg-relation-active)\b/g, '').replace(/<rect[^>]*class="mm-marquee"[^>]*\/>/g, '');
  return { svgString, w: p.w, h: p.h };
}

/** A standalone SVG file. */
export function svgFile(p: PreparedSvg, title: string, description?: string): string {
  const svg = new DOMParser().parseFromString(p.svgString, 'image/svg+xml').documentElement;
  const label = svg.ownerDocument.createElementNS(svg.namespaceURI, 'title');
  label.id = 'cs-diagram-title';
  label.textContent = title;
  svg.setAttribute('role', 'img');
  svg.removeAttribute('aria-label');
  svg.setAttribute('aria-labelledby', label.id);
  svg.prepend(label);
  if (description) {
    const detail = svg.ownerDocument.createElementNS(svg.namespaceURI, 'desc');
    detail.id = 'cs-diagram-description';
    detail.textContent = description;
    svg.setAttribute('aria-describedby', detail.id);
    label.after(detail);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`;
}

/** Draws the SVG onto a canvas `scale` times its size. */
export async function rasterizePrepared(p: PreparedSvg, scale: number): Promise<HTMLCanvasElement> {
  return rasterize(p, scale);
}

/**
 * Browsers paint an SVG image at the width and height written on the root, then
 * `drawImage` scales that bitmap. The export SVG names the diagram's own size, so a
 * canvas of 2× or 3× was a stretched picture. The root's size becomes the pixel size.
 */
function svgAtPixels(svg: string, width: number, height: number): string {
  return svg.replace(/<svg\b([^>]*)>/, (_open, attrs: string) => {
    const rest = attrs.replace(/\s(?:width|height)="[^"]*"/g, '');
    return `<svg${rest} width="${width}" height="${height}">`;
  });
}

async function rasterize(p: PreparedSvg, scale: number): Promise<HTMLCanvasElement> {
  const width = Math.max(1, Math.round(p.w * scale));
  const height = Math.max(1, Math.round(p.h * scale));
  const url = URL.createObjectURL(new Blob([svgAtPixels(p.svgString, width, height)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Browsers rasterize an SVG image only up to a few thousand pixels on a side and then
 * scale that bitmap. A year-long Gantt asked for as one picture comes out smeared.
 * PNG and PDF both draw the picture in tiles under this edge, each at its real scale.
 */
const RASTER_TILE_EDGE = 4096;
/** PNG and the PDF page share this: two pixels per diagram unit, until the long edge would pass 8000. */
const EXPORT_PX_PER_UNIT = 2;
const EXPORT_MAX_EDGE = 8000;
/** Image pixels inside one PDF point. One pixel a point is soft on a screen; three stays sharp when zoomed. */
const PDF_PX_PER_PT = 3;

export interface DiagramRasterTile {
  /** Place on the diagram, in its own units. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Place on the pixel picture. */
  pxX: number;
  pxY: number;
  pxW: number;
  pxH: number;
}

/**
 * The shared export size. `width` and `height` are PNG pixels and, equally, PDF page points.
 * A small diagram is twice its own size. A huge one shrinks the same way in both files,
 * so the long edge stays within one picture.
 */
export function diagramExportSize(w: number, h: number): { width: number; height: number; scale: number } {
  const width = Math.max(w, 1);
  const height = Math.max(h, 1);
  const scale = Math.min(EXPORT_PX_PER_UNIT, EXPORT_MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}

/** How many pixels a PNG gives one diagram unit. The PDF page uses the same scale. */
export function diagramPngScale(w: number, h: number): number {
  return diagramExportSize(w, h).scale;
}

/** Tiles that cover the diagram at `scale` pixels per unit. Each tile's canvas stays within the browser limit. */
export function diagramRasterTiles(w: number, h: number, scale: number): DiagramRasterTile[] {
  const width = Math.max(w, 1);
  const height = Math.max(h, 1);
  const fullW = Math.max(1, Math.round(width * scale));
  const fullH = Math.max(1, Math.round(height * scale));
  const tiles: DiagramRasterTile[] = [];
  for (let py = 0; py < fullH; py += RASTER_TILE_EDGE) {
    const pxH = Math.min(RASTER_TILE_EDGE, fullH - py);
    for (let px = 0; px < fullW; px += RASTER_TILE_EDGE) {
      const pxW = Math.min(RASTER_TILE_EDGE, fullW - px);
      tiles.push({
        x: px / scale,
        y: py / scale,
        width: pxW / scale,
        height: pxH / scale,
        pxX: px,
        pxY: py,
        pxW,
        pxH,
      });
    }
  }
  return tiles;
}

/** A PNG at the shared export size; transparent when prepared so. */
export async function pngBlob(p: PreparedSvg): Promise<Blob> {
  const size = diagramExportSize(p.w, p.h);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d')!;
  const box = svgViewBox(p.svgString);
  const originX = box.w > 0 ? box.x : 0;
  const originY = box.h > 0 ? box.y : 0;
  for (const tile of diagramRasterTiles(p.w, p.h, size.scale)) {
    const drawn = await rasterizeSvg(svgTile(p.svgString, originX, originY, tile), tile.pxW, tile.pxH, 'transparent');
    ctx.putImageData(new ImageData(drawn.data, drawn.width, drawn.height), tile.pxX, tile.pxY);
  }
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'));
}

/** PDF page points equal the PNG pixels. `scale` is how many of those points one diagram unit gets. */
export function diagramPdfPage(w: number, h: number): { width: number; height: number; scale: number } {
  return diagramExportSize(w, h);
}

export interface DiagramPdfTile {
  /** Slice of the diagram, in its own units. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Where that slice sits on the page, in points. */
  ptX: number;
  ptY: number;
  ptW: number;
  ptH: number;
  /** Raster of the slice. Three pixels per point, and within one canvas. */
  pxW: number;
  pxH: number;
}

/** Tiles of the PDF page. The page matches the PNG; each tile is drawn at three pixels a point. */
export function diagramPdfTiles(w: number, h: number): DiagramPdfTile[] {
  const page = diagramExportSize(w, h);
  const edge = Math.max(1, Math.floor(RASTER_TILE_EDGE / PDF_PX_PER_PT));
  const tiles: DiagramPdfTile[] = [];
  for (let y = 0; y < page.height; y += edge) {
    const ptH = Math.min(edge, page.height - y);
    for (let x = 0; x < page.width; x += edge) {
      const ptW = Math.min(edge, page.width - x);
      tiles.push({
        x: x / page.scale,
        y: y / page.scale,
        width: ptW / page.scale,
        height: ptH / page.scale,
        ptX: x,
        ptY: y,
        ptW,
        ptH,
        pxW: ptW * PDF_PX_PER_PT,
        pxH: ptH * PDF_PX_PER_PT,
      });
    }
  }
  return tiles;
}

function svgViewBox(svg: string): { x: number; y: number; w: number; h: number } {
  const found = /\bviewBox="\s*([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s*"/.exec(svg);
  if (!found) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: Number(found[1]), y: Number(found[2]), w: Number(found[3]), h: Number(found[4]) };
}

/**
 * The same picture, cropped to one tile. The viewBox is the pixel grid itself, and the
 * drawing is scaled into it: browsers that paint an SVG image at its viewBox size then
 * stay sharp, instead of painting the diagram's own units and stretching that bitmap.
 */
function svgTile(svg: string, originX: number, originY: number, tile: { x: number; y: number; width: number; height: number; pxW: number; pxH: number }): string {
  const s = tile.pxW / tile.width;
  const tx = -(originX + tile.x) * s;
  const ty = -(originY + tile.y) * s;
  const open = svg.replace(/<svg\b([^>]*)>/, (_match, attrs: string) => {
    const rest = attrs
      .replace(/\sviewBox="[^"]*"/, '')
      .replace(/\s(?:width|height)="[^"]*"/g, '')
      .replace(/\soverflow="[^"]*"/, '')
      .replace(/overflow\s*:\s*visible/g, 'overflow:hidden');
    return `<svg${rest} viewBox="0 0 ${tile.pxW} ${tile.pxH}" width="${tile.pxW}" height="${tile.pxH}" overflow="hidden"><g transform="matrix(${s} 0 0 ${s} ${tx} ${ty})">`;
  });
  const close = open.lastIndexOf('</svg>');
  return `${open.slice(0, close)}</g></svg>`;
}

async function rasterizeSvg(svg: string, pxW: number, pxH: number, background: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, pxW, pxH);
    const sharp = image.naturalWidth === pxW && image.naturalHeight === pxH;
    ctx.imageSmoothingEnabled = !sharp;
    if (!sharp) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, pxW, pxH);
    const pixels = ctx.getImageData(0, 0, pxW, pxH);
    return { width: pixels.width, height: pixels.height, data: pixels.data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A PDF page the same size as the PNG. The picture inside is three pixels a point, so zoom stays sharp. */
export async function pdfBlob(p: PreparedSvg, background: string, title: string): Promise<Blob> {
  const page = diagramPdfPage(p.w, p.h);
  const box = svgViewBox(p.svgString);
  const originX = box.w > 0 ? box.x : 0;
  const originY = box.h > 0 ? box.y : 0;
  const doc = new PdfBuilder();
  await doc.addPage({
    width: page.width,
    height: page.height,
    interpolate: true,
    images: (async function* tiles() {
      for (const tile of diagramPdfTiles(p.w, p.h)) {
        const pixels = await rasterizeSvg(svgTile(p.svgString, originX, originY, tile), tile.pxW, tile.pxH, background);
        yield { x: tile.ptX, y: tile.ptY, width: tile.ptW, height: tile.ptH, pixels };
      }
    })(),
  });
  const bytes = doc.finish(title);
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

/** A JPEG picture for the file's card: the diagram fitted into width × height on the background. */
export async function thumbnailDataUrl(p: PreparedSvg, background: string, width: number = FILE_THUMBNAIL_SIZE.width, height: number = FILE_THUMBNAIL_SIZE.height): Promise<string> {
  const fit = Math.min((width - 24) / p.w, (height - 24) / p.h, 2);
  const drawn = await rasterize(p, fit);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(drawn, Math.round((width - drawn.width) / 2), Math.round((height - drawn.height) / 2));
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Saves a blob under a file name (the browser's download). */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file name from the diagram's name: no characters file systems refuse. */
export function fileNameOf(name: string, ext: string): string {
  const base = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'diagram';
  return `${base}.${ext}`;
}
