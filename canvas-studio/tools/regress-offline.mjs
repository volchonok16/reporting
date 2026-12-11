// Use a local Playwright installation: PLAYWRIGHT=/path/to/playwright/index.mjs
// npm run build, then node tools/regress-offline.mjs.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, deserialize, serialize } from '../packages/core/src/index.ts';
import { createCanvasServer } from '../packages/server/src/server.ts';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const fixture = await mkdtemp(join(tmpdir(), 'canvas-offline-check-'));
const letters = [];
const { server } = createCanvasServer({
  dataDir: fixture, root: process.cwd(), dev: null, secure: false, trustProxy: false,
  openRegistration: true, mailer: async (letter) => { letters.push(letter); },
});
let browser;
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
  const context = await browser.newContext();
  const request = async (method, path, data) => {
    const response = await context.request.fetch(origin + path, { method, data, headers: { 'X-CS': '1' } });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
    return response.json();
  };
  const email = 'offline-owner@example.test';
  await request('POST', '/api/auth/register', { email, password: 'test-offline-fixture', consent: true });
  const code = /\d{6}/.exec(letters.at(-1)?.text ?? '')?.[0];
  assert.ok(code, 'verification code delivered');
  await request('POST', '/api/auth/verify', { email, code });
  const projectName = 'Исследование сценариев пользователей мобильного приложения';
  const { project: projectFixture } = await request('POST', '/api/projects', { name: projectName });
  const library = await context.newPage();
  await library.setViewportSize({ width: 1280, height: 800 });
  await library.goto(origin + '/');
  const project = library.locator('.home-nav-label').filter({ hasText: projectName });
  await project.waitFor();
  await library.waitForFunction(() => !!navigator.serviceWorker?.controller);
  const geometry = await project.evaluate((label) => ({
    width: label.closest('.home-sidebar').getBoundingClientRect().width,
    height: label.clientHeight,
    scrollHeight: label.scrollHeight,
  }));
  assert.equal(geometry.width, 256);
  assert.ok(geometry.scrollHeight <= geometry.height + 1, 'project name fits in the library sidebar');
  await library.close();
  const ids = ['fOffline01', 'fOffline02'];
  let shape;
  for (const id of ids) {
    const doc = Document.createEmpty(id);
    const node = doc.transact((tx) => tx.create('RECTANGLE', doc.pages()[0], { name: 'Card', width: 96, height: 64 }));
    if (id === ids[1]) shape = node;
    await request('PUT', '/api/files/' + id, { name: id, snapshot: serialize(doc) });
  }
  const opened = (id) => origin + '/?file=' + id;
  const open = async (id) => {
    const page = await context.newPage();
    await page.goto(opened(id));
    await page.waitForFunction(() => window.canvasStudio?.editor);
    return page;
  };
  const waitState = (page, state) => page.waitForFunction((value) =>
    document.querySelector('.save-status')?.dataset.actual === value, state);
  const nameOf = (page) => page.evaluate(() => {
    const { doc } = window.canvasStudio.editor;
    return doc.get(doc.rootId, 'name');
  });
  const rename = (name) => {
    const { editor } = window.canvasStudio;
    editor.commit('Offline rename', (tx) => tx.set(editor.doc.rootId, 'name', name));
  };

  const page = await open(ids[0]);
  await waitState(page, 'saved');
  await page.evaluate((id) => window.canvasStudio.openStored(id), ids[1]);
  await waitState(page, 'saved');
  await context.setOffline(true);
  await page.evaluate(() => window.canvasStudio.live.ws.close());
  await waitState(page, 'offline');

  // A switch immediately after the edit must await the local write.
  await page.evaluate(rename, 'Edited offline before switching');
  await page.evaluate((id) => window.canvasStudio.openStored(id), ids[0]);
  assert.equal(await nameOf(page), ids[0]);
  await page.evaluate((id) => window.canvasStudio.openStored(id), ids[1]);
  assert.equal(await nameOf(page), 'Edited offline before switching');
  await waitState(page, 'offline-saved');

  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    window.restoreOfflineStore = () => { IDBObjectStore.prototype.put = original; };
    IDBObjectStore.prototype.put = function (...args) {
      if (this.transaction.db.name === 'canvas-studio-offline') throw new DOMException('Test quota error', 'QuotaExceededError');
      return original.apply(this, args);
    };
  });
  const recoveredName = 'Edited offline and saved after retry';
  await page.evaluate(rename, recoveredName);
  await page.evaluate((id) => window.canvasStudio.openStored(id), ids[0]);
  assert.equal(await nameOf(page), recoveredName, 'failed local write keeps the file open');
  await waitState(page, 'error');
  await page.evaluate(() => window.restoreOfflineStore());
  await page.locator('.save-retry').click();
  await waitState(page, 'offline-saved');

  // A new tab has no old editor instance or in-memory outbox.
  await page.close();
  const reopened = await open(ids[1]);
  assert.equal(await nameOf(reopened), recoveredName);
  await waitState(reopened, 'offline-saved');
  await context.setOffline(false);
  await waitState(reopened, 'saved');

  // Read the version directly from the server, outside the editor's local cache.
  const deadline = Date.now() + 10_000;
  for (;;) {
    const { snapshot } = await request('GET', '/api/files/' + ids[1]);
    const doc = deserialize(snapshot);
    if (doc.get(doc.rootId, 'name') === recoveredName) break;
    if (Date.now() > deadline) throw new Error('Offline edit did not reach the server');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const peer = await open(ids[1]);
  await waitState(peer, 'saved');
  const set = (page, key, value) => page.evaluate(({ shape, key, value }) => {
    window.canvasStudio.editor.commit('Move card', (tx) => tx.set(shape, key, value));
  }, { shape, key, value });
  const waitPosition = (page, x, y) => page.waitForFunction(({ shape, x, y }) => {
    const { doc } = window.canvasStudio.editor;
    return doc.get(shape, 'x') === x && doc.get(shape, 'y') === y;
  }, { shape, x, y });
  await set(reopened, 'x', 24);
  await waitPosition(peer, 24, 0);
  await set(peer, 'y', 40);
  await waitPosition(reopened, 24, 40);
  await reopened.evaluate(() => window.canvasStudio.editor.undo());
  await waitPosition(peer, 0, 40);

  await reopened.evaluate((id) => window.canvasStudio.editor.setSelection([id]), shape);
  await reopened.evaluate(() => window.canvasStudio.runCommand('file.export'));
  const [download] = await Promise.all([
    reopened.waitForEvent('download'),
    reopened.locator('.canvas-export .export-open').click(),
  ]);
  assert.match(download.suggestedFilename(), /\.png$/i);
  const png = await readFile(await download.path());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [192, 128]);
  // An invited collaborator loses access while a local edit is still queued.
  const invited = await browser.newContext({ acceptDownloads: true });
  const invitedEmail = 'offline-invited@example.test';
  const invitedRequest = async (path, data) => {
    const response = await invited.request.post(origin + path, { data, headers: { 'X-CS': '1' } });
    assert.ok(response.ok(), path + ': ' + response.status());
    return response.json();
  };
  await invitedRequest('/api/auth/register', { email: invitedEmail, password: 'test-offline-guest', consent: true });
  const invitedCode = /\d{6}/.exec(letters.at(-1)?.text ?? '')?.[0];
  assert.ok(invitedCode);
  await invitedRequest('/api/auth/verify', { email: invitedEmail, code: invitedCode });
  const { members } = await request('POST', '/api/files/' + ids[1] + '/share/invite', { email: invitedEmail, role: 'editor' });
  const editorPage = await invited.newPage();
  await editorPage.goto(opened(ids[1]));
  await editorPage.waitForFunction(() => window.canvasStudio?.editor);
  await waitState(editorPage, 'saved');
  await invited.setOffline(true);
  await editorPage.evaluate(() => window.canvasStudio.live.ws.close());
  await waitState(editorPage, 'offline');
  await set(editorPage, 'x', 319);
  await waitState(editorPage, 'offline-saved');
  await peer.evaluate(() => window.canvasStudio.editor.doc.clock.observe({ counter: 1000, session: 'fixture' }));
  await set(peer, 'x', 52);
  await waitPosition(reopened, 52, 40);
  await invited.setOffline(false);
  await waitPosition(editorPage, 52, 40);
  const notice = editorPage.getByText(/Вариант с вашими правками сохранён|A copy with your edits is saved/);
  await notice.waitFor({ timeout: 20_000 });
  const conflictDownload = editorPage.waitForEvent('download');
  await notice.locator('..').getByRole('button', { name: /Скачать копию|Download a copy/ }).click();
  assert.equal(deserialize(await readFile(await (await conflictDownload).path(), 'utf8')).get(shape, 'x'), 319);
  await invited.setOffline(true);
  await editorPage.evaluate(() => window.canvasStudio.live.ws.close());
  await waitState(editorPage, 'offline');
  await set(editorPage, 'x', 452);
  await waitState(editorPage, 'offline-saved');
  await request('DELETE', '/api/files/' + ids[1] + '/share/members/' + members[0].id);
  await invited.setOffline(false);
  const dialog = editorPage.getByRole('alertdialog').filter({ hasText: /Правки не отправлены|Edits were not sent/ });
  await dialog.waitFor({ timeout: 20_000 });
  const [recovery] = await Promise.all([
    editorPage.waitForEvent('download'),
    dialog.getByRole('button', { name: /Скачать копию|Download a copy/ }).click(),
  ]);
  assert.equal(deserialize(await readFile(await recovery.path(), 'utf8')).get(shape, 'x'), 452);
  await dialog.getByRole('button', { name: /Продолжить|Continue|Resume/ }).click();
  await editorPage.waitForURL((url) => !url.searchParams.has('file'));
  await editorPage.locator('.home-account').click();
  await editorPage.getByText(/^(Локальные правки|Local edits)$/).click();
  await editorPage.getByRole('alertdialog').getByRole('button', { name: /Скачать копию|Download a copy/ }).first().waitFor();
  assert.equal(deserialize((await request('GET', '/api/files/' + ids[1])).snapshot).get(shape, 'x'), 52);
  const prototypeId = 'fAccess001';
  const design = Document.createEmpty('Sharing demo');
  const prototypePage = design.pages()[0];
  const [start, goal] = design.transact((tx) => [
    tx.create('FRAME', prototypePage, { name: 'Start', width: 320, height: 400 }),
    tx.create('FRAME', prototypePage, { name: 'Goal', x: 400, width: 320, height: 400 }),
  ]);
  const prototypePath = '/api/files/' + prototypeId;
  await request('PUT', prototypePath, { name: 'Sharing demo', snapshot: serialize(design), projectId: projectFixture.id });
  await request('PUT', prototypePath + '/share/link', { mode: 'anyone' });
  const { members: viewers } = await request('POST', prototypePath + '/share/invite', { email: invitedEmail, role: 'viewer' });
  const standalone = await invited.newPage();
  await standalone.goto(origin + '/?present=' + prototypeId + '&src=cloud');
  await standalone.locator('.standalone').waitFor();
  await request('DELETE', prototypePath + '/share/members/' + viewers[0].id);
  await standalone.locator('.home-missing').waitFor({ timeout: 12_000 });

  const { test } = await request('POST', prototypePath + '/tests', {
    name: 'Checkout study', pageId: prototypePage, tasks: [{ text: 'Find checkout', start, goals: [goal] }],
  });
  const respondent = await browser.newPage();
  await respondent.goto(origin + '/?test=' + prototypeId + '&t=' + encodeURIComponent(test.token));
  await respondent.getByRole('heading', { name: 'Checkout study' }).waitFor();

  const manage = await context.newPage();
  await manage.goto(origin + '/');
  await manage.locator('.home-nav-label').filter({ hasText: projectName }).click();
  await manage.getByRole('button', { name: /Действия с проектом|Project actions/ }).click();
  await manage.getByText(/Внешние ссылки проекта|Project sharing links/, { exact: true }).click();
  const inventory = manage.getByRole('alertdialog').filter({ hasText: /Внешние ссылки проекта|Project sharing links/ });
  await inventory.getByText(/Checkout study/).waitFor();
  await inventory.getByRole('button', { name: /Отозвать все ссылки|Revoke all links/ }).click();
  const confirm = manage.getByRole('dialog').filter({ hasText: /Отозвать все ссылки|Revoke all links/ });
  await confirm.getByRole('button', { name: /^(Отозвать|Revoke)$/ }).click();
  await inventory.getByText(/В проекте нет активных внешних ссылок|There are no active sharing links/).waitFor();
  await respondent.bringToFront();
  await respondent.getByRole('heading', { name: /Тест недоступен|The test is unavailable/ }).waitFor({ timeout: 12_000 });
  assert.equal((await request('GET', prototypePath + '/share/audit')).events.filter((event) => event.kind === 'test').length, 2);
  assert.equal((await request('GET', prototypePath + '/tests')).tests[0].open, false);
  await request('PATCH', prototypePath + '/tests/' + test.id, { open: true });
  const deniedToken = await respondent.request.get(origin + '/api/tests/' + prototypeId + '/' + encodeURIComponent(test.token) + '/access');
  assert.equal(deniedToken.status(), 404, 'reopening a test does not revive the revoked URL');
  await respondent.close();
  await invited.close();
  const diagram = await context.newPage();
  diagram.on('dialog', (dialog) => void dialog.accept());
  await diagram.goto(origin + '/?new=1&example=1&diagram=1');
  await diagram.waitForURL((url) => url.searchParams.has('file'));
  await diagram.locator('.dg-scalable svg').first().waitFor();
  await waitState(diagram, 'saved');
  const marker = '# Diagram text typed just before reload';
  await Promise.all([
    diagram.waitForEvent('framenavigated'),
    diagram.locator('.dg-input').evaluate((input, value) => {
      input.focus();
      input.value += '\n' + value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => location.reload(), 0);
    }, marker),
  ]);
  await diagram.waitForFunction((value) => document.querySelector('.dg-input')?.value.includes(value), marker);
  await waitState(diagram, 'saved');
  const diagramId = new URL(diagram.url()).searchParams.get('file');
  const diagramDeadline = Date.now() + 10_000;
  for (;;) {
    const { snapshot } = await request('GET', '/api/files/' + diagramId);
    if (snapshot.includes(marker)) break;
    if (Date.now() >= diagramDeadline) throw new Error('Recovered diagram text did not reach the server');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await diagram.close();
  console.log('OK: library label fits; offline edits survived switching, a failed write and retry, reopening and resynchronization; collaborative undo, PNG export, offline recovery, project link management and prototype revocation passed.');
  console.log('Cloud diagram text survived an immediate reload and synchronized.');
} finally {
  await browser?.close();
  server.closeAllConnections();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  await rm(fixture, { recursive: true, force: true });
}
