import type { Op } from '../../core/src/ops.ts';

export function withoutSlideNotes(snapshot: string): string {
  if (!snapshot.includes('"notes"')) return snapshot;
  const parsed = JSON.parse(snapshot) as { nodes?: { props?: { slide?: { notes?: string } | null } }[] };
  if (!Array.isArray(parsed.nodes)) return snapshot;
  for (const node of parsed.nodes) {
    if (node.props?.slide) node.props.slide.notes = '';
  }
  return JSON.stringify(parsed);
}

export function withoutSlideNoteOps(ops: readonly Op[]): readonly Op[] {
  if (!ops.some((op) => (op.kind === 'create' && op.props.slide) || (op.kind === 'set' && op.key === 'slide'))) return ops;
  return ops.map((op) => {
    if (op.kind === 'create' && op.props.slide) return { ...op, props: { ...op.props, slide: { ...op.props.slide, notes: '' } } };
    if (op.kind === 'set' && op.key === 'slide' && op.value && typeof op.value === 'object') {
      return { ...op, value: { ...op.value, notes: '' } };
    }
    return op;
  });
}
