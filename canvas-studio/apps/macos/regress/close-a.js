// ⌘W right after an edit (tools/regress-macos.mjs): the file id goes to the clipboard for close-b.js, then the window closes.
await until(() => document.querySelector('canvas') && app() && app().editor, 15000); await settle(800);
const c = center();
await drive({ op: 'key', key: 'r' });
await drive({ op: 'drag', x: c.x - 80, y: c.y - 50, x2: c.x + 80, y2: c.y + 50 });

await drive({ op: 'pasteboard', text: new URLSearchParams(location.search).get('file') + ' ' + nodes() });
// At once, as a person closing the window right after the last edit.
await drive({ op: 'key', key: 'w', mods: ['cmd'] });
await wait(10000);
return 'окно не закрылось';
