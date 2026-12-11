import { tr } from '#core';
import { zip } from '#render';
import type { DiagramMapNode } from './engine.ts';

export type WorkbookCell = string | number;

type Cell = WorkbookCell;

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function xml(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** A, B, … Z, AA. A single letter stops at column 26 and drops the rest of a deep path. */
function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    n -= 1;
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26);
  }
  return name;
}

function sheet(rows: Cell[][]): string {
  const width = rows.reduce((n, row) => Math.max(n, row.length), 1);
  return `<worksheet xmlns="${MAIN}"><cols><col min="1" max="${width}" width="22" customWidth="1"/></cols><sheetData>${rows.map((row, i) => {
    const n = i + 1;
    return `<row r="${n}">${row.map((cell, j) => {
      if (cell === '') return '';
      const address = columnName(j) + n;
      return typeof cell === 'number' ? `<c r="${address}"><v>${cell}</v></c>`
        : `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
    }).join('')}</row>`;
  }).join('')}</sheetData></worksheet>`;
}

/** What an import file must contain, one sentence per row, on its own sheet. */
function guide(): Cell[][] {
  return [
    [tr('Как устроен файл Excel для схемы')],
    [tr('Нужны два листа: «Узлы» и «Связи». Английские имена Nodes и Links тоже подходят.')],
    [tr('Лист «Узлы» — одна строка на блок. Столбцы: ID, Название, Основной родитель, Примечание.')],
    [tr('У корня ячейка «Основной родитель» пустая. У остальных там ID родителя. Корень должен быть ровно один.')],
    [tr('Лист «Связи» — одна строка на линию. Столбцы: Откуда, Куда, Тип связи.')],
    [tr('Тип связи — «Основная связь» или «Дополнительная связь». По-английски: Primary и Additional.')],
    [tr('Столбцы «Звено 1», «Звено 2» и дальше — путь от корня, каждое звено в своём столбце. Они нужны, чтобы фильтровать выгрузку, и для импорта не обязательны.')],
    [tr('ID — буквы, цифры, дефис или подчёркивание.')],
  ];
}

/** A small tree in the shape the import expects, so the sample file can be opened and copied. */
export function diagramWorkbookExample(): DiagramMapNode {
  const release: DiagramMapNode = { text: 'Релиз', children: [], referenceId: 'release', note: 'общий шаг' };
  const design: DiagramMapNode = { text: 'Дизайн', children: [release], referenceId: 'design' };
  const dev: DiagramMapNode = { text: 'Разработка', children: [], referenceId: 'dev' };
  return {
    text: 'Проект',
    children: [design, dev],
    referenceId: 'project',
    extraLinks: [{ from: dev, to: release }],
  };
}

export async function diagramWorkbook(root: DiagramMapNode): Promise<Blob> {
  const body: { id: string; text: string; parent: string; level: number; note: string; path: string[] }[] = [];
  const links: Cell[][] = [[tr('Откуда'), tr('Куда'), tr('Тип связи')]];
  const ids = new Map<DiagramMapNode, string>();
  const used = new Set<string>();
  const visit = (node: DiagramMapNode, parent: string, level: number, chain: string[]) => {
    const id = node.referenceId && !used.has(node.referenceId) ? node.referenceId : `#${body.length + 1}`;
    const path = [...chain, node.text];
    ids.set(node, id);
    used.add(id);
    body.push({ id, text: node.text, parent, level, note: node.note ?? '', path });
    if (parent) links.push([parent, id, tr('Основная связь')]);
    node.children.forEach((child) => visit(child, id, level + 1, path));
  };
  visit(root, '', 0, []);
  for (const { from, to } of root.extraLinks ?? []) {
    const source = ids.get(from);
    const target = ids.get(to);
    if (source && target) links.push([source, target, tr('Дополнительная связь')]);
  }
  const depth = body.reduce((n, row) => Math.max(n, row.path.length), 1);
  const nodes: Cell[][] = [[
    'ID', tr('Название'), tr('Основной родитель'), tr('Уровень'), tr('Примечание'),
    ...Array.from({ length: depth }, (_, i) => tr('Звено {0}', i + 1)),
  ]];
  for (const row of body) {
    nodes.push([row.id, row.text, row.parent, row.level, row.note, ...row.path, ...Array(depth - row.path.length).fill('')]);
  }

  return workbookBlob([{ name: tr('Узлы'), rows: nodes }, { name: tr('Связи'), rows: links }, { name: tr('Как заполнить'), rows: guide() }]);
}

/** One .xlsx. A sample for import is a single sheet; a map export is several. */
export async function workbookBlob(sheets: { name: string; rows: Cell[][] }[]): Promise<Blob> {
  const types = `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  const relationships = (body: string) => `<Relationships xmlns="${PACKAGE}/relationships">${body}</Relationships>`;
  const entries = [
    { name: '[Content_Types].xml', text: types },
    { name: '_rels/.rels', text: relationships(`<Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="xl/workbook.xml"/>`) },
    { name: 'xl/workbook.xml', text: `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE_REL}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', text: relationships(sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')) },
    ...sheets.map(({ rows }, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheet(rows) })),
  ];
  const encoder = new TextEncoder();
  const archive = await zip(entries.map(({ name, text }) => ({ name, data: encoder.encode(XML + text) })));
  return archive.slice(0, archive.size, MIME);
}
