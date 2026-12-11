await until(() => document.querySelector('canvas') && app() && app().editor, 15000); await settle(800);
await step('доска', async () => {
  // A new board offers templates over the canvas, a moment after it opens: waited for, closed as a person would, by Esc.
  await until(() => document.querySelector('.tpl-grid'), 5000); await settle(300);
  // BUG-176: «Мои шаблоны» stood flush with the window's edge, its empty note squeezed into one column.
  {
    const card = document.querySelector('.tpl-card').getBoundingClientRect();
    const head = document.querySelector('.tpl-own-head h3').getBoundingClientRect();
    const save = document.querySelector('.tpl-own-head button').getBoundingClientRect();
    const note = document.querySelector('.tpl-own > p, .tpl-own .tpl-card')?.getBoundingClientRect();
    const grid = document.querySelector('.tpl-grid').getBoundingClientRect();
    const cards = [...document.querySelectorAll('.tpl-grid:not(.tpl-own) .tpl-card')].map((c) => c.getBoundingClientRect());
    const right = Math.max(...cards.map((r) => r.right));
    check('шаблоны: «Мои шаблоны» по краю карточек', Math.abs(head.left - card.left) < 1.5 && Math.abs(save.right - right) < 1.5 && Math.abs(note.left - card.left) < 1.5 && (!document.querySelector('.tpl-own > p') || note.width > grid.width / 2), `карточка ${card.left}…${right}, заголовок ${head.left}, кнопка …${save.right}, текст ${note.left} ширина ${note.width}`);
    const d = document.querySelector('.tpl-dialog').getBoundingClientRect();
    await drive({ op: 'snap', x: d.x, y: d.y, w: d.width, h: d.height, file: '/tmp/cs-regress-templates.png' });
  }
  await drive({ op: 'key', key: 'Escape' });
  await until(() => !document.querySelector('.tpl-grid'), 3000); await settle(300);
  // The dock grouped by kind (6 Nov): move and hand in one list, stickers/table/code/link in another.
  {
    const groups = [...document.querySelectorAll('.tool-dock .tool-group')];
    const first = groups[0]; const chevron = first?.querySelector('.tool-chevron');
    chevron?.click(); await settle(200);
    const items = [...document.querySelectorAll('.tool-flyout .tool-flyout-label')].map((e) => e.textContent);
    await drive({ op: 'key', key: 'Escape' }); await settle(200);
    const insert = groups.find((g) => g.querySelector('.tool-chevron')?.getAttribute('aria-label')?.startsWith('Наклейки'));
    insert?.querySelector('.tool-chevron').click(); await settle(200);
    const items2 = [...document.querySelectorAll('.tool-flyout .tool-flyout-label')].map((e) => e.textContent);
    const fl = document.querySelector('.tool-flyout')?.getBoundingClientRect();
    const dock = document.querySelector('.tool-dock').getBoundingClientRect();
    if (fl) await drive({ op: 'snap', x: Math.min(fl.x, dock.x), y: fl.y, w: Math.max(fl.right, dock.right) - Math.min(fl.x, dock.x), h: dock.bottom - fl.y, file: '/tmp/cs-regress-dock.png' });
    await drive({ op: 'key', key: 'Escape' }); await settle(200);
    check('панель доски: перемещение и рука в одном списке', items.join('|') === 'Перемещение|Рука', items.join('|'));
    check('панель доски: наклейки, таблица, код, ссылка в одном списке', items2.join('|') === 'Наклейки и компоненты|Таблица|Блок кода|Ссылка', items2.join('|'));
    await drive({ op: 'key', key: 'h' }); await settle(100);
    const handOk = ed().tool === 'hand' && first.querySelector('.tool-button, button')?.classList.contains('active');
    await drive({ op: 'key', key: 'v' }); await settle(100);
    check('H → рука на кнопке списка, V → обратно', handOk && ed().tool === 'select', `инструмент ${ed().tool}`);
  }
  const c = center(); const n0 = nodes(); const s0 = await snapCanvas();
  await drive({ op: 'key', key: 's' });
  await drive({ op: 'click', x: c.x, y: c.y });
  await until(() => ed().editingText && document.activeElement?.tagName === 'TEXTAREA', 3000);
  await drive({ op: 'type', text: 'Идея' }); await settle();
  await drive({ op: 'key', key: 'Escape' }); await settle(400);
  const st = kids().at(-1);
  const texts = []; doc().store.walk(ed().pageId, (id) => { const t = doc().get(id, 'characters'); if (t) texts.push(t); });
  check(`S + щелчок + набор → стикер с текстом (инструмент ${ed().tool})`, nodes() === n0 + 1 && texts.includes('Идея') && (await snapCanvas()) !== s0, `слоёв ${n0}→${nodes()}, текст ${JSON.stringify(texts)}`);
  const p = at(st);
  const x0 = doc().get(st, 'x');
  await drive({ op: 'drag', x: p.x, y: p.y, x2: p.x + 150, y2: p.y + 40 }); await settle();
  check('стикер тянется сразу, без щелчка', Math.abs(doc().get(st, 'x') - x0 - 150 / ed().viewport.zoom) < 3, `x ${x0}→${doc().get(st, 'x')}`);
  await drive({ op: 'key', key: 'Enter', mods: ['cmd'] }); await settle(400);
  check('⌘Enter → стикер рядом', nodes() === n0 + 2, `слоёв ${nodes()}`);
  await drive({ op: 'pasteboard', text: 'Первое\nВторое\nТретье' });
  await drive({ op: 'key', key: 'Escape' });
  await drive({ op: 'key', key: 'v', mods: ['cmd'] });
  const ok = await until(() => nodes() === n0 + 5, 4000);
  check('⌘V трёх строк из буфера → три стикера', ok, `слоёв ${nodes()}`);
});
return results.join('\n');
