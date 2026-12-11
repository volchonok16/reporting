import { tr } from '#core';
import { h, icon } from './dom.ts';

interface Format<T extends string> {
  value: T;
  label: string;
}

/**
 * The export control of every file: a format list, then one centred button
 * «Экспортировать». Callers do not add their own icon or alignment.
 */
export function exportAction<T extends string>(options: {
  label?: string;
  formats?: readonly Format<T>[];
  current: () => T;
  onFormatChange?: (format: T) => void;
  run: (format: T) => void | Promise<void>;
  error: (message: string) => void;
}): HTMLElement {
  const pick = options.formats?.length ? h('select', { class: 'field-select', 'aria-label': tr('Формат экспорта') },
    ...options.formats.map(({ value, label }) => h('option', { value, selected: value === options.current() }, label))) : null;
  pick?.addEventListener('change', () => {
    const chosen = options.formats?.[pick.selectedIndex]?.value;
    if (chosen !== undefined) options.onFormatChange?.(chosen);
  });
  const button = h('button', {
    class: 'text-button wide export-open', type: 'button',
    onclick: async () => {
      const chosen = pick ? options.formats?.[pick.selectedIndex]?.value : options.current();
      if (chosen === undefined) return;
      button.disabled = true;
      try {
        await options.run(chosen);
      } catch (error) {
        options.error(tr('Не удалось экспортировать: {0}', error instanceof Error ? error.message : String(error)));
      } finally {
        button.disabled = false;
      }
    },
  }, h('span', {}, options.label ?? tr('Экспортировать')));
  return h('div', { class: 'export-controls' }, pick ? h('div', { class: 'field select-wrap export-format' }, pick, h('span', { class: 'export-format-chevron', 'aria-hidden': 'true' }, icon('chevronDown', 12))) : null, button);
}
