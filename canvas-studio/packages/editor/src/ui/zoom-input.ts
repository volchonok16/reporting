// The workspace zoom menu and editable percentage.
import { tr } from '#core';
import { ContextMenu, type MenuItem } from './context-menu.ts';
import { h } from './dom.ts';

/** Makes `label` editable: `current` — the zoom now (1 = 100 %), `apply` — sets one. */
export function editableZoom(label: HTMLButtonElement, current: () => number, apply: (zoom: number) => void, fit: () => void): void {
  const menu = new ContextMenu(document.body);
  label.setAttribute('aria-haspopup', 'menu');
  const edit = () => {
    if (label.hidden) return;
    const input = h('input', {
      class: 'zoom-input',
      type: 'text',
      inputmode: 'decimal',
      spellcheck: false,
      'aria-label': label.title || 'Zoom',
      value: String(Math.round(current() * 100)),
    });
    input.style.width = `${Math.max(48, label.offsetWidth)}px`;
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      const v = Number.parseFloat(input.value.replace(',', '.').replace(/[%\s]/g, ''));
      input.remove();
      label.hidden = false;
      if (keep && Number.isFinite(v) && v > 0) apply(v / 100);
    };
    input.addEventListener('keydown', (e) => {
      // The canvas' shortcuts must not take the digits and the Enter.
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
        label.focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
        label.focus();
      }
    });
    input.addEventListener('blur', () => finish(true));
    label.hidden = true;
    label.after(input);
    input.focus();
    input.select();
  };
  label.addEventListener('click', () => {
    const bounds = label.getBoundingClientRect();
    const presets = [25, 50, 100, 200].map((percent): MenuItem => ({
      kind: 'action', label: percent + '%', checked: Math.round(current() * 100) === percent, run: () => apply(percent / 100),
    }));
    menu.open(bounds.left, bounds.bottom + 4, [
      { kind: 'action', label: tr('Вписать в экран'), run: fit },
      { kind: 'action', label: tr('Ввести масштаб…'), run: edit },
      { kind: 'separator' },
      ...presets,
    ]);
  });
}
