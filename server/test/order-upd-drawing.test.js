/* 1) УПД в заказе: один файл, форматы PDF/PNG/JPEG, замена без истории.
   2) Выбор чертежа при создании заказа.

   УПД — документ для бухгалтерии, поэтому проверяем не только разметку,
   но и то, что путь принимается только из /uploads, а «отвязать файл»
   отличается от «не трогать поле».
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const clientDir = path.join(root, 'client/js');

test('УПД: поле в схеме и миграция для существующих баз', () => {
  const schema = read('server/src/db/schema.sql');
  assert.match(schema, /upd_path VARCHAR\(500\)/);
  assert.match(schema, /upd_number VARCHAR\(100\)/);
  assert.match(schema, /upd_date DATE/);

  const migration = read('server/src/db/migration_order_upd.sql');
  for (const column of ['upd_path', 'upd_number', 'upd_date']) {
    assert.match(migration, new RegExp(`ADD COLUMN IF NOT EXISTS ${column}`));
  }
});

test('УПД: загрузка принимает только PDF, PNG и JPEG', () => {
  const upload = read('server/src/routes/upload.js');
  const filter = upload.match(/const updFilter = extensionFilter\(\s*\[([^\]]+)\]/);
  assert.ok(filter, 'фильтр форматов УПД не найден');
  const formats = filter[1].match(/'([^']+)'/g).map(x => x.replace(/'/g, ''));
  assert.deepEqual(formats.sort(), ['.jpeg', '.jpg', '.pdf', '.png'].sort());

  // маршрут существует, защищён правом orders:edit и проверяет сигнатуру
  assert.match(upload, /router\.post\('\/order-upd', auth, canEditOrders, uploadUpd\.single\('file'\), verifyUploadedFile/);
});

test('УПД: пути принимаются только из /uploads, а null отличается от undefined', () => {
  const orders = read('server/src/routes/orders.js');
  assert.match(orders, /router\.patch\('\/:id\/upd'/);
  // «не трогать» / «отвязать» / «новый файл»
  assert.match(orders, /body\.upd_path === undefined/);
  assert.match(orders, /body\.upd_path === null \|\| body\.upd_path === ''/);
  assert.match(orders, /normalizeUploadPath\(body\.upd_path\)/);
  // в создании и обновлении заказа поля тоже сохраняются
  assert.match(orders, /upd_path, upd_number, upd_date, created_by/);
  // номера параметров сдвигаются, когда в UPDATE добавляют колонки:
  // проверяем порядок полей, а не конкретные номера
  assert.match(orders, /upd_path = \$\d+, upd_number = \$\d+, upd_date = \$\d+/);
});

function loadOrders() {
  // FormData в песочнице нет — без него onchange падает до вызова API
  class FakeFormData {
    constructor() { this.entries = []; }
    append(key, value) { this.entries.push([key, value]); }
  }
  const sandbox = {
    window: {},
    console,
    Intl,
    FormData: FakeFormData,
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: () => ({ addEventListener() {}, click() {} }),
      body: { appendChild() {} },
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: '' },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)}`,
      formatMoneyRaw: v => Number(v).toFixed(2),
      formatDate: v => String(v || '').slice(0, 10),
      statusBadge: s => `<span class="badge">${s}</span>`,
      loading: () => '',
      emptyState: t => `<div>${t}</div>`,
      actionBtn: () => '',
      renderDrawingMetadata: () => '',
    },
    API: { can: () => true, isAdmin: () => true, get: async () => ({ data: [] }), post: async () => ({}) },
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
  vm.runInContext(
    read('client/js/pages/orders.js') + '\n;globalThis.OrdersPage = OrdersPage;',
    sandbox
  );
  const page = sandbox.OrdersPage;
  page.clients = [{ id: 1, name: 'ООО «Тест»', pricing_markup_pct: 0 }];
  page.principals = [{ id: 2, name: 'ИП Чекалин А.Э.', agent_commission_pct: 7.5 }];
  page.components = [];
  return { page, sandbox };
}

test('УПД: в форме есть номер, дата и файл с ограничением форматов', () => {
  const { page, sandbox } = loadOrders();
  sandbox.document.getElementById = (id) => ({
    id, value: '', innerHTML: '', checked: false, style: {},
    options: [], selectedOptions: [], addEventListener() {}, appendChild() {}, remove() {},
  });
  let body = '';
  sandbox.Modal.open = ({ body: b }) => { body = b; };
  page._openOrderModal(null, []);

  assert.match(body, /id="order-upd-number"/);
  assert.match(body, /id="order-upd-date"/);
  assert.match(body, /id="order-upd-path"/);
  assert.match(body, /PDF, PNG или JPEG/);
});

test('УПД: загрузка шлёт файл на order-upd, «отвязать» очищает поле', async () => {
  const { page, sandbox } = loadOrders();
  const state = { 'order-upd-path': { value: '/uploads/documents/upd_1.pdf' } };
  const texts = {};
  sandbox.document.getElementById = (id) => {
    if (state[id]) return state[id];
    if (id === 'order-upd-upload-btn') {
      return { get textContent() { return texts.btn || ''; }, set textContent(v) { texts.btn = v; } };
    }
    if (id === 'order-upd-open' || id === 'order-upd-clear') {
      return { href: '', hidden: false };
    }
    return null;
  };
  let uploadedTo = null;
  sandbox.API.upload = async (url) => { uploadedTo = url; return { path: '/uploads/documents/upd_new.pdf' }; };

  // имитируем выбор файла в скрытом input: подменяем createElement ДО вызова,
  // иначе вход создаётся в реальной (минимальной) заглушке
  const created = [];
  sandbox.document.createElement = () => {
    const el = { type: '', accept: '', click() {}, addEventListener() {} };
    created.push(el);
    return el;
  };
  page._uploadUpd();
  const input = created[0];
  assert.equal(input.accept, '.pdf,.png,.jpg,.jpeg');

  await input.onchange({ target: { files: [{ name: 'upd.pdf' }] } });
  assert.equal(uploadedTo, '/upload/order-upd');
  assert.equal(state['order-upd-path'].value, '/uploads/documents/upd_new.pdf');

  page._clearUpd();
  assert.equal(state['order-upd-path'].value, '');
});

test('чертёж: кнопка видна всегда, выбор не дублирует позицию', async () => {
  const { page, sandbox } = loadOrders();

  // кнопка не прячется при пустом клиенте
  const clientSelect = { value: '', selectedOptions: [] };
  sandbox.document.getElementById = (id) => (id === 'order-client' ? clientSelect : null);
  page.recalcTotals = () => {};
  page._refreshAllPrices = () => {};
  await page._onClientChange();

  let body = '';
  sandbox.document.getElementById = (id) => ({
    id, value: '', innerHTML: '', checked: false, style: {},
    options: [], selectedOptions: [], addEventListener() {}, appendChild() {}, remove() {},
  });
  sandbox.Modal.open = ({ body: b }) => { body = b; };
  page._openOrderModal(null, []);
  assert.doesNotMatch(body, /id="btn-add-drawing" style="display:none"/);
  assert.match(body, /id="btn-add-drawing"/);
});

test('чертёж: уже добавленный не предлагается второй раз', () => {
  const { page, sandbox } = loadOrders();
  sandbox.document.querySelectorAll = (sel) => (sel === '[data-item-row]'
    ? [{ querySelector: () => ({ value: '7' }) }]
    : []);
  assert.equal(page._drawingAlreadyAdded(7), true);
  assert.equal(page._drawingAlreadyAdded(8), false);
});
