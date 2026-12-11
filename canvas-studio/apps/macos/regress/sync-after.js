// Sync, after a relaunch: still signed in, previews from the server, signing out.
await until(() => document.querySelector('.home-main, .home'), 15000); await settle(1500);
const me = await (await fetch('/api/me', { headers: { 'X-CS': '1' } })).json().catch(() => null);
check('вход сохранился после перезапуска', !!me?.user, me?.user?.email ?? 'нет');
const thumbs = [...document.querySelectorAll('.home-main img')].filter((i) => i.complete && i.naturalWidth > 0).length;
check('превью файлов с сервера видны', thumbs > 0, `картинок ${thumbs}`);
await drive({ op: 'snap', file: SCR + '/home-cloud.png' });
// «Открыть ссылку…» (⌘L): its window, then what it does with a link someone sent.
await drive({ op: 'key', key: 'l', mods: ['cmd'] }); await settle(500);
const sheet = await drive({ op: 'sheet' });
await drive({ op: 'key', key: 'Escape' }); await settle(400);
check('⌘L → окно «Открыть ссылку», Esc закрывает', sheet && !(await drive({ op: 'sheet' })));
const list = await (await fetch('/api/files', { headers: { 'X-CS': '1' } })).json();
const file = (list.files ?? list)[0];
const link = (await import('/packages/editor/src/cloud.js')).sharing.url(file.id, null);
const w0 = (await drive({ op: 'windows' })).length;
const opened = await drive({ op: 'openLink', text: '  ' + link + '\n' });
const came = await until(async () => (await drive({ op: 'windows' })).some((t) => t.startsWith(file.name)), 10000);
check('ссылка на файл сервера → файл в новом окне', opened.includes('file=' + file.id) && came && (await drive({ op: 'windows' })).length === w0 + 1, opened + ' · ' + JSON.stringify(await drive({ op: 'windows' })));
const answers = [];
for (const text of ['привет', ACCOUNT.server + '/', 'https://example.com/?file=abc123']) answers.push((await drive({ op: 'openLink', text })).replace(/^error: /, '').slice(0, 40));
check('не ссылка, без файла, чужой сервер — понятный ответ', answers.every((a) => !a.startsWith('simmetrika:')) && /Это не ссылка/.test(answers[0]) && /нет файла/.test(answers[1]) && /example\.com/.test(answers[2]), answers.join(' | '));
// Other people's scripts (the HTML import sandbox) attack: the app's bridges and the API with the person's sign-in.
const attack = await new Promise((res) => {
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts');
  f.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px';
  const t = setTimeout(() => res({ timeout: true }), 8000);
  addEventListener('message', (e) => {
    if (e.source !== f.contentWindow || !e.data) return;
    if (e.data.h2d && e.data.kind === 'sandbox') {
      f.contentWindow.postMessage({ h2dLoad: `<script>(async () => {
        const out = { bridges: Object.keys((window.webkit && window.webkit.messageHandlers) || {}) };
        try { out.drive = await window.webkit.messageHandlers.drive.postMessage({ op: 'windows' }); } catch (e) { out.drive = 'refused: ' + e; }
        try { window.webkit.messageHandlers.csSocket.postMessage({ op: 'open', id: 99, path: '/api/live/x' }); out.socket = 'sent'; } catch (e) { out.socket = 'no: ' + e; }
        try { const r = await fetch('simmetrika://app/api/me', { credentials: 'include' }); out.me = r.status + ' ' + (await r.text()).slice(0, 40); } catch (e) { out.me = 'blocked'; }
        try { const r = await fetch('simmetrika://app/api/me', { mode: 'no-cors' }); out.meNoCors = r.type + ' ' + r.status; } catch (e) { out.meNoCors = 'blocked'; }
        parent.postMessage({ attack: out }, '*');
      })()<\/script>` }, '*');
    } else if (e.data.attack) { clearTimeout(t); res(e.data.attack); }
  });
  f.src = '/html-sandbox?v=attack'; document.body.append(f);
});
await drive({ op: 'log', text: 'атака из песочницы: ' + JSON.stringify(attack).slice(0, 300) });
check('песочница не управляет приложением (мост «drive»)', /refused/.test(String(attack.drive)), String(attack.drive).slice(0, 60));
check('песочница не читает /api с правами человека', !/200/.test(String(attack.me)) && !/mac\.local|regress/.test(String(attack.me)), String(attack.me) + ' · no-cors ' + attack.meNoCors);
const own = await fetch('/api/me', { headers: { 'X-CS': '1' } });
check('сам редактор /api читает', own.ok, String(own.status));
const r = await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-CS': '1' } });
const after = await fetch('/api/me', { headers: { 'X-CS': '1' } });
check('выход: сервер больше не узнаёт приложение', r.ok && after.status === 401, `logout ${r.status}, me ${after.status}`);
return results.join('\n');
