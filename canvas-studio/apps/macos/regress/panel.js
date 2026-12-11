// The calmer properties panel (UI-005…008) on the example file: «Сохранено» fades, pages fold, auto layout's
// «Ещё», padding in pairs (writes both sides) and per side, the wrap icon (one undo step).
await until(() => document.querySelector('canvas') && app() && app().editor && kids().length > 0, 15000); await settle(2500);
const deep = (id) => doc().children(id) ?? [];
// A frame with auto layout and even padding: the pairs.
let al = null;
const walk = (id) => { if (!al && doc().type(id) === 'FRAME' && doc().get(id, 'layoutMode') !== 'NONE' && doc().get(id, 'paddingLeft') === doc().get(id, 'paddingRight') && doc().get(id, 'paddingTop') === doc().get(id, 'paddingBottom') && doc().get(id, 'paddingLeft') > 0) al = id; for (const k of deep(id)) walk(k); };
for (const k of kids()) walk(k);
ed().setSelection([al]); await settle(3500);
await drive({ op: 'snap', file: SCR + '/ui-dark.png' });
const st = document.querySelector('.save-status');
results.push('OK al=' + doc().get(al, 'name') + ' status="' + st.innerText + '" quiet=' + st.classList.contains('quiet') + ' pages-folded=' + !!document.querySelector('.pages-section.folded') + ' title=' + document.querySelector('.pages-title').innerText);
// Open the pages and the «Ещё».
const fold = document.querySelector('.pages-fold'); let q = fold.getBoundingClientRect(); await drive({ op: 'click', x: q.x + 10, y: q.y + q.height / 2 }); await settle(400);
results.push('OK pages open=' + !document.querySelector('.pages-section.folded') + ' items=' + document.querySelectorAll('.page-item').length);
await drive({ op: 'click', x: q.x + 10, y: q.y + q.height / 2 }); await settle(400);
const more = [...document.querySelectorAll('.properties-panel summary')].find((e) => e.innerText.trim() === 'Ещё');
more.scrollIntoView({ block: 'center' }); await settle(200);
q = more.getBoundingClientRect(); await drive({ op: 'click', x: q.x + 10, y: q.y + q.height / 2 }); await settle(400);
results.push('OK more: ' + more.parentElement.innerText.replace(/\n+/g, ' | '));
await drive({ op: 'snap', file: SCR + '/ui-more.png' });
// Pairs → split → pairs; the wrap direction.
const split = document.querySelector('.padding-split'); split.scrollIntoView({ block: 'center' }); await settle(200); q = split.getBoundingClientRect(); await drive({ op: 'click', x: q.x + q.width / 2, y: q.y + q.height / 2 }); await settle(400);
results.push('OK split fields=' + document.querySelectorAll('.properties-panel .grid-2 .number-field').length);
document.querySelector('.padding-split').click(); await settle(300);
const across = document.querySelector('.padding-across input'); across.scrollIntoView({ block: 'center' }); await settle(200);
const before = [doc().get(al, 'paddingLeft'), doc().get(al, 'paddingRight')];
q = across.getBoundingClientRect(); await drive({ op: 'click', x: q.x + q.width / 2, y: q.y + q.height / 2 }); await drive({ op: 'key', key: 'a', mods: ['cmd'] }); await drive({ op: 'type', text: '24\n' }); await settle(300);
results.push((doc().get(al, 'paddingLeft') === 24 && doc().get(al, 'paddingRight') === 24 ? 'OK ' : 'FAIL ') + 'pair writes both: ' + before + ' → ' + [doc().get(al, 'paddingLeft'), doc().get(al, 'paddingRight')]);

const wrapBtn = document.querySelectorAll('.layout-direction .segment')[2]; wrapBtn?.scrollIntoView({ block: 'center' }); await settle(200);
if (!wrapBtn) return results.join('\n'); q = wrapBtn.getBoundingClientRect(); await drive({ op: 'click', x: q.x + q.width / 2, y: q.y + q.height / 2 }); await settle(400);
results.push((doc().get(al, 'layoutMode') === 'HORIZONTAL' && doc().get(al, 'layoutWrap') ? 'OK ' : 'FAIL ') + 'wrap icon → row+wrap; rows fields: ' + !!document.querySelector('.properties-panel').innerText.includes('Между строками'));
await drive({ op: 'key', key: 'z', mods: ['cmd'] }); await settle(300);
results.push('OK undo wrap: mode=' + doc().get(al, 'layoutMode') + ' wrap=' + doc().get(al, 'layoutWrap'));
document.documentElement.dataset.theme = 'light'; await settle(800);
await drive({ op: 'snap', file: SCR + '/ui-light.png' });
return results.join('\n');
