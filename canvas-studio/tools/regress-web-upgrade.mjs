import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { serveStatic } from '../packages/server/src/static.ts';

const [previousDist, nextDist, browser = '9222'] = process.argv.slice(2);
if (!previousDist || !nextDist || !/^(?:safari:)?\d+$/.test(browser)) {
  console.error('Usage: node tools/regress-web-upgrade.mjs PREVIOUS_DIST NEXT_DIST [CHROMIUM_DEBUG_PORT|safari:WEBDRIVER_PORT]');
  process.exit(2);
}

async function openTab(port) {
  const endpoint = `http://127.0.0.1:${port}/json`;
  const create = await fetch(`${endpoint}/new?about:blank`, { method: 'PUT' });
  if (!create.ok) throw new Error(`Chromium did not open a test tab (${create.status})`);
  const { id, webSocketDebuggerUrl } = await create.json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let serial = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(data);
    const complete = pending.get(reply.id);
    if (!complete) return;
    pending.delete(reply.id);
    complete(reply);
  });
  async function call(method, params = {}) {
    const id = ++serial;
    const reply = await new Promise((resolve) => {
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
    if (reply.error) throw new Error(reply.error.message);
    return reply.result;
  }
  return {
    navigate: (url) => call('Page.navigate', { url }),
    async run(expression) {
      const reply = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
      return reply.result.value;
    },
    async close() {
      socket.close();
      await fetch(`${endpoint}/close/${id}`);
    },
  };
}

async function openSafari(port) {
  const endpoint = `http://127.0.0.1:${port}`;
  async function request(path, method, data) {
    const response = await fetch(endpoint + path, {
      method, headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const { value } = await response.json();
    if (!response.ok) throw new Error(value?.message ?? `WebDriver returned ${response.status}`);
    return value;
  }
  const { sessionId } = await request('/session', 'POST', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
  const session = `/session/${sessionId}`;
  return {
    navigate: (url) => request(session + '/url', 'POST', { url }),
    async run(expression) {
      const reply = await request(session + '/execute/async', 'POST', {
        script: `const done = arguments[arguments.length - 1];
          Promise.resolve().then(() => (${expression})).then(value => done({ value }), error => done({ error: String(error) }));`,
        args: [],
      });
      if (reply.error) throw new Error(reply.error);
      return reply.value;
    },
    close: () => request(session, 'DELETE'),
  };
}

async function until(tab, expression, label) {
  const end = Date.now() + 35_000;
  let error;
  while (Date.now() < end) {
    try {
      const result = await tab.run(expression);
      if (result) return result;
    } catch (caught) {
      error = caught;
    }
    await wait(150);
  }
  throw new Error(`Timed out: ${label}`, { cause: error });
}

async function installFixture(parent, stamp, dist) {
  const root = join(parent, 'releases', stamp);
  await mkdir(root, { recursive: true });
  await symlink(resolve(dist), join(root, 'dist'), 'dir');
  const html = await readFile(join(root, 'dist/index.html'), 'utf8');
  const build = /<meta name="cs-build" content="([0-9a-f]{12})"/.exec(html)?.[1];
  assert.ok(build, `Missing build ID in ${dist}/index.html`);
  return { root, build };
}

const fixture = await mkdtemp(join(tmpdir(), 'canvas-web-upgrade-'));
let server;
let tab;
try {
  const previous = await installFixture(fixture, '20260101-000000', previousDist);
  const next = await installFixture(fixture, '20260102-000000', nextDist);
  assert.notEqual(previous.build, next.build, 'Supply two different web builds');
  let current = previous;
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    try {
      if (path.startsWith('/api/')) {
        res.writeHead(503, { 'Content-Type': 'application/json' }).end('{}');
      } else if (!(await serveStatic(path, res, { root: current.root, dev: null }))) {
        res.writeHead(404).end();
      }
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  tab = browser.startsWith('safari:') ? await openSafari(browser.slice(7)) : await openTab(browser);
  const browserBuild = `document.querySelector('meta[name="cs-build"]')?.content`;
  await tab.navigate(origin + '/?local');
  await until(tab, `!document.querySelector('.boot') && navigator.serviceWorker?.controller && caches.has('cs-${previous.build}')`, 'previous file list and worker');
  assert.equal(await tab.run(browserBuild), previous.build);
  await tab.run(`localStorage.setItem('cs-lang', 'ru')`);
  const previousEntry = await tab.run(`document.querySelector('script[type="module"]').getAttribute('src')`);
  const previousBytes = await (await fetch(origin + previousEntry)).text();
  await tab.navigate(origin + '/?new=1&example=1');
  await until(tab, '!!window.canvasStudio?.editor && new URLSearchParams(location.search).has("file")', 'open an example in the previous editor');
  const file = await tab.run('location.pathname + location.search');
  const fixtureLayer = await tab.run(`(() => {
    const editor = canvasStudio.editor;
    return editor.doc.children(editor.pageId).find(id => editor.doc.type(id) === 'FRAME');
  })()`);
  assert.ok(fixtureLayer);
  const rename = (value) => tab.run(`(() => {
    const editor = canvasStudio.editor;
    editor.commit('Upgrade check', tx => tx.set(${JSON.stringify(fixtureLayer)}, 'name', ${JSON.stringify(value)}));
  })()`);
  await rename('Before upgrade');
  await until(tab, `document.querySelector('.save-status')?.dataset.actual === 'saved'`, 'save the layout before opening other files');
  const otherFiles = [
    {
      kind: 'slides',
      edit: `(value) => {
        const { editor, slides } = canvasStudio;
        const id = slides.currentSlide();
        editor.commit('Upgrade check: speaker notes', tx => tx.set(id, 'slide', { ...editor.doc.get(id, 'slide'), notes: value }));
        return id;
      }`,
      read: `id => canvasStudio.editor.doc.get(id, 'slide')?.notes`,
    },
    {
      kind: 'board',
      edit: `async (value) => {
        const { editor } = canvasStudio;
        const entry = document.querySelector('script[type="module"]').src;
        const { createSticky } = await import(new URL('../../../packages/editor/src/board.js', entry).href);
        const sticky = createSticky(editor, { x: 150, y: 150 });
        const id = editor.doc.children(sticky)[0];
        editor.commit('Upgrade check: sticky text', tx => tx.set(id, 'characters', value));
        return id;
      }`,
      read: `id => canvasStudio.editor.doc.get(id, 'characters')`,
    },
    {
      kind: 'diagram',
      edit: `(value) => {
        const input = document.querySelector('.dg-input');
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('blur'));
      }`,
      read: `() => document.querySelector('.dg-input')?.value`,
    },
  ];
  for (const fixture of otherFiles) {
    await tab.navigate(origin + '/?new=1&' + fixture.kind + '=1&example=1');
    await until(tab, `window.canvasStudio?.editor && document.documentElement.dataset.kind === '${fixture.kind}' &&
      new URLSearchParams(location.search).has('file')`, `create ${fixture.kind} on the previous build`);
    assert.equal(await tab.run(browserBuild), previous.build);
    fixture.url = await tab.run('location.pathname + location.search');
  }
  await tab.navigate(origin + file);
  await until(tab, '!!window.canvasStudio?.editor', 'reopen the layout before switching builds');
  current = next;
  const oldAsset = await fetch(origin + previousEntry);
  assert.ok(oldAsset.ok, 'The previous entry stays available during rollout');
  assert.equal(await oldAsset.text(), previousBytes, 'The previous URL still serves previous bytes');
  await tab.run(`navigator.serviceWorker.getRegistration().then(registration => registration.update()).then(() => true)`);
  await until(tab, `Promise.all([caches.has('cs-${previous.build}'), caches.has('cs-${next.build}')])
    .then(([oldCache, newCache]) => !oldCache && newCache && !!navigator.serviceWorker.controller)`, 'next worker takes over with the file open');
  assert.equal(await tab.run(browserBuild), previous.build, 'The open document stays on its loaded build');
  await rename('After upgrade');
  await until(tab, `document.querySelector('.save-status')?.getAttribute('data-actual') === 'saved'`, 'the new edit is saved by the open editor');
  await tab.navigate(origin + file);
  await until(tab, '!!window.canvasStudio?.editor', 'reopen the same document on the next build');
  assert.equal(await tab.run(browserBuild), next.build);
  assert.equal(await tab.run(`canvasStudio.editor.doc.get(${JSON.stringify(fixtureLayer)}, 'name')`), 'After upgrade');
  const workflow = await tab.run(`(() => {
    const { editor, layers } = canvasStudio;
    const search = document.querySelector('.layers-search');
    search.value = 'Подпись';
    search.dispatchEvent(new Event('input'));
    const paths = new Set([...document.querySelectorAll('.layer-row.found')].map(row => row.title));
    const ids = editor.doc.children(editor.pageId).filter(id => editor.doc.type(id) === 'FRAME').slice(0, 2);
    const widths = () => ids.map(id => editor.doc.get(id, 'width'));
    editor.setSelection(ids);
    document.querySelector('.layers-hidden-selection button').click();
    const before = widths();
    const input = document.querySelectorAll('.position-grid input')[2];
    input.focus();
    input.value = '+10';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const after = widths();
    editor.undo();
    const undone = widths();
    document.querySelector('.layers-return-results').click();
    return { distinctPaths: paths.size, before, after, undone, query: search.value };
  })()`);
  assert.ok(workflow.distinctPaths > 1, 'Search distinguishes layers with the same name');
  assert.equal(workflow.before.length, 2);
  assert.deepEqual(workflow.after, workflow.before.map((width) => width + 10));
  assert.deepEqual(workflow.undone, workflow.before);
  assert.equal(workflow.query, 'Подпись');
  for (const fixture of otherFiles) {
    await tab.navigate(origin + fixture.url);
    const ready = `window.canvasStudio?.editor && document.documentElement.dataset.kind === '${fixture.kind}'`;
    await until(tab, ready, `open the existing ${fixture.kind} on the next build`);
    assert.equal(await tab.run(browserBuild), next.build);
    const value = fixture.kind === 'diagram'
      ? await tab.run(`document.querySelector('.dg-input').value.replace(/^.+/m, '$& Upgrade')`)
      : 'After upgrade';
    const id = await tab.run(`(${fixture.edit})(${JSON.stringify(value)})`);
    await until(tab, `document.querySelector('.save-status')?.dataset.actual === 'saved'`, `save ${fixture.kind} on the next build`);
    await tab.navigate(origin + fixture.url);
    await until(tab, ready, `reload ${fixture.kind} after saving`);
    assert.equal(await tab.run(`(${fixture.read})(${JSON.stringify(id)})`), value, fixture.kind);
    if (fixture.kind === 'slides') {
      await until(tab, "document.querySelector('.sn-tab')?.getClientRects().length > 0", 'show speaker notes');
      await tab.run(`(() => {
        const notes = document.querySelector('.sn-text');
        const toggle = document.querySelector('.sn-tab');
        if (!notes.getClientRects().length) toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        notes.focus();
        notes.value = 'Notes typed just before reload';
        notes.dispatchEvent(new Event('input', { bubbles: true }));
        window.notesReloadCheck = true;
        setTimeout(() => location.reload(), 0);
      })()`);
      await until(tab, `!window.notesReloadCheck && (${ready}) && (${fixture.read})(${JSON.stringify(id)}) === 'Notes typed just before reload'`, 'restore speaker notes typed immediately before reload');
      await until(tab, "document.querySelector('.save-status')?.dataset.actual === 'saved'", 'save the restored speaker notes');
    }
  }
  await tab.navigate(origin + '/?local');
  await until(tab, `location.search === '?local' && !document.querySelector('.boot') &&
    /Пример|Example/.test(document.body?.innerText) && navigator.serviceWorker?.controller && caches.has('cs-${next.build}')`, 'next file list and worker');
  assert.equal(await tab.run(browserBuild), next.build);
  assert.match(await tab.run('document.body.innerText'), /Пример|Example/);
  console.log(`Upgrade ${previous.build} → ${next.build}: previous assets, file list, open editor and saved edit verified`);
  console.log('Editor workflow: layer search, selection reveal, multi-edit, undo and return to results verified');
  console.log('Presentation notes, board sticky text and diagram source persisted after reload');
} finally {
  try {
    await tab?.close();
  } finally {
    server?.closeAllConnections();
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(fixture, { recursive: true, force: true });
  }
}
