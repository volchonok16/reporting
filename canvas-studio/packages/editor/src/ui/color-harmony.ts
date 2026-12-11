import { colorToHex, tr, valueEquals, type Color, type NodeId, type SolidPaint } from '#core';
import type { Point } from '#geometry';
import type { Editor } from '../editor.ts';
import { fromOklch, toOklch } from '../color-math.ts';
import { turnHue } from '../generators/color-kit.ts';
import { h, icon } from './dom.ts';

interface Target {
  id: NodeId;
  index: number;
  paint: SolidPaint;
}

export class ColorHarmony {
  readonly el: HTMLElement;
  private readonly colors: HTMLElement;
  private readonly pin: HTMLButtonElement;
  private readonly label: HTMLButtonElement;
  private readonly chip: HTMLElement;
  private target: Target | null = null;
  private fixed = false;
  private currentPreview: Color | null = null;

  private readonly editor: Editor;
  private readonly redraw: (content: boolean) => void;

  constructor(editor: Editor, redraw: (content: boolean) => void) {
    this.editor = editor;
    this.redraw = redraw;
    this.pin = h('button', { type: 'button', class: 'harmony-pin',
      onclick: () => this.setFixed(!this.fixed),
    });
    this.label = h('button', { type: 'button', class: 'harmony-code',
      onclick: () => void this.copy(this.label.textContent ?? ''),
    });
    this.chip = h('span', { class: 'harmony-source-chip', 'aria-hidden': 'true' });
    this.colors = h('div', { class: 'harmony-colors' });
    const close = h('button', { type: 'button', class: 'icon-button', 'aria-label': tr('Закрыть'), onclick: () => editor.setTool('select') }, icon('close', 14));
    this.el = h('div', { class: 'canvas-harmony', hidden: true, role: 'region', 'aria-label': tr('Гармония цветов'),
      onkeydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          editor.setTool('select');
        }
      },
    }, h('header', {}, h('strong', {}, tr('Гармония цветов')), close),
    h('div', { class: 'harmony-source' }, this.chip, this.label, this.pin), this.colors);
  }

  get layer(): NodeId | null {
    return this.target?.id ?? null;
  }

  get preview(): { id: NodeId; index: number; color: Color } | null {
    return this.target && this.currentPreview && this.valid(this.target)
      ? { id: this.target.id, index: this.target.index, color: this.currentPreview } : null;
  }

  reset(): void {
    this.target = null;
    this.el.hidden = true;
    this.setFixed(false);
    this.redraw(false);
  }

  hover(point: Point, fix = false): void {
    if (this.fixed) return;
    const { editor } = this;
    const { doc, scene, viewport } = editor;
    if (doc.readOnly) return this.reset();
    for (const id of scene.hitTest(viewport.screenToWorld(point))) {
      if (!this.editable(id) || doc.get(id, 'opacity') <= 0) continue;
      const fills = doc.get(id, 'fills');
      const index = fills.findLastIndex((fill) => fill.visible && fill.opacity > 0
        && (fill.type !== 'SOLID' || fill.color.a > 0));
      const paint = fills[index];
      if (paint?.type !== 'SOLID') continue;
      const changed = !this.target || this.target.id !== id || this.target.index !== index
        || !valueEquals(this.target.paint, paint);
      if (changed) {
        this.target = { id, index, paint };
        this.el.hidden = false;
        this.setFixed(fix);
        this.render(paint.color);
        this.redraw(false);
      } else if (fix) {
        this.setFixed(true);
      }
      if (fix) this.pin.focus({ preventScroll: true });
      return;
    }
  }

  private setFixed(fixed: boolean): void {
    this.fixed = fixed;
    this.pin.setAttribute('aria-pressed', String(fixed));
    this.pin.textContent = fixed ? tr('Открепить цвет') : tr('Закрепить цвет');
    this.previewColor(null);
  }

  private async copy(hex: string): Promise<void> {
    this.setFixed(true);
    try {
      await navigator.clipboard.writeText(hex);
      this.editor.toast(tr('Цвет {0} скопирован', hex));
    } catch {
      this.editor.toast(tr('Не удалось скопировать: браузер не дал доступ к буферу обмена'), 'error');
    }
  }

  private editable(id: NodeId): boolean {
    const { editor } = this;
    const { doc } = editor;
    return doc.store.isAlive(id) && !doc.get(id, 'locked') && doc.type(id) !== 'GROUP'
      && !doc.store.ancestors(id).some((ancestor) => doc.get(ancestor, 'locked'));
  }

  private valid(target: Target): boolean {
    const { doc } = this.editor;
    return !doc.readOnly && this.editable(target.id) && valueEquals(doc.get(target.id, 'fills')[target.index], target.paint);
  }

  private previewColor(color: Color | null): void {
    if (valueEquals(color, this.currentPreview)) return;
    this.currentPreview = color;
    this.redraw(true);
  }

  private apply(color: Color): void {
    const target = this.target;
    if (!target) return;
    const { editor } = this;
    const { doc } = editor;
    if (!this.valid(target)) {
      this.reset();
      editor.toast(tr('Заливка изменилась. Выберите цвет заново.'), 'error');
      return;
    }
    if (valueEquals(color, target.paint.color)) {
      editor.setTool('select');
      return;
    }
    editor.commit(tr('Гармония цветов'), (tx) => {
      const fills = [...doc.get(target.id, 'fills')];
      fills[target.index] = { ...target.paint, color };
      tx.update(target.id, { fills, fillStyleId: null });
    }, () => [target.id]);
    editor.setTool('select');
  }

  private render(source: Color): void {
    const p = toOklch(source);
    const change = (hue: number, light: number, chroma: number) => fromOklch(
      { h: p.h + hue, l: light, c: chroma }, source.a);
    const hueBase = fromOklch({ ...p, l: Math.max(0.35, Math.min(0.78, p.l)), c: Math.max(p.c, 0.075) });
    const turn = (hue: number) => ({ ...turnHue(hueBase, hue), a: source.a });
    const rows = [
      { label: tr('Спокойная'), colors: [source, change(-25, 0.9, p.c * 0.35), change(25, 0.78, p.c * 0.55), change(8, 0.43, p.c * 0.65)] },
      { label: tr('Контрастная'), colors: [source, turn(180), change(155, 0.88, Math.max(0.055, p.c * 0.5)), change(205, 0.36, Math.max(0.08, p.c * 0.75))] },
      { label: tr('Акцентная'), colors: [source, turn(120), turn(240), change(60, 0.84, Math.max(0.07, p.c * 0.85))] },
    ];
    const sourceHex = colorToHex(source, source.a < 1);
    this.label.textContent = sourceHex;
    this.label.title = tr('Скопировать код цвета {0}', sourceHex);
    this.label.setAttribute('aria-label', this.label.title);
    this.chip.style.background = sourceHex;
    const wheel = h('div', { class: 'harmony-wheel', 'aria-hidden': 'true' });
    const stops = Array.from({ length: 13 }, (_, i) => colorToHex(fromOklch({ l: 0.69, c: 0.22, h: i * 30 })));
    wheel.style.background = `radial-gradient(circle, #fff, transparent 72%), conic-gradient(${stops.join(', ')})`;
    const markers = [source, rows[1]!.colors[1]!, rows[2]!.colors[1]!];
    for (const color of markers) {
      const { h: hue, c } = toOklch(color);
      const angle = hue * Math.PI / 180;
      const r = Math.min(42, c * 180);
      wheel.append(h('i', { style: {
        left: `${50 + Math.sin(angle) * r}%`, top: `${50 - Math.cos(angle) * r}%`, background: colorToHex(color),
      } }));
    }
    this.colors.replaceChildren(wheel, ...rows.map(({ label, colors }) => h('div', { class: 'harmony-row' },
      h('span', {}, label), h('div', { class: 'harmony-swatches' }, ...colors.map((color) => {
        const hex = colorToHex(color, color.a < 1);
        const apply = tr('Применить цвет {0}', hex);
        const copy = tr('Скопировать код цвета {0}', hex);
        return h('div', { class: 'harmony-swatch' },
          h('button', { class: 'harmony-swatch-color', type: 'button', title: apply, 'aria-label': `${label} · ${apply}`,
            style: { background: hex }, onpointerenter: () => this.previewColor(color),
            onpointerleave: () => this.previewColor(null), onfocus: () => this.previewColor(color),
            onblur: () => this.previewColor(null), onclick: () => this.apply(color),
          }),
          h('button', { class: 'harmony-code', type: 'button', title: copy, 'aria-label': copy,
            onclick: () => void this.copy(hex),
          }, hex));
      })))));
  }
}
