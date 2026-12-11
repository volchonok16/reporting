// «Точки» window: a fading grid, previewed as the settings change.
// What was chosen last is remembered.

import { tr } from '#core';
import type { Editor } from '../editor.ts';
import { DEFAULT_DOTS, dotLayout, insertDots, patternSize, type DotFade, type DotSettings } from '../generators/dots.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

const KEY = 'cs-dots';
const SVG = 'http://www.w3.org/2000/svg';
const PREVIEW_W = 300;
const PREVIEW_H = 170;

const FADES: [DotFade, string][] = [
  ['none', 'Без затухания'],
  ['down', 'Вниз'],
  ['up', 'Вверх'],
  ['right', 'Вправо'],
  ['left', 'Влево'],
  ['out', 'От центра'],
  ['in', 'К центру'],
];

function saved(): DotSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<DotSettings> | null;
    const s = { ...DEFAULT_DOTS, ...(v ?? {}) };
    if (!FADES.some(([id]) => id === s.fade)) s.fade = DEFAULT_DOTS.fade;
    return s;
  } catch {
    return { ...DEFAULT_DOTS };
  }
}

/** Opens the window; «Вставить» puts the grid on the canvas (into the selected frame, behind everything). */
export async function openDotsDialog(editor: Editor): Promise<void> {
  if (editor.doc.readOnly) return void editor.toast(tr('Только просмотр: изменения не сохраняются.'));
  const s = saved();
  const { width, height } = patternSize(editor, s);
  const scale = Math.min(PREVIEW_W / width, PREVIEW_H / height);

  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', String(width * scale));
  svg.setAttribute('height', String(height * scale));
  const layer = document.createElementNS(SVG, 'g');
  svg.append(layer);

  const range = (label: string, min: number, max: number, get: () => number, set: (v: number) => void) => {
    const value = h('span', { class: 'gen-value' }, String(get()));
    const input = h('input', { type: 'range', min: String(min), max: String(max), value: String(get()), 'aria-label': label }) as HTMLInputElement;
    input.addEventListener('input', () => {
      set(Number(input.value));
      value.textContent = input.value;
      draw();
    });
    return h('label', { class: 'dialog-field' }, h('span', { class: 'gen-label' }, h('span', {}, label), value), input);
  };

  const fade = h('select', { class: 'dialog-input', 'aria-label': tr('Куда затухает') }, ...FADES.map(([id, label]) => h('option', { value: id, selected: s.fade === id }, tr(label)))) as HTMLSelectElement;
  const color = h('input', { type: 'color', value: s.color, 'aria-label': tr('Цвет') }) as HTMLInputElement;
  fade.addEventListener('change', () => {
    s.fade = fade.value as DotFade;
    draw();
  });
  color.addEventListener('input', () => {
    s.color = color.value.toUpperCase();
    draw();
  });

  function draw(): void {
    layer.replaceChildren();
    for (const dot of dotLayout({ ...s, width, height })) {
      const c = document.createElementNS(SVG, 'circle');
      c.setAttribute('cx', String(dot.x));
      c.setAttribute('cy', String(dot.y));
      c.setAttribute('r', String(dot.r));
      c.setAttribute('fill', s.color);
      c.setAttribute('opacity', String(dot.opacity));
      layer.append(c);
    }
  }
  draw();

  const ok = await openDialog({
    title: tr('Сетка точек'),
    confirm: tr('Вставить'),
    cancel: tr('Отмена'),
    body: [
      h(
        'div',
        { class: 'gen-dialog' },
        h('div', { class: 'gen-preview' }, svg as unknown as HTMLElement),
        h(
          'div',
          { class: 'gen-controls' },
          range(tr('Плотность точек'), 4, 36, () => s.columns, (v) => (s.columns = v)),
          range(tr('Размер'), 15, 95, () => s.size, (v) => (s.size = v)),
          range(tr('Сила затухания'), 0, 100, () => s.strength, (v) => (s.strength = v)),
          h('label', { class: 'dialog-field' }, h('span', {}, tr('Куда затухает')), fade),
          h('label', { class: 'dialog-field' }, h('span', {}, tr('Цвет')), color),
        ),
      ),
      h('p', { class: 'dialog-hint' }, tr('Плотность — сколько точек по ширине. Если выделен фрейм или слайд, сетка заполнит его и встанет под содержимое.')),
    ],
    focus: () => fade,
  });
  if (!ok) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Not remembered — the next window starts from the defaults.
  }
  insertDots(editor, s);
}
