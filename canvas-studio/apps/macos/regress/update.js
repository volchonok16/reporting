// Updates (tools/regress-macos.mjs update): an old build of the app finds the newer one on its server,
// refuses an archive whose signature is not ours, then puts the real one in its place and starts again.
await until(() => document.querySelector('.home-main, .home'), 15000); await settle(500);
const found = await drive({ op: 'checkUpdate' });
check('старая сборка видит новую на сервере', found.current === 900 && found.available === 901, JSON.stringify(found));
await drive({ op: 'log', text: results.at(-1) });
await drive({ op: 'log', text: 'TAMPER' });
await wait(1500);
const refused = await drive({ op: 'installUpdate', relaunch: false });
check('подделка (чужая подпись) не ставится', String(refused).includes('Подпись обновления не совпала'), String(refused).slice(0, 80));
await drive({ op: 'log', text: results.at(-1) });
await drive({ op: 'log', text: 'RESTORE' });
await wait(1500);
await drive({ op: 'log', text: 'INSTALL' });
// The app replaces itself and quits: what follows is checked by the runner.
const answer = await drive({ op: 'installUpdate' });
return 'FAIL обновление не перезапустило приложение — ' + String(answer).slice(0, 120);
