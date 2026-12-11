// The person's own neural network (6 November): an address of an OpenAI-compatible
// API, a model and a key, set in «Настройки → Нейросеть». Used only by them,
// for layouts by description, texts, speaker notes and layer names, instead of
// Simmetrika's server — so these work without our server (the macOS app, a
// file host) and without its daily limits.
//
// Where it lives: in the macOS app the key is in the Keychain and the app adds it
// to each request itself (apps/macos/Sources/OwnAi.swift; the page asks
// simmetrika://app/ai-own/chat/completions and never holds the key after saving).
// In a browser the key is kept for the lifetime of the tab (never synced with the
// account, never sent to our server for OpenAI-compatible providers), and the page asks that API directly: the
// server lets the page reach that one origin by a cookie with it (static.ts
// aiOrigin), which takes effect with the next page load. GigaChat uses a
// same-origin endpoint for its separate OAuth and inference hosts.

import { AiError, type AiConfig } from '../../core/src/ai-layout.ts';
import { askText, parseAnswer } from '../../core/src/ai-text.ts';
import { tr } from '#core';
import { AiTransferCancelled } from './ui/ai-transfer.ts';

export const GIGACHAT_URL = 'https://api.giga.chat/v1/';
export const GIGACHAT_SCOPES = ['GIGACHAT_API_PERS', 'GIGACHAT_API_B2B', 'GIGACHAT_API_CORP'] as const;
export type GigaChatScope = (typeof GIGACHAT_SCOPES)[number];

export interface OwnAiSettings {
  scope?: GigaChatScope;
  url: string;
  model: string;
  /** In a browser: the key itself; in the app it stays there and this is '' (see hasKey). */
  key: string;
  hasKey: boolean;
  expiresAt?: number;
}

/** Ready-made addresses: a click fills the address and the model. */
export const OWN_AI_PRESETS: { name: string; url: string; model: string }[] = [
  { name: 'DeepSeek', url: 'https://api.deepseek.com/', model: 'deepseek-flash' },
  { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1/', model: 'deepseek/deepseek-chat' },
  { name: 'OpenAI', url: 'https://api.openai.com/v1/', model: 'gpt-4.1-mini' },
];

const STORE_KEY = 'cs.own-ai';
const COOKIE = 'cs-ai-origin';

type OwnAiDraft = Pick<OwnAiSettings, 'url' | 'model' | 'hasKey' | 'scope' | 'expiresAt'>;

interface AppBridge {
  postMessage(message: { op: 'get' } | { op: 'set'; url: string; model: string; key?: string; expiresAt: number | null } | { op: 'clear' }): Promise<unknown>;
}
const app = (): AppBridge | null => (globalThis as unknown as { webkit?: { messageHandlers?: { csAi?: AppBridge } } }).webkit?.messageHandlers?.csAi ?? null;

/** Whether the key is kept by the macOS app (the Keychain) rather than by this page. */
export const keyInApp = (): boolean => app() !== null;

let cached: OwnAiSettings | null | undefined;

/** The address as the API's base, ending in «/» («https://api.deepseek.com» → «https://api.deepseek.com/»). */
export function normalizeUrl(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  url.search = '';
  url.hash = '';
  // A pasted endpoint is taken as its base.
  url.pathname = url.pathname.replace(/chat\/completions\/?$/, '');
  return url.pathname.endsWith('/') ? url.href : `${url.href}/`;
}

/** The settings, or null when none are set (then the server is asked, as before). */
export async function ownAi(): Promise<OwnAiSettings | null> {
  if (cached !== undefined) return cached;
  const bridge = app();
  if (bridge) {
    try {
      const v = (await bridge.postMessage({ op: 'get' })) as Partial<OwnAiDraft> | null;
      cached = v?.url && v.model && v.hasKey ? { url: v.url, model: v.model, key: '', hasKey: true, expiresAt: v.expiresAt } : null;
    } catch {
      cached = null;
    }
    return cached;
  }
  try {
    const v = browserSettings();
    cached = v?.url && v.model && v.key ? { url: v.url, model: v.model, key: v.key, hasKey: true, scope: v.scope, expiresAt: v.expiresAt } : null;
  } catch {
    cached = null;
  }
  return cached;
}

function browserSettings(): { url?: string; model?: string; key?: string; scope?: GigaChatScope; expiresAt?: number } | null {
  const settings = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { url?: string; model?: string; key?: string; scope?: GigaChatScope } | null;
  if (!settings) return null;
  if (Object.hasOwn(settings, 'key')) {
    delete settings.key;
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  }
  const session = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? 'null') as { url: string; key: string; giga?: boolean; expiresAt?: number } | null;
  const saved = session && session.url === settings.url && Boolean(session.giga) === Boolean(settings.scope) ? session : null;
  return { ...settings, key: saved?.key, expiresAt: saved?.expiresAt };
}

// Clear legacy persistent keys as soon as the editor loads.
try {
  if (!app()) browserSettings();
} catch {
  // Storage is unavailable.
}

/** What the form shows: the address and model even without a key yet. */
export async function ownAiDraft(): Promise<OwnAiDraft> {
  const bridge = app();
  if (bridge) {
    try {
      const v = (await bridge.postMessage({ op: 'get' })) as Partial<OwnAiDraft> | null;
      return { url: v?.url ?? '', model: v?.model ?? '', hasKey: !!v?.hasKey, expiresAt: v?.expiresAt };
    } catch {
      return { url: '', model: '', hasKey: false };
    }
  }
  try {
    const v = browserSettings();
    return { url: v?.url ?? '', model: v?.model ?? '', hasKey: !!v?.key, scope: v?.scope, expiresAt: v?.expiresAt };
  } catch {
    return { url: '', model: '', hasKey: false };
  }
}

/** A configured provider needs its own key before a request can be sent. */
export async function ownAiForRequest(): Promise<OwnAiSettings | null> {
  const configured = await ownAi();
  if (configured?.expiresAt !== undefined && configured.expiresAt <= Date.now()) {
    throw new AiMissingError(tr('Срок действия ключа API истёк. Замените его в Настройках → Нейросеть.'));
  }
  if (!configured && (await ownAiDraft()).url) {
    throw new AiMissingError(tr('Введите ключ API своей нейросети в настройках.'));
  }
  return configured;
}

function setCookie(origin: string | null): void {
  try {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = origin ? `${COOKIE}=${encodeURIComponent(origin)}; Path=/; Max-Age=31536000; SameSite=Strict${secure}` : `${COOKIE}=; Path=/; Max-Age=0; SameSite=Strict${secure}`;
  } catch {
    // no cookies: the page keeps its rules
  }
}

/** The origin this page may reach as it was loaded: the cookie then. A new one needs a reload (the rules come with the page). */
const loadedOrigin = (() => {
  try {
    const m = /(?:^|;\s*)cs-ai-origin=([^;]*)/.exec(document.cookie);
    return m ? decodeURIComponent(m[1]!) : null;
  } catch {
    return null;
  }
})();

/** In a browser a new address works after a reload: the page's rules (CSP) allow the origin it was opened with. Not in the app. */
export function needsReload(url: string): boolean {
  if (app() || url === GIGACHAT_URL) return false;
  try {
    return new URL(url).origin !== loadedOrigin;
  } catch {
    return false;
  }
}

/** Tells open windows (the layout dialog's note) that the settings changed. */
const changed = (): void => void dispatchEvent(new Event('cs:ai'));

/** Saves the settings; `key` undefined keeps the saved key (the form shows none). Throws with words for the person. */
export async function saveOwnAi(urlText: string, modelText: string, key: string | undefined, scope?: GigaChatScope, expiresAt?: number | null): Promise<void> {
  const url = scope ? GIGACHAT_URL : normalizeUrl(urlText);
  if (!url) throw new Error(tr('Адрес должен начинаться с https://, например https://api.deepseek.com/'));
  const model = modelText.trim();
  if (!model) throw new Error(tr('Укажите модель, например deepseek-chat'));
  const k = scope ? key?.trim().replace(/^Basic\s+/i, '') : key?.trim();
  if (expiresAt != null && !Number.isFinite(expiresAt)) throw new Error(tr('Укажите корректный срок действия ключа.'));
  if (scope && k && !/^[A-Za-z0-9+/=]{1,4096}$/.test(k)) throw new Error(tr('Вставьте ключ авторизации GigaChat без префикса Basic.'));
  const bridge = app();
  cached = undefined;
  if (bridge) {
    const previous = await ownAiDraft();
    await bridge.postMessage({ op: 'set', url, model, ...(k ? { key: k } : {}), expiresAt: expiresAt === undefined && !k ? previous.expiresAt ?? null : expiresAt ?? null });
    return changed();
  }
  try {
    const previous = browserSettings();
    const nextKey = k || (previous?.url === url && Boolean(previous.scope) === Boolean(scope) ? previous.key : undefined);
    if (!nextKey) throw new Error(tr('Вставьте ключ API'));
    localStorage.setItem(STORE_KEY, JSON.stringify({ url, model, scope }));
    const expiration = expiresAt === undefined && !k ? previous?.expiresAt : expiresAt ?? undefined;
    sessionStorage.setItem(STORE_KEY, JSON.stringify({ url, key: nextKey, giga: Boolean(scope), expiresAt: expiration }));
  } catch (error) {
    if (error instanceof Error && error.message === tr('Вставьте ключ API')) throw error;
    throw new Error(tr('Браузер не дал сохранить настройки (приватный режим?)'));
  }
  setCookie(scope ? null : new URL(url).origin);
  changed();
}

/** Forgets the address, model and key: the server is asked again. */
export async function clearOwnAi(): Promise<void> {
  cached = undefined;
  const bridge = app();
  if (bridge) {
    await bridge.postMessage({ op: 'clear' });
    return changed();
  }
  try {
    sessionStorage.removeItem(STORE_KEY);
    localStorage.removeItem(STORE_KEY);
  } catch {
    // nothing kept
  }
  setCookie(null);
  changed();
}

/** The config for core's requests and the fetch that carries them: in the app through the app (it adds the key). */
let ownUrl = '';
export function ownTransport(s: OwnAiSettings): { config: AiConfig; fetcher: typeof fetch } {
  ownUrl = s.url;
  // Beget's gateway knows «reasoning: off»; OpenAI and others refuse an unknown field.
  const hostname = new URL(s.url).hostname;
  const config: AiConfig = { url: s.url, key: s.key, model: s.model, reasoningOff: /(^|\.)beget\.com$/i.test(hostname), deepSeekThinking: hostname === 'api.deepseek.com' };
  if (s.scope && !app()) {
    const scope = s.scope;
    const fetcher: typeof fetch = (_input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('X-CS', '1');
      headers.set('X-GigaChat-Scope', scope);
      return fetch('/api/ai/gigachat', { ...init, headers, credentials: 'same-origin' });
    };
    return { config, fetcher };
  }
  if (!app()) return { config, fetcher: fetch.bind(globalThis) };
  const fetcher = ((_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.delete('Authorization');
    headers.set('X-CS', '1');
    return fetch('/ai-own/chat/completions', { ...init, headers, credentials: 'same-origin' });
  }) as typeof fetch;
  return { config, fetcher };
}

/** Words for the person from a failed request to their own API. */
export function ownAiMessage(error: unknown): string {
  if (error instanceof AiError) {
    if (error.message === 'aborted') return tr('Остановлено');
    if (error.message.includes('"giga_unavailable"')) return tr('Сервер не смог подключиться к GigaChat. Проверьте доступность API и сертификаты на сервере.');
    if (error.message.includes('"giga_token"')) return tr('GigaChat не принял ключ авторизации. Проверьте срок действия ключа и выбранный тип доступа.');
    if (error.message.includes('"giga_oauth_unavailable"') && error.upstream !== 429) return tr('Сервис авторизации GigaChat временно недоступен.');
    if (error.message.includes('"giga_request"') && (error.upstream === 401 || error.upstream === 403)) return tr('GigaChat отклонил доступ к модели. Проверьте модель и права проекта.');
    if (ownUrl === GIGACHAT_URL && error.upstream === 401 && error.message.includes('"unauthorized"')) return tr('Войдите в Симметрику, чтобы использовать GigaChat.');
    switch (error.upstream) {
      case 401:
        return tr('Провайдер не принял ключ API. Проверьте срок действия ключа или замените его в Настройках → Нейросеть.');
      case 403:
        return tr('Провайдер запретил запрос. Проверьте срок действия ключа и доступ к модели.');
      case 402:
        return tr('На счёте вашей нейросети закончились деньги.');
      case 404:
        return tr('По адресу из настроек нет такой модели. Проверьте адрес и название модели.');
      case 400:
      case 422:
        return tr('Ваша нейросеть отклонила запрос: {0}', error.message.replace(/^gateway \d+:\s*/, '').slice(0, 200));
      case 429:
        return tr('Ваша нейросеть просит подождать: слишком много запросов. Попробуйте через минуту.');
      case undefined:
        if (!app() && needsReload(ownUrl)) return tr('Обновите страницу: новый адрес нейросети заработает после перезагрузки.');
        return tr('Ваша нейросеть не отвечает. Проверьте адрес в Настройках → Нейросеть и интернет.');
      default:
        return tr('Ваша нейросеть ответила ошибкой {0}', error.upstream);
    }
  }
  return error instanceof Error ? error.message : String(error);
}

/** No neural network at all: the server has none (or there is no server) and no own one is set. The dialogs offer to set one. */
export class AiMissingError extends Error {
  constructor(message = tr('Это делает нейросеть, а её здесь пока нет. Укажите адрес и ключ своей нейросети в Настройках, и всё заработает.')) {
    super(message);
  }
}

/** Opens «Настройки» at the neural network section (the app listens). */
export function openAiSettings(): void {
  dispatchEvent(new CustomEvent('cs:settings', { detail: { section: 'ai' } }));
}

/** A failed request told in a toast; with no neural network at all — with «Подключить нейросеть…». */
export function toastAiError(editor: { toast(message: string, kind?: 'info' | 'error', action?: { label: string; run: () => void }): void }, error: unknown, prefix = ''): void {
  if (error instanceof AiTransferCancelled) return;
  const message = prefix + (error instanceof Error ? error.message : String(error));
  if (error instanceof AiMissingError) editor.toast(message, 'info', { label: tr('Подключить нейросеть…'), run: openAiSettings });
  else editor.toast(message);
}

/** A small request to the saved neural network: does the address, model and key work. Resolves with words for the person. */
export async function checkOwnAi(): Promise<string> {
  const own = await ownAiForRequest();
  if (!own) throw new Error(tr('Сначала укажите адрес, модель и ключ'));
  const { config, fetcher } = ownTransport(own);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30_000);
  try {
    const text = await askText(config, { task: 'names', lang: 'ru', items: [{ id: '0', type: 'FRAME', w: 120, h: 40, texts: ['Купить'], children: ['Купить'], parent: '', name: 'Frame 1', hint: '' }] }, ctl.signal, fetcher);
    if (!parseAnswer(text)) return tr('Нейросеть отвечает, но не в том виде, что нужен. Попробуйте другую модель.');
    return tr('Работает: {0} отвечает.', own.model);
  } catch (error) {
    throw new Error(ownAiMessage(error));
  } finally {
    clearTimeout(timer);
  }
}
