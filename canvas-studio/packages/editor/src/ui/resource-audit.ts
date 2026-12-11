import { tr, valueRefs, type Document, type NodeId, type PrototypeAction } from '#core';
import { allVariables, directRefs, styleUsageIndex, variableUsers } from '#components';
import type { Editor } from '../editor.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

function audit(doc: Document) {
  const styles = doc.styles();
  const variables = allVariables(doc);
  const knownVariables = new Set(variables);
  const usedStyles = styleUsageIndex(doc);
  const usedVariables = new Map<NodeId, Set<NodeId>>();
  const use = (variable: NodeId | null | undefined, user: NodeId) => {
    if (!variable || !knownVariables.has(variable)) return;
    let users = usedVariables.get(variable);
    if (!users) usedVariables.set(variable, (users = new Set()));
    users.add(user);
  };
  for (const { id, variable } of variableUsers(doc, knownVariables)) use(variable, id);
  for (const variable of variables) for (const ref of directRefs(doc, variable)) use(ref, variable);
  const expression = (text: string, user: NodeId) => {
    for (const id of valueRefs({ type: 'EXPRESSION', expr: text })) use(id, user);
  };
  const action = (step: PrototypeAction, user: NodeId): void => {
    if ('transition' in step && step.transition) {
      use(step.transition.durationVar, user);
      use(step.transition.easingVar, user);
    }
    if (step.type === 'SET_VARIABLE') {
      use(step.variableId, user);
      expression(step.expression, user);
    } else if (step.type === 'CONDITIONAL') {
      for (const branch of step.branches) {
        if (branch.condition) expression(branch.condition, user);
        for (const child of branch.actions) action(child, user);
      }
    }
  };
  for (const page of doc.pages()) doc.store.walk(page, (id) => {
    for (const reaction of doc.get(id, 'reactions')) for (const step of reaction.actions) action(step, id);
  });
  return [
    ...styles.map((id) => ({ id, kind: tr('Стиль'), users: usedStyles.get(id), external: !!doc.get(id, 'libraryRef') })),
    ...variables.map((id) => {
      const collection = doc.parent(id);
      return { id, kind: tr('Переменная'), users: usedVariables.get(id), external: !!collection && !!doc.get(collection, 'libraryRef') };
    }),
  ];
}

const removable = (row: ReturnType<typeof audit>[number]) => !row.external && !row.users?.size;

export async function openResourceAudit(editor: Editor): Promise<void> {
  const { doc } = editor;
  if (doc.readOnly) return;
  const title = tr('Проверить стили и переменные');
  const records = audit(doc);
  const path = (id: NodeId) => [...doc.store.ancestors(id).reverse().filter((parent) => parent !== doc.rootId), id]
    .map((node) => doc.get(node, 'name')).join(' / ');
  const candidates = records.filter(removable).map((record) => {
    const checkbox = h('input', { type: 'checkbox' });
    return { ...record, checkbox, label: h('label', {}, checkbox, h('span', {}, `${record.kind} · ${path(record.id)}`)) };
  });
  const used = records.filter((row) => row.users?.size);
  const usedList = h('div', {});
  const placements = h('details', {}, h('summary', {}, tr('Места применения ({0})', used.length)), usedList);
  placements.addEventListener('toggle', () => {
    if (!placements.open || usedList.childElementCount) return;
    for (const row of used) {
      const details = h('details', {}, h('summary', {}, `${row.kind} · ${path(row.id)} (${row.users!.size})`));
      details.addEventListener('toggle', () => {
        if (details.open && details.childElementCount === 1) {
          details.append(h('ul', {}, ...[...row.users!].map((id) => h('li', {}, path(id)))));
        }
      });
      usedList.append(details);
    }
  });
  await openDialog({
    title,
    body: [h('p', { class: 'dialog-message' }, candidates.length ? tr('Отметьте неиспользуемые стили и переменные для удаления.') : tr('Неиспользуемых стилей и переменных нет.')),
      h('div', { class: 'resource-audit' }, ...candidates.map(({ label }) => label), ...(used.length ? [placements] : []))],
    confirm: candidates.length ? tr('Удалить отмеченные') : tr('Закрыть'), cancel: candidates.length ? tr('Отмена') : null, danger: candidates.length > 0,
    submit: async () => {
      if (!candidates.length || editor.doc !== doc || doc.readOnly) return null;
      const selected = candidates.filter(({ checkbox }) => checkbox.checked);
      if (!selected.length) return tr('Отметьте хотя бы один стиль или переменную.');
      const current = new Map(audit(doc).map((row) => [row.id, row]));
      if (selected.some(({ id }) => !current.has(id) || !removable(current.get(id)!))) return tr('Список изменился. Откройте проверку заново.');
      editor.commit(tr('Удалить неиспользуемые стили и переменные'), (tx) => {
        for (const { id } of selected) tx.delete(id);
      });
      return null;
    },
  });
}
