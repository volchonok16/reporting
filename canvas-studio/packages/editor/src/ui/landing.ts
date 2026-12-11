// The page a visitor without an account sees at the address of the site (as
// figma.com): what Simmetrika is, a real picture of the editor and the way in —
// sign up, sign in, or try the example file without an account. Who is signed in
// reaches it by the logo of the file browser (/?welcome) and goes back to the files.

import { tr } from '#core';
import { legalUrl } from './auth-screen.ts';
import { h, icon, sparkles } from './dom.ts';

export type LandingChoice = 'register' | 'login' | 'try' | 'local' | 'files' | 'new' | 'tryBoard' | 'newBoard' | 'tryDiagram' | 'newDiagram' | 'trySlides' | 'newSlides';

const FEATURES: [string, string][] = [
  ['Вместе и в реальном времени', 'Совместная правка, комментарии с упоминаниями, история версий и согласование фреймов.'],
  ['Прототипы', 'Связывайте экраны, настраивайте переходы и условия. Делитесь ссылками на прототипы и проводите юзабилити-тесты.'],
  ['Компоненты и библиотеки', 'Варианты и свойства. Опубликуйте компоненты, и их можно ставить в любых файлах команды с обновлением в один клик.'],
  ['Код для разработчиков', 'Вкладка «Код»: размеры и отступы, CSS, SwiftUI и Jetpack Compose, переменные дизайна как CSS.'],
  ['Работает без интернета', 'Открытые ранее облачные файлы доступны офлайн. Правки отправятся на сервер после восстановления связи. Для macOS есть отдельное приложение.'],
  ['Импорт и экспорт', 'Открывайте файлы Figma, FigJam и PowerPoint, превращайте HTML-страницы в слои. Экспортируйте в PowerPoint, PNG, SVG или векторный PDF.'],
];

/** Presentations (FEAT-157…159): what they are for, plainly. */
const SLIDES_POINTS: [string, string][] = [
  ['Темы и раскладки', 'Меняйте цвета и шрифты всей презентации через тему. Используйте готовые раскладки, компоненты и таблицы.'],
  ['Показ и окно докладчика', 'На весь экран с любого слайда, с переходами. Во втором окне — следующий слайд, заметки и таймер.'],
  ['Импорт PowerPoint', 'Импортируйте и экспортируйте PPTX. Поддерживаются редактируемые тексты, таблицы, изображения и заметки докладчика.'],
  ['Любой формат', '16 : 9 и 4 : 3, квадрат, 4 : 5 для ленты, 9 : 16 для сторис, A4. Экспорт в PowerPoint и векторный PDF.'],
];

/** The board (FEAT-083): what it is for, plainly. */
const BOARD_POINTS: [string, string][] = [
  ['Стикеры', 'Записывайте идеи на стикерах, группируйте их и запускайте голосование. Tab создаёт следующий стикер.'],
  ['Фигуры и стрелки', 'Соединяйте фигуры стрелками, которые следуют за ними. Кнопка «+» добавляет следующий шаг со связью.'],
  ['Маркер и штампы', 'Обведите главное, подчеркните выделителем, отметьте 👍 и +1, и сразу видно, с чем команда согласна.'],
  ['Рядом с макетами', 'Доска лежит в тех же проектах и открывается тем же людям. Стикеры и схемы копируются в макет и обратно, есть комментарии и история версий.'],
];

/** Diagrams from text (FEAT-090): what they are for, plainly. */
const DIAGRAM_POINTS: [string, string][] = [
  ['Пишете текст, и схема строится сама', 'Ветки — отступами, шаги — стрелками между ними. Блоки встают по местам сами, а подсказки под текстом говорят, что поправить в строке.'],
  ['Виды схем', 'Майнд-карты, блок-схемы, BPMN, диаграмма Ганта, таймлайн, канбан, потоки, тепловые карты и другие. У каждого — пример и статья в справке.'],
  ['От схемы к тексту — одним щелчком', 'Правый щелчок по блоку выделяет его строку. Блоки карт и блок-схем можно подвинуть вручную, и при правке они останутся на местах.'],
  ['Экспорт и в макет', 'PNG, SVG, PDF по размеру схемы или сам текст. Скопируйте схему в макет, и она станет слоями, которые можно доработать.'],
];

/** The kinds, short, for the row of chips. */
const AI_POINTS: [string, string][] = [
  ['Опишите словами', 'Что на экране, для кого и в каком стиле. Подойдут и короткое «лендинг кофейни», и подробное ТЗ.'],
  ['Доработайте текстом', '«Шапку тёмной, добавь четвёртую карточку»: правка ляжет на тот же макет, а прежний вариант можно вернуть.'],
  ['Данные из файлов', 'Прикрепите таблицу Excel, CSV или документ Word, и в макете будут ваши цены, имена и цифры.'],
  ['Сразу слои', 'Не картинка: фреймы, тексты и иконки на адаптивной раскладке. Дальше с ним работают как с любым макетом.'],
];
const DIAGRAM_KINDS = ['Майнд-карта', 'Блок-схема', 'BPMN', 'Последовательность', 'Путь пользователя', 'Гант', 'Таймлайн', 'Роллаут', 'Канбан', 'Потоки', 'Тепловая карта', 'Водопад', 'Плитки'];

/** What comes over from a Figma file: said plainly, nothing promised that does not. */
const FROM_FIGMA = [
  'Страницы, фреймы, группы и секции',
  'Адаптивная раскладка с отступами и выравниванием',
  'Компоненты, варианты и экземпляры — со связью и переопределениями',
  'Стили цвета, текста и эффектов',
  'Текст со смешанными стилями, картинки, векторы',
];

export function showLanding(root: HTMLElement, options: { localFiles?: boolean; signedIn?: boolean } = {}): Promise<LandingChoice> {
  return new Promise((resolve) => {
    const go = (choice: LandingChoice) => () => {
      page.remove();
      resolve(choice);
    };
    const signedIn = !!options.signedIn;
    const filesButton = (cls: string) => h('button', { class: cls, type: 'button', onclick: go('files') }, tr('Мои файлы'));
    const logo = h('img', { src: '/apps/web/icons/logo.svg', alt: '', width: 28, height: 28 });
    const links: [string, string][] = [
      ['features', 'Обзор возможностей'],
      ['ai', 'Макет по тексту'],
      ['diagrams', 'Схемы'],
      ['slides', 'Презентации'],
      ['board', 'Доски'],
      ['dev', 'Для разработчиков'],
      ['figma', 'Импорт из Figma'],
      ['deployment', 'В контуре организации'],
      ['download', 'Скачать'],
    ];
    const capabilities = h('details', { class: 'lp-dropdown' });
    const menu = h('details', { class: 'lp-menu' });
    const closeMenus = () => { capabilities.open = false; menu.open = false; };
    const jump = (id: string, title: string) => h('a', { href: `#${id}`, onclick: closeMenus }, tr(title));
    capabilities.append(
      h('summary', {}, tr('Возможности')),
      h('div', { class: 'lp-dropdown-links' }, ...links.slice(0, 6).map(([id, title]) => jump(id, title))),
    );
    menu.append(
      h('summary', { 'aria-label': tr('Меню') }, icon('menu', 18)),
      h('div', { class: 'lp-menu-panel' }, ...links.map(([id, title]) => jump(id, title))),
    );
    const header = h(
      'header',
      { class: 'lp-header' },
      h('a', { class: 'lp-brand', href: '/' }, logo, h('span', {}, tr('Симметрика'))),
      h('nav', { class: 'lp-nav', 'aria-label': tr('Навигация') }, capabilities, ...links.slice(6).map(([id, title]) => jump(id, title))),
      menu,
      h('div', { class: 'lp-actions' }, ...(signedIn ? [filesButton('lp-cta')] : [h('button', { class: 'lp-link', type: 'button', onclick: go('login') }, tr('Войти')), h('button', { class: 'lp-cta', type: 'button', onclick: go('register') }, tr('Начать бесплатно'))])),
    );
    const hero = h(
      'section',
      { class: 'lp-hero' },
      h(
        'div',
        { class: 'lp-hero-text' },
        h('h1', {}, tr('Общее место для идей, схем и макетов')),
        h('p', {}, tr('Четыре типа файлов в общих проектах: макеты и прототипы, презентации, доски и схемы по тексту. Работайте вместе в браузере или в приложении для macOS.')),
        h(
          'div',
          { class: 'lp-hero-buttons' },
          signedIn ? filesButton('lp-cta big') : h('button', { class: 'lp-cta big', type: 'button', onclick: go('register') }, tr('Начать бесплатно')),
          // Who already worked here without an account gets back to those files.
          signedIn ? null : options.localFiles ? h('button', { class: 'lp-secondary', type: 'button', onclick: go('local') }, tr('Мои файлы в этом браузере')) : h('button', { class: 'lp-secondary', type: 'button', onclick: go('try') }, tr('Попробовать без регистрации')),
        ),
      ),
      h(
        'div',
        { class: 'lp-shot' },
        h('div', { class: 'lp-window' }, h('div', { class: 'lp-dots' }, h('i'), h('i'), h('i')), h('img', { src: '/apps/web/landing/editor.webp', width: 3200, height: 2000, alt: tr('Редактор Симметрики: экраны мобильного приложения'), loading: 'eager' })),
        h('div', { class: 'lp-cursor one' }, h('span', {}, 'Аня')),
        h('div', { class: 'lp-cursor two' }, h('span', {}, 'Максим')),
        h('div', { class: 'lp-bubble' }, h('b', {}, 'Аня'), h('span', {}, tr('@Максим, кнопку сделаем крупнее?'))),
      ),
    );
    // A layout from a description (FEAT-172): the request on the left, the layout it became on the right.
    const aiArt = h(
      'div',
      { class: 'lp-ai-art', 'aria-hidden': 'true' },
      h(
        'div',
        { class: 'lp-ai-prompt' },
        h('div', { class: 'lp-ai-head' }, sparkles(14), h('span', {}, tr('Макет по описанию'))),
        h('div', { class: 'lp-ai-text' }, tr('Лендинг кофейни: шапка с меню, большой первый экран, три карточки напитков с ценами из файла')),
        h('div', { class: 'lp-ai-file' }, icon('document', 12), h('span', {}, 'menu.xlsx')),
        h('div', { class: 'lp-ai-button' }, tr('Создать макет')),
        h('div', { class: 'lp-ai-refine' }, h('b', {}, tr('Доработать')), h('span', {}, tr('Сделай кнопки круглыми'))),
      ),
      h(
        'div',
        { class: 'lp-ai-page' },
        h('div', { class: 'lp-ai-bar' }, h('b', {}, 'Кофе & Уют'), h('span', {}, h('i'), h('i'), h('i'))),
        h('div', { class: 'lp-ai-hero' }, h('b', {}, tr('Кофе, ради которого просыпаются')), h('span', {}, tr('Заказать'))),
        h(
          'div',
          { class: 'lp-ai-cards' },
          ...[
            [tr('Капучино'), '220 ₽'],
            [tr('Раф лавандовый'), '290 ₽'],
            [tr('Флэт уайт'), '250 ₽'],
          ].map(([name, price]) => h('div', {}, h('i'), h('b', {}, name), h('span', {}, price))),
        ),
      ),
    );
    const ai = h(
      'section',
      { class: 'lp-ai', id: 'ai' },
      h(
        'div',
        { class: 'lp-board-head' },
        h('span', { class: 'lp-ai-tag' }, sparkles(14), tr('Макет по тексту')),
        h('h2', {}, tr('Опишите экран и получите макет')),
        h('p', {}, tr('Напишите, какой экран нужен, и нейросеть за минуту сверстает его редактируемыми слоями. Если что-то не так, скажите словами, что поправить. Для готовых макетов это тоже есть: выделите фрейм и нажмите ✦.')),
      ),
      h('div', { class: 'lp-board-shot' }, aiArt),
      h('div', { class: 'lp-board-grid' }, ...AI_POINTS.map(([title, text]) => h('article', {}, h('h3', {}, tr(title)), h('p', {}, tr(text))))),
      h(
        'div',
        { class: 'lp-board-cta' },
        signedIn ? h('button', { class: 'lp-cta big', type: 'button', onclick: go('new') }, tr('Новый файл')) : h('button', { class: 'lp-cta big', type: 'button', onclick: go('register') }, tr('Начать бесплатно')),
        h('span', { class: 'lp-board-note' }, tr('Для встроенного ИИ нужен аккаунт. В редакторе можно подключить собственного провайдера.')),
      ),
    );
    // Presentations: slides made with the whole editor, shown from the browser.
    const slides = h(
      'section',
      { class: 'lp-slides', id: 'slides' },
      h(
        'div',
        { class: 'lp-board-head' },
        h('span', { class: 'lp-slides-tag' }, icon('slides', 16), tr('Презентация')),
        h('h2', {}, tr('Презентации из того же редактора')),
        h('p', {}, tr('Слайды собираются из тех же компонентов, стилей и картинок, что и макеты, и показываются прямо из браузера. Отдельный вид файла: те же проекты, доступ и совместная правка.')),
      ),
      h(
        'div',
        { class: 'lp-board-shot' },
        h('div', { class: 'lp-window flat' }, h('div', { class: 'lp-dots' }, h('i'), h('i'), h('i')), h('img', { src: '/apps/web/landing/slides.webp', width: 3200, height: 2000, alt: tr('Презентация в Симметрике: лента слайдов слева, слайд в центре'), loading: 'lazy' })),
      ),
      h('div', { class: 'lp-board-grid' }, ...SLIDES_POINTS.map(([title, text]) => h('article', {}, h('h3', {}, tr(title)), h('p', {}, tr(text))))),
      h(
        'div',
        { class: 'lp-board-cta' },
        signedIn
          ? h('button', { class: 'lp-cta big', type: 'button', onclick: go('newSlides') }, tr('Новая презентация'))
          : h('button', { class: 'lp-cta big', type: 'button', onclick: go('trySlides') }, tr('Попробовать презентацию')),
        signedIn ? null : h('span', { class: 'lp-board-note' }, tr('Без регистрации презентация сохранится в этом браузере')),
      ),
    );
    // The board: a product of its own inside Simmetrika.
    const board = h(
      'section',
      { class: 'lp-board', id: 'board' },
      h(
        'div',
        { class: 'lp-board-head' },
        h('span', { class: 'lp-board-tag' }, icon('board', 16), tr('Доска')),
        h('h2', {}, tr('Доска для всей команды')),
        h('p', {}, tr('Обсуждения, ретро и наброски рядом с макетами. Это отдельный вид файла в той же Симметрике: те же люди, проекты и доступ, правки видны всем сразу.')),
      ),
      h(
        'div',
        { class: 'lp-board-shot' },
        h('div', { class: 'lp-window flat' }, h('div', { class: 'lp-dots' }, h('i'), h('i'), h('i')), h('img', { src: '/apps/web/landing/board.webp', width: 3088, height: 1272, alt: tr('Доска Симметрики: ретро на стикерах и блок-схема'), loading: 'lazy' })),
        h('div', { class: 'lp-cursor three' }, h('span', {}, 'Лена')),
        h('div', { class: 'lp-cursor four' }, h('span', {}, 'Олег')),
      ),
      h('div', { class: 'lp-board-grid' }, ...BOARD_POINTS.map(([title, text]) => h('article', {}, h('h3', {}, tr(title)), h('p', {}, tr(text))))),
      h(
        'div',
        { class: 'lp-board-cta' },
        signedIn
          ? h('button', { class: 'lp-cta big', type: 'button', onclick: go('newBoard') }, tr('Новая доска'))
          : h('button', { class: 'lp-cta big', type: 'button', onclick: go('tryBoard') }, tr('Попробовать доску')),
        signedIn ? null : h('span', { class: 'lp-board-note' }, tr('Без регистрации доска сохранится в этом браузере')),
      ),
    );
    // Diagrams from text: a kind of file of its own.
    const diagrams = h(
      'section',
      { class: 'lp-diagrams', id: 'diagrams' },
      h(
        'div',
        { class: 'lp-board-head' },
        h('span', { class: 'lp-diagram-tag' }, icon('diagram', 16), tr('Схема')),
        h('h2', {}, tr('Схемы по тексту')),
        h('p', {}, tr('Опишите процесс, план или идею словами, и схема нарисуется сама и будет меняться вместе с текстом. Это отдельный вид файла рядом с макетами, презентациями и досками: те же проекты, доступ и совместная правка.')),
      ),
      h('div', { class: 'lp-diagram-kinds' }, ...DIAGRAM_KINDS.map((k) => h('span', {}, tr(k)))),
      h(
        'div',
        { class: 'lp-board-shot' },
        h('div', { class: 'lp-window flat' }, h('div', { class: 'lp-dots' }, h('i'), h('i'), h('i')), h('img', { src: '/apps/web/landing/diagram.webp', width: 3088, height: 1408, alt: tr('Схема в Симметрике: текст слева, майнд-карта по нему в центре'), loading: 'lazy' })),
      ),
      h('div', { class: 'lp-board-grid' }, ...DIAGRAM_POINTS.map(([title, text]) => h('article', {}, h('h3', {}, tr(title)), h('p', {}, tr(text))))),
      h(
        'div',
        { class: 'lp-board-cta' },
        signedIn
          ? h('button', { class: 'lp-cta big', type: 'button', onclick: go('newDiagram') }, tr('Новая схема'))
          : h('button', { class: 'lp-cta big', type: 'button', onclick: go('tryDiagram') }, tr('Попробовать схему')),
        signedIn ? null : h('span', { class: 'lp-board-note' }, tr('Без регистрации схема сохранится в этом браузере')),
      ),
    );
    const features = h(
      'section',
      { class: 'lp-features', id: 'features' },
      h('h2', {}, tr('Всё для работы над интерфейсом')),
      h('div', { class: 'lp-grid' }, ...FEATURES.map(([title, text], i) => h('article', { class: 'lp-card', id: i === 3 ? 'dev' : undefined }, h('h3', {}, tr(title)), h('p', {}, tr(text))))),
    );
    const steps = [
      [tr('Сохраните файл в Figma'), tr('«Файл → Сохранить локальную копию» — получится файл .fig.')],
      [tr('Откройте его в Симметрике'), tr('«Импорт из Figma» на главной или просто перетащите .fig в окно.')],
      [tr('Продолжайте работу'), tr('Файл откроется со всеми страницами. Он разбирается прямо в браузере, ни Figma, ни аккаунт в ней не нужны.')],
    ];
    const figma = h(
      'section',
      { class: 'lp-figma', id: 'figma' },
      h('div', { class: 'lp-figma-text' }, h('h2', {}, tr('Импорт файлов Figma и FigJam')), h('p', {}, tr('Импортируйте макеты .fig и доски .jam. После импорта редактор покажет отчёт о переносе.'))),
      h('ol', { class: 'lp-steps' }, ...steps.map(([title, text], i) => h('li', {}, h('span', { class: 'lp-step-n' }, String(i + 1)), h('div', {}, h('h3', {}, title), h('p', {}, text))))),
      h('div', { class: 'lp-figma-list' }, h('h3', {}, tr('Что переносится')), h('ul', {}, ...FROM_FIGMA.map((t) => h('li', {}, tr(t))))),
    );
    // A clean screen when one needs to focus, and smart actions computed here, at once.
    const bar = h(
      'div',
      { class: 'lp-mini-bar', 'aria-hidden': 'true' },
      h('span', { class: 'lp-mini-field wide' }, 'Inter'),
      h('span', { class: 'lp-mini-field' }, 'Bold'),
      h('span', { class: 'lp-mini-field' }, '28'),
      h('span', { class: 'lp-mini-sep' }),
      h('b', {}, 'B'),
      h('i', {}, 'I'),
      h('u', {}, 'U'),
      h('span', { class: 'lp-mini-sep' }),
      h('span', { class: 'lp-mini-spark' }, sparkles(14)),
    );
    const calm = h(
      'div',
      { class: 'lp-art lp-art-calm', 'aria-hidden': 'true' },
      h('div', { class: 'lp-art-canvas' }, bar, h('div', { class: 'lp-art-card' }, h('span', { class: 'lp-art-title' }, tr('Куда отправимся?')), h('span', { class: 'lp-art-line' }), h('span', { class: 'lp-art-line short' }))),
      h('div', { class: 'lp-art-panel' }, h('span', {}, tr('свёрнуто'))),
    );
    const smartArt = h(
      'div',
      { class: 'lp-art lp-art-smart', 'aria-hidden': 'true' },
      h(
        'div',
        { class: 'lp-smart-menu' },
        h('div', { class: 'lp-smart-head' }, sparkles(14), h('span', {}, tr('Для «Главная»'))),
        ...[
          [tr('Привести в порядок'), tr('9 имён, 4 отступа, 6 цветов из переменных')],
          [tr('Заполнить данными'), tr('3 текста: цены, даты, места')],
          [tr('Исправить контраст'), tr('2 текста ниже нормы WCAG')],
        ].map(([t, d], i) => h('div', { class: `lp-smart-item${i === 0 ? ' primary' : ''}` }, h('b', {}, t), h('span', {}, d))),
        h('div', { class: 'lp-smart-foot' }, tr('Мгновенно, без интернета, файл никуда не отправляется')),
      ),
    );
    const focus = h(
      'section',
      { class: 'lp-focus', id: 'focus' },
      h('h2', {}, tr('Фокус на макете')),
      h('p', { class: 'lp-focus-lead' }, tr('Меньше лишнего на экране и меньше рутины в работе.')),
      h(
        'div',
        { class: 'lp-focus-grid' },
        h(
          'article',
          { class: 'lp-focus-item' },
          calm,
          h('h3', {}, tr('Чистый интерфейс — когда нужно сосредоточиться')),
          h('p', {}, tr('Сверните правую панель, и останутся холст и маленькая панель прямо над выделенным: шрифт, цвет, отступы, скругление. Все свойства разворачиваются одной кнопкой и так же прячутся.')),
        ),
        h(
          'article',
          { class: 'lp-focus-item' },
          smartArt,
          h('h3', {}, h('span', { class: 'lp-spark-inline' }, sparkles(22)), tr('Умные действия — без ожидания')),
          h('p', {}, tr('«Привести в порядок» работает сразу, на вашем компьютере. Имена слоёв, тексты для макета и заметки к слайду нейросеть придумает за пару секунд. Кнопка ✦ предлагает только то, что подходит к выделенному, и заранее пишет, что сделает.')),
        ),
      ),
    );
    const deployment = deploymentSection();
    const download = h('section', { class: 'lp-features', id: 'download', 'aria-labelledby': 'download-title' },
      h('h2', { id: 'download-title' }, tr('Скачать')),
      h('div', { class: 'lp-card' }, h('p', {}, tr('Файл для macOS будет доступен позже.'))),
    );
    const final = h('section', { class: 'lp-final' }, h('h2', {}, tr('Начните первый файл за минуту')), signedIn ? h('button', { class: 'lp-cta big', type: 'button', onclick: go('new') }, tr('Новый файл')) : h('button', { class: 'lp-cta big', type: 'button', onclick: go('register') }, tr('Начать бесплатно')));
    const legal = h(
      'nav',
      { class: 'lp-legal', 'aria-label': tr('Документы') },
      h('a', { href: legalUrl('terms') }, tr('Пользовательское соглашение')),
      h('a', { href: legalUrl('privacy') }, tr('Политика конфиденциальности')),
    );
    const footer = h('footer', { class: 'lp-footer' }, h('span', {}, `© 2026 ${tr('Симметрика')}`), legal, signedIn ? null : h('button', { class: 'lp-link', type: 'button', onclick: go('login') }, tr('Войти')), h('small', { class: 'lp-trademark' }, tr('Figma — товарный знак Figma, Inc. Симметрика не связана с Figma, Inc. и упоминает её только как программу, файлы которой можно открыть.')));
    const page = h('div', { class: 'lp' }, header, h('main', {}, hero, ai, slides, board, diagrams, figma, features, focus, deployment, download, final), footer);
    page.addEventListener('click', (event) => {
      if (!capabilities.contains(event.target as Node)) capabilities.open = false;
    });
    page.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !capabilities.open) return;
      capabilities.open = false;
      capabilities.querySelector('summary')?.focus();
      event.stopPropagation();
    });
    root.querySelector('.boot')?.remove();
    root.append(page);
  });
}

function deploymentSection(): HTMLElement {
  const field = (label: string, input: HTMLInputElement | HTMLTextAreaElement, hint?: string) => {
    const message = h('span', { class: 'lp-deploy-field-error', id: `deployment-${input.name}-error`, hidden: true });
    const detail = hint ? h('span', { class: 'lp-deploy-field-hint', id: `deployment-${input.name}-hint` }, tr(hint)) : null;
    input.setAttribute('aria-describedby', [detail?.id, message.id].filter(Boolean).join(' '));
    const problem = (text = '') => {
      message.textContent = text;
      message.hidden = !text;
      if (text) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    };
    input.addEventListener('input', () => problem());
    return {
      input, problem,
      element: h('label', { class: 'lp-deploy-field' }, h('span', { class: 'lp-deploy-label' }, tr(label)), input, detail, message),
    };
  };
  const email = field('Рабочая почта', h('input', { type: 'email', name: 'email', autocomplete: 'email', maxlength: 254,
    placeholder: 'name@company.ru', required: true }));
  const inn = field('ИНН организации или ИП', h('input', { type: 'text', name: 'inn', inputmode: 'numeric', pattern: '[0-9]{10}|[0-9]{12}',
    maxlength: 12, placeholder: tr('10 или 12 цифр'), required: true }));
  const contact = field('Контактные данные', h('textarea', { name: 'contact', rows: 3, maxlength: 600,
    placeholder: tr('Например, Анна Иванова, руководитель ИТ'), required: true }),
    'Укажите имя и должность. Телефон можно добавить, если вам удобнее созвониться.');
  const submit = h('button', { class: 'lp-deploy-submit', type: 'submit' }, tr('Отправить запрос'), icon('arrowRight', 16));
  const error = h('p', { class: 'lp-deploy-error', role: 'alert', hidden: true });
  const sent = h('div', { class: 'lp-deploy-success', tabindex: -1, hidden: true },
    h('span', { class: 'lp-deploy-success-icon', 'aria-hidden': 'true' }, icon('check', 24)),
    h('h3', {}, tr('Запрос отправлен')),
    h('p', {}, tr('Ответим на указанную почту и обсудим требования к развёртыванию.')),
  );
  const form = h('form', { class: 'lp-deploy-form', 'aria-labelledby': 'deployment-form-title', novalidate: true },
    h('div', { class: 'lp-deploy-form-heading' },
      h('h3', { id: 'deployment-form-title' }, tr('Запросить установку')),
      h('p', {}, tr('Оставьте контакты, чтобы мы могли обсудить ваш проект.')),
    ),
    h('div', { class: 'lp-deploy-fields' }, email.element, inn.element, contact.element),
    error,
    h('div', { class: 'lp-deploy-form-footer' }, submit,
      h('p', { class: 'lp-deploy-privacy' }, tr('Используем данные только для ответа на запрос.'), ' ',
        h('a', { href: legalUrl('privacy'), target: '_blank', rel: 'noopener' }, tr('Политика конфиденциальности'))),
    ),
  );
  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    error.hidden = true;
    const problems = [
      [email, !email.input.validity.valid ? tr('Проверьте email') : ''],
      [inn, !/^(?:[0-9]{10}|[0-9]{12})$/.test(inn.input.value.trim()) ? tr('ИНН должен состоять из 10 или 12 цифр.') : ''],
      [contact, !contact.input.value.trim() ? tr('Укажите контактные данные (до 600 символов).') : ''],
    ] as const;
    for (const [entry, message] of problems) entry.problem(message);
    const first = problems.find(([, message]) => message);
    if (first) {
      first[0].input.focus();
      return;
    }
    sending = true;
    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    submit.firstChild!.textContent = tr('Отправляем…');
    try {
      const response = await fetch('/api/deployment-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CS': '1' },
        body: JSON.stringify({ email: email.input.value, contact: contact.input.value, inn: inn.input.value }),
      });
      if (response.ok) {
        form.hidden = true;
        sent.hidden = false;
        sent.focus({ preventScroll: true });
        return;
      }
      const result = await response.json().catch(() => null);
      const invalid = result?.error === 'bad_email' ? email : result?.error === 'bad_inn' ? inn : result?.error === 'bad_contact' ? contact : null;
      if (invalid && typeof result.message === 'string') {
        invalid.problem(tr(result.message));
        invalid.input.focus();
        return;
      }
      showError(typeof result?.message === 'string' ? result.message : undefined);
    } catch {
      showError();
    } finally {
      sending = false;
      form.removeAttribute('aria-busy');
      submit.disabled = false;
      submit.firstChild!.textContent = tr('Отправить запрос');
    }
  });

  function showError(message = 'Не получилось отправить запрос. Проверьте соединение и попробуйте ещё раз.'): void {
    error.textContent = tr(message);
    error.hidden = false;
  }

  const points = [
    ['lock', 'Инфраструктура и доступ', 'Согласуем, где разместить сервер и как сотрудники будут подключаться.'],
    ['sliders', 'Эксплуатация и обновления', 'Обсудим резервное копирование, план обновлений и поддержку.'],
  ] as const;
  return h('section', { class: 'lp-deployment', id: 'deployment', 'aria-labelledby': 'deployment-title' },
    h('div', { class: 'lp-deploy-inner' },
      h('div', { class: 'lp-deploy-copy' },
        h('h2', { id: 'deployment-title' }, tr('Симметрика в контуре организации')),
        h('p', { class: 'lp-deploy-lead' }, tr('По запросу развернём Симметрику на вашей инфраструктуре. Условия установки согласуем с вашей ИТ-командой.')),
        h('ul', { class: 'lp-deploy-points' }, ...points.map(([symbol, title, description]) =>
          h('li', {}, h('span', { class: 'lp-deploy-point-icon', 'aria-hidden': 'true' }, icon(symbol, 19)),
            h('div', {}, h('h3', {}, tr(title)), h('p', {}, tr(description)))))),
      ),
      h('div', { class: 'lp-deploy-card' }, form, sent),
    ),
  );
}
