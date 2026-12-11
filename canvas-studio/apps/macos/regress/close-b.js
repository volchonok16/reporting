// After close-a.js: the file reopened in a fresh app — the rectangle drawn right before ⌘W is there.
await until(() => document.querySelector('canvas') && app() && app().editor, 15000); await settle(800);
check('⌘W сразу после правки → правка на месте после перезапуска', nodes() === 1 && doc().type(kids()[0]) === 'RECTANGLE', `слоёв ${nodes()} (${kids().map((k) => doc().type(k)).join(',')})`);
return results.join('\n');
