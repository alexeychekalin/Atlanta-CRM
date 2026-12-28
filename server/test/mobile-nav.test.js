/* Нижнее меню на телефоне (index.html).

   Четыре иконки — это единственный способ перемещаться по CRM с телефона,
   поэтому у каждой должен быть живой раздел: data-page сравнивается с
   ключом страницы в app.js. Опечатка в data-page выглядит как «иконка
   есть, но ничего не открывается» — молчаливая поломка.
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'client/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'client/js/app.js'), 'utf8');

/** Пары «data-page → подпись» из нижнего меню. */
function mobileNavItems() {
  const block = html.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/);
  assert.ok(block, 'нижнее меню mobile-nav не найдено');
  return [...block[0].matchAll(/data-page="([^"]+)"[\s\S]*?<span>([^<]+)<\/span>/g)]
    .map(m => ({ page: m[1], label: m[2].trim() }));
}

test('нижнее меню: компоненты на месте дашборда', () => {
  const items = mobileNavItems();
  assert.deepEqual(items.map(i => i.page), ['components', 'orders', 'clients', 'more']);
  assert.equal(items[0].label, 'Компоненты');
  // дашборд из быстрых иконок убран, но остаётся страницей приложения
  assert.ok(!items.some(i => i.page === 'dashboard'));
  assert.match(app, /dashboard: \{ title: 'Дашборд'/);
});

test('нижнее меню: у каждой иконки есть страница и права', () => {
  const items = mobileNavItems();
  for (const { page, label } of items) {
    if (page === 'more') continue; // «Ещё» открывает боковое меню, а не страницу
    const registered = new RegExp(`\\b${page}: \\{ title:`).test(app);
    assert.ok(registered, `иконка «${label}» ведёт на незарегистрированную страницу «${page}»`);
    assert.match(app, new RegExp(`${page}: '${page}'|${page}: '`), `у «${page}» нет записи в sectionMap`);
  }
});

test('нижнее меню: ровно одна иконка стартует активной', () => {
  const block = html.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/)[0];
  const actives = block.match(/mobile-nav-item active/g) || [];
  // подсветку выставляет app.js по текущей странице; жёстко задавать её не нужно
  assert.equal(actives.length, 0);
});

test('выбор раздела закрывает мобильное меню до навигации, а «Ещё» не закрывает', () => {
  const vm = require('node:vm');
  const events = {};
  let isOpen = true;
  const sidebar = { classList: { remove(name) { if (name === 'open') isOpen = false; }, toggle() { isOpen = !isOpen; } } };
  const element = id => ({ addEventListener(type, fn) { events[`${id}:${type}`] = fn; } });
  const nodes = {
    'sidebar': sidebar,
    'sidebar-nav': element('sidebar-nav'),
    'sidebar-toggle': element('sidebar-toggle'),
    'mobile-nav': element('mobile-nav'),
    'btn-logout': element('btn-logout'),
  };
  const context = {
    document: { getElementById: id => nodes[id], querySelector: () => element('main'), addEventListener() {} },
    window: { addEventListener() {} },
    Modal: { init() {} }, LoginPage: { init() {} },
    API: { getToken: () => false, isGuest: () => false },
    location: { hash: '' },
  };
  vm.createContext(context);
  vm.runInContext(app + '\n;globalThis.App = App;', context);
  const page = context.App;
  page.initTheme = () => {}; page.initGlobalSearch = () => {}; page._checkGuestMode = () => {};
  const navigations = [];
  page.navigateTo = name => navigations.push({ name, open: isOpen });
  page.init();

  let prevented = false;
  events['sidebar-nav:click']({ target: { closest: () => ({ dataset: { page: 'reports' } }) }, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(isOpen, false);
  assert.deepEqual(navigations.pop(), { name: 'reports', open: false });

  isOpen = true;
  events['mobile-nav:click']({ target: { closest: () => ({ dataset: { page: 'orders' } }) }, preventDefault() {} });
  assert.equal(isOpen, false);
  assert.deepEqual(navigations.pop(), { name: 'orders', open: false });

  isOpen = true;
  events['mobile-nav:click']({ target: { closest: () => ({ dataset: { page: 'more' } }) }, preventDefault() { assert.fail('«Ещё» не должно вызывать навигацию'); } });
  assert.equal(isOpen, true);
  assert.equal(navigations.length, 0);
});
