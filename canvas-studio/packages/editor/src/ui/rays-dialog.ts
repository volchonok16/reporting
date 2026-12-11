// «Лучи» window: wedges or a spiral, previewed as the settings change.
// What was chosen last is remembered.

import { tr } from '#core';
import type { Editor } from '../editor.ts';
import { pathData } from '../generators/blob.ts';
import { patternSize } from '../generators/dots.ts';
import { DEFAULT_RAYS, insertRays, rayPaths, type RayKind, type RaySettings } from '../generators/rays.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

const KEY = 'cs-rays';
const SVG = 'http://www.w3.org/2000/svg';
const PREVIEW_W = 300;
const PREVIEW_H = 170;

function saved(): RaySettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<RaySettings> | null;
    const s = { ...DEFAULT_RAYS, ...(v ?? {}) };
    if (s.kind !== 'rays' && s.kind !== 'spiral') s.kind = 'rays';
    return s;
  } catch {
    return { ...DEFAULT_RAYS };
  }
}

/** Opens the window; «Вставить» puts the rays on the canvas (into the selected frame, behind everything). */
export async function openRaysDialog(editor: Editor): Promise<void> {
  if (editor.doc.readOnly) return void editor.toast(tr('Только просмотр: изменения не сохраняются.'));
  const s = saved();
  const { width, height } = patternSize(editor, s);
  const scale = Math.min(PREVIEW_W / width, PREVIEW_H / height);

  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', String(width * scale));
  svg.setAttribute('height', String(height * scale));
  svg.setAttribute('overflow', 'hidden');
  const shape = document.createElementNS(SVG, 'path');
  svg.append(shape);

  const range = (label: string, min: number, max: number, get: () => number, set: (v: number) => void) => {
    const value = h('span', { class: 'gen-value' }, String(get()));
    const text = h('span', {}, label);
    const input = h('input', { type: 'range', min: String(min), max: String(max), value: String(get()), 'aria-label': label }) as HTMLInputElement;
    input.addEventListener('input', () => {
      set(Number(input.value));
      value.textContent = input.value;
      draw();
    });
    const row = h('label', { class: 'dialog-field' }, h('span', { class: 'gen-label' }, text, value), input);
    return { row, input, text, value, sync() { input.value = String(get()); value.textContent = input.value; } };
  };

  const kind = h(
    'select',
    { class: 'dialog-input', 'aria-label': tr('Рисунок') },
    h('option', { value: 'rays', selected: s.kind === 'rays' }, tr('Лучи')),
    h('option', { value: 'spiral', selected: s.kind === 'spiral' }, tr('Спираль')),
  ) as HTMLSelectElement;
  const count = range(tr('Число лучей'), 6, 36, () => s.count, (v) => (s.count = v));
  const turns = range(tr('Витки'), 1, 5, () => s.turns, (v) => (s.turns = v));
  const gap = range(tr('Просвет между лучами'), 0, 70, () => s.gap, (v) => (s.gap = v));
  const thickness = range(tr('Толщина ленты'), 8, 45, () => s.thickness, (v) => (s.thickness = v));
  const color = h('input', { type: 'color', value: s.color, 'aria-label': tr('Цвет') }) as HTMLInputElement;
  kind.addEventListener('change', () => {
    s.kind = kind.value as RayKind;
    applyKind();
    draw();
  });
  color.addEventListener('input', () => {
    s.color = color.value.toUpperCase();
    draw();
  });

  function applyKind(): void {
    const spiral = s.kind === 'spiral';
    count.row.hidden = spiral;
    gap.row.hidden = spiral;
    turns.row.hidden = !spiral;
    thickness.row.hidden = !spiral;
  }

  function draw(): void {
    const paths = rayPaths({ ...s, width, height });
    shape.setAttribute('d', paths.map(pathData).join(' '));
    shape.setAttribute('fill', s.color);
  }
  applyKind();
  draw();

  const ok = await openDialog({
    title: tr('Лучи'),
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
          h('label', { class: 'dialog-field' }, h('span', {}, tr('Рисунок')), kind),
          count.row,
          turns.row,
          gap.row,
          thickness.row,
          range(tr('Поворот'), 0, 360, () => s.rotation, (v) => (s.rotation = v)).row,
          range(tr('Просвет в центре'), 0, 75, () => s.hole, (v) => (s.hole = v)).row,
          h('label', { class: 'dialog-field' }, h('span', {}, tr('Цвет')), color),
        ),
      ),
      h('p', { class: 'dialog-hint' }, tr('Если выделен фрейм или слайд, рисунок встанет под содержимое. Просвет в центре оставляет место под заголовок.')),
    ],
    focus: () => kind,
  });
  if (!ok) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Not remembered — the next window starts from the defaults.
  }
  insertRays(editor, s);
}
