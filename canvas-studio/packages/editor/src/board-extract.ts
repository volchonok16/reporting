import { toSnapshot, tr, type BoardRole, type Document, type NodeId, type SnapshotNode } from '#core';
import { worldOf } from '#components';
import type { Editor } from './editor.ts';
import { addLinkCard } from './link-card.ts';

type Connector = Extract<BoardRole, { kind: 'CONNECTOR' }>;

/** Separates internal lines from lines that must stay on the original board. */
export function planBoardExtraction(doc: Document, page: NodeId, section: NodeId, name: string) {
  const snapshot = toSnapshot(doc);
  const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const included = new Set([section]);
  doc.store.walk(section, (id) => { included.add(id); });
  const extracted = new Set<NodeId>();
  const crossing: { id: NodeId; role: Connector }[] = [];
  for (const { id, props } of snapshot.nodes) {
    const role = props.board;
    if (role?.kind !== 'CONNECTOR' || doc.pageOf(id) !== page) continue;
    const inside = included.has(id);
    const start = role.start.node ? included.has(role.start.node) : inside;
    const end = role.end.node ? included.has(role.end.node) : inside;
    if (start && end) {
      included.add(id);
      if (!inside) extracted.add(id);
    } else if (start || end || inside) {
      included.delete(id);
      crossing.push({ id, role });
    }
  }
  const carriedLabels = new Set<NodeId>();
  for (const { id, props } of snapshot.nodes) {
    const role = props.board;
    if (role?.kind !== 'CONNECTOR_LABEL') continue;
    if (included.has(role.connector)) {
      if (!included.has(id)) extracted.add(id);
      included.add(id);
    } else if (included.delete(id) && doc.store.isAlive(role.connector)) {
      carriedLabels.add(id);
    }
  }
  const removeChildren = (id: NodeId) => doc.store.walk(id, (child) => { included.delete(child); });
  for (const { id } of crossing) removeChildren(id);
  for (const node of snapshot.nodes) {
    if (node.props.board?.kind !== 'CONNECTOR_LABEL') continue;
    if (included.has(node.id)) doc.store.walk(node.id, (id) => { included.add(id); });
    else if (doc.store.isAncestorOrSelf(section, node.id)) removeChildren(node.id);
  }

  const resources = new Set<NodeId>();
  const components = new Set<NodeId>();
  const blobs = new Set<string>();
  const embedded = doc.get(doc.rootId, 'embeddedFonts');
  const families = new Set<string>();
  const capture = (value: unknown) => {
    if (typeof value === 'string') {
      if (snapshot.blobs && Object.hasOwn(snapshot.blobs, value)) blobs.add(value);
      if (embedded.some((font) => font.family === value)) families.add(value);
      const referenced = byId.get(value);
      if (referenced?.type === 'COMPONENT' && !included.has(value) && !components.has(value)) {
        components.add(value);
        capture(referenced.props);
        doc.store.walk(value, (id) => {
          resources.add(id);
          capture(byId.get(id)?.props);
        });
      }
      if (referenced && (referenced.type === 'STYLE' || referenced.type === 'VARIABLE' || referenced.type === 'VARIABLE_COLLECTION') && !resources.has(value)) {
        resources.add(value);
        if (referenced.type === 'VARIABLE' && referenced.parent) capture(referenced.parent);
        capture(referenced.props);
      }
      for (const match of value.matchAll(/\{\s*#([^{}\s]+)\s*\}/g)) capture(match[1]);
    } else if (value && typeof value === 'object') {
      for (const [k, item] of Object.entries(value)) {
        if (byId.get(k)?.type === 'VARIABLE_COLLECTION') capture(k);
        capture(item);
      }
    }
  };
  for (const id of included) capture(byId.get(id)?.props);
  for (const font of embedded) if (families.has(font.family)) capture(font);
  const original = worldOf(doc, section);
  const atOrigin = (id: NodeId) => {
    const world = worldOf(doc, id);
    return { x: world.e - original.e, y: world.f - original.f };
  };
  const pageNode = byId.get(page)!;
  const root = byId.get(doc.rootId)!;
  const libraryId = doc.ids.next();
  const nodes: SnapshotNode[] = [
    { ...root, props: { name, fileKind: 'BOARD', boardAuthors: doc.get(doc.rootId, 'boardAuthors'),
      boardColors: doc.get(doc.rootId, 'boardColors'), embeddedFonts: embedded.filter((font) => families.has(font.family)) } },
    { ...pageNode, props: { name: tr('Доска'), backgroundColor: doc.get(page, 'backgroundColor') } },
  ];
  if (components.size) nodes.push({ id: libraryId, type: 'PAGE', parent: root.id, index: 'a1', props: { name: tr('Компоненты'), libraryPage: true } });
  for (const node of snapshot.nodes) {
    if (included.has(node.id)) {
      const lifted = node.id === section || extracted.has(node.id);
      const props = lifted ? { ...node.props, ...atOrigin(node.id) } : node.props;
      const board = props.board;
      const translated = board?.kind === 'CONNECTOR' ? {
        ...board,
        start: { ...board.start, x: board.start.x - original.e, y: board.start.y - original.f },
        end: { ...board.end, x: board.end.x - original.e, y: board.end.y - original.f },
      } : board;
      nodes.push({ ...node, parent: node.id === section ? page : extracted.has(node.id) ? section : node.parent,
        props: translated ? { ...props, board: translated } : props });
    } else if (components.has(node.id)) nodes.push({ ...node, parent: libraryId });
    else if (resources.has(node.id)) nodes.push(node);
  }
  // An external connector may precede the section in the source paint order.
  const children = new Map<NodeId | null, SnapshotNode[]>();
  for (const node of nodes) {
    const list = children.get(node.parent) ?? [];
    list.push(node);
    children.set(node.parent, list);
  }
  const sorted: SnapshotNode[] = [];
  const append = (node: SnapshotNode) => {
    sorted.push(node);
    for (const child of children.get(node.id) ?? []) append(child);
  };
  append(nodes[0]!);
  return {
    snapshot: JSON.stringify({ ...snapshot, nodes: sorted, blobs: Object.fromEntries([...blobs].map((hash) => [hash, snapshot.blobs![hash]])) }),
    included, extracted, crossing, carriedLabels,
  };
}

export function replaceBoardSection(editor: Editor, section: NodeId, url: string, name: string, plan: ReturnType<typeof planBoardExtraction>): void {
  const { doc } = editor;
  const parent = doc.parent(section)!;
  let card: NodeId = '';
  editor.commit(tr('Вынести раздел в отдельную доску'), (tx) => {
    card = addLinkCard(tx, parent, { x: doc.get(section, 'x'), y: doc.get(section, 'y') }, url, name, tr('Открыть отдельную доску'));
    tx.move(card, parent, { before: section });
    const outside = (id: NodeId) => doc.store.isAncestorOrSelf(section, id);
    for (const { id, role } of plan.crossing) {
      if (outside(id)) editor.reparentKeepingPosition(tx, id, editor.pageId);
      const attach = (end: Connector['start']) => end.node && plan.included.has(end.node) ? { ...end, node: card } : end;
      tx.set(id, 'board', { ...role, start: attach(role.start), end: attach(role.end) });
    }
    for (const id of plan.carriedLabels) editor.reparentKeepingPosition(tx, id, editor.pageId);
    for (const id of plan.extracted) tx.delete(id);
    tx.delete(section);
  }, () => [card]);
}
