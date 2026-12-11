import { locale, tr } from '#core';
import { cloud, type AccountSession } from '../cloud.ts';
import { askConfirm, openDialog } from './dialog.ts';
import { h } from './dom.ts';

export function showAccountSessions(signOut: () => void): void {
  const status = h('p', { role: 'status' }, tr('Загружаю сеансы…'));
  const content = h('div', { class: 'account-sessions' });
  const date = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  let busy = false;
  const end = async (button: HTMLButtonElement, session?: AccountSession) => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    try {
      const confirmed = await askConfirm({
        title: session ? tr('Завершить сеанс?') : tr('Завершить все остальные сеансы?'),
        message: session
          ? tr('Чтобы продолжить работу в этом сеансе, потребуется снова войти.')
          : tr('Текущий сеанс останется активным. В других браузерах и приложениях потребуется снова войти.'),
        confirm: session ? tr('Завершить сеанс') : tr('Завершить остальные'),
      });
      if (!confirmed || !content.isConnected) return;
      if (session?.current) {
        signOut();
        return;
      }
      if (session) await cloud.endSession(session.id);
      else await cloud.endOtherSessions();
      const remaining = await cloud.sessions();
      if (content.isConnected) {
        render(remaining);
        content.querySelector('button')?.focus();
        status.textContent = session ? tr('Сеанс завершён') : tr('Остальные сеансы завершены');
      }
    } catch {
      status.textContent = tr('Не удалось завершить сеанс. Повторите попытку.');
    } finally {
      busy = false;
      button.disabled = false;
    }
  };
  const renderList = (sessions: AccountSession[]) => h('ul', { class: 'account-session-list' }, ...sessions.map((session) => {
    const client = [session.browser, session.platform].filter(Boolean).join(' · ');
    const title = client || tr('Данные об устройстве отсутствуют');
    const button = h('button', {
      type: 'button', class: 'text-button', onclick: () => void end(button, session),
    }, session.current ? tr('Выйти') : tr('Завершить сеанс'));
    return h('li', { class: session.current ? 'account-session-current' : '', 'aria-current': session.current ? 'true' : undefined }, h('div', { class: 'account-session-info' },
      h('strong', {}, session.current ? tr('Текущий сеанс') : title),
      session.current && client ? h('div', {}, client) : null,
      session.ip ? h('div', {}, tr('IP при входе: {0}', session.ip)) : null,
      h('div', {}, tr('Вход: {0}', date.format(session.createdAt))),
      h('div', {}, tr('Действует до {0}', date.format(session.expiresAt))),
    ), button);
  }));
  const render = (sessions: AccountSession[]) => {
    status.textContent = sessions.length ? '' : tr('Активных сеансов нет');
    const devices = sessions.filter((session) => session.current || !session.legacy);
    const legacy = sessions.filter((session) => !session.current && session.legacy);
    const other = h('button', { type: 'button', class: 'text-button', onclick: () => void end(other) }, tr('Завершить все, кроме текущего'));
    content.replaceChildren(renderList(devices));
    if (sessions.some((session) => !session.current)) content.prepend(other);
    if (legacy.length) content.append(h('details', { class: 'account-session-legacy' },
      h('summary', {}, tr('Старые входы без устройства ({0})', legacy.length)), renderList(legacy)));
  };
  void openDialog({ title: tr('Активные сеансы'), role: 'dialog', body: [
    h('p', { class: 'hint' }, tr('Каждый профиль браузера или приложение считается отдельным сеансом. Закрытие вкладки не завершает сеанс.')),
    status, content,
  ], confirm: tr('Готово'), cancel: null });
  void cloud.sessions().then((sessions) => { if (content.isConnected) render(sessions); }).catch(() => {
    status.textContent = tr('Не удалось загрузить список сеансов');
  });
}
