// "Settings" window: interface language, theme, interface size, where the tool
// panel stands, how far the arrows move layers and (signed in) which letters about comments come. Everything is remembered in this browser and, for someone
// signed in, with the account (prefs.ts); the language
// reloads the page (every text is built in it), the rest applies at once.

import { lang, tr, type Lang } from '#core';
import { play, setSoundsEnabled } from '../sounds.ts';
import { changeLang, NUDGE_KEY, prefsChanged, prefsSignedIn, savedNudge } from '../prefs.ts';
import { applyTheme, savedTheme, type ThemeChoice } from '../theme.ts';
import { h, icon } from './dom.ts';
import { checkOwnAi, clearOwnAi, GIGACHAT_SCOPES, keyInApp, needsReload, OWN_AI_PRESETS, ownAiDraft, saveOwnAi, type GigaChatScope } from '../own-ai.ts';

export const UI_SCALE_KEY = 'cs-ui-scale';
export const DOCK_KEY = 'cs-dock-place';
export type DockPlace = 'bottom' | 'top' | 'left';
/** Letters about comments; the server reads the same key from the account. */
export const MAIL_COMMENTS_KEY = 'cs.mail-comments';
type CommentMail = 'all' | 'mentions' | 'none';
/** When the bar over the selection shows: by default only with the right panel folded (it stands in for it). */
export const CONTEXT_BAR_KEY = 'cs-context-bar';
export type ContextBarMode = 'folded' | 'always' | 'never';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // not remembered
  }
  prefsChanged();
}

export function savedUiScale(): number {
  return Number(read(UI_SCALE_KEY)) || 1;
}
export function savedDock(): DockPlace {
  const v = read(DOCK_KEY);
  return v === 'top' || v === 'left' ? v : 'bottom';
}

export function savedContextBar(): ContextBarMode {
  const v = read(CONTEXT_BAR_KEY);
  return v === 'always' || v === 'never' ? v : 'folded';
}

export interface SettingsOptions {
  /** In the editor: apply at once. On the home screen they apply when a file opens. */
  onUiScale?: (scale: number) => void;
  onDock?: (place: DockPlace) => void;
  onContextBar?: (mode: ContextBarMode) => void;
  /** In the editor: the view settings change there (and are kept by it); elsewhere they are written here. */
  onView?: (patch: Partial<ViewPrefs>) => void;
  /** Open at a section: 'ai' — the neural network (from «Подключить нейросеть…»). */
  section?: 'ai';
}

/** The view settings this window offers; the rest of `cs.view` is the editor's (rulers, grids…). */
interface ViewPrefs {
  cursors: boolean;
  propertyLabels: boolean;
  smartSymbols: boolean;
  motion: boolean;
  sounds: boolean;
}
const VIEW_KEY = 'cs.view';

function savedView(): ViewPrefs {
  let saved: Partial<ViewPrefs> = {};
  try {
    saved = (JSON.parse(read(VIEW_KEY) ?? 'null') as Partial<ViewPrefs> | null) ?? {};
  } catch {
    saved = {};
  }
  return { cursors: saved.cursors ?? true, propertyLabels: saved.propertyLabels ?? false, smartSymbols: saved.smartSymbols ?? true, motion: saved.motion ?? true, sounds: saved.sounds ?? false };
}

function choice<T extends string | number>(name: string, label: string, options: [T, string][], value: T, onChange: (v: T) => void): HTMLElement {
  const group = h('div', { class: 'settings-choices', role: 'radiogroup', 'aria-label': label });
  for (const [v, text] of options) {
    const input = h('input', { type: 'radio', name, checked: v === value });
    input.addEventListener('change', () => input.checked && onChange(v));
    group.append(h('label', { class: 'settings-choice' }, input, h('span', {}, text)));
  }
  return h('div', { class: 'settings-row' }, h('div', { class: 'settings-label' }, label), group);
}

function toggle(label: string, value: boolean, onChange: (value: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: value, 'aria-label': label });
  input.addEventListener('change', () => onChange(input.checked));
  return h('div', { class: 'settings-row' }, h('div', { class: 'settings-label' }, label),
    h('label', { class: 'settings-switch' }, input, h('span', { 'aria-hidden': 'true' })));
}

function describe(row: HTMLElement, text: string): HTMLElement {
  const note = h('p', { class: 'settings-note' }, text);
  row.querySelector('.settings-label')?.append(note);
  return row;
}

/** «Nudge amount» (as in Figma): the steps of an arrow and of Shift+arrow, applied at the next press. */
function nudgeRow(): HTMLElement {
  const field = (label: string, which: 'small' | 'big') => {
    const input = h('input', { class: 'settings-number', type: 'number', min: '0.1', max: '1000', step: 'any', inputmode: 'decimal', value: String(savedNudge()[which]), 'aria-label': label });
    // A click and the new number replaces the old one.
    input.addEventListener('focus', () => input.select());
    input.addEventListener('change', () => {
      const now = savedNudge();
      const n = Number(input.value.replace(',', '.'));
      if (!(Number.isFinite(n) && n > 0 && n <= 1000)) {
        input.value = String(now[which]);
        return;
      }
      const next = { ...now, [which]: n };
      write(NUDGE_KEY, `${next.small},${next.big}`);
    });
    return h('label', { class: 'settings-field' }, h('span', {}, label), input);
  };
  return h(
    'div',
    { class: 'settings-row' },
    h('div', { class: 'settings-label' }, tr('Шаг сдвига стрелками')),
    h('div', { class: 'settings-fields' }, field(tr('Стрелка'), 'small'), field(tr('Shift + стрелка'), 'big')),
  );
}

/**
 * «Нейросеть»: the person's own API (own-ai.ts) for layouts by description, texts, notes and layer names.
 * Never synced with the account: write() is not used here.
 */
function aiSection(): HTMLElement {
  const provider = h('select', { class: 'settings-text', 'aria-label': tr('Тип подключения') },
    h('option', { value: 'compatible' }, tr('Совместимый с OpenAI API')),
    ...(!keyInApp() ? [h('option', { value: 'gigachat' }, 'GigaChat')] : []));
  const scope = h('select', { class: 'settings-text', 'aria-label': tr('Тип доступа') },
    ...GIGACHAT_SCOPES.map((value, i) => h('option', { value }, tr(['Физические лица', 'Бизнес · пакеты', 'Бизнес · по потреблению'][i]!))));
  const isGiga = () => provider.value === 'gigachat';
  const field = (label: string, input: HTMLElement) => h('label', { class: 'settings-field settings-field-wide' }, h('span', {}, label), input);
  const url = h('input', { class: 'settings-text', type: 'url', placeholder: 'https://api.deepseek.com/', spellcheck: false, autocomplete: 'off', 'aria-label': tr('Адрес API') });
  const model = h('input', { class: 'settings-text', type: 'text', placeholder: 'deepseek-chat', spellcheck: false, autocomplete: 'off', 'aria-label': tr('Модель') });
  const key = h('input', { class: 'settings-text', type: 'password', placeholder: 'sk-…', spellcheck: false, autocomplete: 'off', 'aria-label': tr('Ключ API') });
  const expires = h('input', { class: 'settings-text', type: 'datetime-local', 'aria-label': tr('Срок действия ключа (если известен)') });
  const expiredMessage = tr('Срок действия ключа API истёк. Замените его в Настройках → Нейросеть.');
  const status = h('p', { class: 'settings-note settings-ai-status', role: 'status' });
  const say = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
  };
  let hasKey = false;
  const save = h('button', { class: 'text-button primary', type: 'button' }, tr('Сохранить'));
  const check = h('button', { class: 'text-button', type: 'button' }, tr('Проверить'));
  const off = h('button', { class: 'text-button', type: 'button' }, tr('Отключить'));
  const keyLabel = h('span', {});
  const keyField = h('label', { class: 'settings-field settings-field-wide' }, keyLabel, key);
  const urlField = field(tr('Адрес API'), url);
  const scopeField = field(tr('Тип доступа'), scope);
  const privacy = h('p', { class: 'settings-note' });
  let savedGiga = false;
  let savedExpiration = '';
  key.addEventListener('input', () => {
    if (key.value && expires.value === savedExpiration) expires.value = '';
  });
  const refresh = () => {
    const giga = isGiga();
    const savedKey = hasKey && savedGiga === giga;
    urlField.hidden = giga;
    scopeField.hidden = !giga;
    const label = giga ? tr('Ключ авторизации') : tr('Ключ API');
    keyLabel.textContent = label;
    key.setAttribute('aria-label', label);
    model.placeholder = giga ? 'GigaChat' : 'deepseek-chat';
    privacy.textContent = giga
      ? tr('Для GigaChat нужен вход в Симметрику. Ключ хранится до закрытия вкладки и передаётся серверу Симметрики для обмена на токен GigaChat.')
      : keyInApp()
        ? tr('Ключ хранится в Связке ключей этого Mac, запросы идут из приложения прямо в вашу нейросеть.')
        : tr('Ключ хранится до закрытия этой вкладки. Запросы идут прямо в вашу нейросеть.');
    key.placeholder = savedKey ? tr('Ключ сохранён. Введите новый, чтобы заменить') : giga ? '' : 'sk-…';
    check.disabled = !savedKey;
    off.disabled = !hasKey && !url.value && !model.value;
  };
  const presets = h(
    'div',
    { class: 'settings-ai-presets' },
    h('span', { class: 'settings-ai-presets-label' }, tr('Заполнить для:')),
    ...OWN_AI_PRESETS.map((p) =>
      h('button', {
        class: 'text-button settings-ai-preset',
        type: 'button',
        onclick: () => {
          url.value = p.url;
          model.value = p.model;
          key.focus();
        },
      }, p.name),
    ),
  );
  void ownAiDraft().then((d) => {
    savedGiga = !!d.scope;
    provider.value = savedGiga ? 'gigachat' : 'compatible';
    if (d.scope) scope.value = d.scope;
    url.value = savedGiga ? '' : d.url;
    model.value = d.model;
    hasKey = d.hasKey;
    if (d.expiresAt !== undefined) {
      const date = new Date(d.expiresAt);
      expires.value = new Date(d.expiresAt - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      savedExpiration = expires.value;
    }
    refresh();
    presets.hidden = savedGiga;
    if (hasKey && d.expiresAt !== undefined && d.expiresAt <= Date.now()) say(expiredMessage, true);
    else if (hasKey) say(tr('Подключена своя нейросеть: {0}.', d.model));
  });
  provider.addEventListener('change', () => {
    key.value = '';
    expires.value = '';
    model.value = isGiga() ? 'GigaChat' : '';
    presets.hidden = isGiga();
    say('');
    refresh();
  });
  save.addEventListener('click', async () => {
    const giga = isGiga();
    if ((!hasKey || savedGiga !== giga) && !key.value.trim()) {
      say(tr('Вставьте ключ API'), true);
      key.focus();
      return;
    }
    try {
      const expiresAt = expires.value ? new Date(expires.value).getTime() : null;
      await saveOwnAi(url.value, model.value, key.value || undefined, giga ? scope.value as GigaChatScope : undefined, expiresAt);
      hasKey = true;
      savedGiga = giga;
      savedExpiration = expires.value;
      key.value = '';
      refresh();
      if (expiresAt !== null && expiresAt <= Date.now()) say(expiredMessage, true);
      else say(!giga && needsReload(url.value) ? tr('Сохранено. Обновите страницу, и нейросеть заработает.') : tr('Сохранено. Нажмите «Проверить», чтобы убедиться, что всё работает.'));
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  });
  let checking = false;
  check.addEventListener('click', async () => {
    // Not disabled while it runs: the focus stays in the window, so Esc still closes it.
    if (checking) return;
    checking = true;
    say(tr('Проверяю…'));
    try {
      say(await checkOwnAi());
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    } finally {
      checking = false;
    }
  });
  off.addEventListener('click', async () => {
    try {
      await clearOwnAi();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
      return;
    }
    url.value = '';
    model.value = '';
    key.value = '';
    expires.value = '';
    hasKey = false;
    refresh();
    // The macOS app without a server has no other neural network to fall back on.
    const serverless = keyInApp() && !(globalThis as { __csServer?: string }).__csServer;
    say(serverless ? tr('Своя нейросеть отключена.') : tr('Своя нейросеть отключена. Нейросетевые функции снова идут через сервер Симметрики.'));
  });
  return h(
    'section',
    { class: 'settings-ai', id: 'settings-ai' },
    h('p', { class: 'settings-ai-intro' }, tr('Подключите свою нейросеть для макетов, текстов, заметок к слайдам и имён слоёв. Запросы оплачиваются по вашему ключу.')),
    field(tr('Тип подключения'), provider),
    presets,
    h('div', { class: 'settings-ai-fields' }, urlField, scopeField, field(tr('Модель'), model), keyField, field(tr('Срок действия ключа (если известен)'), expires)),
    h('div', { class: 'settings-ai-buttons' }, save, check, off),
    status,
    privacy,
  );
}

export class SettingsDialog {
  private readonly overlay: HTMLElement;
  private readonly previouslyFocused = document.activeElement;

  constructor(options: SettingsOptions = {}) {
    const language = choice<Lang>('cs-lang', tr('Язык интерфейса'), [['ru', 'Русский'], ['en', 'English']], lang, (v) => {
      // The account gets the new language before the page reloads in it.
      changeLang(v);
    });
    const theme = choice<ThemeChoice>('cs-theme', tr('Тема'), [['system', tr('Как в системе')], ['light', tr('Светлая')], ['dark', tr('Тёмная')]], savedTheme(), (v) => {
      applyTheme(v, true);
      prefsChanged();
    });
    const size = choice<number>('cs-ui', tr('Размер интерфейса'), [[0.9, '90%'], [1, '100%'], [1.1, '110%'], [1.25, '125%']], savedUiScale(), (v) => {
      write(UI_SCALE_KEY, String(v));
      options.onUiScale?.(v);
    });
    const dock = choice<DockPlace>('cs-dock', tr('Панель инструментов'), [['bottom', tr('Снизу')], ['top', tr('Сверху')], ['left', tr('Слева')]], savedDock(), (v) => {
      write(DOCK_KEY, v);
      options.onDock?.(v);
    });
    const bar = choice<ContextBarMode>('cs-bar', tr('Панель над выделением'), [['folded', tr('При свёрнутой панели')], ['always', tr('Всегда')], ['never', tr('Никогда')]], savedContextBar(), (v) => {
      write(CONTEXT_BAR_KEY, v);
      options.onContextBar?.(v);
    });
    const setView = (patch: Partial<ViewPrefs>) => {
      if (options.onView) return options.onView(patch);
      let all: Record<string, unknown> = {};
      try {
        all = (JSON.parse(read(VIEW_KEY) ?? 'null') as Record<string, unknown> | null) ?? {};
      } catch {
        all = {};
      }
      write(VIEW_KEY, JSON.stringify({ ...all, ...patch }));
    };
    const view = savedView();
    const labels = choice<string>('cs-labels', tr('Поля в панели свойств'), [['icons', tr('Значки')], ['labels', tr('Значки и подписи')]], view.propertyLabels ? 'labels' : 'icons', (v) => setView({ propertyLabels: v === 'labels' }));
    const cursors = toggle(tr('Курсоры участников'), view.cursors, (cursors) => setView({ cursors }));
    const smart = toggle(tr('Умные символы при наборе'), view.smartSymbols, (smartSymbols) => setView({ smartSymbols }));
    const motion = toggle(tr('Анимации интерфейса'), view.motion, (motion) => {
      setView({ motion });
      if (motion) delete document.documentElement.dataset.motion;
      else document.documentElement.dataset.motion = 'off';
    });
    const sounds = toggle(tr('Звуки'), view.sounds, (sounds) => {
      setView({ sounds });
      if (sounds) {
        setSoundsEnabled(true);
        play('snap');
      }
    });
    const saved = read(MAIL_COMMENTS_KEY);
    const mail = prefsSignedIn()
      ? choice<CommentMail>('cs-mail', tr('Письма о комментариях'), [['all', tr('Ответы и упоминания')], ['mentions', tr('Только упоминания')], ['none', tr('Не присылать')]], saved === 'mentions' || saved === 'none' ? saved : 'all', (v) => write(MAIL_COMMENTS_KEY, v))
      : null;
    const close = h('button', { class: 'icon-button', type: 'button', title: tr('Закрыть (Esc)'), 'aria-label': tr('Закрыть'), onclick: () => this.close() }, icon('close'));
    const body = h('div', { class: 'settings-body' });
    const navigation = h('nav', { class: 'settings-nav', 'aria-label': tr('Настройки') });
    const sections = [
      { id: 'appearance', label: tr('Внешний вид'), rows: [
        language, theme, describe(size, tr('Размер текста и кнопок панелей; холст не меняется.')),
        describe(motion, tr('Плавное прилипание, вставка и переходы. Выключаются сами, если в системе включено «Уменьшить движение».')),
      ] },
      { id: 'editor', label: tr('Редактор'), rows: [
        dock, bar, labels,
        describe(cursors, tr('Курсоры других людей в файле; их выделения видны всё равно.')),
        describe(smart, tr('При наборе: -- → —, -> → →, ... → …, кавычки — «ёлочки» в русском тексте. Backspace сразу после замены возвращает набранное.')),
        describe(sounds, tr('Тихие звуки: прилипание к направляющей, вставка, отмена, готовый экспорт.')),
        describe(nudgeRow(), tr('Насколько стрелки сдвигают выделенные слои, в пикселях.')),
      ] },
      ...(mail ? [{ id: 'notifications', label: tr('Уведомления'), rows: [mail] }] : []),
      { id: 'ai', label: tr('Нейросеть'), rows: [aiSection()] },
    ];
    const panels = sections.map(({ id, label, rows }) => {
      const panel = h('section', { class: 'settings-panel', id: `settings-panel-${id}`, 'aria-label': label },
        ...rows);
      body.append(panel);
      const button = h('button', { class: 'settings-nav-button', type: 'button', 'aria-controls': panel.id }, label);
      navigation.append(button);
      return { id, panel, button };
    });
    const select = (id: string) => {
      for (const item of panels) {
        const selected = item.id === id;
        item.panel.hidden = !selected;
        item.button.setAttribute('aria-pressed', String(selected));
      }
      body.scrollTop = 0;
    };
    for (const item of panels) item.button.addEventListener('click', () => select(item.id));
    select(options.section ?? 'appearance');
    const dialog = h(
      'div',
      { class: 'dialog settings-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Настройки') },
      h('header', { class: 'dialog-header' }, h('h2', {}, tr('Настройки')), close),
      h('div', { class: 'settings-layout' }, navigation, body),
      h('p', { class: 'settings-footer settings-note' }, tr('Настройки запоминаются в вашем аккаунте, а без входа — в этом браузере.')),
    );
    this.overlay = h('div', { class: 'dialog-overlay' }, dialog);
    this.overlay.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlay) this.close();
    });
    dialog.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.close();
    });
    document.body.append(this.overlay);
    if (options.section === 'ai') {
      const ai = dialog.querySelector('#settings-ai') as HTMLElement;
      (ai.querySelector('input') as HTMLElement).focus({ preventScroll: true });
    } else panels[0]?.button.focus();
  }

  close(): void {
    this.overlay.remove();
    if (this.previouslyFocused instanceof HTMLElement) this.previouslyFocused.focus();
  }
}
