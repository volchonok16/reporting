// Esc closes the top window after a click on it that leaves the focus on the page (BUG-177): WebKit focuses
// no clicked button, so here the click is on the window's title — the same: no field of the window has the focus.
await until(() => document.querySelector('canvas') && app() && app().editor, 15000); await settle(800);
const shown = () => [...document.querySelectorAll('.dialog-overlay, .vars-overlay')].filter((el) => !el.hidden && el.getClientRects().length > 0);
const COMMANDS = [
  ['view.settings', 'Настройки'],
  ['help.open', 'Справка'],
  ['file.list', 'Файлы'],
  ['view.variables', 'Таблица переменных'],
  ['variables.toCode', 'Переменные в код'],
  ['file.importHtml', 'Импорт HTML'],
  ['file.templates', 'Шаблоны экранов'],
  ['design.colorKit', 'Набор цветов'],
  ['text.replaceFonts', 'Заменить шрифты'],
];
// A layer to keep selected: Esc must close the window, not reach the canvas behind it.
const rect = await draw('r');
for (const [id, name] of COMMANDS) {
  await step(name, async () => {
    for (const el of shown()) el.remove();
    ed().setSelection([rect]); await settle(100);
    app().runCommand(id);
    const open = await until(() => shown().length > 0, 4000);
    if (!open) return check(`${name}: окно открылось`, false, 'нет окна');
    await settle(400);
    const win = shown().at(-1);
    const title = win.querySelector('h2, h1, header, .dialog-header') || win.firstElementChild;
    const q = title.getBoundingClientRect();
    await drive({ op: 'click', x: q.x + Math.min(30, q.width / 2), y: q.y + Math.min(12, q.height / 2) }); await settle(200);
    const outside = !win.contains(document.activeElement) || document.activeElement === document.body;
    await drive({ op: 'key', key: 'Escape' }); await settle(400);
    const closed = !win.isConnected || win.hidden || win.getClientRects().length === 0;
    check(`${name}: щелчок по заголовку → Esc закрывает окно`, closed, `фокус ${outside ? 'вне полей' : 'в окне: ' + (document.activeElement?.className || document.activeElement?.tagName)}`);
    check(`${name}: Esc не дошёл до холста (выделение осталось)`, ed().selection.includes ? ed().selection.includes(rect) : [...ed().selection].includes(rect));
  });
}
return results.join('\n');
