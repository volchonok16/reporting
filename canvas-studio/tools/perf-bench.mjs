// Perf bench (PERF-008): real files opened in the editor of one or more running servers (`--dev`, e.g. this
// version and an older one from a git worktree), in Chromium (CPU ×4, a modest laptop) and WebKit (Safari's
// engine). Measured: opening, frames while panning, zooming and dragging, an edit's way to the screen.
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs node tools/perf-bench.mjs <out.json> now=http://127.0.0.1:8080 [old=…] -- <file> …
// Playwright is not a dependency of the project: point PLAYWRIGHT at a local installation.
// PERF_BROWSER=chromium|webkit selects one browser. CHROMIUM_EXECUTABLE selects a local browser. PERF_GPU=0 forces Canvas 2D.
// PERF_POINTER_STEPS adds intermediate mouse moves in each drag step.
const { chromium, webkit } = await import(process.env.PLAYWRIGHT ?? 'playwright');
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const out = args.shift();
const split = args.indexOf('--');
const versions = args.slice(0, split).map((a) => a.split('='));
const files = args.slice(split + 1);
const RUNS = [
  ['chromium×4', chromium, 4],
  ['webkit', webkit, 1],
];

const stats = (iv) => {
  if (!iv.length) return null;
  const s = [...iv].sort((a, b) => a - b);
  const total = iv.reduce((a, b) => a + b, 0);
  return { fps: Math.round((iv.length / total) * 1000), p95: Math.round(s[Math.floor(s.length * 0.95)]), max: Math.round(s.at(-1)), long: iv.filter((x) => x > 50).length };
};

async function measure(page, file) {
  const fig = file.endsWith('.fig');
  const previousFile = await page.evaluate(() => new URLSearchParams(location.search).get('file'));
  const t0 = Date.now();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15000 }), page.evaluate((id) => { const a = window.canvasStudio; return a.runCommand ? a.runCommand(id) : a.commands.find((c) => c.id === id).run(); }, fig ? 'file.importFig' : 'file.importNative')]);
  await chooser.setFiles(file);
  await page.waitForFunction((previous) => {
    const e = window.canvasStudio?.editor;
    return e && new URLSearchParams(location.search).get('file') !== previous && e.doc.children(e.pageId).length > 0 && !document.querySelector('.boot');
  }, previousFile, { timeout: 120000 });
  const report = page.getByRole('button', { name: 'Готово', exact: true });
  if (await report.isVisible()) await report.click();
  // Drawn: two frames after the document is there.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const open = Date.now() - t0;
  await page.waitForTimeout(1500);
  const nodes = await page.evaluate(() => {
    const e = window.canvasStudio.editor;
    let n = 0;
    const walk = (id) => { n++; for (const c of e.doc.children(id) ?? []) walk(c); };
    walk(e.pageId);
    return n;
  });
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(800);
  const box = await page.evaluate(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const rec = async (fn) => {
    await page.evaluate(() => { window.__iv = []; let last = performance.now(); window.__on = true; const tick = (t) => { window.__iv.push(t - last); last = t; if (window.__on) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    await fn();
    await page.waitForTimeout(150);
    return stats(await page.evaluate(() => { window.__on = false; return window.__iv.slice(1); }));
  };
  await page.mouse.move(cx, cy);
  const pan = await rec(async () => { for (let i = 0; i < 60; i++) { await page.mouse.wheel(0, i < 30 ? 40 : -40); await page.waitForTimeout(16); } });
  const zoom = await rec(async () => {
    await page.keyboard.down('Control');
    for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, i < 15 ? -20 : 20); await page.waitForTimeout(16); }
    await page.keyboard.up('Control');
  });
  // Drag the largest top-level layer by 300 px, as a hand would.
  await page.evaluate(() => {
    const { editor, canvas } = window.canvasStudio;
    const d = editor.doc;
    const ids = d.children(editor.pageId);
    const id = ids.slice().sort((a, b) => d.get(b, 'width') * d.get(b, 'height') - d.get(a, 'width') * d.get(a, 'height'))[0];
    const bounds = editor.scene.bounds(id);
    const r = canvas.canvas.getBoundingClientRect();
    editor.setSelection([id]);
    editor.viewport.fit(bounds, r.width, r.height, 64);
    editor.requestViewport();
  });
  await page.waitForTimeout(300);
  const at = await page.evaluate(() => {
    const { editor, canvas } = window.canvasStudio;
    const bounds = editor.scene.bounds(editor.selection[0]);
    const r = canvas.canvas.getBoundingClientRect();
    const p = editor.viewport.worldToScreen({ x: bounds.x + bounds.width * 0.35, y: bounds.y + bounds.height * 0.5 });
    return { x: r.x + p.x, y: r.y + p.y };
  });
  await page.mouse.move(at.x, at.y);
  await page.evaluate(() => {
    const { editor, canvas } = window.canvasStudio;
    const selected = editor.selection[0];
    const origin = editor.worldOrigin(selected);
    const original = canvas.render;
    const pointerMove = canvas.onPointerMove;
    const pointerWork = [];
    const pointerWorkPerFrame = [];
    let pendingWork = 0;
    let dragStartWork = null;
    let firstInput = null;
    let firstRenderMs = null;
    let firstRenderWorkMs = null;
    let firstBackend = null;
    let handoffWorkMs = null;
    const start = () => { firstInput = performance.now(); };
    canvas.canvas.addEventListener('pointermove', start, { capture: true, once: true });
    canvas.onPointerMove = function (event) {
      const mode = this.mode.kind;
      const began = performance.now();
      pointerMove.call(this, event);
      if (mode === 'pending-move' || mode === 'move') {
        const duration = performance.now() - began;
        if (mode === 'pending-move' && this.mode.kind === 'move') dragStartWork = duration;
        pointerWork.push(duration);
        pendingWork += duration;
      }
    };
    canvas.render = function (...args) {
      if (pendingWork) pointerWorkPerFrame.push(pendingWork);
      pendingWork = 0;
      const began = performance.now();
      original.apply(this, args);
      if (firstInput === null || this.mode.kind !== 'move') return;
      const backend = this.tiles && !this.tiles.canvas.hidden ? 'webgl' : 'canvas2d';
      const ended = performance.now();
      const workMs = Math.round((ended - began) * 10) / 10;
      if (firstRenderMs !== null) {
        if (firstBackend === 'canvas2d' && backend === 'webgl') handoffWorkMs ??= workMs;
        return;
      }
      const at = editor.worldOrigin(selected);
      if (at.x !== origin.x || at.y !== origin.y) {
        firstRenderMs = Math.round((ended - firstInput) * 10) / 10;
        firstRenderWorkMs = workMs;
        firstBackend = backend;
      }
    };
    window.__finishDragProbe = () => {
      canvas.canvas.removeEventListener('pointermove', start, true);
      canvas.render = original;
      canvas.onPointerMove = pointerMove;
      const round = (ms) => Math.round(ms * 100) / 100;
      const p95 = (values) => round(values.slice().sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? 0);
      // Time to the first changed canvas render on the main thread.
      return { firstRenderMs, firstRenderWorkMs, firstBackend, handoffWorkMs, pointerEvents: pointerWork.length,
        dragStartWorkMs: dragStartWork === null ? null : round(dragStartWork), pointerP95: p95(pointerWork),
        pointerWorkPerFrameP95: p95(pointerWorkPerFrame) };
    };
  });
  const drag = await rec(async () => {
    await page.mouse.down();
    for (let i = 1; i <= 40; i++) {
      await page.mouse.move(at.x + i * 7, at.y + i * 3, { steps: Number(process.env.PERF_POINTER_STEPS ?? 1) });
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
  });
  const firstFrame = await page.evaluate(() => window.__finishDragProbe());
  if (firstFrame.firstRenderMs === null) throw new Error('The drag did not reach a changed canvas render');
  // An edit's way to the screen: 20 small changes, each until it is drawn.
  const edit = await page.evaluate(async () => {
    const e = window.canvasStudio.editor; const d = e.doc; const id = e.selection[0];
    const t = [];
    for (let i = 0; i < 20; i++) {
      const s = performance.now();
      e.commit('bench', (tx) => tx.set(id, 'x', d.get(id, 'x') + 1));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      t.push(performance.now() - s);
    }
    t.sort((a, b) => a - b);
    return { p50: Math.round(t[10]), p95: Math.round(t[18]), max: Math.round(t[19]) };
  });
  const workflow = await page.evaluate(async () => {
    const { editor } = window.canvasStudio;
    const ids = editor.doc.children(editor.pageId).slice(0, 50);
    const search = document.querySelector('.layers-search');
    const afterPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const measure = async (action) => {
      const before = performance.now();
      action();
      await afterPaint();
      return Math.round(performance.now() - before);
    };
    const query = String(editor.doc.get(ids[0], 'name')).slice(0, 8);
    const searchMs = await measure(() => {
      search.value = query;
      search.dispatchEvent(new Event('input'));
    });
    search.value = '';
    search.dispatchEvent(new Event('input'));
    const multiSelectMs = await measure(() => editor.setSelection(ids));
    const first = ids[0];
    editor.commit('benchmark edit', (tx) => tx.set(first, 'name', String(editor.doc.get(first, 'name')) + ' •'));
    await afterPaint();
    const undoMs = await measure(() => editor.undo());
    return { searchMs, multiSelectMs, selected: ids.length, undoMs };
  });
  return { file: basename(file), nodes, open, pan, zoom, drag: { ...drag, ...firstFrame }, edit, workflow };
}

const results = [];
for (const [run, type, cpu] of RUNS) {
  if (process.env.PERF_BROWSER && type.name() !== process.env.PERF_BROWSER) continue;
  const browser = await type.launch(type === chromium ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {});
  for (const [version, base] of versions) {
    for (const file of files) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      await ctx.addInitScript(() => { try { localStorage.setItem('cs.mode', 'local'); } catch {} });
      const page = await ctx.newPage();
      if (cpu > 1) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu }); }
      page.on('dialog', (d) => d.accept().catch(() => {}));
      try {
        await page.goto(base + '/?new=1' + (process.env.PERF_GPU === '0' ? '&gpu=0' : ''), { waitUntil: 'load' });
        await page.waitForFunction(() => window.canvasStudio?.editor, null, { timeout: 60000 });
        await page.waitForTimeout(1000);
        const r = await measure(page, file);
        results.push({ run, version, ...r });
        console.log(JSON.stringify({ run, version, ...r }));
      } catch (err) {
        results.push({ run, version, file: basename(file), error: String(err.message || err).slice(0, 200) });
        console.log('ERR', run, version, basename(file), String(err.message || err).slice(0, 200));
      }
      await ctx.close();
      writeFileSync(out, JSON.stringify(results, null, 1));
    }
  }
  await browser.close();
}
