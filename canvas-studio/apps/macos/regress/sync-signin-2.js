// Sync, page 2 of signing in: the sign-in screen, typed as a person (ACCOUNT from the runner).
await until(() => document.querySelector('input[type=email], input[type=password]'), 8000); await settle(500);
await drive({ op: 'snap', file: SCR + '/auth.png' });
const email = document.querySelector('input[type=email]'), pass = document.querySelector('input[type=password]');
const q = (el) => { const b = el.getBoundingClientRect(); return { x: b.x + 20, y: b.y + b.height / 2 }; };
await drive({ op: 'click', ...q(email) }); await drive({ op: 'type', text: ACCOUNT.email });
await drive({ op: 'click', ...q(pass) }); await drive({ op: 'type', text: ACCOUNT.password });
await drive({ op: 'key', key: 'Enter' });
const ok = await until(async () => (await fetch('/api/me', { headers: { 'X-CS': '1' } })).ok, 8000);
await settle(2000);
await drive({ op: 'snap', file: SCR + '/signed.png' });
check('вход через приложение', ok, document.body.innerText.slice(0, 120).replace(/\n/g, ' / '));
return results.join('\n');
