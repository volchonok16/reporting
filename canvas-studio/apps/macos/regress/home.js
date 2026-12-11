await until(() => document.querySelector('.home-main, .home'), 15000); await settle(800);
await step('стартовый экран', async () => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Новый файл' || (b.innerText.length < 20 && b.innerText.trim().endsWith('Новый файл')));
  if (!btn) return check('«Новый файл» на месте', false);
  const r = btn.getBoundingClientRect();
  await drive({ op: 'click', x: r.x + r.width / 2, y: r.y + r.height / 2 }); await settle(500);
  const menu = document.querySelector('.menu-layer:not([hidden])');
  check('«Новый файл» → меню видов', !!menu || /Макет/.test(document.body.innerText), menu ? menu.innerText.split('\n').slice(0, 4).join(' / ') : '');
  await drive({ op: 'key', key: 'Escape' }); await settle();
  const w0 = (await drive({ op: 'windows' })).length;
  await drive({ op: 'key', key: 'n', mods: ['cmd', 'shift'] }); await settle(1500);
  check('⌘⇧N → новое окно', (await drive({ op: 'windows' })).length === w0 + 1, JSON.stringify(await drive({ op: 'windows' })));
  const s = [...document.querySelectorAll('.home-nav-item')].find((b) => /Настройки/.test(b.innerText));
  if (s) { const q = s.getBoundingClientRect(); await drive({ op: 'click', x: q.x + 20, y: q.y + q.height / 2 }); await settle(500); }
  const dlg = await until(() => document.querySelector('dialog[open], .settings-dialog, [role=dialog]'), 3000) && document.querySelector('dialog[open], .settings-dialog, [role=dialog]');
  check('«Настройки» открываются', !!dlg, dlg ? dlg.innerText.split('\n').slice(0, 2).join(' / ') : '');
  await drive({ op: 'snap', file: SCR + '/settings.png' });
  await drive({ op: 'key', key: 'Escape' }); await settle();
});
return results.join('\n');
