import { inMacApp, lang, tr } from '#core';
import type { OwnAiSettings } from '../own-ai.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

export class AiTransferCancelled extends Error {}

export function confirmAiTransfer(own: OwnAiSettings | null, details: string[]): Promise<boolean> {
  const destination = own
    ? tr('Получатель — ваш провайдер ИИ ({0}).', new URL(own.url).host)
    : tr('Получатель — провайдер ИИ Симметрики. Подробности в политике конфиденциальности.');
  const policy = `${inMacApp ? 'https://simmetrika.online' : ''}${lang === 'en' ? '/en/privacy#ai' : '/privacy#ai'}`;
  const summary = h('p', { class: 'dialog-message', tabIndex: -1 }, [...details, destination].join(' '));
  return openDialog({
    title: tr('Передать данные провайдеру ИИ?'),
    body: [
      summary,
      h('p', { class: 'dialog-message' }, tr('Подтверждая передачу, вы разрешаете использовать эти данные для запроса и подтверждаете, что вправе их передать. Удалите персональные и конфиденциальные сведения.')),
      h('p', { class: 'dialog-hint' }, tr('Симметрика не хранит отдельную копию запроса. Провайдер обрабатывает данные по условиям своей услуги.')),
      h('p', { class: 'dialog-hint' }, h('a', { href: policy, target: '_blank', rel: 'noopener noreferrer' }, tr('Как обрабатываются данные для ИИ'))),
    ],
    confirm: tr('Разрешить и отправить'),
    cancel: tr('Отмена'),
    focus: () => summary,
  });
}
