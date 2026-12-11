import { hexToColor, rgba, solid, tr, type NodeId, type Transaction } from '#core';
import type { Editor } from '../editor.ts';
import { currentTheme, slideIds } from '../slides.ts';
import { tableFromDelimitedFile } from '../tables.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

type Datum = { label: string; value: number; text: string };

function parse(source: string, tsv: boolean): Datum[] | null {
  const [header, ...rows] = tableFromDelimitedFile(source, tsv);
  if (header?.length !== 2 || rows.length < 1 || rows.length > 12) return null;
  const data: Datum[] = [];
  for (const row of rows) {
    const [label, raw] = row.map((cell) => cell.trim());
    if (row.length !== 2 || !label || !raw || !/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw)) return null;
    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value) || Math.abs(value) > 1e15) return null;
    data.push({ label, value, text: raw });
  }
  return data;
}

function chartRows(editor: Editor, chart: NodeId): (readonly NodeId[])[] | null {
  const d = editor.doc;
  if (!d.store.isAlive(chart) || !d.get(chart, 'slideDataChart')) return null;
  const rows = d.children(chart).map((row) => d.children(row));
  if (!rows.length || rows.some(([bar, category, value, ...rest]) =>
    !bar || !category || !value || rest.length || d.type(bar) !== 'RECTANGLE' || d.type(category) !== 'TEXT' || d.type(value) !== 'TEXT'
  )) return null;
  return rows;
}

function draw(editor: Editor, tx: Transaction, chart: NodeId, data: Datum[], rows: readonly (readonly NodeId[])[]): void {
  const d = editor.doc;
  const width = d.get(chart, 'width');
  const height = d.get(chart, 'height');
  const maximum = Math.max(0, ...data.map((point) => point.value));
  const minimum = Math.min(0, ...data.map((point) => point.value));
  const plotTop = height * 0.14;
  const plotHeight = height * 0.59;
  const y = (value: number) => plotTop + plotHeight * (maximum - value) / (maximum - minimum || 1);
  const baseline = y(0);
  const band = width / data.length;
  data.forEach((point, i) => {
    const [bar, category, value] = rows[i]!;
    const top = Math.min(y(point.value), baseline);
    const bottom = Math.max(y(point.value), baseline);
    const fontSize = d.get(value!, 'fontSize');
    tx.update(bar!, { x: band * (i + 0.2), y: top, width: band * 0.6, height: Math.max(0.01, bottom - top), visible: point.value !== 0 });
    tx.update(category!, { x: band * i, y: height * 0.86, width: band, characters: point.label });
    tx.update(value!, { x: band * i, y: point.value < 0 ? bottom + 5 : top - fontSize * 1.35, width: band, characters: point.text });
  });
}

async function chartDialog(editor: Editor, slide: NodeId, chart?: NodeId): Promise<void> {
  const doc = editor.doc;
  if (doc.readOnly) return;
  const source = h('textarea', { class: 'dialog-input', rows: '7', placeholder: 'Месяц;Значение\nЯнварь;20\nФевраль;35', 'aria-label': tr('Данные графика') }) as HTMLTextAreaElement;
  const file = h('input', { type: 'file', accept: '.csv,.tsv,text/csv,text/tab-separated-values', 'aria-label': tr('Файл данных графика') }) as HTMLInputElement;
  let tsv = false;
  let reading = false;
  file.addEventListener('change', async () => {
    const selected = file.files?.[0];
    file.value = '';
    if (!selected) return;
    if (selected.size > 128 * 1024) {
      editor.toast(tr('Размер файла данных графика не должен превышать 128 КБ.'));
      return;
    }
    reading = true;
    file.disabled = true;
    try {
      source.value = await selected.text();
      tsv = /\.tsv$/i.test(selected.name);
    } catch {
      editor.toast(tr('Не удалось прочитать файл данных графика.'));
    } finally {
      reading = false;
      file.disabled = false;
    }
  });
  let data: Datum[] | null = null;
  const accepted = await openDialog({
    title: chart ? tr('Обновить данные графика') : tr('Вставить столбчатый график'),
    body: [h('p', {}, tr('Загрузите CSV или TSV либо вставьте данные. Первая строка — заголовки, дальше от 1 до 12 пар «категория — число».')), file, source],
    confirm: chart ? tr('Обновить') : tr('Вставить'),
    cancel: tr('Отмена'),
    validate: () => {
      if (reading) return tr('Файл ещё загружается.');
      data = parse(source.value, tsv || source.value.split('\n', 1)[0]!.includes('\t'));
      if (!data) return tr('Проверьте, что в каждой строке два столбца и во втором указано число.');
      if (chart && chartRows(editor, chart)?.length !== data.length) return tr('Число категорий должно совпадать с текущим графиком.');
      return null;
    },
  });
  if (!accepted || !data || editor.doc !== doc || doc.readOnly) return;
  const points: Datum[] = data;
  if (chart) {
    const rows = chartRows(editor, chart);
    if (rows?.length === points.length) editor.commit(tr('Обновить данные графика'), (tx) => draw(editor, tx, chart, points, rows));
    return;
  }
  if (!slideIds(doc, editor.pageId).includes(slide)) return;
  const theme = currentTheme(doc);
  const accent = solid(hexToColor(theme.accent) ?? rgba(0.25, 0.4, 0.85));
  const ink = solid(hexToColor(theme.text) ?? rgba(0.1, 0.1, 0.1));
  const sw = doc.get(slide, 'width');
  const sh = doc.get(slide, 'height');
  const id = editor.commit(tr('Вставить столбчатый график'), (tx) => {
    const frame = tx.create('FRAME', slide, { name: tr('Столбчатый график'), slideDataChart: true, x: sw * 0.15, y: sh * 0.25, width: sw * 0.7, height: sh * 0.6, fills: [] });
    const rows = points.map(() => {
      const row = tx.create('FRAME', frame, { name: tr('Категория'), width: sw * 0.7, height: sh * 0.6, fills: [] });
      const bar = tx.create('RECTANGLE', row, { name: tr('Столбец'), fills: [accent] });
      const makeText = (name: string) => tx.create('TEXT', row, { name, fills: [ink], fontSize: Math.max(10, Math.round(sh / 45)), textAlignH: 'CENTER', textAutoResize: 'HEIGHT', maxLines: 1 });
      return [bar, makeText(tr('Категория')), makeText(tr('Значение'))];
    });
    draw(editor, tx, frame, points, rows);
    return frame;
  });
  editor.setSelection([id]);
}

export function insertSlideDataChart(editor: Editor, slide: NodeId | null): void {
  const target = slide ?? slideIds(editor.doc, editor.pageId)[0];
  if (target) void chartDialog(editor, target);
}

export function buildSlideDataChartSection(editor: Editor, section: (title: string) => HTMLElement, ids: readonly NodeId[]): void {
  if (editor.doc.readOnly || ids.length !== 1 || !chartRows(editor, ids[0]!)) return;
  const chart = ids[0]!;
  section(tr('Столбчатый график')).append(h('button', {
    class: 'text-button', type: 'button', onclick: () => void chartDialog(editor, chart, chart),
  }, tr('Обновить данные графика…')));
}
