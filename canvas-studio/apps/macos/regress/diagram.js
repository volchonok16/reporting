await until(() => document.querySelector('canvas') && app(), 15000); await settle(1500);
await step('схема', async () => {
  const s0 = await drive({ op: 'snap', file: SCR + '/diagram0.png' });
  const area = document.querySelector('textarea, [contenteditable=true], .cm-content');
  check('у схемы есть поле текста', !!area, area ? area.className || area.tagName : '');
  if (!area) return;
  const r = area.getBoundingClientRect();
  await drive({ op: 'click', x: r.x + 40, y: r.y + 20 }); await settle();
  await drive({ op: 'key', key: 'a', mods: ['cmd'] });
  await drive({ op: 'type', text: 'Старт\n  Шаг один\n  Шаг два' }); await settle(1500);
  const s1 = await drive({ op: 'snap', file: SCR + '/diagram1.png' });
  check('набор текста схемы меняет картинку', s1.hash !== s0.hash, (area.value ?? area.innerText).slice(0, 40));
});
return results.join('\n');
