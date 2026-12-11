import { deserialize, inMacApp, serialize, tr, type Document } from '#core';
import { chooseBackend, openSignIn } from './backend-choice.ts';
import { cloud, CloudBackend, newCloudId } from './cloud.ts';
import { duplicateIn, fileUrl, IMPORT_NOTE } from './file-operations.ts';
import type { FigImportReport } from './fig/import.ts';
import { newFileId } from './storage.ts';
import { showMessage } from './ui/dialog.ts';
import { Home } from './ui/home.ts';

export async function openHome(root: HTMLElement): Promise<Home> {
  // "?local" — the files of this browser, straight (from the landing page); "?welcome" — the landing page even for those who work without an account.
  const params = new URLSearchParams(location.search);
  const choice = await chooseBackend(root, params.has('login') ? 'login' : params.has('local') ? false : params.has('welcome') ? 'welcome' : 'home');
  // ?local stays in the address: reloading the file list must not bring the landing page back.
  if (params.has('welcome')) history.replaceState(null, '', '/');
  const backend = choice.backend;
  const home = new Home(root, {
    backend,
    user: backend instanceof CloudBackend ? backend.user : null,
    serverAvailable: choice.server,
    signIn: () => openSignIn(),
    signOut: () => {
      void cloud.logout().catch(() => undefined).then(() => location.reload());
    },
    duplicate: async (id) => {
      await duplicateIn(backend, id);
    },
  });
  // A file from disk becomes a new file of the list and opens.
  const importFile = async (file: File): Promise<void> => {
    try {
      let doc: Document;
      let figReport: FigImportReport | null = null;
      const fig = await import('./fig/import.ts');
      if (/\.pptx$/i.test(file.name)) {
        // PowerPoint becomes a presentation (FEAT-158).
        home.toast(tr('Импортирую «{0}»…', file.name), 60_000);
        const { pptxToDocument } = await import('./pptx/import-run.ts');
        const { CanvasTextMeasurer } = await import('#render');
        const result = await pptxToDocument(file, new CanvasTextMeasurer());
        doc = result.doc;
        try {
          sessionStorage.setItem(IMPORT_NOTE, result.note);
        } catch {
          // the note is a courtesy
        }
      } else if (/\.sketch$/i.test(file.name)) {
        home.toast(tr('Импортирую «{0}»…', file.name), 60_000);
        const result = await (await import('./sketch/import.ts')).importSketch(file);
        doc = result.doc;
        try {
          sessionStorage.setItem(IMPORT_NOTE, result.note);
        } catch {
          // the note is a courtesy
        }
      } else if (await fig.isFigFile(file)) {
        // Reading a big .fig takes seconds: say it is going on.
        home.toast(tr('Импортирую «{0}»…', file.name), 60_000);
        const result = await fig.importFig(file);
        doc = result.doc;
        figReport = result.report;
      } else doc = deserialize(await file.text());
      const id = backend.kind === 'cloud' ? newCloudId() : newFileId();
      await backend.save({ id, name: doc.get(doc.rootId, 'name'), snapshot: serialize(doc), savedAt: Date.now() });
      if (figReport) (await import('./ui/fig-import-report.ts')).markFigImportReportOnOpen(id);
      location.assign(fileUrl(id));
    } catch (error) {
      home.clearToasts();
      await showMessage({ title: tr('Не удалось открыть файл'), message: error instanceof Error ? error.message : String(error) });
    }
  };
  await home.reload();
  // The macOS app: a file opened from Finder or dropped on the Dock icon (?open=<token>, apps/macos AppFiles.swift).
  const token = inMacApp ? params.get('open') : null;
  if (token) {
    history.replaceState(null, '', '/');
    const res = await fetch(`/app-open/${encodeURIComponent(token)}`).catch(() => null);
    if (res?.ok) void importFile(new File([await res.blob()], decodeURIComponent(res.headers.get('X-File-Name') ?? 'file')));
  }
  return home;
}
