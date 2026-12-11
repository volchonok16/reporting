import { deserialize, tr } from '#core';
import { CanvasTextMeasurer, setColorProfile } from '#render';
import { HOME_URL } from '../backend-choice.ts';
import { cloud, CloudBackend, CloudError, currentFileAccess, linkOf, localBackend, rememberLink, sharing, type FileBackend } from '../cloud.ts';
import { loadBundledFonts } from '../fonts.ts';
import type { StoredFile } from '../storage.ts';
import { Comments } from '../ui/comments.ts';
import { askText, showMessage } from '../ui/dialog.ts';
import { h } from '../ui/dom.ts';
import { PrototypePlayer } from './player.ts';
import { connectComments } from './player-comments.ts';

/** A separate tab showing only the prototype (?present=<file>&page=…&start=…&src=cloud|local). */
export async function presentStandalone(root: HTMLElement, params: URLSearchParams): Promise<PrototypePlayer> {
  await loadBundledFonts();
  const requestedFile = params.get('present') ?? '';
  const phone = params.get('phone') === '1';
  let backend: FileBackend = localBackend;
  if (params.get('src') === 'cloud') {
    const token = new URLSearchParams(location.hash.slice(1)).get('t');
    if (phone && token) {
      if (!linkOf(requestedFile)?.startsWith(`${token}.`)) rememberLink(requestedFile, token);
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    const probe = await cloud.probe();
    if (probe.state === 'signed-in') backend = new CloudBackend(probe.user);
    else if (probe.state === 'signed-out' && phone) backend = new CloudBackend(null);
    else throw new Error(tr('Чтобы открыть этот прототип, войдите в аккаунт'));
  }
  let stored: StoredFile | undefined;
  for (;;) {
    try {
      stored = await backend.load(requestedFile);
    } catch (error) {
      if (phone && error instanceof CloudError && error.code === 'link_password') {
        const password = await askText({ title: tr('Файл защищён паролем'), label: tr('Пароль'), password: true, confirm: tr('Открыть'), hint: tr('Пароль сообщает тот, кто прислал ссылку.') });
        if (password === null) throw new Error(tr('Файл защищён паролем'));
        try {
          await sharing.unlock(requestedFile, password);
        } catch (failure) {
          await showMessage({ title: tr('Не удалось открыть прототип'), message: failure instanceof Error ? failure.message : String(failure), confirm: tr('Попробовать ещё раз') });
        }
        continue;
      }
      if (!(phone && backend instanceof CloudBackend && !backend.user && error instanceof CloudError && error.code === 'unauthorized')) throw error;
    }
    if (stored || !phone || !(backend instanceof CloudBackend) || backend.user) break;
    const { showAuthScreen } = await import('../ui/auth-screen.ts');
    const auth = await showAuthScreen(root, { allowLocal: false, message: tr('Войдите в аккаунт, которому открыт доступ к файлу.') });
    if (auth.mode !== 'cloud') throw new Error(tr('Чтобы открыть этот прототип, войдите в аккаунт'));
    backend = new CloudBackend(auth.user);
  }
  if (!stored) throw new Error(backend.kind === 'cloud' ? tr('Файл не найден') : tr('Файл не найден в этом браузере'));
  const doc = deserialize(stored.snapshot);
  setColorProfile(doc.get(doc.rootId, 'colorProfile'));
  const pageParam = params.get('page');
  const pageId = pageParam && doc.store.has(pageParam) && doc.type(pageParam) === 'PAGE' ? pageParam : doc.pages()[0]!;
  const startParam = params.get('start');
  const { screens: list, isScreen } = await import('./model.ts');
  const start = startParam && isScreen(doc, startParam) ? startParam : (doc.get(pageId, 'flowStartingPoints')[0]?.nodeId ?? list(doc, pageId)[0]);
  if (!start) throw new Error(tr('На странице нет экранов'));
  document.title = tr('{0} — просмотр', doc.get(doc.rootId, 'name'));
  // Comments right in the viewer (step 8): a file on the server, read by someone signed in.
  const fileId = backend instanceof CloudBackend ? (params.get('present') ?? '') : null;
  const user = backend instanceof CloudBackend ? backend.user : null;
  const toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
  const toast = (text: string, kind?: 'error'): void => {
    const el = h('div', { class: `toast ${kind ?? 'info'}` }, text);
    toasts.append(el);
    setTimeout(() => el.remove(), kind === 'error' ? 8000 : 4000);
  };
  // Made before the viewer: its Esc (closing a discussion) must come before the viewer's own.
  let viewingRole = stored.role ?? 'viewer';
  const comments = fileId && user ? new Comments(null, { fileId: () => fileId, role: () => viewingRole, userId: () => user.id, toast }) : null;
  const player = new PrototypePlayer({ doc, pageId, start, measurer: new CanvasTextMeasurer(), comments: !!comments });
  root.replaceChildren(player.el, toasts);
  player.el.classList.add('standalone');
  if (comments) {
    connectComments(player, comments);
    void comments.load();
  }
  if (fileId && backend instanceof CloudBackend) {
    const cloudBackend = backend;
    let snapshotVersion = backend.versionOf(fileId);
    let checking = false;
    let stopped = false;
    let lastComments = Date.now();
    const check = async () => {
      if (checking || stopped || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const access = await currentFileAccess(fileId, linkOf(fileId));
        viewingRole = access.role;
        if (params.get('phone') === '1' && access.version !== snapshotVersion) {
          const updated = await cloudBackend.load(fileId);
          if (updated && !updated.offline) {
            player.refreshSnapshot(updated.snapshot);
            snapshotVersion = cloudBackend.versionOf(fileId);
          }
        }
        if (comments && Date.now() - lastComments > 30_000) {
          lastComments = Date.now();
          void comments.load();
        }
      } catch (error) {
        if (!(error instanceof CloudError) || ![401, 403, 404, 410].includes(error.status)) return;
        stop();
        player.dispose();
        document.title = tr('Доступ к файлу закрыт');
        root.replaceChildren(h('div', { class: 'home-missing' },
          h('p', {}, tr('Доступ к файлу закрыт')),
          h('a', { class: 'text-button primary', href: HOME_URL }, tr('К файлам'))));
      } finally {
        checking = false;
      }
    };
    const interval = setInterval(() => void check(), 5000);
    const visible = () => void check();
    const stop = () => {
      stopped = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', visible);
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pagehide', (event) => { if (!event.persisted) stop(); });
  }
  return player;
}
