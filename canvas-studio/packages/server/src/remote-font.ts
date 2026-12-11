// A font file named by an imported HTML page (`@font-face` src on a CDN).
// The editor cannot fetch it: the page's CSP only allows connections to this
// server. This fetches that one file, keeps it on disk, and hands the bytes
// back. It is not an open proxy: https only, public addresses, a font-shaped
// URL, and the answer is returned only when the bytes are a font.

import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { isPublicAddress, netGet, previewTarget, type Getter } from './link-preview.ts';
import { writeAtomic } from './storage.ts';

/** One face, a few megabytes. A bigger answer is refused. */
const MAX_BYTES = 4 * 1024 * 1024;
const REDIRECTS = 4;

export interface RemoteFont {
  mime: string;
  bytes: Uint8Array;
}

/** https, no login, a public address when the host is written as one, and a font file name (or fonts.gstatic.com). */
export function fontFileUrl(raw: string): URL | null {
  const url = previewTarget(raw);
  if (!url || url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) return null;
  const path = `${url.pathname}${url.search}`;
  if (!/\.(?:woff2?|ttf|otf)(?:[?#]|$)/i.test(path) && url.hostname !== 'fonts.gstatic.com') return null;
  return url;
}

/** The type from the file's own header. Anything else is not a font. */
export function sniffFontMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  const tag = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'OTTO') return 'font/otf';
  if (tag === 'true' || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return 'font/ttf';
  return null;
}

export class RemoteFonts {
  private readonly dir: string;
  private readonly get: Getter;
  private readonly pending = new Map<string, Promise<RemoteFont | null>>();

  constructor(dir: string, get: Getter = netGet) {
    this.dir = dir;
    this.get = get;
  }

  /** A face already stored for this address. */
  async cached(href: string): Promise<RemoteFont | null> {
    const file = join(this.dir, this.name(href));
    const cached = await readFile(file).catch(() => null);
    if (!cached) return null;
    const bytes = new Uint8Array(cached);
    const mime = sniffFontMime(bytes);
    return mime ? { mime, bytes } : null;
  }

  /** The face, from disk or the network. Null — the address did not answer with a font. */
  load(url: URL): Promise<RemoteFont | null> {
    const href = url.href;
    let job = this.pending.get(href);
    if (!job) {
      job = this.fetch(url).finally(() => this.pending.delete(href));
      this.pending.set(href, job);
    }
    return job;
  }

  private name(href: string): string {
    return `${createHash('sha256').update(href).digest('hex').slice(0, 32)}.bin`;
  }

  private async fetch(url: URL): Promise<RemoteFont | null> {
    const known = await this.cached(url.href);
    if (known) return known;
    const bytes = await this.download(url);
    const mime = bytes ? sniffFontMime(bytes) : null;
    if (!bytes || !mime) return null;
    await mkdir(this.dir, { recursive: true });
    await writeAtomic(join(this.dir, this.name(url.href)), bytes);
    return { mime, bytes };
  }

  /** Follows redirects by hand. Each hop is https and, when it is an address, a public one. */
  private async download(url: URL): Promise<Uint8Array | null> {
    let current = url;
    for (let i = 0; i <= REDIRECTS; i++) {
      if (!this.allowed(current)) return null;
      const res = await this.get(current, MAX_BYTES + 1, 'font/woff2,font/woff,font/ttf,font/otf,*/*');
      if (res.status >= 300 && res.status < 400 && res.location) {
        const next = previewTarget(new URL(res.location, current).href);
        if (!next) return null;
        current = next;
        continue;
      }
      if (res.status !== 200 || res.body.length < 12 || res.body.length > MAX_BYTES) return null;
      return res.body;
    }
    return null;
  }

  private allowed(url: URL): boolean {
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    return !isIP(host) || isPublicAddress(host);
  }
}
