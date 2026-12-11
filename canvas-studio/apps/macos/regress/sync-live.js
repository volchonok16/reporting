// Sync: a new file of the signed-in app on the server; the site's tab (the runner's peer) and the app see
// each other's edits at once; an edit made while the server is down goes there when it is back.
await until(() => document.querySelector('canvas') && app() && app().editor, 15000); await settle(1500);
const status = () => document.querySelector('.save-status')?.innerText ?? '';
const id = new URLSearchParams(location.search).get('file');
const r = await draw('r');
const synced = await until(() => /Сохранено на сервере/.test(status()), 10000);
check('файл приложения сохранён на сервере', synced, `«${status()}»`);
await drive({ op: 'log', text: 'FILE ' + id + ' ' + doc().get(r, 'name') });
// A link to send leads to the server's site, not to simmetrika://app.
const link = (await import('/packages/editor/src/cloud.js')).sharing.url(id, 'token');
check('ссылка «Поделиться» ведёт на сайт сервера', link.startsWith(ACCOUNT.server + '/?file='), link);
const came = await until(() => kids().some((k) => doc().get(k, 'name') === 'С сайта'), 40000);
check('правка с сайта приходит в приложение сразу', came, kids().map((k) => doc().get(k, 'name')).join(', '));
await wait(3000);
const e = await draw('o', 200, 0);
await drive({ op: 'log', text: 'DREW ' + doc().get(e, 'name') });
await wait(5000);
await draw('r', 0, 160); await settle(800);
const off = status();
await drive({ op: 'log', text: 'OFFLINE ' + off });
check('без сервера правка ждёт, статус «Нет связи. Правки отправятся при подключении»', nodes() === 4 && /^Нет связи. Правки отправятся при подключении$/.test(off), `«${off}», слоёв ${nodes()}`);
const back = await until(() => /Сохранено на сервере/.test(status()), 60000);
check('сервер вернулся — правка ушла сама', back, `«${status()}»`);
await wait(1500);
return results.join('\n');
