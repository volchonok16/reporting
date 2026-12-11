import { inMacApp } from '#core';
import { cloud, CloudBackend, localBackend, type FileBackend } from './cloud.ts';

/** "Continue without signing in" is remembered, so the sign-in screen does not nag. */
const LOCAL_CHOICE = 'cs.mode';
/** The file browser from inside the app: straight to the files, without the guest's landing page. */
export const HOME_URL = '/?local';

/** This address without one query parameter (?login once signed in). */
function withoutParam(name: string): string {
  const url = new URL(location.href);
  url.searchParams.delete(name);
  return url.pathname + url.search.replace(/=(&|$)/g, '$1');
}

/** «Назад» from a sign-in screen opened by its own address: where the person came from, or the site. */
function leaveSignIn(): void {
  const cameFromHere = document.referrer.startsWith(location.origin);
  if (cameFromHere && history.length > 1) history.back();
  else location.assign(withoutParam('login'));
}

/** «Войти»: the sign-in screen, then back to this same place (the files, or this file). */
export function openSignIn(): void {
  const rest = withoutParam('login');
  location.assign(rest + (rest.includes('?') ? '&login' : '?login'));
}

/** Chooses where files live and shows landing or sign-in when the route needs it. */
export async function chooseBackend(root: HTMLElement, landing: 'home' | 'file' | 'welcome' | 'login' | false = false): Promise<{ backend: FileBackend; server: boolean }> {
  const probe = await cloud.probe();
  if (probe.state === 'no-server') return { backend: localBackend, server: false };
  if (probe.state === 'signed-in') {
    // The logo of the file browser (/?welcome) shows the landing page to the signed in too, with «Мои файлы» on it.
    if (landing === 'welcome' && !inMacApp) {
      const { showLanding } = await import('./ui/landing.ts');
      const choice = await showLanding(root, { signedIn: true });
      if (choice === 'new' || choice === 'newBoard' || choice === 'newDiagram' || choice === 'newSlides') {
        location.assign(choice === 'newBoard' ? '/?new=1&board=1' : choice === 'newDiagram' ? '/?new=1&diagram=1' : choice === 'newSlides' ? '/?new=1&slides=1' : '/?new=1');
        await new Promise(() => undefined);
      }
      history.replaceState(null, '', '/');
    }
    return { backend: new CloudBackend(probe.user), server: true };
  }
  // The macOS app, not signed in: its own files with «Войти» — no landing page there (it is the site's front door).
  if (inMacApp && landing !== 'login') return { backend: localBackend, server: true };
  let local = false;
  try {
    local = localStorage.getItem(LOCAL_CHOICE) === 'local';
  } catch {
    local = false;
  }
  // Who chose "without an account" works in this browser from then on: files and the way
  // back to them from the editor (/?local) open straight, not the landing page (BUG-044).
  // The site's own address still shows the landing page to a guest, with «Мои файлы в этом
  // браузере» on it (BUG-048: the remembered choice hid the landing page for good).
  // ?login (a «Войти» button) goes straight to the sign-in screen (BUG-049).
  if (local && landing !== 'welcome' && landing !== 'home' && landing !== 'login') return { backend: localBackend, server: true };
  const useLocal = (): { backend: FileBackend; server: boolean } => {
    try {
      localStorage.setItem(LOCAL_CHOICE, 'local');
    } catch {
      // not remembered: the screen shows again next time
    }
    if (landing === 'home' || landing === 'welcome' || landing === 'login') history.replaceState(null, '', HOME_URL);
    return { backend: localBackend, server: true };
  };
  // «Назад» on the sign-in screen: to the landing page it was opened from, or where the person came from.
  const fromLanding = landing === 'home' || landing === 'file' || landing === 'welcome';
  for (;;) {
    let register = false;
    if (fromLanding) {
      const { showLanding } = await import('./ui/landing.ts');
      const choice = await showLanding(root, { localFiles: local });
      if (choice === 'local') return useLocal();
      if (choice === 'try' || choice === 'tryBoard' || choice === 'tryDiagram' || choice === 'trySlides') {
        useLocal();
        // Each kind's «Попробовать» opens its example: something to look at before starting one's own.
        location.assign(choice === 'tryBoard' ? '/?new=1&board=1&example=1' : choice === 'tryDiagram' ? '/?new=1&diagram=1&example=1' : choice === 'trySlides' ? '/?new=1&slides=1&example=1' : '/?new=1&example=1');
        await new Promise(() => undefined);
      }
      register = choice === 'register';
    }
    const { showAuthScreen } = await import('./ui/auth-screen.ts');
    const result = await showAuthScreen(root, { allowLocal: true, register, back: true });
    if (result.mode === 'back') {
      if (fromLanding) continue;
      leaveSignIn();
      await new Promise(() => undefined);
    }
    if (result.mode === 'local') return useLocal();
    if (result.mode === 'cloud') {
      if (landing === 'login') history.replaceState(null, '', withoutParam('login'));
      return { backend: new CloudBackend(result.user), server: true };
    }
  }
}
