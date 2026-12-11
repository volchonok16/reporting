// Sync (tools/regress-macos.mjs sync), page 1 of signing in: the app not signed in shows its own files and «Войти».
await until(() => document.querySelector('.home-main, .home'), 15000); await settle(800);
const signIn = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Войти');
await drive({ op: 'log', text: (signIn && !document.querySelector('.lp, .landing') ? 'OK   ' : 'FAIL ') + 'без входа: свои файлы и «Войти» (не лендинг) — ' + document.body.innerText.slice(0, 60).replace(/\n/g, ' / ') });
const r = signIn.getBoundingClientRect();
await drive({ op: 'click', x: r.x + r.width / 2, y: r.y + r.height / 2 });
await wait(10000);
return 'FAIL «Войти» не открыл вход';
