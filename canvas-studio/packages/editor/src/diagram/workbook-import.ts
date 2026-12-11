import { tr } from '#core';
import { unzip } from '../fig/archive.ts';
import type { DiagramMapNode } from './engine.ts';
import { diagramFamily } from './model.ts';
import { diagramFromTable } from './workbook-samples.ts';

const NODE_LIMIT = 5000;
const LINK_LIMIT = 20000;

function xml(bytes: Uint8Array | undefined): XMLDocument {
  if (!bytes) throw new Error(tr('Отсутствует часть книги Excel.'));
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  if (doc.doctype || doc.getElementsByTagNameNS('*', 'parsererror').length) throw new Error(tr('Некорректный XML в книге Excel.'));
  return doc;
}

const elements = (doc: Document | Element, tag: string) => Array.from(doc.getElementsByTagNameNS('*', tag));
const stringText = (element: Element) => elements(element, 't').map((part) => part.textContent ?? '').join('');
const key = (text: string) => text.trim().toLowerCase();

function table(doc: XMLDocument, shared: string[], limit: number): string[][] {
  const rows = elements(doc, 'row');
  if (rows.length > limit + 1) throw new Error(tr('В таблице слишком много строк.'));
  return rows.map((row) => {
    const values: string[] = [];
    let next = 0;
    for (const cell of elements(row, 'c')) {
      const col = /^([A-Z]+)\d+$/.exec(cell.getAttribute('r') ?? '')?.[1];
      if (col && col.length > 3) continue;
      const i = col ? Array.from(col).reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
      next = i + 1;
      const value = elements(cell, 'v')[0]?.textContent ?? '';
      const type = cell.getAttribute('t');
      values[i] = type === 'inlineStr' ? stringText(cell) : type === 's' ? shared[Number(value)] ?? '' : value;
    }
    return values;
  }).filter((row) => row.some((value) => value?.trim()));
}

function column(header: string[], names: string[], optional = false): number {
  const at = header.findIndex((value) => value !== undefined && names.includes(key(value)));
  if (at < 0 && !optional) throw new Error(tr('В книге нет столбца «{0}».', names[0]));
  return at;
}

interface Row {
  id: string;
  name: string;
  note: string;
  parent: string;
  children: Row[];
}

interface WorkbookSheet { name: string; path: string }

async function loadWorkbook(file: File): Promise<{ sheets: WorkbookSheet[]; shared: string[]; archive: Map<string, Uint8Array> }> {
  if (file.size > 10 * 1024 * 1024) throw new Error(tr('Книга Excel должна быть меньше 10 МБ.'));
  const archive = await unzip(new Uint8Array(await file.arrayBuffer()), (name) =>
    name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels' ||
    name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(name), 24 * 1024 * 1024);
  const rels = new Map(elements(xml(archive.get('xl/_rels/workbook.xml.rels')), 'Relationship')
    .map((rel) => [rel.getAttribute('Id'), rel.getAttribute('Target') ?? '']));
  const sheets = elements(xml(archive.get('xl/workbook.xml')), 'sheet').map((sheet) => {
    const id = sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = rels.get(id) ?? '';
    return { name: key(sheet.getAttribute('name') ?? ''), path: target.startsWith('/') ? target.slice(1) : `xl/${target}` };
  });
  const shared = archive.has('xl/sharedStrings.xml') ? elements(xml(archive.get('xl/sharedStrings.xml')), 'si').map(stringText) : [];
  return { sheets, shared, archive };
}

function readSheet(book: Awaited<ReturnType<typeof loadWorkbook>>, path: string, limit: number): string[][] {
  return table(xml(book.archive.get(path)), book.shared, limit);
}

export async function importDiagramWorkbook(file: File, parse: (text: string) => DiagramMapNode | null): Promise<string> {
  const book = await loadWorkbook(file);
  const sheets = new Map(book.sheets.map((sheet) => [sheet.name, sheet.path]));
  const readNamed = (ru: string, en: string, limit: number) => {
    const path = sheets.get(ru) ?? sheets.get(en);
    if (!path) throw new Error(tr('В книге нужен лист «{0}» или «{1}».', ru, en));
    return readSheet(book, path, limit);
  };
  const [nodeHeader = [], ...nodeRows] = readNamed('узлы', 'nodes', NODE_LIMIT);
  const [linkHeader = [], ...linkRows] = readNamed('связи', 'links', LINK_LIMIT);
  const idCol = column(nodeHeader, ['id']);
  const nameCol = column(nodeHeader, ['название', 'name']);
  const parentCol = column(nodeHeader, ['основной родитель', 'primary parent'], true);
  const noteCol = column(nodeHeader, ['примечание', 'note'], true);
  const fromCol = column(linkHeader, ['откуда', 'from']);
  const toCol = column(linkHeader, ['куда', 'to']);
  const typeCol = column(linkHeader, ['тип связи', 'link type']);
  const nodes = new Map<string, Row>();
  for (const row of nodeRows) {
    const id = row[idCol]?.trim() ?? '';
    const name = row[nameCol]?.trim().replace(/\s+/gu, ' ') ?? '';
    if (!id || !name) throw new Error(tr('Для каждого узла укажите ID и название.'));
    if (nodes.has(id)) throw new Error(tr('Повторяется ID узла «{0}».', id));
    nodes.set(id, { id, name, note: row[noteCol]?.trim().replace(/\s+/gu, ' ') ?? '', parent: row[parentCol]?.trim() ?? '', children: [] });
  }
  const additional: [Row, Row][] = [];
  for (const row of linkRows) {
    const from = nodes.get(row[fromCol]?.trim() ?? '');
    const to = nodes.get(row[toCol]?.trim() ?? '');
    const type = key(row[typeCol] ?? '');
    if (!from || !to || from === to) throw new Error(tr('Связь ссылается на отсутствующий или тот же узел: {0} → {1}.', row[fromCol] ?? '', row[toCol] ?? ''));
    if (type === 'основная связь' || type === 'primary') {
      if (to.parent && to.parent !== from.id) throw new Error(tr('У узла «{0}» указано два основных родителя.', to.id));
      to.parent = from.id;
    } else if (type === 'дополнительная связь' || type === 'additional') additional.push([from, to]);
    else throw new Error(tr('Неизвестный тип связи «{0}».', row[typeCol] ?? ''));
  }
  const roots: Row[] = [];
  for (const node of nodes.values()) {
    if (!node.parent) roots.push(node);
    else {
      const parent = nodes.get(node.parent);
      if (!parent || parent === node) throw new Error(tr('У узла «{0}» неверный основной родитель.', node.id));
      parent.children.push(node);
    }
  }
  if (roots.length !== 1) throw new Error(tr('У схемы должен быть ровно один корень.'));
  const used = new Set(nodes.keys());
  const ids = new Map<Row, string>();
  let seq = 0;
  for (const node of nodes.values()) {
    let id = node.id;
    if (!/^[\p{L}\p{N}_-]+$/u.test(id)) {
      do { id = 'node-' + ++seq; } while (used.has(id));
      used.add(id);
    }
    ids.set(node, id);
  }
  const stack = [{ node: roots[0]!, depth: 0 }];
  const output: string[] = [];
  let visited = 0;
  while (stack.length) {
    const { node, depth } = stack.pop()!;
    if (depth > 100) throw new Error(tr('Глубина схемы не может превышать 100 уровней.'));
    const indent = '    '.repeat(depth);
    output.push(`${indent}${node.name} [@id ${ids.get(node)}]`);
    if (node.note) output.push(`${indent}// ${node.note}`);
    visited++;
    for (let i = node.children.length - 1; i >= 0; i--) stack.push({ node: node.children[i]!, depth: depth + 1 });
  }
  if (visited !== nodes.size) throw new Error(tr('В основных связях есть цикл.'));
  for (const [from, to] of additional) output.push(`@link ${ids.get(from)} -> ${ids.get(to)}`);
  const text = output.join('\n');
  if (text.length > 500000) throw new Error(tr('Текст схемы слишком длинный.'));
  const parsed = parse(text);
  const parsedNodes = new Map<string | undefined, DiagramMapNode>();
  const collect = (node: DiagramMapNode) => {
    parsedNodes.set(node.referenceId, node);
    node.children.forEach(collect);
  };
  if (parsed) collect(parsed);
  if (!parsed || parsedNodes.size !== nodes.size || [...nodes.values()].some((node) => parsedNodes.get(ids.get(node))?.text !== node.name)) {
    throw new Error(tr('Названия в книге содержат управляющие символы схемы.'));
  }
  if ((parsed.extraLinks?.length ?? 0) !== additional.length) throw new Error(tr('Дополнительные связи повторяются или образуют цикл.'));
  return text;
}

/** A flat sample for the open diagram, or the older Nodes + Links workbook of a map. */
export async function importDiagramTable(file: File, layout: string, parse: (text: string) => DiagramMapNode | null): Promise<{ text: string; layout: string }> {
  const book = await loadWorkbook(file);
  const names = new Set(book.sheets.map((sheet) => sheet.name));
  if ((names.has('узлы') || names.has('nodes')) && (names.has('связи') || names.has('links'))) {
    return { text: await importDiagramWorkbook(file, parse), layout: diagramFamily(layout) === 'tree' ? layout : 'classic' };
  }
  const first = book.sheets[0];
  if (!first) throw new Error(tr('В книге нет таблицы.'));
  const tableRows = readSheet(book, first.path, NODE_LIMIT);
  const imported = diagramFromTable(tableRows, layout);
  if (diagramFamily(imported.layout) === 'tree') {
    const parsed = parse(imported.text);
    if (!parsed) throw new Error(tr('Названия в книге содержат управляющие символы схемы.'));
  }
  return imported;
}
