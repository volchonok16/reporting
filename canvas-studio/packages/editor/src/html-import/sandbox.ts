// Renders static HTML in an opaque iframe with a network-blocking CSP.

import { sha256, tr } from '#core';
import type { H2DFont, H2DImage, H2DNode } from './build.ts';
import { H2D_CHILD } from './runtime.ts';

const RUNTIME = `(${H2D_CHILD.toString()})();`;
const digest = Uint8Array.from(sha256(new TextEncoder().encode(RUNTIME)).match(/../g)!, (byte) => parseInt(byte, 16));
const SCRIPT_HASH = btoa(String.fromCharCode(...digest));
const POLICY = `default-src 'none'; script-src 'sha256-${SCRIPT_HASH}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src data: blob:; base-uri 'none'; form-action 'none'`;

function injectRuntime(html: string): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script data-h2d>${RUNTIME}</script><style data-h2d>html{scrollbar-width:none!important}::-webkit-scrollbar{width:0!important;height:0!important}</style>${html.replace(/^<!doctype[^>]*>/i, '')}`;
}

export interface CaptureOptions {
  delay: number;
  scroll: boolean;
  simplify: boolean;
  expand: boolean;
  autoLayout: boolean;
  spacers: boolean;
  name: string;
}

export interface CaptureResult {
  tree: H2DNode;
  images: H2DImage[];
  fonts: H2DFont[];
  stats: { nodes: number; images: number };
}

type Message = { h2d?: boolean; kind?: string; text?: string; message?: string; rect?: SlideRect | null; viewport?: { w: number; h: number }; regions?: PreviewRegion[] } & Partial<CaptureResult>;

/** Where the page's block drawn as a slide is, in page pixels. */
export interface SlideRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Waits for a message from the frame matching `pred`, or fails after `ms`. */
function waitFor(frame: HTMLIFrameElement, pred: (d: Message) => boolean, ms: number, onStatus?: (text: string) => void, signal?: AbortSignal): Promise<Message> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      removeEventListener('message', on);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      cleanup();
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(tr('Страница слишком долго обрабатывается')));
    }, ms);
    const on = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      const d = e.data as Message;
      if (!d || !d.h2d) return;
      if (d.kind === 'status' && d.text) onStatus?.(d.text);
      if (d.kind === 'error') {
        cleanup();
        reject(new Error(d.message ?? tr('Ошибка разбора страницы')));
      } else if (pred(d)) {
        cleanup();
        resolve(d);
      }
    };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    addEventListener('message', on);
  });
}

/** Creates the frame at `width × height` CSS pixels inside `host` and renders `html` in it. */
export async function renderPage(host: HTMLElement, html: string, width: number, height: number, signal?: AbortSignal): Promise<HTMLIFrameElement> {
  signal?.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('scrolling', 'no');
  frame.setAttribute('title', tr('Превью страницы'));
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  const ready = waitFor(frame, (d) => d.kind === 'sandbox', 8000, undefined, signal);
  // The version: change it when the sandbox page (static.ts) changes — browsers keep it for a year.
  frame.src = '/html-sandbox?v=3';
  host.replaceChildren(frame);
  await ready;
  const installed = waitFor(frame, (d) => d.kind === 'installed', 20000, undefined, signal);
  frame.contentWindow!.postMessage({ h2dLoad: injectRuntime(html) }, '*');
  await installed;
  return frame;
}

/** Resolve fixed document dimensions inside the same sandbox that captures the layers. */
export async function fitSourceViewport(frame: HTMLIFrameElement, signal: AbortSignal): Promise<void> {
  const answer = waitFor(frame, (d) => d.kind === 'sourceViewport', 22000, undefined, signal);
  frame.contentWindow!.postMessage({ h2dCmd: 'sourceViewport' }, '*');
  const { viewport } = await answer;
  if (!viewport || viewport.w <= 0 || viewport.h <= 0) return;
  frame.style.width = `${viewport.w}px`;
  frame.style.height = `${viewport.h}px`;
}

/** The page's block of a slide's proportions (`aspect` = width / height) — what a presentation imports; null — none (the whole page goes). */
export async function slideRect(frame: HTMLIFrameElement, aspect: number, signal?: AbortSignal): Promise<SlideRect | null> {
  const answer = waitFor(frame, (d) => d.kind === 'slideRect', 3000, undefined, signal);
  frame.contentWindow!.postMessage({ h2dCmd: 'slideRect', aspect }, '*');
  try {
    return (await answer).rect ?? null;
  } catch {
    return null;
  }
}

export interface PreviewRegion extends SlideRect {
  key: string;
  hash: number;
}

export async function previewRegions(frame: HTMLIFrameElement, signal: AbortSignal): Promise<PreviewRegion[]> {
  const result = waitFor(frame, (message) => message.kind === 'previewRegions', 4000, undefined, signal);
  frame.contentWindow!.postMessage({ h2dCmd: 'previewRegions' }, '*');
  return (await result).regions ?? [];
}

/** Asks the rendered page for its layers after local fonts and pictures settle. */
export async function capturePage(frame: HTMLIFrameElement, options: CaptureOptions, onStatus: (text: string) => void, signal?: AbortSignal): Promise<CaptureResult> {
  const result = waitFor(frame, (d) => d.kind === 'result', 180_000, onStatus, signal);
  frame.contentWindow!.postMessage({ h2dCmd: 'capture', opts: { ...options, lang: 'ru' } }, '*');
  const d = await result;
  return { tree: d.tree!, images: d.images ?? [], fonts: d.fonts ?? [], stats: d.stats ?? { nodes: 0, images: 0 } };
}
