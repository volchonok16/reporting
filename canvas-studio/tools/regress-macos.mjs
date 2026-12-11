// Regress of the macOS app: every suite of apps/macos/regress in the built app
// (dist-macos, npm run build:macos first), with real mouse and keys through macOS
// (`--drive`, apps/macos/Sources/Drive.swift). Files of the regress are kept apart
// from the person's (their own WebKit store); ⚠️ the system clipboard is overwritten.
//
//   node tools/regress-macos.mjs            all suites
//   node tools/regress-macos.mjs editor     one (home, editor, board, slides, diagram, esc, panel, close, ai, sync, update)
//
// drag <large.csdoc.json> <clipped.csdoc.json>: native input and frame timings at 100%.
// CS_MAC_REGRESS_APP points to an alternate built binary for comparisons.
//
// sync: a server of its own on this Mac (apps/server, a temporary folder), an account made through
// the API, then the app signs in by its screen, edits a file the «site» (a second client of the
// co-editing protocol, here) edits too, works on while the server is down, keeps its sign-in.
//
// update: two builds of their own (900 and 901, in a temporary folder — dist-macos stays as it is),
// the newer one on a server of its own; the older finds it, refuses a forged archive, puts the real
// one in its place and starts again as 901.
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Document, deserialize, serialize } from '#core';
import { ROOT } from './transform.mjs';

const APP = process.env.CS_MAC_REGRESS_APP ?? join(ROOT, 'dist-macos/Симметрика.app/Contents/MacOS/Simmetrika');
const DIR = join(ROOT, 'apps/macos/regress');
const SUITES = [
  ['home', '/'],
  ['editor', '/?new=1'],
  ['board', '/?new=1&board=1'],
  ['slides', '/?new=1&slides=1'],
  ['diagram', '/?new=1&diagram=1'],
  ['esc', '/?new=1'],
  ['panel', '/?new=1&example=1'],
];
const only = process.argv[2];
const dragFiles = only === 'drag' ? process.argv.slice(3).map((path) => resolve(path)) : [];
if (only === 'drag' && dragFiles.length !== 2) {
  console.error('node tools/regress-macos.mjs drag <файл с большим фреймом> <файл с вложенным фреймом>');
  process.exit(2);
}

/** The app at `app` (another build than dist-macos) — for the update suite. */
let appBinary = APP;

/**
 * One run of the app: the suite's scripts after lib.js (several — one page each of a flow);
 * its lines of results. `options.server` — the app talks to it; `options.onLine` hears every line as it comes.
 */
async function run(name, open, scr, options = {}) {
  const names = Array.isArray(name) ? name : [name];
  const lib = await readFile(join(DIR, 'lib.js'), 'utf8');
  const args = ['--drive', '--downloads', join(scr, 'downloads'), '--open', open];
  if (options.server) args.push('--server', options.server);
  for (const n of names) {
    const script = join(scr, `${n}.run.js`);
    await writeFile(script, `const SCR = ${JSON.stringify(scr)};\nconst ACCOUNT = ${JSON.stringify(ACCOUNT)};\nconst DRAG_FILES = ${JSON.stringify(dragFiles)};\n${lib}\n${await readFile(join(DIR, `${n}.js`), 'utf8')}`);
    args.push('--probe', script);
  }
  const child = spawn(appBinary, args);
  let out = '';
  let pending = '';
  const take = (d) => {
    out += d;
    pending += d;
    const parts = pending.split('\n');
    pending = parts.pop() ?? '';
    for (const l of parts) options.onLine?.(l);
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  const timer = setTimeout(() => child.kill(), 240_000);
  await new Promise((r) => child.on('close', r));
  clearTimeout(timer);
  const lines = out.split('\n').filter((l) => /^(OK|FAIL|INFO) /.test(l)).map((l) => l.replace(/^INFO (OK|FAIL) /, '$1 '));
  return lines.length ? lines : [`FAIL ${names[0]} — нет результата (${out.trim().slice(-200) || 'приложение закрылось молча'})`];
}

const ACCOUNT = { email: 'regress@mac.local', password: 'Регресс-12345', name: 'Регресс' };

const scr = await mkdtemp(join(tmpdir(), 'simmetrika-regress-'));
await mkdir(join(scr, 'downloads'));
await writeFile(join(scr, 'Проверка.csdoc.json'), serialize(Document.createEmpty('Проверка из Finder')));
await copyFile(join(ROOT, 'apps/web/landing/og.png'), join(scr, 'photo.png'));

const all = [];
if (only === 'drag') {
  const lines = await run('drag', '/?new=1', scr);
  for (const line of lines) console.log(line);
  all.push(...lines);
}

for (const [name, open] of SUITES) {
  if (only && only !== name) continue;
  console.log(`— ${name}`);
  const lines = await run(name, open, scr);
  if (name === 'editor') {
    // ⌘S of the suite: a file of ours on the disk.
    const copies = (await readdir(join(scr, 'downloads'))).filter((f) => f.endsWith('.csdoc.json'));
    const saved = copies[0];
    // ⌘S once and the menu item once: two copies — ⌘S not run twice (page and menu), the item not dead.
    lines.push(`${copies.length === 2 ? 'OK  ' : 'FAIL'} ⌘S + «Файл → Сохранить копию файла…» → две копии — ${copies.join(', ') || 'нет файлов'}`);
    let ok = false;
    try {
      ok = !!saved && JSON.parse(await readFile(join(scr, 'downloads', saved), 'utf8')).format === 'canvas-studio/document';
    } catch {
      ok = false;
    }
    lines.push(`${ok ? 'OK  ' : 'FAIL'} ⌘S → файл на диске — ${saved ?? 'нет файла'}`);
  }
  for (const l of lines) console.log('  ' + l);
  all.push(...lines);
}
if (!only || only === 'close') {
  // ⌘W right after an edit, then the file again after a relaunch.
  console.log('— close');
  await run('close-a', '/?new=1', scr);
  const id = spawnSync('pbpaste', { encoding: 'utf8' }).stdout.split(' ')[0]?.trim();
  const lines = id ? await run('close-b', `/?file=${id}`, scr) : ['FAIL close — нет номера файла'];
  for (const l of lines) console.log('  ' + l);
  all.push(...lines);
}
if (!only || only === 'ai') {
  // «Настройки → Нейросеть»: a fake OpenAI-compatible API on this Mac (fake-ai.mjs); the app has no server.
  console.log('— ai');
  const fake = spawn(process.execPath, [join(DIR, 'fake-ai.mjs')]);
  await new Promise((r) => { fake.stdout.on('data', (d) => /8787/.test(String(d)) && r()); setTimeout(r, 3000); });
  const lines = await run('ai', '/?new=1', scr);
  fake.kill();
  for (const l of lines) console.log('  ' + l);
  all.push(...lines);
}
if (!only || only === 'sync') {
  console.log('— sync');
  const lines = (await sync(scr)).filter((l) => !/^INFO (FILE|DREW|OFFLINE|READY)/.test(l));
  for (const l of lines) console.log('  ' + l);
  all.push(...lines);
}

if (!only || only === 'update') {
  console.log('— update');
  const lines = await update(scr);
  for (const l of lines) console.log('  ' + l);
  all.push(...lines);
}

/** The server of the sync suite, on a port of its own, data in the run's folder; its log is kept for the codes of mails. */
function startServer(scr, port, log, env = {}) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'apps/server/src/main.ts'), '--port', String(port), '--host', '127.0.0.1', '--data', join(scr, 'server-data')], { env: { ...process.env, ...env } });
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  return child;
}

async function until(fn, ms) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try {
      if (await fn()) return true;
    } catch {
      // not yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/** A second client of a file, as the site's tab is (the protocol of editor/live.ts): adds a node, or waits for one. */
async function peer(server, cookie, fileId, action) {
  const file = await (await fetch(`${server}/api/files/${fileId}`, { headers: { cookie, 'X-CS': '1' } })).json();
  const text = (snap) => (typeof snap === 'string' ? snap : JSON.stringify(snap));
  let doc = deserialize(text(file.snapshot), 'peer1');
  const named = (prefix) => {
    let found = false;
    doc.store.walk(doc.rootId, (id) => {
      const n = String(doc.get(id, 'name'));
      if (n.startsWith(prefix) && n !== 'С сайта') found = true;
    });
    return found;
  };
  const ws = new WebSocket(`${server.replace(/^http/, 'ws')}/api/live/${fileId}`, { headers: { cookie } });
  return new Promise((resolve) => {
    const done = (ok) => {
      ws.close();
      resolve(ok);
    };
    setTimeout(() => done(false), 30_000);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', version: file.version ?? null, since: null, rawSnapshot: true }));
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data));
      if (msg.type === 'welcome') {
        if (typeof msg.clock === 'number') doc.clock.observe({ counter: msg.clock, session: '' });
        if (action.add) {
          let ops = [];
          const off = doc.onLocalOps((o) => (ops = ops.concat(o)));
          doc.withTransaction((tx) => tx.create('ELLIPSE', doc.pages()[0], { name: action.add, x: 300, y: 300, width: 120, height: 80 }), 'local');
          off();
          ws.send(JSON.stringify({ type: 'ops', id: 1, ops }));
        } else if (named(action.wait)) done('уже было');
      } else if (msg.type === 'snapshot') {
        doc = deserialize(text(msg.snapshot), 'peer1');
        if (action.wait && named(action.wait)) done('снимок');
      } else if (msg.type === 'ops') {
        doc.applyRemote(msg.ops);
        if (action.wait && named(action.wait)) done('вживую');
      } else if (msg.type === 'ack' && action.add) done('принято');
    };
    ws.onerror = () => done(false);
  });
}

async function sync(scr) {
  const port = 18090;
  const server = `http://127.0.0.1:${port}`;
  const log = [];
  let srv = startServer(scr, port, log);
  const out = [];
  try {
    if (!(await until(async () => (await fetch(`${server}/api/health`)).ok, 15_000))) return ['FAIL sync — сервер не запустился: ' + log.join('').slice(-300)];
    // The account: registered and confirmed through the API (the code of the mail is in the server's log).
    const json = { 'X-CS': '1', 'Content-Type': 'application/json' };
    await fetch(`${server}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ ...ACCOUNT, consent: true }) });
    await until(() => /\b\d{6}\b/.test(log.join('')), 5000);
    const code = [...log.join('').matchAll(/\b(\d{6})\b/g)].at(-1)?.[1];
    const verified = await fetch(`${server}/api/auth/verify`, { method: 'POST', headers: json, body: JSON.stringify({ email: ACCOUNT.email, code }) });
    const cookie = (verified.headers.get('set-cookie') ?? '').split(';')[0];
    if (!verified.ok || !cookie) return ['FAIL sync — аккаунт не создан: ' + verified.status];

    ACCOUNT.server = server;
    out.push(...(await run(['sync-signin-1', 'sync-signin-2'], '/', scr, { server })));

    // One file, two clients: the app here, the «site» there; then the server goes down and comes back.
    let fileId = '';
    let firstName = '';
    const steps = [];
    out.push(
      ...(await run('sync-live', '/?new=1', scr, {
        server,
        onLine: (l) => {
          if (l.startsWith('INFO FILE ')) {
            [, , fileId, ...firstName] = l.split(' ');
            firstName = firstName.join(' ');
            steps.push(
              peer(server, cookie, fileId, { wait: firstName }).then((how) => `${how ? 'OK  ' : 'FAIL'} сайт видит слой приложения — ${how || 'нет'}`),
              peer(server, cookie, fileId, { add: 'С сайта' }).then((how) => `${how ? 'OK  ' : 'FAIL'} сайт правит тот же файл — ${how || 'нет'}`),
              peer(server, cookie, fileId, { wait: 'Эллипс' }).then((how) => `${how === 'вживую' ? 'OK  ' : 'FAIL'} правка приложения приходит на сайт сразу — ${how || 'нет'}`),
            );
          } else if (l.startsWith('INFO DREW ')) {
            srv.kill();
          } else if (l.startsWith('INFO OFFLINE ')) {
            srv = startServer(scr, port, log);
          }
        },
      })),
    );
    out.push(...(await Promise.all(steps)));
    const file = await (await fetch(`${server}/api/files/${fileId}`, { headers: { cookie, 'X-CS': '1' } })).json();
    const names = JSON.parse(typeof file.snapshot === 'string' ? file.snapshot : JSON.stringify(file.snapshot)).nodes.filter((n) => n.type === 'RECTANGLE' || n.type === 'ELLIPSE').map((n) => n.props.name);
    out.push(`${names.length === 4 ? 'OK  ' : 'FAIL'} на сервере все правки обоих — ${names.join(', ')}`);

    out.push(...(await run('sync-after', '/', scr, { server })));
    return out;
  } finally {
    srv.kill();
  }
}

async function update(scr) {
  const out = [];
  const dir = join(scr, 'update');
  // A key of the run's own: builds 900 and 901 are never signed with the real key (a signed test build
  // put on a broken-into server would be taken by every installed app).
  const env = { ...process.env, CS_MAC_UPDATE_KEY: join(dir, 'throwaway-key.pem') };
  const builder = (n, extra) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'tools/build-macos.mjs'), '--skip-web', '--build', String(n), '--out', join(dir, String(n)), ...extra], { encoding: 'utf8', env });
  for (const [n, extra] of [[900, []], [901, ['--dmg', '--notes', 'Проверка обновления']]]) {
    const b = builder(n, extra);
    if (b.status !== 0) return [`FAIL update — сборка ${n} не собралась: ${(b.stderr || b.stdout).slice(-300)}`];
  }
  // The old build where a person keeps it.
  const apps = join(dir, 'Программы');
  await mkdir(apps, { recursive: true });
  const installed = join(apps, 'Симметрика.app');
  spawnSync('ditto', [join(dir, '900', 'Симметрика.app'), installed]);
  const feedFile = join(dir, '901', 'downloads/macos/latest.json');
  const good = await readFile(feedFile, 'utf8');
  // A forged one: the same archive, a signature of other bytes.
  const forged = JSON.stringify({ ...JSON.parse(good), signature: Buffer.alloc(64, 7).toString('base64') });
  const port = 18091;
  const server = `http://127.0.0.1:${port}`;
  const log = [];
  const srv = startServer(scr, port, log, { CS_DOWNLOADS: join(dir, '901', 'downloads') });
  try {
    if (!(await until(async () => (await fetch(`${server}/api/health`)).ok, 15_000))) return ['FAIL update — сервер не запустился'];
    appBinary = join(installed, 'Contents/MacOS/Simmetrika');
    const lines = await run('update', '/', scr, {
      server,
      onLine: (l) => {
        if (l === 'INFO TAMPER') writeFileSync(feedFile, forged);
        if (l === 'INFO RESTORE') writeFileSync(feedFile, good);
      },
    });
    out.push(...lines.filter((l) => !/^INFO (TAMPER|RESTORE|INSTALL)/.test(l) && !/не перезапустило/.test(l)));
    const plistBuild = () => spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleVersion', join(installed, 'Contents/Info.plist')], { encoding: 'utf8' }).stdout.trim();
    const now = plistBuild();
    out.push(`${now === '901' ? 'OK  ' : 'FAIL'} на месте старой — новая сборка — CFBundleVersion ${now}`);
    // Started again by itself: the new binary runs from the same place.
    const again = await until(() => spawnSync('pgrep', ['-f', join(installed, 'Contents/MacOS/Simmetrika')]).status === 0, 15_000);
    out.push(`${again ? 'OK  ' : 'FAIL'} приложение перезапустилось само`);
    spawnSync('pkill', ['-f', join(installed, 'Contents/MacOS/Simmetrika')]);
    const leftovers = (await readdir(apps)).filter((f) => f !== 'Симметрика.app');
    out.push(`${leftovers.length === 0 ? 'OK  ' : 'FAIL'} старая копия убрана — ${leftovers.join(', ') || 'ничего лишнего'}`);
    // Nothing signed is left behind: the run's builds and key go.
    await rm(dir, { recursive: true, force: true });
    return out;
  } finally {
    appBinary = APP;
    srv.kill();
  }
}

const failed = all.filter((l) => l.startsWith('FAIL')).length;
console.log(`\n${all.filter((l) => l.startsWith('OK')).length} OK, ${failed} FAIL. Снимки и загрузки: ${scr}`);
process.exitCode = failed ? 1 : 0;
