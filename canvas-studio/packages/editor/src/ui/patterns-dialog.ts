import { tr } from '#core';
import type { Editor } from '../editor.ts';
import { pathData } from '../generators/blob.ts';
import { patternSize } from '../generators/dots.ts';
import { DEFAULT_PATTERN, DEFAULT_PATTERN_SIZE, insertPattern, PATTERN_PRESETS, patternPaths, patternStyle, type PatternKind, type PatternSettings } from '../generators/patterns.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

const KEY = 'cs-patterns';
const SVG = 'http://www.w3.org/2000/svg';
const KINDS: [PatternKind, string][] = [['stripes', 'Полосы'], ['grid', 'Клетка'], ['hatch', 'Диагональная штриховка']];
const RANGES: [keyof Pick<PatternSettings, 'step' | 'angle' | 'thickness' | 'opacity'>, string, number, number, string][] = [
  ['step', 'Шаг', 4, 160, ' px'],
  ['angle', 'Угол', 0, 180, '°'],
  ['thickness', 'Толщина', 1, 48, ' px'],
  ['opacity', 'Непрозрачность', 1, 100, '%'],
];

function saved(): PatternSettings {
  const settings = { ...DEFAULT_PATTERN };
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PatternSettings> | null;
    if (!stored) return settings;
    if (stored.kind && KINDS.some(([id]) => id === stored.kind)) settings.kind = stored.kind;
    if (typeof stored.color === 'string' && /^#[0-9a-f]{6}$/i.test(stored.color)) settings.color = stored.color;
    for (const [key, , min, max] of RANGES) {
      const value = stored[key];
      if (typeof value === 'number' && Number.isFinite(value)) settings[key] = Math.max(min, Math.min(max, Math.round(value)));
    }
  } catch {
    // The defaults are used if the settings cannot be read.
  }
  return settings;
}

export async function openPatternsDialog(editor: Editor): Promise<void> {
  if (editor.doc.readOnly) return void editor.toast(tr('Только просмотр: изменения не сохраняются.'));
  const settings = saved();
  const { width, height } = patternSize(editor, DEFAULT_PATTERN_SIZE);
  const scale = Math.min(300 / width, 170 / height);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', String(width * scale));
  svg.setAttribute('height', String(height * scale));
  svg.setAttribute('overflow', 'hidden');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(SVG, 'path');
  shape.setAttribute('fill', 'none');
  shape.setAttribute('stroke-linecap', 'square');
  svg.append(shape);

  const kind = h('select', { class: 'dialog-input', 'aria-label': tr('Узор') },
    ...KINDS.map(([id, label]) => h('option', { value: id, selected: settings.kind === id }, tr(label)))) as HTMLSelectElement;
  const color = h('input', { type: 'color', value: settings.color, 'aria-label': tr('Цвет') }) as HTMLInputElement;
  const controls = RANGES.map(([key, label, min, max, unit]) => {
    const input = h('input', { type: 'range', min, max, value: settings[key], 'aria-label': tr(label) }) as HTMLInputElement;
    const value = h('span', { class: 'gen-value' });
    input.addEventListener('input', () => {
      settings[key] = Number(input.value);
      draw();
    });
    const row = h('label', { class: 'dialog-field' }, h('span', { class: 'gen-label' }, h('span', {}, tr(label)), value), input);
    return { key, max, unit, input, value, row };
  });
  kind.addEventListener('change', () => {
    settings.kind = kind.value as PatternKind;
    Object.assign(settings, PATTERN_PRESETS[settings.kind]);
    draw();
  });
  color.addEventListener('input', () => {
    settings.color = color.value;
    draw();
  });

  function draw(): void {
    const style = patternStyle(settings, width, height);
    settings.thickness = style.thickness;
    for (const { key, max, unit, input, value } of controls) {
      if (key === 'thickness') input.max = String(Math.min(max, style.step - 1));
      input.value = String(settings[key]);
      value.textContent = `${key === 'step' ? style.step : settings[key]}${unit}`;
    }
    shape.setAttribute('d', patternPaths(settings, width, height).map(pathData).join(' '));
    shape.setAttribute('stroke', settings.color);
    shape.setAttribute('stroke-width', String(style.thickness));
    shape.setAttribute('opacity', String(style.opacity));
  }
  draw();

  const ok = await openDialog({
    title: tr('Узоры'), confirm: tr('Вставить'), cancel: tr('Отмена'),
    body: [h('div', { class: 'gen-dialog' },
      h('div', { class: 'gen-preview' }, svg as unknown as HTMLElement),
      h('div', { class: 'gen-controls' },
        h('label', { class: 'dialog-field' }, h('span', {}, tr('Узор')), kind),
        ...controls.map(({ row }) => row),
        h('label', { class: 'dialog-field' }, h('span', {}, tr('Цвет')), color),
      ))],
    focus: () => kind,
  });
  if (!ok) return;
  insertPattern(editor, settings);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // The pattern is already on the canvas.
  }
}
