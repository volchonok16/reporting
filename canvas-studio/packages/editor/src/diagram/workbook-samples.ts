// A sample for «Импорт» is one flat sheet for the diagram that is open.
// A blank cell in a carried column (a section, a phase, a column) repeats the value above it.

import { lang, tr } from '#core';
import { workbookBlob } from './workbook.ts';

type Row = Record<string, string>;

interface Column {
  key: string;
  ru: string;
  en: string;
  /** Extra headers, matched case-insensitively, besides ru and en. */
  alias?: readonly string[];
}

interface Template {
  id: string;
  layouts: readonly string[];
  /** Every one of these columns must be present. A longer signature wins. */
  signature: readonly string[];
  /** Blank cells repeat the value from the row above. */
  sticky?: readonly string[];
  columns: readonly Column[];
  sample: readonly Row[];
  toText: (rows: readonly Row[]) => string;
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

function first(rows: readonly Row[], key: string): string {
  return rows.map((row) => row[key]).find(Boolean) ?? '';
}

function splitList(raw: string): string[] {
  const out: string[] = [];
  let buf = '';
  let depth = 0;
  for (const ch of raw) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ';') && depth === 0) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function heading(rows: readonly Row[]): string[] {
  const title = first(rows, 'title');
  return title ? [`название: ${oneLine(title)}`] : [];
}

function dayWord(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'день';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'дня';
  return 'дней';
}

function durationOf(raw: string): string {
  const s = raw.trim();
  if (/^[\d.]+$/.test(s)) return `${s}д`;
  const match = s.match(/^([\d.]+)\s*(д|н|м|день|дня|дней|недел|месяц)/i);
  return match ? match[1] + match[2]![0]!.toLowerCase() : s;
}

function ganttAfter(raw: string, link: string, lag: string): string {
  const kind = link.trim().toLowerCase();
  let word = '';
  if (/^ss$|начало\s*[-–—]?\s*начало|start\s*to\s*start/.test(kind)) word = 'начало-начало';
  else if (/^ff$|окончание\s*[-–—]?\s*окончание|finish\s*to\s*finish/.test(kind)) word = 'окончание-окончание';
  else if (/^sf$|начало\s*[-–—]?\s*окончание|start\s*to\s*finish/.test(kind)) word = 'начало-окончание';
  let lagText = '';
  const lagRaw = lag.trim();
  if (/через|за\s+\d/i.test(lagRaw)) lagText = oneLine(lagRaw);
  else if (lagRaw) {
    const n = Number(lagRaw.replace(',', '.'));
    if (Number.isFinite(n) && n !== 0) {
      const days = Math.abs(Math.round(n));
      lagText = n > 0 ? `через ${days} ${dayWord(days)}` : `за ${days} ${dayWord(days)} до`;
    }
  }
  const phrase = [word, lagText].filter(Boolean).join(', ');
  const parts = splitList(raw);
  if (!phrase) return parts.join(', ');
  return parts.map((name) => name.includes('(') ? name : `${name} (${phrase})`).join(', ');
}

function shapeOf(text: string, form: string): string {
  const t = oneLine(text);
  if (/^[([{~]/.test(t)) return t;
  const f = form.trim().toLowerCase();
  if (/старт|конец|терминатор|start|end/.test(f)) return `([${t}])`;
  if (/выбор|ромб|decision/.test(f)) return `{${t}}`;
  if (/ввод|вывод|input|output/.test(f)) return `[/${t}/]`;
  if (/подпроцесс|subprocess/.test(f)) return `[[${t}]]`;
  if (/документ|document/.test(f)) return `[~${t}~]`;
  if (/база|бд|database|хранилище/.test(f)) return `[(${t})]`;
  if (/скруг/.test(f)) return `(${t})`;
  return `[${t}]`;
}

function arrowOf(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (s === '-->' || /пунктир|dashed|return/.test(s)) return '-->';
  if (s === '=>' || /параллел/.test(s)) return '=>';
  if (s === '...>' || s === '…>' || /данн|data/.test(s)) return '...>';
  if (s === '~~>' || /сообщен|message/.test(s)) return '~~>';
  return '->';
}

function rowsOf(columns: readonly string[], data: readonly (readonly string[])[]): Row[] {
  return data.map((line) => Object.fromEntries(columns.map((key, i) => [key, line[i] ?? ''])));
}

function treeText(rows: readonly Row[]): string {
  interface Node {
    id: string;
    name: string;
    note: string;
    parent: string;
    extras: string[];
    children: Node[];
  }
  const nodes = new Map<string, Node>();
  for (const row of rows) {
    const id = row.id?.trim() ?? '';
    const name = oneLine(row.name ?? '');
    if (!id && !name) continue;
    if (!id || !name) throw new Error(tr('Для каждого узла укажите ID и название.'));
    if (nodes.has(id)) throw new Error(tr('Повторяется ID узла «{0}».', id));
    nodes.set(id, { id, name, note: oneLine(row.note ?? ''), parent: row.parent?.trim() ?? '', extras: splitList(row.extra ?? ''), children: [] });
  }
  const roots: Node[] = [];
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
  const ids = new Map<Node, string>();
  let seq = 0;
  for (const node of nodes.values()) {
    let id = node.id;
    if (!/^[\p{L}\p{N}_-]+$/u.test(id)) {
      do { id = `node-${++seq}`; } while (used.has(id));
      used.add(id);
    }
    ids.set(node, id);
  }
  const output: string[] = [];
  const stack = [{ node: roots[0]!, depth: 0 }];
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
  for (const node of nodes.values()) {
    for (const extra of node.extras) {
      const target = nodes.get(extra);
      if (!target || target === node) throw new Error(tr('Связь ссылается на отсутствующий или тот же узел: {0} → {1}.', node.id, extra));
      output.push(`@link ${ids.get(node)} -> ${ids.get(target)}`);
    }
  }
  return output.join('\n');
}

function ganttText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  const start = first(rows, 'start');
  const calendar = first(rows, 'calendar');
  const scale = first(rows, 'scale');
  if (start) lines.push(`старт: ${oneLine(start)}`);
  if (calendar) lines.push(`календарь: ${oneLine(calendar)}`);
  if (scale) lines.push(`шаг: ${oneLine(scale)}`);
  let section = '';
  let tasks = 0;
  for (const row of rows) {
    const name = oneLine(row.task ?? '');
    if (!name) continue;
    tasks++;
    if (row.section && row.section !== section) {
      section = row.section;
      lines.push('', `раздел: ${section}`);
    }
    const milestone = /^(веха|milestone)$/i.test(row.kind?.trim() ?? '');
    lines.push(`${milestone ? 'веха' : 'задача'}: ${name}`);
    const attr = (key: string, value: string) => { if (value) lines.push(`    ${key}: ${value}`); };
    if (row.who) attr('ответственный', oneLine(row.who).replace(/^@/, ''));
    if (!milestone && row.duration) attr('длится', durationOf(row.duration));
    if (row.after) attr('после', ganttAfter(row.after, row.link ?? '', row.lag ?? ''));
    if (row.progress) attr('прогресс', /%$/.test(row.progress.trim()) ? row.progress.trim() : `${row.progress.trim()}%`);
    if (row.startAt) attr('начало', oneLine(row.startAt));
    if (row.note) attr('примечание', oneLine(row.note));
  }
  if (!tasks) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function flowchartText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  const direction = first(rows, 'direction');
  if (direction) lines.push(`направление: ${oneLine(direction)}`);
  let edges = 0;
  for (const row of rows) {
    if (!row.from || !row.to) continue;
    edges++;
    const label = row.label ? `: ${oneLine(row.label)}` : '';
    lines.push(`${shapeOf(row.from, row.fromShape ?? '')} -> ${shapeOf(row.to, row.toShape ?? '')}${label}`);
  }
  if (!edges) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function bpmnWord(kind: string): string | null {
  const s = kind.trim().toLowerCase();
  if (/событ|event/.test(s)) return 'Событие';
  if (/подпроцесс|subprocess/.test(s)) return 'Подпроцесс';
  if (/задач|task/.test(s)) return 'Задача';
  if (/шлюз|gateway/.test(s)) return 'Шлюз';
  if (/хранилищ|store/.test(s)) return 'Хранилище';
  if (/данн|data/.test(s)) return 'Данные';
  return null;
}

function bpmnText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  let pool = '';
  let lane = '';
  let items = 0;
  for (const row of rows) {
    if (row.pool && row.pool !== pool) {
      pool = row.pool;
      lane = '';
      lines.push('', `Пул: ${oneLine(pool)}`);
    }
    if (row.lane && row.lane !== lane) {
      lane = row.lane;
      lines.push(`Дорожка: ${oneLine(lane)}`);
    }
    const word = bpmnWord(row.kind ?? '');
    if (!word || (/связ|flow/.test(row.kind ?? '') && row.from && row.to)) {
      if (!row.from || !row.to) continue;
      items++;
      const label = row.label ? `: ${oneLine(row.label)}` : '';
      lines.push(`${oneLine(row.from)} ${arrowOf(row.arrow ?? '')} ${oneLine(row.to)}${label}`);
      continue;
    }
    if (!row.name) continue;
    items++;
    const indent = row.inside ? '    ' : '';
    lines.push(`${indent}${word}: ${oneLine(row.name)}`);
    if (row.type) lines.push(`${indent}    тип: ${oneLine(row.type)}`);
    if (row.subtype) lines.push(`${indent}    доп.тип: ${oneLine(row.subtype)}`);
    if (row.on) lines.push(`${indent}    на: ${oneLine(row.on)}`);
  }
  if (!items) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function sequenceText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  let depth = 0;
  const pad = () => (depth > 0 ? '    '.repeat(depth) : '');
  let items = 0;
  for (const row of rows) {
    const block = (row.block ?? '').trim().toLowerCase();
    if (block === 'участник' || (row.actor && !row.from && !block)) {
      items++;
      lines.push(`Участник ${oneLine(row.actor)}${row.alias ? ` как ${oneLine(row.alias)}` : ''}`);
      continue;
    }
    if (block === 'автонумерация' || block === 'autonumber') { lines.push('автонумерация'); continue; }
    if (/комментар/.test(block) && !/конец/.test(block)) {
      lines.push(`Начало комментария: ${oneLine(row.message || row.title || '')}`);
      depth++;
      continue;
    }
    if (/конец\s*комментар/.test(block)) { depth = Math.max(0, depth - 1); lines.push('Конец комментария'); continue; }
    if (block === 'если' || block === 'if') { lines.push(`если ${oneLine(row.message)}`); depth++; continue; }
    if (block === 'выбор' || block === 'alt') { lines.push(`выбор ${oneLine(row.message)}`); depth++; continue; }
    if (block === 'или' || block === 'else') { lines.push('или'); continue; }
    if (block === 'цикл' || block === 'loop') { lines.push(`цикл ${oneLine(row.message)}`); depth++; continue; }
    if (block === 'параллельно' || block === 'par') { lines.push(`параллельно ${oneLine(row.message)}`); depth++; continue; }
    if (block === 'и' || block === 'and') { lines.push('и'); continue; }
    if (block === 'конец' || block === 'end') { depth = Math.max(0, depth - 1); lines.push('конец'); continue; }
    if (block === 'создать' || block === 'create') { lines.push(`${pad()}создать ${oneLine(row.message || row.actor)}`); continue; }
    if (block === 'активировать' || block === 'activate') { lines.push(`${pad()}активировать ${oneLine(row.message || row.actor)}`); continue; }
    if (block === 'завершить' || block === 'deactivate') { lines.push(`${pad()}завершить ${oneLine(row.message || row.actor)}`); continue; }
    if (row.from && row.to) {
      items++;
      const arrow = /ответ|пунктир|-->|return/.test((row.line ?? '').toLowerCase()) ? '-->' : '->';
      lines.push(`${pad()}${oneLine(row.from)} ${arrow} ${oneLine(row.to)}: ${oneLine(row.message)}`);
    }
  }
  if (!items) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function journeyText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  let stages = 0;
  for (const row of rows) {
    if (!row.stage) continue;
    stages++;
    lines.push(`этап: ${oneLine(row.stage)}`);
    if (row.touch) lines.push(`  касание: ${oneLine(row.touch)}`);
    if (row.thought) lines.push(`  мысль: ${oneLine(row.thought)}`);
    if (row.emotion) lines.push(`  эмоция: ${oneLine(row.emotion)}`);
    if (row.pain) lines.push(`  боль: ${oneLine(row.pain)}`);
  }
  if (!stages) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function timelineText(rows: readonly Row[]): string {
  const lines: string[] = [];
  let title = '';
  let section = '';
  let period = '';
  let events: string[] = [];
  const flush = () => {
    if (!period) return;
    lines.push(`${period}: ${events.join(' : ')}`);
    period = '';
    events = [];
  };
  let periods = 0;
  for (const row of rows) {
    if (row.title && row.title !== title) {
      flush();
      title = row.title;
      section = '';
      lines.push('', `название: ${oneLine(title)}`);
      if (row.direction) lines.push(`направление: ${oneLine(row.direction)}`);
      if (/^(да|yes|1|true)$/i.test(row.alternate ?? '')) lines.push('чередовать');
    }
    if (row.section && row.section !== section) {
      flush();
      section = row.section;
      lines.push(`раздел: ${oneLine(section)}`);
    }
    if (row.when && row.when !== period) {
      flush();
      period = oneLine(row.when);
      periods++;
    }
    if (row.event) events.push(oneLine(row.event));
  }
  flush();
  if (!periods) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n').replace(/^\n/, '');
}

function rolloutText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  let phase = '';
  let tasks = 0;
  for (const row of rows) {
    if (!row.task) continue;
    tasks++;
    if (row.phase && row.phase !== phase) {
      phase = row.phase;
      lines.push('', `фаза: ${oneLine(phase)}`);
    }
    const roles = oneLine(row.roles ?? '').replace(/^@/, '');
    lines.push(`  ${oneLine(row.task)}${roles ? ` @${roles}` : ''}`);
  }
  if (!tasks) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function kanbanText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  let column = '';
  let tasks = 0;
  for (const row of rows) {
    if (!row.task) continue;
    tasks++;
    if (row.column && row.column !== column) {
      column = row.column;
      const limit = row.limit?.trim();
      lines.push('', `колонка ${oneLine(column)}${limit ? ` | лимит: ${limit}` : ''}`);
    }
    lines.push(`задача: ${oneLine(row.task)}`);
    if (row.who) lines.push(`    @${oneLine(row.who).replace(/^@/, '')}`);
    const priority = (row.priority ?? '').trim().toLowerCase();
    if (priority && !/обычн|normal/.test(priority)) lines.push(`    ${priority}`);
    if (row.tag) lines.push(`    тег: ${oneLine(row.tag)}${row.color ? `(${oneLine(row.color)})` : ''}`);
    if (row.due) lines.push(`    до: ${oneLine(row.due)}`);
    for (const part of (row.description ?? '').split(/\n/)) {
      if (part.trim()) lines.push(`    ${part.trim()}`);
    }
  }
  if (!tasks) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function flowText(rows: readonly Row[], columns: boolean): string {
  const lines = [...heading(rows)];
  if (columns) {
    const list = first(rows, 'columns');
    if (list) lines.push(`колонки: ${oneLine(list)}`);
  }
  let links = 0;
  for (const row of rows) {
    if (!row.from || !row.to || !row.value) continue;
    links++;
    lines.push(`${oneLine(row.from)} -> ${oneLine(row.to)}: ${oneLine(row.value)}`);
  }
  if (!links) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function seriesText(rows: readonly Row[], dateKey: string, nameKey: string, valueKey: string, dateLine: string): string {
  const lines = [...heading(rows)];
  const order: string[] = [];
  const names: string[] = [];
  const values = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const slot = oneLine(row[dateKey] ?? '');
    const name = oneLine(row[nameKey] ?? '');
    if (!slot || !name || !row[valueKey]) continue;
    if (!order.includes(slot)) order.push(slot);
    if (!values.has(name)) {
      values.set(name, new Map());
      names.push(name);
    }
    values.get(name)!.set(slot, oneLine(row[valueKey]));
  }
  if (!names.length) throw new Error(tr('В таблице нет данных для схемы.'));
  lines.push(`${dateLine}: ${order.join(', ')}`);
  for (const name of names) lines.push(`${name}: ${order.map((slot) => values.get(name)!.get(slot) ?? '0').join(', ')}`);
  return lines.join('\n');
}

function treemapText(rows: readonly Row[]): string {
  interface Node { name: string; value: string; children: Node[] }
  const byName = new Map<string, Node>();
  const list: { node: Node; parent: string }[] = [];
  for (const row of rows) {
    const name = oneLine(row.node ?? '');
    if (!name) continue;
    const node = { name, value: (row.value ?? '').trim(), children: [] as Node[] };
    byName.set(name, node);
    list.push({ node, parent: oneLine(row.parent ?? '') });
  }
  const roots: Node[] = [];
  for (const item of list) {
    const parent = item.parent ? byName.get(item.parent) : undefined;
    if (parent && parent !== item.node) parent.children.push(item.node);
    else roots.push(item.node);
  }
  if (!roots.length) throw new Error(tr('В таблице нет данных для схемы.'));
  const lines = [...heading(rows)];
  const walk = (node: Node, depth: number) => {
    const value = node.children.length || !node.value ? '' : `: ${node.value}`;
    lines.push(`${'    '.repeat(depth)}${node.name}${value}`);
    node.children.forEach((child) => walk(child, depth + 1));
  };
  roots.forEach((root) => walk(root, 0));
  return lines.join('\n');
}

function waterfallText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  const units = first(rows, 'units');
  if (units) lines.push(`единицы: ${oneLine(units)}`);
  let steps = 0;
  for (const row of rows) {
    const name = oneLine(row.step ?? '');
    if (!name) continue;
    steps++;
    const amount = (row.amount ?? '').trim();
    lines.push(amount ? `${name}: ${amount}` : name);
  }
  if (!steps) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function fanText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  const axes: { label: string; weight: string }[] = [];
  const seen = new Set<string>();
  const products: string[] = [];
  const scores = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const criterion = oneLine(row.criterion ?? '');
    if (!criterion) continue;
    if (row.weight && !seen.has(criterion)) {
      seen.add(criterion);
      axes.push({ label: criterion, weight: oneLine(row.weight) });
    }
    const product = oneLine(row.product ?? '');
    if (!product || !row.score) continue;
    if (!scores.has(product)) {
      scores.set(product, new Map());
      products.push(product);
    }
    scores.get(product)!.set(criterion, oneLine(row.score));
    if (!seen.has(criterion)) {
      seen.add(criterion);
      axes.push({ label: criterion, weight: '50' });
    }
  }
  if (!axes.length || !products.length) throw new Error(tr('В таблице нет данных для схемы.'));
  lines.push(`вес: ${axes.map((axis) => `${axis.label} ${axis.weight}`).join(', ')}`);
  for (const product of products) {
    lines.push(`${product}: ${axes.map((axis) => scores.get(product)!.get(axis.label) ?? '0').join(', ')}`);
  }
  return lines.join('\n');
}

function ridgelineText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  const axis = first(rows, 'axis');
  if (axis) lines.push(`ось: ${oneLine(axis)}`);
  const groups: string[] = [];
  const values = new Map<string, string[]>();
  for (const row of rows) {
    const name = oneLine(row.group ?? '');
    if (!name || !row.value) continue;
    if (!values.has(name)) {
      values.set(name, []);
      groups.push(name);
    }
    values.get(name)!.push(oneLine(row.value));
  }
  if (!groups.length) throw new Error(tr('В таблице нет данных для схемы.'));
  for (const name of groups) lines.push(`${name}: ${values.get(name)!.join(', ')}`);
  return lines.join('\n');
}

function reversibilityText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  let items = 0;
  for (const row of rows) {
    if (row.decision) {
      items++;
      const status = row.status ? `, ${oneLine(row.status)}` : '';
      lines.push(`${oneLine(row.decision)}: ${oneLine(row.pain)}, ${oneLine(row.rollback)}${status}`);
    }
    if (row.from && row.to) {
      items++;
      lines.push(`${oneLine(row.from)} -> ${oneLine(row.to)}: ${oneLine(row.factor || '1')}`);
    }
  }
  if (!items) throw new Error(tr('В таблице нет данных для схемы.'));
  return lines.join('\n');
}

function perspectiveText(rows: readonly Row[]): string {
  const lines = [...heading(rows)];
  let role = '';
  const groups = new Map<string, string[]>();
  let nodes = 0;
  for (const row of rows) {
    const name = oneLine(row.node ?? '');
    if (!name) continue;
    nodes++;
    if (row.role && row.role !== role) {
      role = row.role;
      lines.push('', `[${oneLine(role)}]`);
    }
    const level = Math.max(0, Math.min(20, Number(row.level) || 0));
    lines.push(`${'    '.repeat(level)}${name}`);
    const same = oneLine(row.same ?? '');
    if (same) {
      const list = groups.get(same) ?? [];
      list.push(name);
      groups.set(same, list);
    }
  }
  if (!nodes) throw new Error(tr('В таблице нет данных для схемы.'));
  for (const names of groups.values()) if (names.length >= 2) lines.push(`= ${names.join(' | ')}`);
  return lines.join('\n').replace(/^\n/, '');
}

const TREE_COLUMNS: Column[] = [
  { key: 'id', ru: 'ID', en: 'ID' },
  { key: 'name', ru: 'Название', en: 'Name' },
  { key: 'parent', ru: 'Родитель', en: 'Parent', alias: ['Основной родитель', 'Primary parent'] },
  { key: 'note', ru: 'Примечание', en: 'Note' },
  { key: 'extra', ru: 'Доп. связь', en: 'Extra link' },
];

const templates: Template[] = [
  {
    id: 'tree',
    layouts: ['radial', 'classic', 'horizontal'],
    signature: ['id', 'name', 'parent'],
    columns: TREE_COLUMNS,
    sample: rowsOf(['id', 'name', 'parent', 'note', 'extra'], [
      ['project', 'Проект', '', '', ''],
      ['design', 'Дизайн', 'project', '', ''],
      ['release', 'Релиз', 'design', 'общий шаг', ''],
      ['dev', 'Разработка', 'project', '', 'release'],
    ]),
    toText: treeText,
  },
  {
    id: 'gantt',
    layouts: ['gantt'],
    signature: ['task', 'duration', 'section'],
    sticky: ['section'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'start', ru: 'Старт', en: 'Project start' },
      { key: 'calendar', ru: 'Календарь', en: 'Calendar' },
      { key: 'scale', ru: 'Шаг', en: 'Scale' },
      { key: 'section', ru: 'Раздел', en: 'Section' },
      { key: 'kind', ru: 'Тип', en: 'Type' },
      { key: 'task', ru: 'Задача', en: 'Task' },
      { key: 'who', ru: 'Ответственный', en: 'Assignee' },
      { key: 'duration', ru: 'Длится', en: 'Duration' },
      { key: 'progress', ru: 'Прогресс', en: 'Progress' },
      { key: 'after', ru: 'После', en: 'After' },
      { key: 'link', ru: 'Связь', en: 'Dependency' },
      { key: 'lag', ru: 'Задержка', en: 'Lag' },
      { key: 'startAt', ru: 'Начало', en: 'Start date' },
      { key: 'note', ru: 'Примечание', en: 'Note' },
    ],
    sample: rowsOf(
      ['title', 'start', 'calendar', 'scale', 'section', 'kind', 'task', 'who', 'duration', 'progress', 'after', 'link', 'lag', 'startAt', 'note'],
      [
        ['Релиз мобильного приложения v1.0', '2026-07-01', 'будни', 'неделя', 'Discovery', 'задача', 'Интервью пользователей', 'Анна', '5д', '100', '', '', '', '', '8 глубинных интервью'],
        ['', '', '', '', '', 'задача', 'CJM и гипотезы', '', '3д', '100', 'Интервью пользователей', '', '1', '', ''],
        ['', '', '', '', 'Design', 'задача', 'Wireframes', '', '4д', '75', 'CJM и гипотезы', '', '', '', ''],
        ['', '', '', '', '', 'задача', 'UI kit', 'Петр', '5д', '40', 'Wireframes', 'начало-начало', '1', '', 'Согласовать с брендом'],
        ['', '', '', '', 'Build', 'задача', 'iOS клиент', '', '12д', '20', 'UI kit', '', '', '', ''],
        ['', '', '', '', '', 'задача', 'Backend API', '', '10д', '35', 'UI kit', '', '', '', ''],
        ['', '', '', '', '', 'задача', 'Интеграция платежей', '', '6д', '', 'Backend API, iOS клиент', '', '', '', ''],
        ['', '', '', '', 'QA и релиз', 'задача', 'Регресс', '', '5д', '', 'Интеграция платежей', '', '', '', ''],
        ['', '', '', '', '', 'веха', 'Soft launch', '', '', '', 'Регресс', '', '', '', '5% аудитории'],
        ['', '', '', '', '', 'задача', 'Публичный релиз', '', '1д', '', 'Soft launch', '', '', '2026-08-20', ''],
      ],
    ),
    toText: ganttText,
  },
  {
    id: 'flowchart',
    layouts: ['flowchart'],
    signature: ['from', 'to', 'fromShape'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'direction', ru: 'Направление', en: 'Direction' },
      { key: 'from', ru: 'Откуда', en: 'From' },
      { key: 'fromShape', ru: 'Форма', en: 'Shape' },
      { key: 'to', ru: 'Куда', en: 'To' },
      { key: 'toShape', ru: 'Форма куда', en: 'Shape to' },
      { key: 'label', ru: 'Подпись', en: 'Label' },
    ],
    sample: rowsOf(['title', 'direction', 'from', 'fromShape', 'to', 'toShape', 'label'], [
      ['Заявка на доступ', 'вниз', 'Старт', 'старт', 'Заявка от сотрудника', 'ввод', ''],
      ['', '', 'Заявка от сотрудника', 'ввод', 'Есть учётная запись?', 'выбор', ''],
      ['', '', 'Есть учётная запись?', 'выбор', 'Создать учётку в AD', 'подпроцесс', 'нет'],
      ['', '', 'Есть учётная запись?', 'выбор', 'Нужен VPN?', 'выбор', 'да'],
      ['', '', 'Создать учётку в AD', 'подпроцесс', 'Нужен VPN?', 'выбор', ''],
      ['', '', 'Нужен VPN?', 'выбор', 'Выдать VPN-профиль', 'процесс', 'да'],
      ['', '', 'Нужен VPN?', 'выбор', 'Выдать доступы', 'процесс', 'нет'],
      ['', '', 'Выдать VPN-профиль', 'процесс', 'Выдать доступы', 'процесс', ''],
      ['', '', 'Выдать доступы', 'процесс', 'Доступ готов', 'конец', ''],
    ]),
    toText: flowchartText,
  },
  {
    id: 'bpmn',
    layouts: ['bpmn'],
    signature: ['kind', 'pool', 'lane'],
    sticky: ['pool', 'lane'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'pool', ru: 'Пул', en: 'Pool' },
      { key: 'lane', ru: 'Дорожка', en: 'Lane' },
      { key: 'kind', ru: 'Вид', en: 'Kind' },
      { key: 'name', ru: 'Имя', en: 'Element' },
      { key: 'type', ru: 'Тип', en: 'Type' },
      { key: 'subtype', ru: 'Доп. тип', en: 'Subtype' },
      { key: 'on', ru: 'На', en: 'Attached to' },
      { key: 'inside', ru: 'Внутри', en: 'Inside' },
      { key: 'from', ru: 'Откуда', en: 'From' },
      { key: 'to', ru: 'Куда', en: 'To' },
      { key: 'label', ru: 'Подпись', en: 'Label' },
      { key: 'arrow', ru: 'Стрелка', en: 'Arrow' },
    ],
    sample: rowsOf(
      ['title', 'pool', 'lane', 'kind', 'name', 'type', 'subtype', 'on', 'inside', 'from', 'to', 'label', 'arrow'],
      [
        ['Оформление заказа', 'Клиент', 'Клиент', 'событие', 'Заказ создан', 'начало', '', '', '', '', '', '', ''],
        ['', '', '', 'задача', 'Выбор товаров', 'пользовательская', '', '', '', '', '', '', ''],
        ['', '', '', 'шлюз', 'Проверка наличия', 'исключающий', '', '', '', '', '', '', ''],
        ['', '', '', 'событие', 'Нет в наличии', 'завершение', '', '', '', '', '', '', ''],
        ['', 'Компания', 'Магазин', 'задача', 'Обработка платежа', 'сервисная', '', '', '', '', '', '', ''],
        ['', '', '', 'подпроцесс', 'Упаковка', '', '', '', '', '', '', '', ''],
        ['', '', '', 'задача', 'Сверка остатков', '', '', '', 'Упаковка', '', '', '', ''],
        ['', '', '', 'задача', 'Сборка коробки', '', '', '', 'Упаковка', '', '', '', ''],
        ['', '', '', 'данные', 'Накладная', '', '', '', '', '', '', '', ''],
        ['', '', '', 'хранилище', 'CRM', '', '', '', '', '', '', '', ''],
        ['', '', 'Доставка', 'задача', 'Отправка', 'отправка сообщения', '', '', '', '', '', '', ''],
        ['', '', '', 'событие', 'Заказ доставлен', 'завершение', 'сигнал', '', '', '', '', '', ''],
        ['', '', '', 'связь', '', '', '', '', '', 'Заказ создан', 'Выбор товаров', '', ''],
        ['', '', '', 'связь', '', '', '', '', '', 'Выбор товаров', 'Проверка наличия', '', ''],
        ['', '', '', 'связь', '', '', '', '', '', 'Проверка наличия', 'Обработка платежа', 'есть', ''],
        ['', '', '', 'связь', '', '', '', '', '', 'Проверка наличия', 'Нет в наличии', 'нет', 'пунктир'],
        ['', '', '', 'связь', '', '', '', '', '', 'Обработка платежа', 'Упаковка', '', ''],
        ['', '', '', 'связь', '', '', '', '', '', 'Упаковка', 'Отправка', '', 'параллель'],
        ['', '', '', 'связь', '', '', '', '', '', 'Упаковка', 'Накладная', '', 'данные'],
        ['', '', '', 'связь', '', '', '', '', '', 'Накладная', 'CRM', '', 'данные'],
        ['', '', '', 'связь', '', '', '', '', '', 'Отправка', 'Заказ доставлен', '', 'сообщение'],
      ],
    ),
    toText: bpmnText,
  },
  {
    id: 'sequence',
    layouts: ['sequence'],
    signature: ['actor', 'block', 'message'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'actor', ru: 'Участник', en: 'Participant' },
      { key: 'alias', ru: 'Как', en: 'Alias' },
      { key: 'block', ru: 'Блок', en: 'Block' },
      { key: 'from', ru: 'От', en: 'From' },
      { key: 'to', ru: 'К', en: 'To' },
      { key: 'message', ru: 'Сообщение', en: 'Message' },
      { key: 'line', ru: 'Линия', en: 'Line' },
    ],
    sample: rowsOf(['title', 'actor', 'alias', 'block', 'from', 'to', 'message', 'line'], [
      ['Оплата заказа', 'Клиент', 'К', 'участник', '', '', '', ''],
      ['', 'Витрина', 'В', 'участник', '', '', '', ''],
      ['', 'Платежи', '', 'участник', '', '', '', ''],
      ['', 'Склад', '', 'участник', '', '', '', ''],
      ['', '', '', 'автонумерация', '', '', '', ''],
      ['', '', '', 'комментарий', '', '', 'Корзина', ''],
      ['', '', '', '', 'Клиент', 'Витрина', 'Открыть корзину', ''],
      ['', '', '', '', 'Витрина', 'Клиент', 'Состав и сумма', 'ответ'],
      ['', '', '', 'конец комментария', '', '', '', ''],
      ['', '', '', 'если', '', '', 'Промокод', ''],
      ['', '', '', '', 'Клиент', 'Витрина', 'Применить промокод', ''],
      ['', '', '', '', 'Витрина', 'Клиент', 'Скидка применена', 'ответ'],
      ['', '', '', 'конец', '', '', '', ''],
      ['', '', '', 'выбор', '', '', 'Хватает средств?', ''],
      ['', '', '', '', 'Клиент', 'Платежи', 'Оплатить', ''],
      ['', '', '', '', 'Платежи', 'Клиент', 'Успех', 'ответ'],
      ['', '', '', 'активировать', '', '', 'Склад', ''],
      ['', '', '', 'или', '', '', '', ''],
      ['', '', '', '', 'Платежи', 'Клиент', 'Отклонено', 'ответ'],
      ['', '', '', 'конец', '', '', '', ''],
      ['', '', '', 'создать', '', '', 'Курьер', ''],
      ['', '', '', '', 'Витрина', 'Курьер', 'Назначить доставку', ''],
      ['', '', '', 'завершить', '', '', 'Платежи', ''],
    ]),
    toText: sequenceText,
  },
  {
    id: 'journey',
    layouts: ['journey'],
    signature: ['stage', 'touch', 'emotion'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'stage', ru: 'Этап', en: 'Stage' },
      { key: 'touch', ru: 'Касание', en: 'Touch' },
      { key: 'thought', ru: 'Мысль', en: 'Thought' },
      { key: 'emotion', ru: 'Эмоция', en: 'Emotion' },
      { key: 'pain', ru: 'Боль', en: 'Pain' },
    ],
    sample: rowsOf(['title', 'stage', 'touch', 'thought', 'emotion', 'pain'], [
      ['Онбординг', 'Узнал', 'Рекомендация коллеги', 'Макеты и схемы в одном месте', '3', 'Непонятно, хватит ли для команды'],
      ['', 'Попробовал', 'Регистрация и демо-схема', 'Быстро собрал первую диаграмму', '4', 'Боюсь потерять данные без аккаунта'],
      ['', 'Купил', 'Тариф и инвайт в команду', 'Заведём пилот на одном проекте', '4', 'Долго ждать подтверждения почты'],
      ['', 'Рекомендует', 'Шаринг ссылки коллеге', 'Пусть тоже перенесут процессы сюда', '5', 'Нет one-pager для руководства'],
    ]),
    toText: journeyText,
  },
  {
    id: 'timeline',
    layouts: ['timeline'],
    signature: ['when', 'event', 'section'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'direction', ru: 'Направление', en: 'Direction' },
      { key: 'alternate', ru: 'Чередовать', en: 'Alternate' },
      { key: 'section', ru: 'Раздел', en: 'Section' },
      { key: 'when', ru: 'Когда', en: 'When' },
      { key: 'event', ru: 'Событие', en: 'Event' },
    ],
    sample: rowsOf(['title', 'direction', 'alternate', 'section', 'when', 'event'], [
      ['Roadmap продукта 2026', 'вправо', '', 'Исследование', 'Июль', 'Интервью с клиентами'],
      ['', '', '', '', 'Август', 'Прототип'],
      ['', '', '', '', 'Август', 'Юзабилити-тесты'],
      ['', '', '', 'Запуск', 'Сентябрь', 'Закрытая бета'],
      ['', '', '', '', 'Октябрь', 'Релиз в прод'],
      ['История запусков', 'вниз', 'да', '2025', 'Янв', 'Идея'],
      ['', '', '', '', 'Мар', 'MVP'],
      ['', '', '', '2026', 'Янв', 'Релиз'],
    ]),
    toText: timelineText,
  },
  {
    id: 'rollout',
    layouts: ['rollout', 'lanes', 'ribbon'],
    signature: ['phase', 'task', 'roles'],
    sticky: ['phase'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'phase', ru: 'Фаза', en: 'Phase' },
      { key: 'task', ru: 'Задача', en: 'Task' },
      { key: 'roles', ru: 'Роли', en: 'Roles' },
    ],
    sample: rowsOf(['title', 'phase', 'task', 'roles'], [
      ['Запуск SaaS-фичи', 'Discovery', 'Проблема и ЦА', 'Продукт'],
      ['', '', 'Гипотезы ценности', 'Продукт'],
      ['', 'Build', 'Спека и макеты', 'Продукт + Дизайн'],
      ['', '', 'Разработка MVP', 'Инженерия'],
      ['', 'Launch', 'Анонс и лендинг', 'Маркетинг + Продукт'],
      ['', '', 'Канареечный выкат', 'Инженерия + DevOps'],
    ]),
    toText: rolloutText,
  },
  {
    id: 'secret',
    layouts: ['secret'],
    signature: ['column', 'task'],
    sticky: ['column'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'column', ru: 'Колонка', en: 'Column' },
      { key: 'limit', ru: 'Лимит', en: 'Limit' },
      { key: 'task', ru: 'Задача', en: 'Task' },
      { key: 'who', ru: 'Ответственный', en: 'Assignee' },
      { key: 'tag', ru: 'Тег', en: 'Tag' },
      { key: 'color', ru: 'Цвет', en: 'Color' },
      { key: 'due', ru: 'Срок', en: 'Due' },
      { key: 'priority', ru: 'Важность', en: 'Priority' },
      { key: 'description', ru: 'Описание', en: 'Description' },
    ],
    sample: rowsOf(['title', 'column', 'limit', 'task', 'who', 'tag', 'color', 'due', 'priority', 'description'], [
      ['Доска релиза v1', 'Бэклог', '', 'Исследовать конкурентов', 'Мария', 'research', 'синий', '2026-07-20', '', 'Сравнить 3 приложения'],
      ['', '', '', 'Собрать метрики', 'Олег', 'data', 'фиолетовый', '', '', ''],
      ['', 'В работе', '3', 'Экран онбординга', 'Аня', 'ui', 'зелёный', '2026-07-18', 'срочно', '3 шага и skip'],
      ['', '', '', 'API корзины', 'Кирилл', 'backend', 'синий', '', 'важно', ''],
      ['', 'Готово', '', 'Логин через SSO', 'Кирилл', 'backend', 'синий', '', '', ''],
    ]),
    toText: kanbanText,
  },
  {
    id: 'sankey',
    layouts: ['sankey'],
    signature: ['from', 'to', 'value', 'columns'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'columns', ru: 'Колонки', en: 'Columns' },
      { key: 'from', ru: 'Откуда', en: 'From' },
      { key: 'to', ru: 'Куда', en: 'To' },
      { key: 'value', ru: 'Объём', en: 'Amount' },
    ],
    sample: rowsOf(['title', 'columns', 'from', 'to', 'value'], [
      ['Годовой бюджет', 'Источники, Фонды, Итог', 'Выручка', 'Операционный фонд', '420'],
      ['', '', 'Инвестиции', 'Фонд роста', '180'],
      ['', '', 'Операционный фонд', 'Продукт', '160'],
      ['', '', 'Операционный фонд', 'Маркетинг', '90'],
      ['', '', 'Операционный фонд', 'Резерв', '170'],
      ['', '', 'Фонд роста', 'Продукт', '180'],
      ['', '', 'Продукт', 'Ценность для клиента', '340'],
      ['', '', 'Маркетинг', 'Прирост выручки', '90'],
      ['', '', 'Резерв', 'Устойчивость', '170'],
    ]),
    toText: (rows) => flowText(rows, true),
  },
  {
    id: 'wave',
    layouts: ['wave'],
    signature: ['from', 'to', 'value'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'from', ru: 'Откуда', en: 'From' },
      { key: 'to', ru: 'Куда', en: 'To' },
      { key: 'value', ru: 'Объём', en: 'Amount' },
    ],
    sample: rowsOf(['title', 'from', 'to', 'value'], [
      ['Поток сырья до продаж', 'Сырьё', 'Обработка', '80'],
      ['', 'Сырьё', 'Переработка', '20'],
      ['', 'Обработка', 'Продажи', '60'],
      ['', 'Обработка', 'Отходы', '20'],
      ['', 'Переработка', 'Утилизация', '15'],
      ['', 'Переработка', 'Переиспользование', '5'],
      ['', 'Продажи', 'B2C', '40'],
      ['', 'Продажи', 'B2B', '20'],
    ]),
    toText: (rows) => flowText(rows, false),
  },
  {
    id: 'pulsewave',
    layouts: ['pulsewave'],
    signature: ['date', 'metric', 'value'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'date', ru: 'Дата', en: 'Date' },
      { key: 'metric', ru: 'Показатель', en: 'Metric' },
      { key: 'value', ru: 'Значение', en: 'Value' },
    ],
    sample: rowsOf(['title', 'date', 'metric', 'value'], [
      ['Динамика SaaS', 'Янв', 'Выручка, млн', '8.2'],
      ['', 'Фев', 'Выручка, млн', '14.5'],
      ['', 'Мар', 'Выручка, млн', '11'],
      ['', 'Апр', 'Выручка, млн', '12.4'],
      ['', 'Янв', 'Новые клиенты', '58'],
      ['', 'Фев', 'Новые клиенты', '44'],
      ['', 'Мар', 'Новые клиенты', '30'],
      ['', 'Апр', 'Новые клиенты', '48'],
      ['', 'Янв', 'NPS', '48'],
      ['', 'Фев', 'NPS', '55'],
      ['', 'Мар', 'NPS', '72'],
      ['', 'Апр', 'NPS', '60'],
    ]),
    toText: (rows) => seriesText(rows, 'date', 'metric', 'value', 'даты'),
  },
  {
    id: 'treemap',
    layouts: ['treemap'],
    signature: ['parent', 'node', 'value'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'parent', ru: 'Родитель', en: 'Parent' },
      { key: 'node', ru: 'Узел', en: 'Node' },
      { key: 'value', ru: 'Значение', en: 'Value' },
    ],
    sample: rowsOf(['title', 'parent', 'node', 'value'], [
      ['Портфель продуктов', '', 'Портфель', ''],
      ['', 'Портфель', 'CRM', ''],
      ['', 'CRM', 'Лицензии', '42'],
      ['', 'CRM', 'Внедрение', '28'],
      ['', 'CRM', 'Поддержка', '18'],
      ['', 'Портфель', 'Аналитика', ''],
      ['', 'Аналитика', 'Дашборды', '36'],
      ['', 'Аналитика', 'Отчёты', '22'],
    ]),
    toText: treemapText,
  },
  {
    id: 'heatmap',
    layouts: ['heatmap'],
    signature: ['column', 'row', 'value'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'column', ru: 'Столбец', en: 'Column' },
      { key: 'row', ru: 'Строка', en: 'Row' },
      { key: 'value', ru: 'Значение', en: 'Value' },
    ],
    sample: rowsOf(['title', 'column', 'row', 'value'], [
      ['Нагрузка по доменам', 'Пн', 'Backend', '12'],
      ['', 'Вт', 'Backend', '18'],
      ['', 'Ср', 'Backend', '25'],
      ['', 'Чт', 'Backend', '22'],
      ['', 'Пн', 'Frontend', '8'],
      ['', 'Вт', 'Frontend', '14'],
      ['', 'Ср', 'Frontend', '20'],
      ['', 'Чт', 'Frontend', '19'],
      ['', 'Пн', 'Support', '15'],
      ['', 'Вт', 'Support', '17'],
      ['', 'Ср', 'Support', '19'],
      ['', 'Чт', 'Support', '18'],
    ]),
    toText: (rows) => seriesText(rows, 'column', 'row', 'value', 'ось X'),
  },
  {
    id: 'waterfall',
    layouts: ['waterfall'],
    signature: ['step', 'amount'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'units', ru: 'Единицы', en: 'Units' },
      { key: 'step', ru: 'Шаг', en: 'Step' },
      { key: 'amount', ru: 'Сумма', en: 'Amount' },
    ],
    sample: rowsOf(['title', 'units', 'step', 'amount'], [
      ['Операционная прибыль Q3', 'млн ₽', 'Старт', '42'],
      ['', '', 'Выручка от продаж', '+185'],
      ['', '', 'Скидки и бонусы', '-22'],
      ['', '', 'Возвраты', '-8'],
      ['', '', 'Подытог', ''],
      ['', '', 'Себестоимость', '-78'],
      ['', '', 'Маркетинг', '-19'],
      ['', '', 'Итог', ''],
    ]),
    toText: waterfallText,
  },
  {
    id: 'fan',
    layouts: ['fan'],
    signature: ['criterion', 'weight', 'product', 'score'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'criterion', ru: 'Критерий', en: 'Criterion' },
      { key: 'weight', ru: 'Вес', en: 'Weight' },
      { key: 'product', ru: 'Продукт', en: 'Product' },
      { key: 'score', ru: 'Оценка', en: 'Score' },
    ],
    sample: rowsOf(['title', 'criterion', 'weight', 'product', 'score'], [
      ['Сравнение продуктов', 'Скорость', '90', 'Продукт A', '80'],
      ['', 'Качество', '50', 'Продукт A', '60'],
      ['', 'Цена', '80', 'Продукт A', '40'],
      ['', 'Поддержка', '60', 'Продукт A', '50'],
      ['', 'Скорость', '', 'Продукт B', '60'],
      ['', 'Качество', '', 'Продукт B', '90'],
      ['', 'Цена', '', 'Продукт B', '70'],
      ['', 'Поддержка', '', 'Продукт B', '80'],
    ]),
    toText: fanText,
  },
  {
    id: 'ridgeline',
    layouts: ['ridgeline'],
    signature: ['group', 'axis', 'value'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'axis', ru: 'Ось', en: 'Axis' },
      { key: 'group', ru: 'Группа', en: 'Group' },
      { key: 'value', ru: 'Значение', en: 'Value' },
    ],
    sample: rowsOf(['title', 'axis', 'group', 'value'], [
      ['Оценки NPS', 'Оценка (1–10)', 'Продукт A', '5.2'],
      ['', '', 'Продукт A', '6.4'],
      ['', '', 'Продукт A', '7.1'],
      ['', '', 'Продукт A', '8.0'],
      ['', '', 'Продукт B', '7.2'],
      ['', '', 'Продукт B', '7.8'],
      ['', '', 'Продукт B', '8.4'],
      ['', '', 'Продукт B', '9.0'],
    ]),
    toText: ridgelineText,
  },
  {
    id: 'reversibility',
    layouts: ['reversibility'],
    signature: ['decision', 'pain', 'rollback'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'decision', ru: 'Решение', en: 'Decision' },
      { key: 'pain', ru: 'Боль', en: 'Pain' },
      { key: 'rollback', ru: 'Откат', en: 'Rollback' },
      { key: 'status', ru: 'Статус', en: 'Status' },
      { key: 'from', ru: 'Откуда', en: 'From' },
      { key: 'to', ru: 'Куда', en: 'To' },
      { key: 'factor', ru: 'Сила', en: 'Factor' },
    ],
    sample: rowsOf(['title', 'decision', 'pain', 'rollback', 'status', 'from', 'to', 'factor'], [
      ['Запуск маркетплейса', 'Пилот с 3 продавцами', '30', '25', 'факт', '', '', ''],
      ['', 'Публичный релиз витрины', '72', '28', 'факт', '', '', ''],
      ['', 'Публичный API для партнёров', '48', '82', 'факт', '', '', ''],
      ['', 'Миграция каталога в новую БД', '85', '90', 'факт', '', '', ''],
      ['', '', '', '', '', 'Пилот с 3 продавцами', 'Публичный API для партнёров', '2'],
      ['', '', '', '', '', 'Публичный API для партнёров', 'Миграция каталога в новую БД', '3'],
    ]),
    toText: reversibilityText,
  },
  {
    id: 'perspective',
    layouts: ['perspective'],
    signature: ['role', 'level', 'node'],
    sticky: ['role'],
    columns: [
      { key: 'title', ru: 'Название', en: 'Title' },
      { key: 'role', ru: 'Роль', en: 'Role' },
      { key: 'level', ru: 'Уровень', en: 'Level' },
      { key: 'node', ru: 'Узел', en: 'Node' },
      { key: 'same', ru: 'Связка', en: 'Same thing' },
    ],
    sample: rowsOf(['title', 'role', 'level', 'node', 'same'], [
      ['Заказ и возврат', 'Покупатель', '0', 'Каталог', ''],
      ['', '', '1', 'Корзина', ''],
      ['', '', '2', 'Оплата', 'оплата'],
      ['', '', '1', 'Доставка', 'доставка'],
      ['', 'Продавец', '0', 'Заказы', ''],
      ['', '', '1', 'Сборка', ''],
      ['', '', '1', 'Отгрузка', 'доставка'],
      ['', 'Разработка', '0', 'Платёжный шлюз', 'оплата'],
      ['', '', '0', 'Курьерский API', 'доставка'],
    ]),
    toText: perspectiveText,
  },
];

function columnNames(column: Column): string[] {
  return [column.ru, column.en, ...(column.alias ?? [])].map((name) => name.trim().toLowerCase());
}

function headerIndex(header: readonly string[], column: Column): number {
  const names = new Set(columnNames(column));
  return header.findIndex((cell) => names.has(cell.trim().toLowerCase()));
}

function templateFor(layout: string): Template {
  return templates.find((template) => template.layouts.includes(layout)) ?? templates[0]!;
}

/** The sample file for the diagram that is open: one sheet, a header and the rows. */
export async function sampleWorkbook(layout: string): Promise<Blob> {
  const template = templateFor(layout);
  const header = template.columns.map((column) => (lang === 'en' ? column.en : column.ru));
  const body = template.sample.map((row) => template.columns.map((column) => row[column.key] ?? ''));
  return workbookBlob([{ name: lang === 'en' ? 'Table' : 'Таблица', rows: [header, ...body] }]);
}

/** Which diagram a flat sheet belongs to, and the text to open. */
export function diagramFromTable(table: readonly string[][], hint: string): { text: string; layout: string } {
  const [header = [], ...data] = table;
  if (!header.length) throw new Error(tr('В таблице нет строк с данными.'));
  const scored = templates.map((template) => ({
    template,
    present: template.columns.filter((column) => headerIndex(header, column) >= 0).map((column) => column.key),
  })).filter(({ template, present }) => template.signature.every((key) => present.includes(key)));
  if (!scored.length) throw new Error(tr('Таблица не похожа на образец этой схемы. Скачайте образец и не меняйте строку заголовков.'));
  scored.sort((a, b) => b.template.signature.length - a.template.signature.length);
  const best = scored.filter((item) => item.template.signature.length === scored[0]!.template.signature.length);
  const hinted = best.find((item) => item.template.layouts.includes(hint));
  const template = (hinted ?? best[0]!).template;
  const index = new Map(template.columns.map((column) => [column.key, headerIndex(header, column)]));
  const rows = data.map((raw) => {
    const row: Row = {};
    for (const column of template.columns) {
      const at = index.get(column.key) ?? -1;
      row[column.key] = at >= 0 ? (raw[at] ?? '').trim() : '';
    }
    return row;
  }).filter((row) => template.columns.some((column) => row[column.key]));
  if (!rows.length) throw new Error(tr('В таблице нет строк с данными.'));
  const carried: Row = {};
  for (const row of rows) {
    for (const key of template.sticky ?? []) {
      if (row[key]) carried[key] = row[key];
      else if (carried[key]) row[key] = carried[key];
    }
  }
  const text = template.toText(rows);
  if (!text.trim()) throw new Error(tr('В таблице нет данных для схемы.'));
  return { text, layout: template.layouts.includes(hint) ? hint : template.layouts[0]! };
}
