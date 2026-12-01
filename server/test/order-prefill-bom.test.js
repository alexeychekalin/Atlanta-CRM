/* 1) Заказ из карточки клиента с предзаполненным клиентом и
   2) принципал по умолчанию — ИП Чекалин А.Э.
   3) Таблица BOM в калькуляторе: длинные названия и правка без перерисовки.

   Все три поломки тихие: форма открывается, но с пустым клиентом; принципал
   подставляется не тот; при вводе количества таблица пересобирается и фокус
   вылетает из поля. Поэтому проверяем рендер в песочнице, а не только код.
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const clientDir = path.join(__dirname, '../../client/js');

function makeSandbox() {
  const sandbox = {
    window: {},
    console,
    Intl,
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: () => ({ addEventListener() {} }),
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: '' },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)}`,
      formatMoneyRaw: v => Number(v).toFixed(2),
      formatDate: v => String(v || '').slice(0, 10),
      statusBadge: s => `<span class="badge badge-${s}">${s}</span>`,
      loading: () => '',
      emptyState: t => `<div class="empty-state">${t}</div>`,
      actionBtn: () => '',
      renderDrawingMetadata: () => '',
    },
    API: { can: () => true, isAdmin: () => true, get: async () => ({}), post: async () => ({}) },
    Toast: { error() {}, success() {}, info() {} },
    Modal: { open() {}, close() {} },
    ConfirmDialog: { delete: async () => true },
    Lightbox: { open() {} },
    App: { navigateTo() {} },
    setTimeout,
    clearTimeout,
  };
  vm.createContext(sandbox);
  for (const helper of ['components/escape.js', 'components/article.js']) {
    vm.runInContext(fs.readFileSync(path.join(clientDir, helper), 'utf8'), sandbox);
  }
  for (const name of ['esc', 'safeUrl', 'COPY_ICON', 'copyButton', 'phoneLinks',
    'toggleCardGroup', 'isCardGroupOpen', 'fullArticle']) {
    if (sandbox.window[name] !== undefined) sandbox[name] = sandbox.window[name];
  }
  return sandbox;
}

const PRINCIPALS = [
  { id: 1, name: 'ООО «Атланта»', agent_commission_pct: 10 },
  { id: 5, name: 'ИП Чекалин А.Э.', agent_commission_pct: 7.5 },
];
const CLIENTS = [
  { id: 3, name: 'ООО «ТрансПрицеп»', pricing_markup_pct: 0 },
  { id: 4, name: 'ИП Иванов', pricing_markup_pct: 5 },
];

function loadOrders() {
  const sandbox = makeSandbox();
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/orders.js'), 'utf8')
      + '\n;globalThis.OrdersPage = OrdersPage;',
    sandbox
  );
  const page = sandbox.OrdersPage;
  page.clients = CLIENTS;
  page.principals = PRINCIPALS;
  page.components = [];
  // После отрисовки форма вешает обработчики на поля — нужен заглушечный DOM,
  // иначе openModal падает на addEventListener у null.
  sandbox.document.getElementById = (id) => ({
    id,
    value: '',
    innerHTML: '',
    checked: false,
    style: {},
    options: [],
    selectedOptions: [],
    addEventListener() {},
    appendChild() {},
    remove() {},
  });
  sandbox.document.querySelectorAll = () => [];
  let body = '';
  sandbox.Modal.open = ({ body: b }) => { body = b; };
  return { page, sandbox, body: () => body };
}

test('принципал по умолчанию — ИП Чекалин А.Э.', () => {
  const { page } = loadOrders();
  assert.equal(page._defaultPrincipalId(), 5);

  // если Чекалина в базе нет — первый из списка, а не пустой выбор
  page.principals = [{ id: 1, name: 'ООО «Атланта»', agent_commission_pct: 10 }];
  assert.equal(page._defaultPrincipalId(), 1);

  page.principals = [];
  assert.equal(page._defaultPrincipalId(), '');
});

test('форма нового заказа: принципал Чекалин выбран, клиент пуст', () => {
  const { page, body } = loadOrders();
  page._openOrderModal(null, []);

  const html = body();
  // выбран именно Чекалин (option с selected)
  assert.match(html, /<option value="5" data-comm="7.5" selected>/);
  assert.doesNotMatch(html, /<option value="1" data-comm="10" selected>/);
  // клиент не выбран, пока его не передали
  assert.doesNotMatch(html, /<option value="3"[^>]*selected/);
});

test('заказ из карточки клиента: клиент подставлен сразу', () => {
  const { page, body } = loadOrders();
  page._openOrderModal(null, [], { clientId: 3 });

  const html = body();
  assert.match(html, /<option value="3" data-markup="0"[^>]*selected/);
  assert.doesNotMatch(html, /<option value="4"[^>]*selected/);
  // принципал при этом всё равно Чекалин
  assert.match(html, /<option value="5"[^>]*selected/);
});

test('заказ из карточки клиента: справочники догружаются, если страница заказов не открывалась', async () => {
  const { page, sandbox } = loadOrders();
  page.clients = [];
  page.principals = [];
  const requested = [];
  sandbox.API.get = async (url) => {
    requested.push(url);
    if (url.startsWith('/clients')) return { data: CLIENTS };
    if (url.startsWith('/principals')) return { data: PRINCIPALS };
    return { data: [] };
  };

  await page.openCreateForClient(4);

  assert.deepEqual(requested, ['/clients?limit=1000', '/principals', '/components?active=true']);
  assert.equal(page.clients.length, 2);
  assert.equal(page.principals.length, 2);
});

test('BOM: длинное название не распирает таблицу, шаг −/+ на каждом числовом поле', () => {
  const sandbox = makeSandbox();
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/calculator.js'), 'utf8')
      + '\n;globalThis.CalculatorPage = CalculatorPage;',
    sandbox
  );
  const page = sandbox.CalculatorPage;
  page.bomItems = [{
    component_id: 1,
    article: 'А.3776.001',
    name: 'Фонарь освещения номерного знака с очень длинным названием, которое раньше растягивало таблицу на два экрана',
    modification_name: 'Модификация тоже с длинным описанием',
    price: 1250,
    image_path: null,
    doc_count: 0,
    quantity: 2,
    item_markup_pct: 10,
    item_markup_rub: 50,
  }];

  let html = '';
  sandbox.document.getElementById = (id) => (id === 'calc-bom-list'
    ? { set innerHTML(v) { html = v; }, get innerHTML() { return html; } }
    : null);
  page.renderBom();

  // строка одна, шесть кнопок шага (3 поля × 2), итог строки посчитан
  assert.equal((html.match(/data-bom-row/g) || []).length, 1);
  assert.equal((html.match(/bom-stepper__btn/g) || []).length, 6);
  assert.match(html, /data-bom-total="0">2800\.00/);
  // длинный текст уходит в title, а не в ширину колонки
  assert.match(html, /class="bom-name" title="Фонарь освещения/);
  // прежняя вёрстка с инлайновыми обработчиками убрана
  assert.doesNotMatch(html, /onmouseenter/);
});

test('BOM: правка значения не перерисовывает таблицу', () => {
  const sandbox = makeSandbox();
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/calculator.js'), 'utf8')
      + '\n;globalThis.CalculatorPage = CalculatorPage;',
    sandbox
  );
  const page = sandbox.CalculatorPage;
  page.bomItems = [{ component_id: 1, article: 'A', name: 'Тест', price: 1000, quantity: 2, item_markup_pct: 0, item_markup_rub: 0 }];

  let rerenders = 0;
  let totalText = '';
  const inputs = {};
  sandbox.document.getElementById = (id) => {
    if (id === 'calc-bom-list') return { set innerHTML(_) { rerenders += 1; }, get innerHTML() { return ''; } };
    if (id && id.startsWith('bom-')) {
      if (!inputs[id]) inputs[id] = { value: '' };
      return inputs[id];
    }
    return null;
  };
  sandbox.document.querySelector = (sel) => (sel.includes('data-bom-total')
    ? { set textContent(v) { totalText = v; }, get textContent() { return totalText; } }
    : null);
  page.recalc = () => {};

  page.updateBomItem(0, 'quantity', 5);

  assert.equal(rerenders, 0, 'таблица пересобралась — фокус в поле потеряется');
  assert.equal(page.bomItems[0].quantity, 5);
  assert.equal(inputs['bom-quantity-0'].value, 5);
  assert.equal(totalText, '5000.00');

  // ноль и мусор не ломают количество
  page.updateBomItem(0, 'quantity', 0);
  assert.equal(page.bomItems[0].quantity, 1);
  page.updateBomItem(0, 'item_markup_pct', 'abc');
  assert.equal(page.bomItems[0].item_markup_pct, 0);
});

test('BOM: шаг −/+ считается от введённого руками значения', () => {
  const sandbox = makeSandbox();
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/calculator.js'), 'utf8')
      + '\n;globalThis.CalculatorPage = CalculatorPage;',
    sandbox
  );
  const page = sandbox.CalculatorPage;
  page.bomItems = [{ component_id: 1, article: 'A', name: 'Тест', price: 100, quantity: 1, item_markup_pct: 0, item_markup_rub: 0 }];

  const inputs = { 'bom-quantity-0': { value: '7' } };
  sandbox.document.getElementById = (id) => inputs[id] || null;
  sandbox.document.querySelector = () => null;
  page.recalc = () => {};

  page.bomStep(0, 'quantity', 1);
  assert.equal(page.bomItems[0].quantity, 8);
  page.bomStep(0, 'quantity', -1);
  assert.equal(page.bomItems[0].quantity, 7);
});
