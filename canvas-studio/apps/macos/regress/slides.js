await until(() => document.querySelector('canvas') && app() && app().editor, 15000); await settle(800);
await step('презентация', async () => {
  const before = await drive({ op: 'snap' });
  await drive({ op: 'snap', file: SCR + '/slides.png' });
  const slides = () => document.querySelectorAll('.slides-panel .slide-thumb, .slides-panel [data-slide], .slides-panel li').length;
  const n0 = slides(); const k0 = kids().length;
  const add = [...document.querySelectorAll('.slides-panel button')].find((b) => b.innerText.trim() === 'Слайд');
  const r = add.getBoundingClientRect();
  await drive({ op: 'click', x: r.x + r.width / 2, y: r.y + r.height / 2 }); await settle(600);
  // The layouts of a new slide: «Заголовок и текст».
  const tile = [...document.querySelectorAll('button, [role=button], li, div')].filter((e) => e.offsetParent && e.innerText?.trim() === 'Заголовок и текст').at(-1);
  const menu = !!tile;
  if (tile) { const q = tile.getBoundingClientRect(); await drive({ op: 'click', x: q.x + q.width / 2, y: q.y + q.height / 2 }); await settle(600); }
  check('«+ Слайд» добавляет слайд', kids().length === k0 + 1, `слайдов ${k0}→${kids().length}${menu ? ', через меню макетов' : ''}`);
  await drive({ op: 'key', key: 'Enter', mods: ['cmd', 'alt'] });
  const shown = await until(() => !!document.querySelector('.slideshow, .presenter, .slides-show, .prototype-player, [class*=show]:not(.boot)'), 4000);
  await settle(500);
  await drive({ op: 'snap', file: SCR + '/slideshow.png' });
  check('⌘⌥Enter → показ', shown);
  await drive({ op: 'key', key: 'Escape' }); await settle(400);
});
return results.join('\n');
