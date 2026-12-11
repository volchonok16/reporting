import { tr, type AccountNotification } from '#core';
import { cloud } from '../cloud.ts';
import { openDialog, showMessage } from './dialog.ts';
import { h, icon } from './dom.ts';
import { ago } from './files-dialog.ts';

function description(item: AccountNotification): string {
  const actor = item.actor || tr('Участник');
  switch (item.kind) {
    case 'mention': return tr('{0} упомянул(а) вас', actor);
    case 'file-invite': return tr('{0} пригласил(а) вас в файл', actor);
    case 'team-invite': return tr('{0} пригласил(а) вас в команду', actor);
    case 'branch-merged': return tr('{0} применил(а) правки в общем файле', actor);
    case 'file-review': return tr('{0} просит согласовать файл', actor);
    case 'file-review-accepted': return tr('{0} принял(а) файл', actor);
    case 'file-review-changes': return tr('{0} отправил(а) файл на доработку', actor);
  }
}

export class Notifications {
  readonly button: HTMLButtonElement;
  private readonly badge = h('span', { class: 'notification-count', hidden: true, 'aria-hidden': 'true' });
  private items: AccountNotification[] = [];
  private loading: Promise<boolean> | null = null;
  private marking = false;

  constructor(signedIn: boolean, openTeam: (id: string) => Promise<void>) {
    const label = tr('Уведомления');
    this.button = h('button', {
      class: 'icon-button home-tool home-tool-bell', type: 'button', title: label, 'aria-label': label,
      'aria-haspopup': 'dialog',
      onclick: () => {
        if (signedIn) void this.open(openTeam);
        else void showMessage({ title: label, message: tr('Войдите, чтобы получать уведомления.') });
      },
    }, icon('bell', 19), this.badge);
  }

  refresh(): Promise<boolean> {
    if (this.marking) return Promise.resolve(true);
    this.loading ??= cloud.notifications().then((items) => {
      this.items = items;
      this.updateBadge();
      return true;
    }, () => false).finally(() => { this.loading = null; });
    return this.loading;
  }

  private updateBadge(): void {
    const unread = this.items.filter((item) => !item.read).length;
    this.badge.hidden = !unread;
    this.badge.textContent = unread > 99 ? '99+' : String(unread);
    this.button.setAttribute('aria-label', unread ? tr('Уведомления · непрочитанных: {0}', unread) : tr('Уведомления'));
  }

  private async markRead(ids: string[]): Promise<boolean> {
    if (!ids.length) return true;
    if (this.marking) return false;
    this.marking = true;
    try {
      await this.loading;
      await cloud.readNotifications(ids);
      const read = new Set(ids);
      this.items = this.items.map((item) => read.has(item.id) ? { ...item, read: true } : item);
      this.updateBadge();
      return true;
    } catch {
      return false;
    } finally {
      this.marking = false;
    }
  }

  private async open(openTeam: (id: string) => Promise<void>): Promise<void> {
    const list = h('ul', { class: 'notification-list', 'aria-label': tr('Уведомления') });
    const status = h('p', { class: 'dialog-hint', role: 'status' }, tr('Загружаю уведомления…'));
    let teamToOpen: string | null = null;
    let visibleItems: AccountNotification[] = [];
    const markAll = h('button', { class: 'text-button', type: 'button', disabled: true }, tr('Отметить все прочитанными'));
    const body = h('div', { class: 'notification-feed' }, markAll, status, list);
    const render = (loaded: boolean) => {
      visibleItems = this.items;
      markAll.disabled = !visibleItems.some((item) => !item.read);
      status.hidden = loaded && this.items.length > 0;
      status.textContent = loaded ? tr('Уведомлений пока нет') : tr('Не удалось загрузить уведомления.');
      list.replaceChildren(...visibleItems.map((item) => {
        const target = item.target;
        const content = [
          h('span', { class: 'notification-description' }, description(item)),
          h('span', { class: 'notification-detail' }, item.targetName || tr('Без названия'), ' · ', ago(item.createdAt)),
          item.read ? null : h('span', { class: 'notification-unread', 'aria-label': tr('Непрочитанное уведомление') }),
        ];
        const attrs = { class: 'notification-entry' };
        if (target.kind === 'team') {
          return h('li', {}, h('button', { ...attrs, type: 'button', onclick: async () => {
            await this.markRead(item.read ? [] : [item.id]);
            teamToOpen = target.teamId;
            body.closest('form')?.requestSubmit();
          } }, ...content));
        }
        const params = new URLSearchParams({ file: target.fileId });
        if (target.commentId) params.set('comment', target.commentId);
        if (target.nodeId) params.set('node', target.nodeId);
        if (target.review) params.set('review', '1');
        const href = `./?${params}`;
        return h('li', {}, h('a', { ...attrs, href, onclick: async (e: MouseEvent) => {
          if (item.read || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          await this.markRead([item.id]);
          location.assign(href);
        } }, ...content));
      }));
    };
    markAll.onclick = async () => {
      markAll.disabled = true;
      const ok = await this.markRead(visibleItems.filter((item) => !item.read).map((item) => item.id));
      render(true);
      if (!ok) {
        status.textContent = tr('Не удалось отметить уведомления прочитанными.');
        status.hidden = false;
        markAll.focus();
      }
    };
    const closed = openDialog({ title: tr('Уведомления'), role: 'dialog', body: [body], confirm: tr('Закрыть'), cancel: null });
    render(await this.refresh());
    if (await closed && teamToOpen) await openTeam(teamToOpen);
  }
}
