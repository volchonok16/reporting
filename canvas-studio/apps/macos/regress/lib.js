// Regress of the macOS app (tools/regress-macos.mjs): helpers each suite starts with. drive() — real mouse
// and keys through macOS (apps/macos/Sources/Drive.swift); SCR — the run's folder (files to open, pictures, downloads).
const drive = (m) => window.webkit.messageHandlers.drive.postMessage(m);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Two frames — or 100 ms: a window behind another draws no frames at all (WebKit pauses them), and the wait would never end.
const frame = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), wait(100)]);
const settle = async (ms = 250) => { await frame(); await wait(ms); };
const app = () => window.canvasStudio;
const ed = () => app().editor;
const doc = () => ed().doc;
const kids = () => doc().children(ed().pageId);
const nodes = () => kids().length;
const canvasRect = () => { const c = document.querySelector('canvas'); const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
const snapCanvas = async () => (await drive({ op: 'snap', ...canvasRect() })).hash;
const center = () => { const c = canvasRect(); return { x: c.x + c.w / 2, y: c.y + c.h / 2 }; };
/** The screen point of a node's centre. */
const at = (id) => { const c = canvasRect(); const b = ed().bounds ? ed().bounds(id) : null; const x = doc().get(id, 'x'), y = doc().get(id, 'y'), w = doc().get(id, 'width'), h = doc().get(id, 'height'); const p = ed().viewport.worldToScreen({ x: x + w / 2, y: y + h / 2 }); return { x: c.x + p.x, y: c.y + p.y }; };
const until = async (fn, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch {} await wait(100); } return false; };
const results = [];
const check = (name, ok, detail = '') => results.push((ok ? 'OK   ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
const step = async (name, fn) => { await drive({ op: 'log', text: '… ' + name }); try { await fn(); } catch (e) { results.push('FAIL ' + name + ' — исключение: ' + (e && e.message || e)); } };
const clear = async () => { await drive({ op: 'key', key: 'Escape' }); await drive({ op: 'key', key: 'a', mods: ['cmd'] }); await drive({ op: 'key', key: 'Backspace' }); await settle(); };
const draw = async (key, dx = 0, dy = 0) => { const c = center(); await drive({ op: 'key', key }); await drive({ op: 'drag', x: c.x - 80 + dx, y: c.y - 50 + dy, x2: c.x + 80 + dx, y2: c.y + 50 + dy }); await settle(); return kids().at(-1); };
