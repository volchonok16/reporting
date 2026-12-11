import { tr } from '#core';
import { cloud, CloudError } from '../cloud.ts';
import { askConfirm, openDialog, showMessage } from './dialog.ts';
import { h } from './dom.ts';

export async function showAccountSecondFactor(): Promise<void> {
  const title = tr('Двухфакторный вход');
  try {
    const { enabled } = await cloud.secondFactorStatus();
    const confirm = enabled ? tr('Отключить') : tr('Включить');
    if (!await askConfirm({
      title,
      message: enabled ? tr('Двухфакторный вход включён. Для отключения отправим код на почту аккаунта.') : tr('После ввода пароля на почту аккаунта будет приходить одноразовый код. Чтобы включить защиту, подтвердите код из письма.'),
      confirm: tr('Отправить код'),
    })) return;
    await cloud.sendSecondFactorCode(!enabled);
    const code = h('input', { type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', spellcheck: false, class: 'dialog-input', maxLength: 6 });
    const status = h('p', { role: 'status' }, tr('Код отправлен на почту аккаунта.'));
    const resend = h('button', { type: 'button', class: 'text-button', onclick: async () => {
      resend.disabled = true;
      try {
        await cloud.sendSecondFactorCode(!enabled);
        status.textContent = tr('Код отправлен на почту аккаунта.');
      } catch (error) {
        status.textContent = error instanceof CloudError ? error.message : tr('Не удалось отправить код.');
      } finally {
        resend.disabled = false;
      }
    } }, tr('Отправить код ещё раз'));
    const field = h('label', { class: 'dialog-field' }, h('span', {}, tr('Код из письма')), code);
    for (;;) {
      if (!await openDialog({
        title,
        body: [field, status, resend],
        confirm,
        cancel: tr('Отмена'),
        focus: () => code,
        validate: () => /^\d{6}$/.test(code.value.trim()) ? null : tr('Введите 6 цифр из письма'),
      })) return;
      try {
        if (enabled) await cloud.disableSecondFactor(code.value);
        else await cloud.confirmSecondFactor(code.value);
        break;
      } catch (error) {
        if (!(error instanceof CloudError) || error.code !== 'bad_second_factor') throw error;
        code.value = '';
        status.textContent = error.message;
      }
    }
    await showMessage({ title, message: enabled ? tr('Двухфакторный вход отключён.') : tr('Двухфакторный вход включён.') });
  } catch (error) {
    await showMessage({ title, message: error instanceof CloudError ? error.message : tr('Не удалось сохранить настройки.') });
  }
}
