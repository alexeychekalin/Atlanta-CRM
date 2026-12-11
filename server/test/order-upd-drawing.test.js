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
  assert.match(body, /PDF, PNG, JPEG/);
});

test('спецификация к счёту: поле в форме, форматы и отвязка файла', () => {
  const { page, sandbox } = loadOrders();
  sandbox.document.getElementById = (id) => ({
    id, value: '', innerHTML: '', checked: false, style: {},
    options: [], selectedOptions: [], addEventListener() {}, appendChild() {}, remove() {},
  });
  let body = '';
  sandbox.Modal.open = ({ body: b }) => { body = b; };
  page._openOrderModal(null, []);

  // поле стоит в блоке счёта, рядом с файлом счёта и УПД
  assert.match(body, /id="order-invoice-spec-path"/);
  assert.match(body, /id="order-invoice-spec-name"/);
  assert.match(body, /DOC, PDF, PNG, JPEG/);

  // сервер принимает ровно то же, что форма
  const upload = read('server/src/routes/upload.js');
  const filter = upload.match(/const specFilter = extensionFilter\(\s*\[([^\]]+)\]/);
  assert.ok(filter, 'фильтр форматов спецификации не найден');
  const formats = filter[1].match(/'([^']+)'/g).map(x => x.replace(/'/g, ''));
  assert.deepEqual(formats.sort(),
    ['.doc', '.docx', '.pdf', '.png', '.jpg', '.jpeg'].sort());
  assert.match(upload, /router\.post\('\/order-spec', auth, canEditOrders, uploadInvoiceSpec\.single\('file'\), verifyUploadedFile/);
});

test('спецификация: загрузка шлёт файл на order-spec, имя сохраняется, «отвязать» очищает', async () => {
  const { page, sandbox } = loadOrders();
  const state = {
    'order-invoice-spec-path': { value: '' },
    'order-invoice-spec-name': { value: '' },
  };
  const texts = {};
  sandbox.document.getElementById = (id) => {
    if (state[id]) return state[id];
    if (id === 'order-invoice-spec-upload-btn') {
      return { get textContent() { return texts.btn || ''; }, set textContent(v) { texts.btn = v; } };
    }
    if (id === 'order-invoice-spec-open' || id === 'order-invoice-spec-clear') {
      return { href: '', hidden: true };
    }
    return null;
  };
  let uploadedTo = null;
  sandbox.API.upload = async (url) => {
    uploadedTo = url;
    return {
      path: '/uploads/documents/spec_1.docx',
      // сервер отдаёт имя файла с телефона/компьютера: на диске он лежит
      // под сгенерированным именем, а менеджеру нужно узнаваемое
      originalname: 'Спецификация 1809.docx',
    };
  };

  const created = [];
  sandbox.document.createElement = () => {
    const el = { type: '', accept: '', click() {}, addEventListener() {} };
    created.push(el);
    return el;
  };
  page._uploadInvoiceSpec();
  const input = created[0];
  assert.equal(input.accept, '.doc,.docx,.pdf,.png,.jpg,.jpeg');

  await input.onchange({ target: { files: [{ name: 'Спецификация 1809.docx' }] } });
  assert.equal(uploadedTo, '/upload/order-spec');
  assert.equal(state['order-invoice-spec-path'].value, '/uploads/documents/spec_1.docx');
  assert.equal(state['order-invoice-spec-name'].value, 'Спецификация 1809.docx');
  assert.match(texts.btn, /Спецификация 1809\.docx/, 'кнопка должна показывать имя файла');

  page._clearInvoiceSpec();
  assert.equal(state['order-invoice-spec-path'].value, '');
  assert.equal(state['order-invoice-spec-name'].value, '');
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

test('блок «Счёт, оплата и доставка» — компактная сетка, а не шесть строк', () => {
  const css = read('client/css/styles.css');
  const page = read('client/js/pages/orders.js');

  // блок собран сеткой: девять полей по три в ряд вместо стопки form-row
  assert.match(page, /class="order-docs"/);
  assert.match(page, /class="order-docs__grid"/);
  assert.doesNotMatch(
    page.slice(page.indexOf('class="order-docs"'), page.indexOf('Позиции заказа')),
    /class="form-row"/,
    'внутри блока остались form-row — они снова растянут его в столбик'
  );

  const grid = css.match(/\.order-docs__grid \{([\s\S]*?)\}/);
  assert.ok(grid, 'нет стилей сетки блока');
  assert.match(grid[1], /display: grid/);
  assert.match(grid[1], /repeat\(3, minmax\(0, 1fr\)\)/);

  // на телефоне — одна колонка, иначе поля сожмутся до нечитаемого
  assert.match(css, /@media \(max-width: 560px\) \{\s*\.order-docs__grid \{\s*grid-template-columns: minmax\(0, 1fr\)/);
});

test('номер заказа в форме показан в подписи поля, а не отдельной строкой', () => {
  const page = read('client/js/pages/orders.js');
  // отдельная строка под полем увеличивала высоту ряда и разъезжалась с соседями
  assert.match(page, /<label>Номер счёта <span class="form-hint" id="order-number-preview"/);
  assert.doesNotMatch(page, /order-docs__number-hint/);
});
