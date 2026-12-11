// Fonts carried by an imported page. The sandbox often cannot hand the file
// back (a data URL in CSS is percent-encoded, or the page only names a family
// whose file arrived earlier). The bytes are read from the page's own
// @font-face rules. A family this browser has imported before is reused.
// A later name in the stack (Roboto, Arial) is never substituted for the one
// the page asked for first, and nothing is fetched from Google Fonts.

import { base64ToBytes } from '#core';
import type { H2DFont, H2DNode } from './build.ts';
import { libraryFaces, libraryFamilyNames, rememberFaces } from '../font-library.ts';

const GENERIC = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded',
  'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset', '-apple-system', 'blinkmacsystemfont',
]);

/** Names every computer already has, or that ship with the editor: not fetched again. */
const SKIP = new Set([
  ...GENERIC, 'inter', 'arial', 'helvetica', 'helvetica neue', 'times new roman', 'times', 'georgia', 'verdana', 'tahoma',
  'trebuchet ms', 'courier new', 'segoe ui', 'menlo', 'monaco', 'consolas',
]);

const WEIGHT = /\b(?:extrabold|extralight|ultrabold|ultralight|semibold|demibold|extra light|extra bold|ultra light|ultra bold|semi bold|demi bold|hairline|thin|light|regular|normal|book|medium|bold|black|heavy|italic|oblique|variable|vf)\b/g;

/** Family name without weight and slant words, so "Halvar Breitschrift ExtraBold" matches "Halvar Breitschrift". */
export function fontStem(name: string): string {
  return name
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[_-]+/g, ' ')
    .replace(WEIGHT, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The stored family `name` refers to, or null when none of `available` is that font. */
export function matchFontFamily(name: string, available: readonly string[]): string | null {
  const clean = name.trim().replace(/^['"]+|['"]+$/g, '');
  if (!clean || GENERIC.has(clean.toLowerCase())) return null;
  const exact = available.find((family) => family.toLowerCase() === clean.toLowerCase());
  if (exact) return exact;
  const stem = fontStem(clean);
  if (stem.length < 3) return null;
  let best: string | null = null;
  let score = 0;
  for (const family of available) {
    const other = fontStem(family);
    if (!other) continue;
    let next = 0;
    if (other === stem) next = 100;
    else if (other.length >= 5 && stem.length >= 5 && (stem.endsWith(` ${other}`) || other.endsWith(` ${stem}`) || stem.startsWith(`${other} `) || other.startsWith(`${stem} `))) next = 70 + Math.min(stem.length, other.length);
    if (next > score) {
      score = next;
      best = family;
    }
  }
  return best;
}

/** Magic of a font file; null — not a font (WOFF2, WOFF, OpenType, TrueType). */
export function fontMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  const tag = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'OTTO' || tag === 'true') return tag === 'OTTO' ? 'font/otf' : 'font/ttf';
  if (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) return 'font/ttf';
  return null;
}

function payload(source: string): Uint8Array | null {
  const match = /data:[^,]*;base64,([a-z0-9+/=\s%_-]+)/i.exec(source);
  if (!match?.[1]) return null;
  let encoded = match[1].replace(/\s+/g, '');
  if (encoded.includes('%')) {
    try {
      encoded = decodeURIComponent(encoded);
    } catch {
      // keep the text as written
    }
  }
  encoded = encoded.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
  if (encoded.length < 16 || encoded.length > 8 * 1024 * 1024) return null;
  try {
    const bytes = base64ToBytes(encoded);
    return fontMime(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

function weightOf(value: string): { weight: number; weightRange?: string } {
  const text = value.trim().toLowerCase();
  if (!text || text === 'normal') return { weight: 400 };
  if (text === 'bold') return { weight: 700 };
  const range = /^(\d{1,4})\s+(\d{1,4})$/.exec(text);
  if (range) return { weight: 0, weightRange: `${range[1]} ${range[2]}` };
  const n = Number(text);
  return { weight: Number.isFinite(n) && n > 0 ? n : 400 };
}

function familyOf(value: string): string {
  const quoted = /['"]([^'"]+)['"]/.exec(value);
  const name = (quoted?.[1] ?? value.split(',')[0] ?? '').trim();
  return name.replace(/^['"]+|['"]+$/g, '').trim();
}

/** @font-face rules whose source is a data URL, from a stylesheet or a whole HTML page. */
export function fontsInCss(cssOrHtml: string): H2DFont[] {
  const css = /<style[\s>]/i.test(cssOrHtml)
    ? [...cssOrHtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1] ?? '').join('\n')
    : cssOrHtml;
  const out: H2DFont[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const match of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    if (out.length >= 48 || total >= 12 * 1024 * 1024) break;
    const body = match[1] ?? '';
    const family = familyOf((/font-family\s*:\s*([^;}]+)/i.exec(body) ?? [])[1] ?? '');
    if (!family || family.length > 128 || GENERIC.has(family.toLowerCase())) continue;
    const italic = /^(italic|oblique)\b/i.test(((/font-style\s*:\s*([^;}]+)/i.exec(body) ?? [])[1] ?? '').trim());
    const parsed = weightOf(((/font-weight\s*:\s*([^;}]+)/i.exec(body) ?? [])[1] ?? ''));
    const unicodeRange = ((/unicode-range\s*:\s*([^;}]+)/i.exec(body) ?? [])[1] ?? '').trim() || undefined;
    const src = (/src\s*:([\s\S]*)/i.exec(body) ?? [])[1] ?? '';
    // A data URL has a comma of its own: do not split the src on commas.
    for (const source of src.match(/data:[^,]*;base64,[a-z0-9+/=\s%_-]+/gi) ?? []) {
      const bytes = payload(source);
      if (!bytes || total + bytes.byteLength > 12 * 1024 * 1024) continue;
      const key = JSON.stringify([family.toLowerCase(), parsed.weight, italic, parsed.weightRange ?? '', unicodeRange ?? '']);
      if (seen.has(key)) break;
      seen.add(key);
      total += bytes.byteLength;
      out.push({
        family,
        weight: parsed.weight,
        italic,
        mime: fontMime(bytes)!,
        bytes,
        ...(parsed.weightRange ? { weightRange: parsed.weightRange } : {}),
        ...(unicodeRange ? { unicodeRange } : {}),
      });
      break;
    }
  }
  return out;
}

function usesIn(node: H2DNode, out: Set<string>): void {
  for (const style of node.styles ?? []) {
    const family = style.fam?.[0]?.trim().replace(/^['"]+|['"]+$/g, '');
    if (family) out.add(family);
  }
  for (const child of node.children ?? []) usesIn(child, out);
}

/** Points the first family at the face we actually have. Later names in the stack stay fallbacks and are not promoted. */
function retarget(node: H2DNode, available: readonly string[]): void {
  for (const style of node.styles ?? []) {
    const names = style.fam ?? [];
    const first = names[0];
    const hit = first ? matchFontFamily(first, available) : null;
    if (!hit || hit === first) continue;
    style.fam = [hit, ...names.filter((name) => name !== hit)];
  }
  for (const child of node.children ?? []) retarget(child, available);
}

function dedupe(list: readonly H2DFont[]): H2DFont[] {
  const seen = new Set<string>();
  const out: H2DFont[] = [];
  for (const font of list) {
    const key = JSON.stringify([font.family.toLowerCase(), font.weight, font.italic, font.weightRange ?? '', font.unicodeRange ?? '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(font);
  }
  return out;
}

/**
 * Font files the page itself carries for the family its text names first.
 * A face already imported into this browser is reused for that same family.
 * Nothing else is fetched, and a fallback later in the list is not put in its place.
 */
export async function completeImportFonts(tree: H2DNode, captured: readonly H2DFont[], html?: string): Promise<H2DFont[]> {
  const found = dedupe([...captured, ...(html ? fontsInCss(html) : [])]);
  const wanted = new Set<string>();
  usesIn(tree, wanted);
  const supplied = [...new Set(found.map((font) => font.family))];
  const kept: H2DFont[] = [];
  const available: string[] = [];
  for (const family of wanted) {
    const declared = matchFontFamily(family, supplied);
    if (declared) {
      kept.push(...found.filter((font) => font.family.toLowerCase() === declared.toLowerCase()));
      available.push(declared);
      continue;
    }
    if (SKIP.has(family.toLowerCase())) continue;
    const saved = matchFontFamily(family, libraryFamilyNames());
    if (!saved) continue;
    kept.push(...libraryFaces(saved));
    available.push(saved);
  }
  const fonts = dedupe(kept);
  rememberFaces(fonts);
  retarget(tree, available);
  return fonts;
}
