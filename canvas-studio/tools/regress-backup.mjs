import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, deserialize, serialize } from '../packages/core/src/index.ts';
import { createCanvasServer } from '../packages/server/src/server.ts';

const fixture = await mkdtemp(join(tmpdir(), 'canvas-backup-check-'));
const letters = [];
let running;

async function start(dataDir) {
  const { server } = createCanvasServer({
    dataDir, root: process.cwd(), dev: null, secure: false, trustProxy: false,
    openRegistration: true, mailer: async (letter) => { letters.push(letter); },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  running = server;
  return `http://127.0.0.1:${server.address().port}`;
}

async function stop() {
  if (!running) return;
  running.closeAllConnections();
  await new Promise((resolve) => running.close(resolve));
  running = undefined;
}

function account(url, email) {
  let cookie = '';
  const password = 'test-backup-fixture';
  const call = async (method, path, data) => {
    const response = await fetch(url + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-CS': '1', Cookie: cookie },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
  return {
    call,
    async register() {
      assert.equal((await call('POST', '/api/auth/register', { email, password, consent: true })).status, 200);
      const letter = letters.findLast((entry) => entry.to === email);
      const code = /\d{6}/.exec(letter?.text ?? '')?.[0];
      assert.ok(code);
      assert.equal((await call('POST', '/api/auth/verify', { email, code })).status, 200);
    },
    async login() {
      assert.equal((await call('POST', '/api/auth/login', { email, password })).status, 200);
    },
  };
}

try {
  const source = await start(join(fixture, 'canvas-studio'));
  const emails = ['owner@example.test', 'viewer@example.test', 'stranger@example.test'];
  const owner = account(source, emails[0]);
  await owner.register();
  for (const email of emails.slice(1)) await account(source, email).register();
  const file = '/api/files/fBackup001';
  const doc = Document.createEmpty('Backup fixture');
  const hash = doc.transact((tx) => {
    const image = tx.addBlob(new Uint8Array([1, 2, 3, 4]), 'image/png');
    tx.create('RECTANGLE', doc.pages()[0], { fills: [{ type: 'IMAGE', imageHash: image, scaleMode: 'FILL', scale: 1, opacity: 1, visible: true }] });
    return image;
  });
  assert.equal((await owner.call('PUT', file, { name: 'Backup fixture', snapshot: serialize(doc) })).status, 200);
  assert.equal((await owner.call('POST', file + '/share/invite', { email: emails[1], role: 'viewer' })).status, 200);
  assert.equal((await owner.call('POST', file + '/versions', { name: 'Before backup' })).status, 200);
  const controls = [
    { id: 'fBackupDesign', fixture: 'design', kind: 'design', check: (nodes) => nodes.some((node) => node.props.name === 'Фрейм для проверки обновления') },
    { id: 'fBackupSlides', fixture: 'presentation', kind: 'slides', check: (nodes) => nodes.some((node) => node.props.slide?.notes === 'Только докладчику: второй слайд') },
    { id: 'fBackupBoard', fixture: 'board', kind: 'board', check: (nodes) => nodes.some((node) => node.props.characters === 'Упростить передачу задач') && nodes.some((node) => node.props.board?.kind === 'VOTE') },
    { id: 'fBackupDiagram', fixture: 'diagram', kind: 'diagram', check: (nodes) => nodes.some((node) => node.props.diagram?.text?.includes('Контроль: заявка на доступ')) },
  ];
  for (const item of controls) {
    const snapshot = await readFile(new URL(`../docs/fixtures/file-types/${item.fixture}.csdoc.json`, import.meta.url), 'utf8');
    assert.ok(item.check(JSON.parse(snapshot).nodes), item.fixture);
    assert.equal((await owner.call('PUT', '/api/files/' + item.id, { name: item.fixture, snapshot })).status, 200);
  }
  await stop();

  const archive = join(fixture, 'backup.tgz');
  const restored = join(fixture, 'restored');
  await mkdir(restored);
  execFileSync('tar', ['-czf', archive, '-C', fixture, 'canvas-studio']);
  execFileSync('tar', ['-xzf', archive, '-C', restored]);
  const restoreServer = await start(join(restored, 'canvas-studio'));
  const [restoredOwner, viewer, stranger] = emails.map((email) => account(restoreServer, email));
  for (const user of [restoredOwner, viewer, stranger]) await user.login();
  const opened = await restoredOwner.call('GET', file);
  assert.equal(opened.status, 200);
  assert.equal(opened.data.file.name, 'Backup fixture');
  assert.equal(deserialize(opened.data.snapshot).store.blobs.get(hash)?.data, 'AQIDBA==');
  const versions = await viewer.call('GET', file + '/versions');
  assert.equal(versions.status, 200);
  assert.ok(versions.data.versions.some((version) => version.name === 'Before backup'));
  assert.equal((await viewer.call('GET', file)).status, 200);
  assert.equal((await viewer.call('PUT', file, { name: 'Forbidden', snapshot: serialize(doc) })).status, 403);
  assert.equal((await stranger.call('GET', file)).status, 404);
  for (const item of controls) {
    const response = await restoredOwner.call('GET', '/api/files/' + item.id);
    assert.equal(response.status, 200, item.fixture);
    assert.equal(response.data.file.kind ?? 'design', item.kind);
    assert.ok(item.check(JSON.parse(response.data.snapshot).nodes), item.fixture);
  }
  console.log('Backup restored into an isolated server: login, file, linked image, named version and permissions verified');
  console.log('Design frame, presentation notes, board sticky and vote, diagram source verified after restore');
} finally {
  await stop();
  await rm(fixture, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
}
