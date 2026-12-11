await until(() => document.querySelector('canvas') && app() && app().editor, 15000);
await settle(500);

await step('инструменты', async () => {
  for (const [key, type] of [['r', 'RECTANGLE'], ['o', 'ELLIPSE'], ['f', 'FRAME']]) {
    const n0 = nodes(); const s0 = await snapCanvas();
    const id = await draw(key);
    check(`${key.toUpperCase()} + протянуть → ${type}`, nodes() === n0 + 1 && doc().type(id) === type && (await snapCanvas()) !== s0, `слоёв ${n0}→${nodes()}, тип ${doc().type(id)}`);
    await clear();
  }
});

await step('текст', async () => {
  const c = center();
  await drive({ op: 'key', key: 't' });
  await drive({ op: 'click', x: c.x, y: c.y }); await settle();
  await drive({ op: 'type', text: 'Привет, Mac' }); await settle();
  await drive({ op: 'key', key: 'Escape' }); await settle();
  const id = kids().find((k) => doc().type(k) === 'TEXT');
  check('T + щелчок + набор по-русски', !!id && doc().get(id, 'characters') === 'Привет, Mac', id ? JSON.stringify(doc().get(id, 'characters')) : 'нет текста');
  // Double click into the text, select all with ⌘A, type over.
  if (id) {
    const p = at(id);
    await drive({ op: 'click', x: p.x, y: p.y, count: 2 }); await settle();
    await drive({ op: 'key', key: 'a', mods: ['cmd'] });
    await drive({ op: 'type', text: 'Ок' }); await settle();
    await drive({ op: 'key', key: 'Escape' }); await settle();
    check('двойной щелчок, ⌘A в тексте, набор поверх', doc().get(id, 'characters') === 'Ок', JSON.stringify(doc().get(id, 'characters')));
  }
  await clear();
});

await step('буфер и правка', async () => {
  const id = await draw('r');
  await drive({ op: 'key', key: 'c', mods: ['cmd'] }); await settle();
  const pb = await drive({ op: 'readPasteboard' });
  check('⌘C кладёт в буфер macOS', pb.types.length > 0, pb.types.slice(0, 4).join(', '));
  const n0 = nodes();
  await drive({ op: 'key', key: 'v', mods: ['cmd'] }); await settle(400);
  check('⌘V вставляет копию', nodes() === n0 + 1, `слоёв ${n0}→${nodes()}`);
  await drive({ op: 'key', key: 'd', mods: ['cmd'] }); await settle();
  check('⌘D дублирует', nodes() === n0 + 2, `слоёв ${nodes()}`);
  await drive({ op: 'key', key: 'a', mods: ['cmd'] }); await settle();
  check('⌘A выделяет всё', ed().selection.size === nodes() || [...ed().selection].length === nodes(), `выделено ${[...ed().selection].length} из ${nodes()}`);
  await drive({ op: 'key', key: 'g', mods: ['cmd'] }); await settle();
  check('⌘G группирует', nodes() === 1 && doc().type(kids()[0]) === 'GROUP', `слоёв ${nodes()}, ${doc().type(kids()[0])}`);
  await drive({ op: 'key', key: 'x', mods: ['cmd'] }); await settle();
  check('⌘X вырезает', nodes() === 0, `слоёв ${nodes()}`);
  await drive({ op: 'key', key: 'v', mods: ['cmd'] }); await settle(400);
  check('⌘V после ⌘X', nodes() === 1, `слоёв ${nodes()}`);
  await drive({ op: 'key', key: 'Delete' }); await settle();
  check('Delete удаляет', nodes() === 0, `слоёв ${nodes()}`);
  await clear();
});

await step('вставка из других программ', async () => {
  await drive({ op: 'pasteboard', text: 'Текст из Заметок' });
  const c = center(); await drive({ op: 'click', x: c.x, y: c.y }); await settle();
  await drive({ op: 'key', key: 'v', mods: ['cmd'] });
  await until(() => kids().some((k) => doc().type(k) === 'TEXT'), 4000); await settle();
  const t = kids().find((k) => doc().type(k) === 'TEXT');
  check('⌘V текста из системного буфера → текстовый слой', !!t && doc().get(t, 'characters') === 'Текст из Заметок', t ? doc().get(t, 'characters') : `слоёв ${nodes()}`);
  await clear();
  await drive({ op: 'pasteboard', image: SCR + '/photo.png' });
  await drive({ op: 'key', key: 'v', mods: ['cmd'] });
  const ok = await until(() => nodes() === 1, 5000); await settle(500);
  const img = kids()[0];
  const fills = img ? JSON.stringify(doc().get(img, 'fills') ?? []) : '';
  check('⌘V картинки из системного буфера → слой с картинкой', ok && fills.includes('IMAGE'), img ? doc().type(img) + ' ' + fills.slice(0, 60) : 'ничего');
});

await step('удалить фон через палитру', async () => {
  const img = kids()[0];
  if (!img) return check('удалить фон', false, 'нет картинки');
  const before = JSON.stringify(doc().get(img, 'fills'));
  await drive({ op: 'key', key: 'k', mods: ['cmd'] }); await settle(400);
  await drive({ op: 'type', text: 'Удалить фон' }); await settle(400);
  await drive({ op: 'key', key: 'Enter' });
  // The network on the processor: some seconds; then a window with the result to accept.
  const changed = await until(() => JSON.stringify(doc().get(kids()[0], 'fills')) !== before || document.querySelector('.cutout-dialog, .remove-bg-dialog, dialog[open]'), 40000);
  const dialog = document.querySelector('dialog[open], .modal, .cutout-dialog');
  check('⌘K → «Удалить фон» → Enter', changed, dialog ? 'открылось окно: ' + (dialog.className || dialog.tagName) : JSON.stringify(doc().get(kids()[0], 'fills')).slice(0, 80));
  await drive({ op: 'snap', file: SCR + '/removebg.png' });
  await drive({ op: 'key', key: 'Escape' }); await settle(); await drive({ op: 'key', key: 'Escape' });
  await clear();
});

await step('прокрутка и масштаб', async () => {
  await draw('r');
  await drive({ op: 'key', key: 'Escape' }); await settle();
  const v0 = { ...ed().viewport }; const c = center();
  await drive({ op: 'scroll', x: c.x, y: c.y, dx: 0, dy: 120 }); await settle();
  check('прокрутка двигает холст', ed().viewport.offsetY !== v0.offsetY || ed().viewport.offsetX !== v0.offsetX, `смещение ${v0.offsetY}→${ed().viewport.offsetY}`);
  const z0 = ed().viewport.zoom;
  await drive({ op: 'scroll', x: c.x, y: c.y, dx: 0, dy: -60, mods: ['cmd'] }); await settle();
  check('⌘ + прокрутка меняет масштаб', ed().viewport.zoom !== z0, `${z0}→${ed().viewport.zoom}`);
  const z1 = ed().viewport.zoom;
  await drive({ op: 'key', key: '=', mods: ['cmd'] }); await settle();
  check('⌘= приближает (не масштаб страницы)', ed().viewport.zoom > z1 && document.documentElement.style.zoom === '', `${z1}→${ed().viewport.zoom}`);
  await drive({ op: 'key', key: '0', mods: ['shift'] }); await settle();
  await clear();
});

await step('правый щелчок', async () => {
  const id = await draw('r'); const p = at(id);
  await drive({ op: 'right', x: p.x, y: p.y }); await settle(400);
  const menu = document.querySelector('.menu-layer:not([hidden])');
  check('правый щелчок → меню редактора (не системное)', !!menu, menu ? menu.innerText.split('\n').slice(0, 3).join(' / ') : 'меню не видно');
  await drive({ op: 'key', key: 'Escape' }); await settle();
  await clear();
});

await step('сохранить на диск', async () => {
  await draw('r');
  await drive({ op: 'key', key: 's', mods: ['cmd'] });
  await wait(1500);
  const said = document.querySelector('.toasts')?.innerText ?? '';
  check('⌘S → подсказка «сохраняются сами»', said.includes('сохраняются сами'), JSON.stringify(said.slice(0, 80)));
  // The same item in the menu bar «Файл» (6 Nov), clicked with the mouse: the file of the second copy.
  const menuSave = await drive({ op: 'menu', path: ['Файл', 'Сохранить копию файла…'] });
  await wait(1500);
  results.push(`INFO ⌘S и «Файл → Сохранить копию файла…» (${JSON.stringify(menuSave)}) — файлы на диске проверяет tools/regress-macos.mjs`);
  await clear();
});

await step('открыть с диска', async () => {
  await drive({ op: 'openFiles', paths: [SCR + '/Проверка.csdoc.json'] });
  await drive({ op: 'key', key: 'k', mods: ['cmd'] }); await settle(400);
  await drive({ op: 'type', text: 'Импорт файла Симметрики' }); await settle(400);
  await drive({ op: 'key', key: 'Enter' });
  const ok = await until(() => doc().get(doc().rootId, 'name') === 'Проверка из Finder', 8000);
  check('⌘K → импорт .csdoc.json через окно открытия', ok, doc().get(doc().rootId, 'name'));
});

await step('просмотр прототипа', async () => {
  await clear();
  await draw('f');
  await drive({ op: 'key', key: 'Escape' }); await settle();
  await drive({ op: 'key', key: 'Enter', mods: ['cmd', 'alt'] });
  const ok = await until(() => !!app().player, 4000);
  check('⌘⌥Enter → просмотр прототипа в окне', ok);
  await drive({ op: 'key', key: 'Escape' }); await settle(400);
  check('Esc закрывает просмотр', !app().player);
  const w0 = (await drive({ op: 'windows' })).length;
  await drive({ op: 'key', key: 'k', mods: ['cmd'] }); await settle(400);
  await drive({ op: 'type', text: 'Просмотр прототипа в новой вкладке' }); await settle(400);
  await drive({ op: 'key', key: 'Enter' });
  const tab = await until(async () => (await drive({ op: 'windows' })).length > w0, 6000);
  await wait(3000);
  check('«в новой вкладке» → вкладка окна приложения', tab, JSON.stringify(await drive({ op: 'windows' })));
});

return results.join('\n');
