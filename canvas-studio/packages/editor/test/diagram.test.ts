import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { serialize, snapshotKind } from '#core';
import { unzip } from '../src/fig/archive.ts';
import { setLangForTests } from '#core';
import { diagramKindGroups } from '../src/diagram/kinds.ts';
import { diagramWorkbook, diagramWorkbookExample } from '../src/diagram/workbook.ts';
import { importDiagramTable, importDiagramWorkbook } from '../src/diagram/workbook-import.ts';
import { sampleWorkbook } from '../src/diagram/workbook-samples.ts';
import type { DiagramMapNode } from '../src/diagram/engine.ts';
import { createDiagramDocument, diagramFamily, diagramSpec, diagramText, isDiagram, moveBranch, paletteFrom, remapMapOffsets, renameMapId, sameDiagramText, withDiagramText } from '../src/diagram/model.ts';
import { edgeStaysLit, highlightedLines, type TreeEdge } from '../src/diagram/relations.ts';

test('a diagram file (FEAT-090): its kind in the root, known by the file list; one file — one text', () => {
  const doc = createDiagramDocument('Схема');
  assert.equal(isDiagram(doc), true);
  assert.equal(snapshotKind(serialize(doc)), 'diagram');
  const spec = diagramSpec(doc);
  assert.equal(spec.layout, 'radial');
  // Nothing written yet: the kind is chosen first, its example is only shown.
  assert.equal(spec.fresh, true);
  assert.equal(diagramText(spec), null);
  // A new file of a given kind (another kind opened in a new file): no choosing.
  const gantt = diagramSpec(createDiagramDocument('Схема', 'gantt'));
  assert.equal(gantt.layout, 'gantt');
  assert.equal(gantt.fresh, undefined);
  assert.equal(sameDiagramText('classic', 'horizontal'), true);
  assert.equal(sameDiagramText('lanes', 'ribbon'), true);
  assert.equal(sameDiagramText('flowchart', 'radial'), false);
  doc.transact((tx) => tx.set(doc.rootId, 'diagram', withDiagramText(spec, 'Корень\n    Ветка')));
  assert.equal(diagramText({ ...diagramSpec(doc), layout: 'classic' }), 'Корень\n    Ветка');
  // A file of before: texts per family are read, and dropped once the text is written.
  const old = { ...spec, layout: 'flowchart', texts: { tree: 'Карта', flowchart: '[А] -> [Б]' } };
  assert.equal(diagramText(old), '[А] -> [Б]');
  assert.deepEqual(withDiagramText(old, '[А] -> [В]').texts, undefined);
  assert.equal(diagramFamily('flowchart'), 'flowchart');
});

test('tree links keep a shared child in one branch and report invalid references and cycles', async () => {
  const script = await readFile(new URL('../../diagrams/vendor/04-mindmap-parser.js', import.meta.url), 'utf8');
  const source = [
    'Проект',
    '    Дизайн [@id design]',
    '        Релиз [@id release]',
    '    Разработка [@id dev]',
    '@link dev -> release',
    '@link release -> dev',
    '@link design -> release',
    '@link dev -> missing',
  ].join('\n');
  const parse = new Function('source', 'diag', `${script}
    const root = parseTree(source);
    return {
      primary: root.children[0].children[0].parent.referenceId,
      shared: root.extraLinks[0].to === root.children[0].children[0],
      additional: root.extraLinks.map(({ from, to }) => [from.referenceId, to.referenceId]),
      diagnostics: root.diagnostics.map(({ code }) => code),
    };
  `);
  const russian = source.replaceAll('@id', '@ид').replaceAll('@link', '@связь');
  const mixed = russian.replace('[@ид dev]', '[@id dev]').replace('@связь dev -> release', '@link dev -> release');
  for (const text of [source, russian, mixed]) {
    assert.deepEqual(parse(text, (_severity: string, _message: string, options: object) => options), {
      primary: 'design', shared: true, additional: [['dev', 'release']],
      diagnostics: ['tree_cyclic_link', 'tree_duplicate_link', 'tree_missing_id'],
    });
  }
});

test('renaming a tree ID updates both link spellings and leaves other text alone', () => {
  const root = { text: 'Root', sourceLine: 1, children: [
    { text: 'Релиз', sourceLine: 2, referenceId: 'релиз', children: [] },
    { text: 'Other', sourceLine: 3, referenceId: 'dev', children: [] },
  ] };
  const before = 'Root\n    Релиз [@ид релиз]\n    Other [@id dev]\n@link dev -> релиз\n@связь релиз -> another\n# @link dev -> релиз';
  assert.equal(renameMapId(before, root, 2, 'dev'), null);
  assert.equal(renameMapId(before, root, 2, 'bad id'), null);
  assert.equal(renameMapId(before, root, 2, 'выпуск'),
    'Root\n    Релиз [@ид выпуск]\n    Other [@id dev]\n@link dev -> выпуск\n@связь выпуск -> another\n# @link dev -> релиз');
});

test('a map node dropped on another becomes its branch: its nested lines move along, indents follow (FEAT-092)', () => {
  const text = ['Корень', '    Цели', '        Цель 1', '            Подцель', '    Команда', '        Аня'].join('\n');
  // «Цель 1» (with «Подцель») under «Команда».
  assert.equal(moveBranch(text, 3, 5), ['Корень', '    Цели', '    Команда', '        Аня', '        Цель 1', '            Подцель'].join('\n'));
  // «Команда» under «Цели»: one level deeper, after «Цель 1».
  assert.equal(moveBranch(text, 5, 2), ['Корень', '    Цели', '        Цель 1', '            Подцель', '        Команда', '            Аня'].join('\n'));
  // Not into itself.
  assert.equal(moveBranch(text, 2, 4), null);
});

test('manual map offsets follow their branches after insertion, rename and deletion', () => {
  const branch = (text: string) => ({ text, children: [] });
  const map = (...labels: string[]) => ({ text: 'План', children: labels.map(branch) });
  const trees = {
    original: map('Анализ', 'Реализация'),
    inserted: map('Анализ', 'Подготовка', 'Реализация'),
    renamed: map('Анализ', 'Подготовка', 'Выполнение'),
    deleted: map('Анализ', 'Подготовка'),
  };
  const parse = (text: string) => trees[text as keyof typeof trees];
  const offset = { dx: 60, dy: 30 };
  const spec = diagramSpec(createDiagramDocument('Карта', 'classic'));
  spec.offsets = { classic: { nodes: { '0.1': offset } }, radial: { nodes: { '0.1': offset } } };

  const inserted = remapMapOffsets(spec, parse, 'original', 'inserted');
  assert.deepEqual(inserted.offsets, { classic: { nodes: { '0.2': offset } }, radial: { nodes: { '0.2': offset } } });
  const renamed = remapMapOffsets(inserted, parse, 'inserted', 'renamed');
  assert.deepEqual(renamed.offsets, inserted.offsets);
  const deleted = remapMapOffsets(renamed, parse, 'renamed', 'deleted');
  assert.deepEqual(deleted.offsets, { classic: { nodes: {} }, radial: { nodes: {} } });
});

/** Enough of a document for the Excel import, which reads tags and attributes. Node has no DOMParser. */
class XmlElement {
  tag = '';
  attrs: Record<string, string> = {};
  children: XmlElement[] = [];
  text = '';
  doctype: null = null;
  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }
  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }
  getAttributeNS(_ns: string, local: string): string | null {
    if (local in this.attrs) return this.attrs[local]!;
    return Object.entries(this.attrs).find(([key]) => key.endsWith(':' + local))?.[1] ?? null;
  }
  getElementsByTagNameNS(_ns: string, tag: string): XmlElement[] {
    const out: XmlElement[] = [];
    const walk = (el: XmlElement) => {
      for (const child of el.children) {
        if (child.tag === tag) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

const decodeXml = (text: string) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

class XmlParser {
  parseFromString(text: string): XmlElement {
    const root = new XmlElement();
    const stack = [root];
    const re = /<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s>/]+)([^>]*?)(\/)?>|([^<]+)/g;
    for (const match of text.matchAll(re)) {
      if (match[1]) stack.pop();
      else if (match[2]) {
        const el = new XmlElement();
        const raw = match[2];
        el.tag = raw.slice(raw.lastIndexOf(':') + 1);
        for (const attr of match[3]!.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) el.attrs[attr[1]!] = decodeXml(attr[2]!);
        stack.at(-1)!.children.push(el);
        if (!match[4]) stack.push(el);
      } else if (match[5]) stack.at(-1)!.text += decodeXml(match[5]);
    }
    return root;
  }
}

function sheetCells(xml: string): Map<string, string> {
  const cells = new Map<string, string>();
  for (const match of xml.matchAll(/<c r="([A-Z]+\d+)"(?: t="inlineStr")?>(?:<v>([^<]*)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g)) {
    cells.set(match[1]!, (match[2] ?? match[3] ?? '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'));
  }
  return cells;
}

function columnIndex(address: string): number {
  const letters = address.replace(/\d/g, '');
  return Array.from(letters).reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

test('an Excel export puts each path step in its own column and still imports', async () => {
  const blob = await diagramWorkbook(diagramWorkbookExample());
  const archive = await unzip(new Uint8Array(await blob.arrayBuffer()));
  const book = new TextDecoder().decode(archive.get('xl/workbook.xml'));
  assert.match(book, /name="Узлы"/);
  assert.match(book, /name="Связи"/);
  assert.match(book, /name="Как заполнить"/);
  const nodes = sheetCells(new TextDecoder().decode(archive.get('xl/worksheets/sheet1.xml')));
  const header = [...nodes.entries()].filter(([address]) => address.endsWith('1')).sort((a, b) => columnIndex(a[0]) - columnIndex(b[0])).map(([, value]) => value);
  assert.deepEqual(header.slice(0, 5), ['ID', 'Название', 'Основной родитель', 'Уровень', 'Примечание']);
  assert.deepEqual(header.slice(5), ['Звено 1', 'Звено 2', 'Звено 3']);
  assert.equal([...nodes.values()].some((value) => value.includes('→')), false);
  assert.equal(nodes.get('F4'), 'Проект');
  assert.equal(nodes.get('G4'), 'Дизайн');
  assert.equal(nodes.get('H4'), 'Релиз');
  assert.equal(nodes.get('E4'), 'общий шаг');
  const links = sheetCells(new TextDecoder().decode(archive.get('xl/worksheets/sheet2.xml')));
  assert.equal([...links.values()].filter((value) => value === 'Дополнительная связь').length, 1);
  const guide = new TextDecoder().decode(archive.get('xl/worksheets/sheet3.xml'));
  assert.match(guide, /Лист «Узлы»/);
  assert.match(guide, /для импорта не обязательны/);

  (globalThis as { DOMParser?: unknown }).DOMParser = XmlParser;
  const script = await readFile(new URL('../../diagrams/vendor/04-mindmap-parser.js', import.meta.url), 'utf8');
  const parse = new Function('source', `${script}\nreturn parseTree(source);`) as (source: string) => DiagramMapNode;
  const text = await importDiagramWorkbook(new File([await blob.arrayBuffer()], 'sample.xlsx'), parse);
  assert.match(text, /Проект \[@id project]/);
  assert.match(text, /Релиз \[@id release]/);
  assert.match(text, /\/\/ общий шаг/);
  assert.match(text, /@link dev -> release/);

  let deep: DiagramMapNode = { text: 'N30', children: [] };
  for (let i = 29; i >= 1; i--) deep = { text: `N${i}`, children: [deep] };
  const wide = sheetCells(new TextDecoder().decode((await unzip(new Uint8Array(await (await diagramWorkbook(deep)).arrayBuffer()))).get('xl/worksheets/sheet1.xml')));
  assert.equal(wide.get('AA1'), 'Звено 22');
  assert.equal(wide.get('AI31'), 'N30');
});

test('highlighting a branch keeps the node and its descendants, links keep one step', () => {
  const edges: TreeEdge[] = [
    { from: 1, to: [2], extra: false },
    { from: 2, to: [4], extra: false },
    { from: 1, to: [3], extra: false },
    { from: 3, to: [4], extra: true },
  ];
  const same = (set: Set<number>, lines: number[]) => assert.deepEqual([...set].sort(), lines);
  same(highlightedLines(2, edges, true, false), [1, 2, 4]);
  same(highlightedLines(2, edges, false, true), [2, 4]);
  same(highlightedLines(2, edges, true, true), [1, 2, 4]);
  same(highlightedLines(3, edges, true, false), [1, 3, 4]);
  same(highlightedLines(3, edges, false, true), [3]);
  same(highlightedLines(1, edges, false, true), [1, 2, 3, 4]);
  const branch = highlightedLines(2, edges, false, true);
  assert.equal(edgeStaysLit(edges[1]!, 2, branch, false, true), true);
  assert.equal(edgeStaysLit(edges[0]!, 2, branch, false, true), false);
  assert.equal(edgeStaysLit(edges[3]!, 2, branch, false, true), false);
  assert.equal(edgeStaysLit(edges[3]!, 3, highlightedLines(3, edges, true, false), true, false), true);
});

const PARSERS: Record<string, [string, string]> = {
  tree: ['04-mindmap-parser.js', 'parseTree'],
  flowchart: ['39-parser-flowchart.js', 'parseFlowchart'],
  bpmn: ['13-parser-bpmn.js', 'parseBPMN'],
  sequence: ['11-parser-sequence.js', 'parseSequence'],
  journey: ['50-parser-journey.js', 'parseJourney'],
  gantt: ['23-parser-gantt.js', 'parseGantt'],
  timeline: ['42-parser-timeline.js', 'parseTimeline'],
  rollout: ['44-parser-rollout.js', 'parseRollout'],
  secret: ['15-parser-secret.js', 'parseSecret'],
  sankey: ['19-parser-sankey.js', 'parseSankey'],
  wave: ['17-parser-wave.js', 'parseWave'],
  pulsewave: ['21-parser-pulsewave.js', 'parsePulsewave'],
  treemap: ['25-parser-treemap.js', 'parseTreemap'],
  heatmap: ['27-parser-heatmap.js', 'parseHeatmap'],
  waterfall: ['37-parser-waterfall.js', 'parseWaterfall'],
  ridgeline: ['35-parser-ridgeline.js', 'parseRidgeline'],
  fan: ['33-parser-fan.js', 'parseFan'],
  reversibility: ['29-parser-reversibility.js', 'parseReversibility'],
  perspective: ['31-parser-perspective.js', 'parsePerspective'],
};

test('an import sample is one flat sheet for every diagram, and the sheet imports', async () => {
  (globalThis as { DOMParser?: unknown }).DOMParser = XmlParser;
  const utils = await readFile(new URL('../../diagrams/vendor/02-utils.js', import.meta.url), 'utf8');
  const parseWith = async (file: string, fn: string, text: string) => {
    const script = await readFile(new URL(`../../diagrams/vendor/${file}`, import.meta.url), 'utf8');
    const parse = new Function(`${utils}\n${script}\nreturn ${fn};`)() as (source: string) => { diagnostics?: { severity: string; message: string }[] } | null;
    return parse(text);
  };
  const parseMap = new Function(`${await readFile(new URL('../../diagrams/vendor/04-mindmap-parser.js', import.meta.url), 'utf8')}\nreturn parseTree;`)() as (source: string) => DiagramMapNode | null;
  const seen = new Set<string>();
  for (const group of diagramKindGroups()) {
    for (const kind of group.kinds) {
      const blob = await sampleWorkbook(kind.id);
      const archive = await unzip(new Uint8Array(await blob.arrayBuffer()));
      const book = new TextDecoder().decode(archive.get('xl/workbook.xml'));
      assert.equal(book.match(/<sheet /g)?.length, 1, kind.id);
      assert.equal(book.includes('Как заполнить'), false, kind.id);
      const family = PARSERS[kind.id] ? kind.id : (['radial', 'classic', 'horizontal'].includes(kind.id) ? 'tree' : ['lanes', 'ribbon'].includes(kind.id) ? 'rollout' : kind.id);
      if (seen.has(family)) continue;
      seen.add(family);
      const imported = await importDiagramTable(new File([await blob.arrayBuffer()], 'sample.xlsx'), kind.id, parseMap);
      assert.equal(imported.layout, kind.id);
      const spec = PARSERS[family];
      assert.ok(spec, family);
      const parsed = await parseWith(spec[0], spec[1], imported.text);
      const errors = (parsed?.diagnostics ?? []).filter((item) => item.severity !== 'info').map((item) => `${item.severity}: ${item.message}`);
      assert.deepEqual(errors, [], `${kind.id}\n${imported.text}`);
      assert.ok(parsed && !('__empty' in parsed && parsed.__empty), kind.id);
    }
  }

  const gantt = await importDiagramTable(new File([await (await sampleWorkbook('gantt')).arrayBuffer()], 'gantt.xlsx'), 'classic', parseMap);
  assert.equal(gantt.layout, 'gantt');
  assert.match(gantt.text, /веха: Soft launch/);
  assert.match(gantt.text, /длится: 5д/);
  assert.match(gantt.text, /начало-начало, через 1 день/);
  assert.match(gantt.text, /после: Backend API, iOS клиент/);

  setLangForTests('en');
  try {
    const english = await sampleWorkbook('gantt');
    const sheet = new TextDecoder().decode((await unzip(new Uint8Array(await english.arrayBuffer()))).get('xl/worksheets/sheet1.xml'));
    assert.match(sheet, /Task/);
    assert.match(sheet, /Duration/);
    const imported = await importDiagramTable(new File([await english.arrayBuffer()], 'gantt.xlsx'), 'gantt', parseMap);
    assert.match(imported.text, /задача: Интервью пользователей/);
  } finally {
    setLangForTests('ru');
  }

  const legacy = await importDiagramTable(new File([await (await diagramWorkbook(diagramWorkbookExample())).arrayBuffer()], 'export.xlsx'), 'horizontal', parseMap);
  assert.equal(legacy.layout, 'horizontal');
  assert.match(legacy.text, /@link dev -> release/);
});

test('PNG and PDF of a diagram are the same size, and a huge one is split into canvases', async () => {
  const { diagramPdfPage, diagramPdfTiles, diagramPngScale } = await import('../src/diagram/export.ts');
  const page = diagramPdfPage(800, 600);
  assert.equal(page.scale, 2);
  assert.equal(page.width, 1600);
  assert.equal(page.height, 1200);
  assert.equal(diagramPngScale(800, 600), page.scale);
  assert.ok(diagramPdfTiles(800, 600).length >= 1);

  const gantt = diagramPdfPage(4000, 8000);
  assert.equal(gantt.scale, diagramPngScale(4000, 8000));
  assert.equal(gantt.width, Math.round(4000 * gantt.scale));
  assert.equal(gantt.height, Math.round(8000 * gantt.scale));
  assert.ok(Math.max(gantt.width, gantt.height) <= 8000);

  const huge = diagramPdfPage(5000, 12000);
  assert.equal(huge.scale, diagramPngScale(5000, 12000));
  assert.equal(huge.width, Math.round(5000 * huge.scale));
  assert.equal(huge.height, Math.round(12000 * huge.scale));
  assert.ok(huge.scale < 1, 'a year-long chart shrinks the same way in both files');

  const tiles = diagramPdfTiles(4000, 8000);
  assert.ok(tiles.length > 1, 'a tall chart does not fit one canvas');
  let ptW = 0;
  let ptH = 0;
  for (const tile of tiles) {
    assert.equal(tile.pxW, tile.ptW * 3);
    assert.equal(tile.pxH, tile.ptH * 3);
    assert.ok(tile.pxW <= 4096 && tile.pxH <= 4096);
    assert.ok(tile.pxW * tile.pxH <= 16_777_216);
    ptW = Math.max(ptW, tile.ptX + tile.ptW);
    ptH = Math.max(ptH, tile.ptY + tile.ptH);
  }
  assert.equal(ptW, gantt.width);
  assert.equal(ptH, gantt.height);
});

test('a long Gantt name wraps onto several lines, and the column slider pulls a wide chart in', async () => {
  const spacing = await readFile(new URL('../../diagrams/vendor/05-diagram-spacing.js', import.meta.url), 'utf8');
  const utils = await readFile(new URL('../../diagrams/vendor/02-utils.js', import.meta.url), 'utf8');
  const layoutSrc = await readFile(new URL('../../diagrams/vendor/24-layout-gantt.js', import.meta.url), 'utf8');
  const layoutGantt = new Function(`${utils}\n${spacing}\n${layoutSrc}\nreturn layoutGantt;`)() as (data: object, options?: object) => {
    chartWidth: number;
    tasks: { name: string; nameLines?: string[]; rowHeight: number; isSectionHeader?: boolean }[];
  };
  const start = new Date(2026, 9, 1);
  const end = new Date(2027, 11, 31);
  const longName = 'Кибербезопасность (ВэбЗащита) — Добавление к действующим подпискам услуги по сервисной модели с подробным описанием';
  const data = {
    title: 'RM 2027',
    startDate: start,
    scaleMode: 'month',
    sections: [{ name: 'Защита', tasks: [{ name: longName, computedStart: start, computedEnd: end, duration: 90 }] }],
  };
  const laid = layoutGantt(data);
  const task = laid.tasks.find((item) => !item.isSectionHeader);
  assert.ok(task);
  assert.ok((task.nameLines?.length ?? 0) > 1, 'a long name takes more than one line');
  assert.ok(task.rowHeight > 30, 'the row grows to fit the lines');
  assert.ok((task.nameLines ?? []).every((line) => line.length < longName.length));
  const wide = layoutGantt(data, { spacingScale: 1 });
  const tight = layoutGantt(data, { spacingScale: 0.5 });
  assert.ok(tight.chartWidth < wide.chartWidth * 0.6);
  assert.ok(tight.chartWidth > wide.chartWidth * 0.4);
  const densest = layoutGantt(data, { spacingScale: 0.2 });
  assert.ok(densest.chartWidth < wide.chartWidth * 0.25, '20% is actually narrower than the old floor');
  assert.ok(densest.chartWidth > wide.chartWidth * 0.15);
});

test('own colours from one colour: eight, distinct, the colour itself first (FEAT-095)', () => {
  const colors = paletteFrom('#E4572E');
  assert.equal(colors.length, 8);
  assert.equal(colors[0], '#E4572E');
  assert.equal(new Set(colors).size, 8);
  for (const c of colors) assert.match(c, /^#[0-9A-F]{6}$/);
  assert.deepEqual(paletteFrom('не цвет'), []);
});
