// Help window (F1, "?" in the top bar, "?" next to panel sections): articles
// by section with search. Search matches every word of the query (by its
// beginning, so «переменной» finds «переменные») in titles, keywords and text;
// titles weigh most. "Mod"/"Alt" are written for this computer.

import { inMacApp, lang, tr } from '#core';
import type { Command } from '../commands.ts';
import { formatShortcut } from '../keyboard.ts';
import { clear, h, icon } from '../ui/dom.ts';
import { ARTICLES_EN } from './articles-en.ts';
import { ARTICLES_RU } from './articles-ru.ts';
import { diagramArticles } from './diagram-articles.ts';
import type { Article, Block } from './types.ts';
import { forMacApp, MAC_ARTICLE_EN, MAC_ARTICLE_RU, MAC_EN, MAC_RU } from './mac.ts';
import { appSockets } from '../mac-bridge.ts';

const mac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const keys = (text: string) => text.replace(/\bMod\b/g, mac() ? '⌘' : 'Ctrl').replace(/\bAlt\b/g, mac() ? '⌥' : 'Alt');

export function articles(): Article[] {
  const base = lang === 'en' && ARTICLES_EN.length ? ARTICLES_EN : ARTICLES_RU;
  // How to write each kind of diagram: right after the article on diagrams.
  const at = base.findIndex((a) => a.id === 'diagrams');
  const all = at < 0 ? [...base, ...diagramArticles()] : [...base.slice(0, at + 1), ...diagramArticles(), ...base.slice(at + 1)];
  // The macOS app: its own texts where the site's speak of the browser and the server (mac.ts).
  if (!inMacApp) return all;
  const en = base === ARTICLES_EN;
  // With a server set (the app's socket bridge is there) the app signs in and syncs as the site does.
  return forMacApp(all, en ? MAC_EN : MAC_RU, en ? MAC_ARTICLE_EN : MAC_ARTICLE_RU, en ? 'en' : 'ru', appSockets()).articles;
}

const plainOf = (b: Block): string =>
  'p' in b ? b.p : 'h' in b ? b.h : 'tip' in b ? b.tip : 'list' in b ? b.list.join(' ') : 'steps' in b ? b.steps.join(' ') : 'html' in b ? b.html.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : '';

/** Word start, a little shortened, so Russian endings do not break the match. */
const stem = (w: string) => (w.length > 5 ? w.slice(0, w.length - 2) : w);

export function searchArticles(list: readonly Article[], query: string): { article: Article; snippet: string }[] {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}+]+/u).filter((w) => w.length > 1).map(stem);
  if (!words.length) return [];
  const results: { article: Article; snippet: string; score: number }[] = [];
  for (const a of list) {
    const title = a.title.toLowerCase();
    const kw = (a.keywords ?? '').toLowerCase();
    const body = a.blocks.map(plainOf).join(' \n ');
    const lower = body.toLowerCase();
    let score = 0;
    let ok = true;
    for (const w of words) {
      const s = (title.includes(w) ? 10 : 0) + (kw.includes(w) ? 4 : 0) + (lower.includes(w) ? 1 : 0);
      if (!s) {
        ok = false;
        break;
      }
      score += s;
    }
    if (!ok) continue;
    // The sentence with the first body match is shown under the title.
    const at = Math.max(0, ...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).slice(0, 1));
    const start = Math.max(0, body.lastIndexOf('.', at) + 1);
    const snippet = body.slice(start, start + 140).trim();
    results.push({ article: a, snippet, score });
  }
  return results.sort((x, y) => y.score - x.score);
}

function mark(text: string, query: string): (string | HTMLElement)[] {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}+]+/u).filter((w) => w.length > 1).map(stem);
  if (!words.length) return [text];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(re).map((part, i) => (i % 2 ? h('mark', {}, part) : part));
}

/** Give shortcuts and interface labels a consistent appearance across the articles. */
function articleText(text: string, query: string): (string | HTMLElement)[] {
  const tokens = /(«[^»\n]+»|“[^”\n]+”|\b(?:Mod|Ctrl|Cmd|Shift|Alt|Option)(?:[ \t]*\+[ \t]*(?:Mod|Ctrl|Cmd|Shift|Alt|Option|\w+|[\\/\[\].,-]))+|\bF\d{1,2}\b)/g;
  return text.split(tokens).flatMap((part, i) => {
    const content = mark(keys(part), query);
    if (i % 2 === 0) return content;
    return [part.startsWith('«') || part.startsWith('“') ? h('strong', { class: 'help-ui-label' }, ...content) : h('kbd', { class: 'help-inline-key' }, ...content)];
  });
}

function listItem(text: string, query: string): HTMLElement {
  const label = /^(.{1,48}?) — (.+)$/u.exec(text);
  return label
    ? h('li', {}, h('strong', {}, ...articleText(label[1]!, query)), ' — ', ...articleText(label[2]!, query))
    : h('li', {}, ...articleText(text, query));
}

/** Where the help is the list or the article (as in the styles). */
const PHONE = '(max-width: 640px)';

export class HelpDialog {
  private readonly overlay: HTMLElement;
  private readonly list = articles();
  private readonly nav: HTMLElement;
  private readonly content: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly onShortcuts: (() => void) | undefined;
  private current: string;
  private readonly dialog: HTMLElement;

  constructor(options: { onExample: () => void; onShortcuts?: () => void; article?: string }) {
    this.onShortcuts = options.onShortcuts;
    this.current = options.article && this.list.some((a) => a.id === options.article) ? options.article : this.list[0]!.id;
    this.search = h('input', { class: 'help-search', type: 'search', placeholder: tr('Поиск по справке: например, «тёмная тема» или «обрезать картинку»'), 'aria-label': tr('Поиск по справке'), spellcheck: 'false' });
    this.search.addEventListener('input', () => {
      this.dialog.classList.remove('reading');
      this.renderNav();
    });
    this.search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const first = searchArticles(this.list, this.search.value)[0];
        if (first) this.open(first.article.id);
      }
    });
    this.nav = h('nav', { class: 'help-nav', 'aria-label': tr('Разделы справки') });
    this.content = h('article', { class: 'help-content' });
    const close = h('button', { class: 'icon-button', type: 'button', title: tr('Закрыть (Esc)'), 'aria-label': tr('Закрыть'), onclick: () => this.close() }, icon('close'));
    const shortcuts = h('button', { class: 'text-button help-shortcut-action', type: 'button', hidden: options.onShortcuts ? undefined : '', onclick: () => this.open('shortcuts') }, tr('Сочетания клавиш'));
    const example = h('button', { class: 'text-button', type: 'button', onclick: () => { this.close(); options.onExample(); } }, tr('Открыть пример'));
    const dialog = (this.dialog = h(
      'div',
      { class: 'dialog help-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Справка') },
      h('header', { class: 'dialog-header help-header' }, h('h2', {}, icon('helpBook', 20), tr('Справка')), h('label', { class: 'help-search-wrap' }, icon('search', 14), this.search), shortcuts, example, close),
      h('div', { class: 'help-body' }, this.nav, this.content),
    ));
    this.overlay = h('div', { class: 'dialog-overlay' }, dialog);
    this.overlay.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlay) this.close();
    });
    dialog.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        if (this.search.value) {
          this.search.value = '';
          this.renderNav();
        } else this.close();
      }
    });
    document.body.append(this.overlay);
    this.renderNav();
    this.open(this.current);
    // A phone shows the list or the article, not both (styles): the list first, unless an article was asked for;
    // and no keyboard over it at once.
    if (!options.article) dialog.classList.remove('reading');
    if (!matchMedia(PHONE).matches) this.search.focus();
  }

  close(): void {
    this.overlay.remove();
  }

  private renderNav(): void {
    clear(this.nav);
    const q = this.search.value.trim();
    if (q) {
      const found = searchArticles(this.list, q);
      if (!found.length) {
        this.nav.append(h('p', { class: 'help-empty' }, tr('Ничего не нашлось. Попробуйте другое слово или посмотрите разделы.')));
        return;
      }
      for (const { article, snippet } of found) {
        const item = h('button', { class: 'help-result', type: 'button', onclick: () => this.open(article.id) }, h('strong', {}, ...mark(article.title, q)), h('small', {}, article.section), h('span', {}, ...mark(keys(snippet), q)));
        this.nav.append(item);
      }
      return;
    }
    let section = '';
    for (const a of this.list) {
      if (a.section !== section) {
        section = a.section;
        this.nav.append(h('div', { class: 'help-section' }, section));
      }
      this.nav.append(h('button', { class: `help-nav-item${a.id === this.current ? ' active' : ''}`, type: 'button', dataset: { id: a.id }, onclick: () => this.open(a.id) }, a.title));
    }
  }

  open(id: string): void {
    if (id === 'shortcuts' && this.onShortcuts) {
      this.close();
      this.onShortcuts();
      return;
    }
    const a = this.list.find((x) => x.id === id);
    if (!a) return;
    this.current = id;
    this.nav.querySelectorAll<HTMLElement>('.help-nav-item').forEach((b) => b.classList.toggle('active', b.dataset.id === id));
    // An article opened from elsewhere (a diagram's «?») is shown in the list too.
    this.nav.querySelector<HTMLElement>('.help-nav-item.active')?.scrollIntoView({ block: 'nearest' });
    clear(this.content);
    this.dialog.classList.add('reading');
    const q = this.search.value.trim();
    const back = h('button', { class: 'help-back', type: 'button', onclick: () => this.dialog.classList.remove('reading') }, icon('chevronLeft', 14), q ? tr('Результаты поиска') : tr('Все разделы'));
    this.content.append(back, h('div', { class: 'help-crumb' }, a.section), h('h3', {}, a.title));
    for (const [index, b] of a.blocks.entries()) {
      if ('p' in b) this.content.append(h('p', { class: index === 0 ? 'help-lead' : undefined }, ...articleText(b.p, q)));
      else if ('h' in b) this.content.append(h('h4', { class: 'help-article-heading' }, ...articleText(b.h, q)));
      else if ('tip' in b) this.content.append(h('aside', { class: 'help-tip help-callout' }, icon('help', 16), h('div', {}, h('strong', {}, tr('Совет. ')), ...articleText(b.tip, q))));
      else if ('list' in b) this.content.append(h('ul', { class: 'help-points' }, ...b.list.map((l) => listItem(l, q))));
      else if ('steps' in b) this.content.append(h('ol', { class: 'help-steps' }, ...b.steps.map((l) => listItem(l, q))));
      else if ('html' in b) {
        const box = h('div', { class: 'help-html dg-reference' });
        box.innerHTML = b.html;
        this.content.append(box);
      }
    }
    const related = (a.related ?? []).map((r) => this.list.find((x) => x.id === r)).filter((x): x is Article => !!x);
    if (related.length) {
      this.content.append(
        h('div', { class: 'help-related' }, h('h4', {}, tr('Смотрите также')), ...related.map((r) => h('button', { class: 'help-link', type: 'button', onclick: () => this.open(r.id) }, r.title))),
      );
    }
    this.content.scrollTop = 0;
  }
}

function shortcutGroups(commands: readonly Command[]): { navigation: HTMLElement; content: HTMLElement } {
  const content = h('div', { class: 'help-shortcuts' });
  const groupLabel = tr('Разделы сочетаний клавиш');
  const navigation = h('nav', { class: 'shortcut-groups', 'aria-label': groupLabel });
  const groups = new Map<string, Command[]>();
  for (const command of commands) {
    if (!command.keys?.length) continue;
    const list = groups.get(command.group) ?? [];
    list.push(command);
    groups.set(command.group, list);
  }
  const show = (selected: HTMLButtonElement, list: Command[]) => {
    for (const button of navigation.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button === selected));
    const columns: HTMLDListElement[] = [];
    for (let start = 0; start < list.length; start += 8) {
      const keys = h('dl', { class: 'help-keys' });
      for (const command of list.slice(start, start + 8)) {
        keys.append(h('dt', {}, ...command.keys!.flatMap((key, i) => (i ? [' ', h('kbd', {}, formatShortcut(key))] : [h('kbd', {}, formatShortcut(key))]))),
          h('dd', {}, command.label));
      }
      columns.push(keys);
    }
    content.replaceChildren(...columns);
    content.closest('.shortcut-dock')?.scrollTo({ top: 0 });
  };
  for (const [group, list] of groups) {
    const button = h('button', { class: 'text-button', type: 'button', 'aria-pressed': 'false', onclick: () => show(button, list) }, group);
    navigation.append(button);
    if (navigation.childElementCount === 1) show(button, list);
  }
  return { navigation, content };
}

export function toggleShortcutDock(root: HTMLElement, commands: readonly Command[], trigger?: HTMLElement): void {
  const existing = root.querySelector('.shortcut-dock');
  if (existing) {
    existing.remove();
    trigger?.focus();
    return;
  }
  const label = tr('Сочетания клавиш');
  const close = h('button', { class: 'icon-button', type: 'button', 'aria-label': tr('Закрыть'), onclick: () => {
    dock.remove();
    trigger?.focus();
  } }, icon('close', 14));
  const { navigation, content } = shortcutGroups(commands);
  const dock = h('section', { class: 'shortcut-dock', 'aria-label': label },
    h('div', { class: 'shortcut-toolbar' }, h('header', {}, h('strong', {}, label), close), navigation), content);
  dock.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close.click();
    }
  });
  root.append(dock);
  close.focus();
}
