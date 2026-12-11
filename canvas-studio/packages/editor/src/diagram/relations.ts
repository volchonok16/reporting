/** One drawn connection: a primary branch, or an extra link (data-tree-extra-link). */
export interface TreeEdge {
  from: number;
  to: number[];
  extra: boolean;
}

/**
 * Lines that stay bright. The selected line is always included.
 * A branch is that node and every descendant along primary edges.
 * Links add the nodes one step away, including extra links.
 */
export function highlightedLines(line: number, edges: TreeEdge[], links: boolean, branch: boolean): Set<number> {
  const lit = new Set<number>([line]);
  if (branch) {
    const children = new Map<number, number[]>();
    for (const edge of edges) {
      if (edge.extra) continue;
      const list = children.get(edge.from) ?? [];
      list.push(...edge.to);
      children.set(edge.from, list);
    }
    const stack = [line];
    while (stack.length) {
      const id = stack.pop()!;
      for (const child of children.get(id) ?? []) {
        if (lit.has(child)) continue;
        lit.add(child);
        stack.push(child);
      }
    }
  }
  if (links) {
    for (const edge of edges) {
      if (edge.from === line) edge.to.forEach((id) => lit.add(id));
      else if (edge.to.includes(line)) lit.add(edge.from);
    }
  }
  return lit;
}

/** An edge stays bright when it is a link of the selected node, or both ends sit inside the branch. */
export function edgeStaysLit(edge: TreeEdge, line: number, lit: ReadonlySet<number>, links: boolean, branch: boolean): boolean {
  const linked = links && (edge.from === line || edge.to.includes(line));
  const inside = branch && lit.has(edge.from) && edge.to.length > 0 && edge.to.every((id) => lit.has(id));
  return linked || inside;
}
