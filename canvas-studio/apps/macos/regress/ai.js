// «Настройки → Нейросеть» in the app (editor/own-ai.ts, OwnAi.swift): with no server and no own neural network
// a layout by description says what is missing and leads to the settings; then the fake API of fake-ai.mjs
// (127.0.0.1:8787, key sk-test, model fake-model) is set there, checked, and a layout, texts and names come from it.
await until(() => document.querySelector('canvas') && app() && app().editor, 15000); await settle(800);
const byText = (sel, re) => [...document.querySelectorAll(sel)].find((e) => e.offsetParent && re.test(e.innerText.trim()));
const press = async (el) => { const q = el.getBoundingClientRect(); await drive({ op: 'click', x: q.x + q.width / 2, y: q.y + q.height / 2 }); await settle(300); };
const typeInto = async (el, text) => { await press(el); await drive({ op: 'key', key: 'a', mods: ['cmd'] }); await drive({ op: 'type', text }); await settle(200); };
const palette = async (text) => { await drive({ op: 'key', key: 'k', mods: ['cmd'] }); await settle(400); await drive({ op: 'type', text }); await settle(400); await drive({ op: 'key', key: 'Enter' }); await settle(800); };
const allTexts = () => { const out = []; const walk = (id) => { if (doc().type(id) === 'TEXT') out.push(doc().get(id, 'characters')); for (const k of doc().children(id) ?? []) walk(k); }; for (const k of kids()) walk(k); return out; };

await step('нет нейросети → понятное окно и путь в настройки', async () => {
  await palette('Макет по описанию');
  const prompt = await until(() => document.querySelector('.hi-prompt:not(.hi-refine)')?.offsetParent, 4000) && document.querySelector('.hi-prompt:not(.hi-refine)');
  if (!prompt) return check('«Макет по описанию» из ⌘K', false, 'нет поля описания');
  await typeInto(prompt, 'Coffee landing');
  await press(document.querySelector('.hi-generate'));
  const missing = await until(() => document.querySelector('.hi-ai-missing'), 6000);
  await drive({ op: 'snap', file: SCR + '/ai-missing.png' });
  check('без сервера и своей нейросети → «Нейросеть не подключена»', missing, missing ? document.querySelector('.hi-ai-missing').innerText.split('\n')[0] : (document.querySelector('.hi-status')?.innerText || 'ничего'));
  if (!missing) return;
  await press(byText('.hi-ai-missing button', /Подключить нейросеть/));
  const opened = await until(() => document.querySelector('#settings-ai'), 3000);
  const focused = document.activeElement?.closest?.('#settings-ai');
  check('«Подключить нейросеть…» → Настройки на разделе «Нейросеть», курсор в поле адреса', opened && !!focused, document.activeElement?.getAttribute('aria-label') || '');
});

await step('свой API: сохранить, проверить', async () => {
  const sec = document.querySelector('#settings-ai');
  if (!sec) return check('раздел «Нейросеть»', false, 'нет');
  const [url, model, key] = sec.querySelectorAll('input');
  await typeInto(url, 'http://127.0.0.1:8787/');
  await typeInto(model, 'fake-model');
  await typeInto(key, 'sk-test');
  await press(byText('#settings-ai button', /^Сохранить$/));
  const status = () => sec.querySelector('.settings-ai-status').innerText;
  check('«Сохранить» → сохранено', await until(() => /Сохранено/.test(status()), 3000), status());
  let kept = '';
  try { kept = localStorage.getItem('cs.own-ai') || ''; } catch {}
  check('ключ не остаётся на странице (в приложении он в Связке ключей)', !kept.includes('sk-test') && key.value === '', kept.slice(0, 60));
  await press(byText('#settings-ai button', /^Проверить$/));
  check('«Проверить» → «Работает»', await until(() => /Работает/.test(status()), 15000), status());
  await drive({ op: 'snap', file: SCR + '/ai-settings.png' });
  await drive({ op: 'key', key: 'Escape' });
  check('Esc закрывает Настройки поверх окна макета', await until(() => !document.querySelector('#settings-ai'), 3000));
  await settle(300);
});

await step('макет по описанию из своей нейросети', async () => {
  const gen = document.querySelector('.hi-generate');
  if (!gen?.offsetParent) return check('окно «Импорт HTML» после настроек', false, 'закрылось');
  const privacy = document.querySelector('.hi-privacy')?.innerText || '';
  await press(gen);
  const ready = await until(() => /Готово/.test(document.querySelector('.hi-status')?.innerText || '') && byText('.dialog button', /^Импортировать$/)?.disabled === false, 20000);
  await drive({ op: 'snap', file: SCR + '/ai-preview.png' });
  check('превью страницы приходит потоком', ready, document.querySelector('.hi-status')?.innerText || '');
  const n0 = nodes();
  const imp = byText('.dialog button', /^Импортировать$/);
  if (imp) await press(imp);
  await until(() => nodes() > n0, 8000); await settle(600);
  const t = allTexts();
  check('«Импортировать» → слои с текстом из ответа', t.some((x) => /Зерно/.test(x || '')), t.slice(0, 3).join(' | '));
  check('подпись окна говорит, что запрос ушёл в свою нейросеть', /вашу нейросеть/.test(privacy), privacy);
});

await step('тексты и имена слоёв из своей нейросети', async () => {
  const root = kids().at(-1);
  ed().setSelection([root]);
  await settle(300);
  await drive({ op: 'key', key: 'j', mods: ['cmd'] }); await settle(500);
  const item = byText('.smart-menu .smart-item-title', /Придумать тексты/);
  if (!item) { await drive({ op: 'key', key: 'Escape' }); return check('⌘J → «Придумать тексты»', false, 'нет пункта'); }
  await press(item);
  const go = await until(() => document.querySelector('.smart-ask-go'), 2000) && document.querySelector('.smart-ask-go');
  if (go) await press(go);
  const done = await until(() => allTexts().includes('Новый текст'), 15000);
  check('⌘J → «Придумать тексты» → тексты от своей нейросети', done, allTexts().slice(0, 3).join(' | '));
  await settle(500);
  const named = () => { const out = []; const walk = (id) => { out.push(doc().get(id, 'name')); for (const k of doc().children(id) ?? []) walk(k); }; walk(root); return out; };
  await palette('Переименовать слои автоматически');
  const renamed = await until(() => named().some((n) => /^Кнопка «?Купить»?$/.test(n)), 15000);
  check('«Переименовать слои автоматически» → имена от своей нейросети', renamed, named().slice(0, 4).join(' | '));
});

await step('отключить свою нейросеть', async () => {
  window.dispatchEvent(new CustomEvent('cs:settings', { detail: { section: 'ai' } }));
  await until(() => document.querySelector('#settings-ai'), 3000); await settle(400);
  const off = byText('#settings-ai button', /^Отключить$/);
  if (off) await press(off);
  const sec = document.querySelector('#settings-ai');
  check('«Отключить» → поля пусты, ключа нет', !!off && [...sec.querySelectorAll('input')].every((i) => !i.value) && /отключена/.test(sec.querySelector('.settings-ai-status').innerText), sec?.querySelector('.settings-ai-status')?.innerText);
  await drive({ op: 'key', key: 'Escape' }); await settle(300);
});
return results.join('\n');
