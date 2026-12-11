import { locale, tr } from '#core';
import type { AccessEvent, GrantRole, LinkMode } from '../cloud.ts';
import { openDialog, showMessage } from './dialog.ts';
import { h } from './dom.ts';

const roles: Record<GrantRole | 'admin' | 'owner', string> = {
  viewer: tr('может смотреть'), commenter: tr('может комментировать'), editor: tr('может редактировать'),
  admin: tr('Администратор'), owner: tr('Владелец'),
};
const modes: Record<LinkMode, string> = {
  invited: tr('Только приглашённые'), anyone: tr('Все, у кого есть ссылка'), team: tr('Участники команды'),
};

function state(kind: AccessEvent['kind'], value: unknown): string {
  if (kind === 'test') return value === true ? tr('Тест открыт') : tr('Тест закрыт');
  if (kind === 'restricted') return value ? tr('только админы') : tr('видит файл');
  if (value === null || value === undefined) return tr('Нет доступа');
  if (kind === 'owner') return String(value);
  if (typeof value === 'string') return roles[value as keyof typeof roles] ?? value;
  const data = value as { mode?: LinkMode; role?: GrantRole; teamId?: string; hasPassword?: boolean; expiresAt?: number; guests?: boolean };
  return [data.mode ? modes[data.mode] : null, data.role ? roles[data.role] : null, data.teamId,
    data.hasPassword ? tr('С паролем') : null, data.guests ? tr('Гости могут редактировать') : null,
    data.expiresAt ? new Date(data.expiresAt).toLocaleString(locale()) : (data.mode ? tr('Без срока') : null),
  ].filter(Boolean).join(' · ');
}

export async function openAccessAudit(load: () => Promise<AccessEvent[]>): Promise<void> {
  const title = tr('Журнал доступа');
  try {
    const events = await load();
    const labels = { link: tr('Доступ по ссылке'), member: tr('Участник'), invite: tr('Приглашение'),
      restricted: tr('Доступ команды'), owner: tr('Владелец'), test: tr('Тест прототипа') };
    await openDialog({
      title,
      body: events.length ? [h('div', { class: 'share-people' }, ...events.map((event) => h('div', { class: 'share-person' },
        h('span', { class: 'share-person-text' },
          h('strong', {}, event.target ? `${labels[event.kind]} · ${event.target}` : labels[event.kind]),
          h('span', {}, `${state(event.kind, event.before)} → ${state(event.kind, event.after)}`),
          event.credentialChanged ? h('span', {}, tr('Ссылка или пароль изменены')) : null,
          h('small', {}, `${event.actor} · ${new Date(event.at).toLocaleString(locale())}`)),
      )))] : [h('p', { class: 'dialog-message' }, tr('Изменений доступа пока нет.'))],
      confirm: tr('Готово'), cancel: null,
    });
  } catch (e) {
    await showMessage({ title, message: e instanceof Error ? e.message : tr('Не удалось загрузить журнал') });
  }
}
