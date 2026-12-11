import { isFigImportReport, tr, type Document, type FigImportReport } from '#core';
import type { Editor } from '../editor.ts';
import { openDialog } from './dialog.ts';
import { h } from './dom.ts';

const reportKey = (fileId: string) => `cs.fig-report.${fileId}`;

export function markFigImportReportOnOpen(fileId: string): void {
  try {
    sessionStorage.setItem(reportKey(fileId), '1');
  } catch {
    // The report can still be opened from the command palette.
  }
}

function parseReport(value: string | null): FigImportReport | null {
  const parsed: unknown = value ? JSON.parse(value) : null;
  return isFigImportReport(parsed) ? parsed : null;
}

function keepLegacyReport(doc: Document, report: FigImportReport | null): FigImportReport | null {
  if (report && !doc.readOnly) doc.transact((tx) => tx.set(doc.rootId, 'figImportReport', report), { undoable: false });
  return report;
}

export function readFigImportReport(doc: Document, fileId: string): FigImportReport | null {
  const report = doc.get(doc.rootId, 'figImportReport');
  if (report) return report;
  try {
    return keepLegacyReport(doc, parseReport(localStorage.getItem(reportKey(fileId))));
  } catch {
    return null;
  }
}

export function takeFigImportReport(doc: Document, fileId: string): FigImportReport | null {
  const report = readFigImportReport(doc, fileId);
  try {
    const key = reportKey(fileId);
    const value = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return value ? report ?? keepLegacyReport(doc, parseReport(value)) : null;
  } catch {
    return null;
  }
}

export function showFigImportReport(editor: Editor, report: FigImportReport): void {
  const body: HTMLElement[] = report.summary.map((text) => h('p', {}, text));
  const issues = h('ul', { class: 'fig-import-issues' });
  for (const issue of report.issues) {
    const ids = issue.layers.filter((id) => editor.doc.store.isAlive(id));
    const row = h('li', {}, h('span', {}, issue.message));
    if (ids.length) {
      const select = h('select', { class: 'field-select', 'aria-label': issue.message }, ...ids.slice(0, 100).map((id) => {
        const page = editor.doc.pageOf(id);
        return h('option', { value: id }, `${page ? editor.doc.get(page, 'name') + ' → ' : ''}${editor.doc.get(id, 'name')}`);
      }));
      row.append(h('div', { class: 'fig-import-target' }, select, h('button', {
        class: 'text-button', type: 'button', onclick: () => {
          const id = select.value;
          if (!editor.doc.store.isAlive(id)) return;
          const page = editor.doc.pageOf(id);
          if (page) editor.setPage(page);
          editor.setSelection([id]);
          editor.zoomToSelection();
          select.closest('form')?.requestSubmit();
        },
      }, tr('Показать слой'))));
      if (ids.length > 100) row.append(h('small', {}, tr('Показаны первые 100 слоёв из {0}.', ids.length)));
    }
    issues.append(row);
  }
  if (report.issues.length) body.push(issues);
  void openDialog({ title: tr('Отчёт об импорте Figma'), role: 'dialog', body, confirm: tr('Готово'), cancel: null });
}
