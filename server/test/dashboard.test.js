/* Дашборд: месяц в запросе и мобильные карточки вместо широких таблиц.
 *
 * Проверяем то, что раньше ломалось тихо:
 *  - месяц уходит на сервер параметром ?month=YYYY-MM, а «за всё время» — без него;
 *  - стрелки сдвигают месяц и перезапрашивают данные;
 *  - последние заказы и список клиентов есть и таблицей (десктоп), и
 *    строками-карточками (телефон) — обе ветки с одними и теми же данными.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const clientDir = path.join(__dirname, '../../client/js');

function read(file) {
  return fs.readFileSync(path.join(clientDir, file), 'utf8');
}

/** Песочница с минимальным браузерным окружением; запросы пишем в requested. */
function loadDashboard(data) {
  const requested = [];
  const sandbox = {
    window: {},
    console,
    document: { getElementById: () => null, querySelector: () => null },
    API: {
      can: () => true,
      isAdmin: () => true,
      get: async (url) => {
        requested.push(url);
        return typeof data === 'function' ? data(url) : data;
      },
    },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)} ₽`,
      formatDate: v => v,
      statusBadge: s => `<span class="badge">${s}</span>`,
      loading: () => '<div class="loading"></div>',
      emptyState: text => `<div class="empty-state">${text}</div>`,
    },
    Charts: { drawBarChart: () => {}, drawDonutChart: () => {} },
    PeriodPicker: undefined,
  };
  vm.createContext(sandbox);
  vm.runInContext(read('components/escape.js'), sandbox);
  vm.runInContext(read('components/period.js'), sandbox);
  sandbox.esc = sandbox.window.esc;
  sandbox.PeriodPicker = sandbox.window.PeriodPicker;

  const code = read('pages/dashboard.js') + '\n;globalThis.DashboardPage = DashboardPage;';
  vm.runInContext(code, sandbox);

  // Рендер возвращает готовый HTML: перехватываем запись в контейнер.
  const page = sandbox.DashboardPage;
  const html = [];
  page._fakeContainer = { set innerHTML(value) { html.push(value); }, get innerHTML() { return html.join(''); } };
  sandbox.document.getElementById = (id) => (id === 'dashboard-content' ? page._fakeContainer : null);

  return { page, sandbox, requested, html };
}

const kpi = {
  total_orders: 2,
  total_subtotal: '100000.00',
  total_commission: '10000.00',
  total_amount: '110000.00',
  new_orders: 1,
  in_progress_orders: 1,
  paid_orders: 0,
  completed_orders: 0,
  cancelled_orders: 0,
  total_clients: 7,
};

const generalResponse = {
  kpi,
  monthly: [{ month: '2026-10', month_label: 'Oct 2026', count: 2, amount: '110000.00' }],
  recent_orders: [
    { id: 1, order_number: 'ORD-0001', order_date: '2026-10-05', status: 'new', total: '60000.00', client_name: 'ООО «ТрансПрицеп»' },
    { id: 2, order_number: 'ORD-0002', order_date: '2026-10-19', status: 'in_progress', total: '50000.00', client_name: 'ИП Гарипов' },
  ],
  month: null,
};

test('дашборд: месяц уходит на сервер, «за всё время» — без параметра', async () => {
  const { page, requested } = loadDashboard(generalResponse);

  page.month = '2026-10';
  await page.renderGeneral();
  assert.deepEqual(requested, ['/dashboard?month=2026-10']);

  page.month = null;
  await page.renderGeneral();
  assert.equal(requested[1], '/dashboard');
});

test('дашборд: стрелки сдвигают месяц и перезапрашивают данные', async () => {
  const { page, requested, html } = loadDashboard(generalResponse);

  page.month = '2026-01';
  page.shiftMonth(-1);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(page.month, '2025-12');
  assert.deepEqual(requested, ['/dashboard?month=2025-12']);

  page.month = '2026-12';
  page.shiftMonth(1);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(page.month, '2027-01');

  // подпись периода — человеческая, а не «2025-12»
  assert.match(html.join(''), /Декабрь 2025/);
});

test('дашборд: последние заказы — таблица и карточки с одними данными', async () => {
  const { page } = loadDashboard(generalResponse);
  page.month = '2026-10';
  await page.renderGeneral();

  const markup = page._fakeContainer.innerHTML;
  // десктопная таблица и мобильный список существуют одновременно,
  // видимость переключает CSS по ширине экрана
  assert.match(markup, /class="table-wrapper dash-desktop-only"/);
  assert.match(markup, /class="report-list dash-mobile-only"/);
  assert.match(markup, /ORD-0001/);
  assert.match(markup, /ORD-0002/);
  // сумма и клиент видны в карточке (проверяем, что карточка, а не пустая строка)
  assert.match(markup, /ООО «ТрансПрицеп»/);
  assert.match(markup, /60000\.00/);
});

test('дашборд: руководитель — месяц в запросе и карточки клиентов', async () => {
  const clientsResponse = {
    clients: [
      {
        id: 3, name: 'ООО «ТрансПрицеп»', phone: '+7 900 000-00-00', email: '',
        avatar_path: null, status_id: 1, status_name: 'Активный', status_color: '#14b8a6',
        total_orders: '2', total_amount: '110000.00', total_commission: '10000.00',
        new_orders: '1', in_progress_orders: '1', paid_orders: '0', completed_orders: '0',
        last_order_date: '2026-10-19',
      },
      {
        id: 4, name: 'Пустой клиент', phone: '', email: 'x@y.z',
        avatar_path: null, status_id: null, status_name: null, status_color: null,
        total_orders: '0', total_amount: '0', total_commission: '0',
        new_orders: '0', in_progress_orders: '0', paid_orders: '0', completed_orders: '0',
        last_order_date: null,
      },
    ],
    status_stats: [{ name: 'Активный', color: '#14b8a6', count: 1 }],
    total_clients: 2,
    month: null,
  };

  const { page, requested } = loadDashboard(clientsResponse);
  page.activeView = 'manager';
  page.month = '2026-10';
  await page.renderManager();

  assert.deepEqual(requested, ['/dashboard/clients?month=2026-10']);

  const markup = page._fakeContainer.innerHTML;
  assert.match(markup, /dash-mobile-only/);
  assert.match(markup, /ООО «ТрансПрицеп»/);
  // клиент без заказов остаётся в списке, а не исчезает
  assert.match(markup, /Пустой клиент/);
  // нет статуса — прочерк, а не «null»
  assert.doesNotMatch(markup, /null/);
});

test('дашборд: поиск по клиентам не сбрасывается при перерисовке', async () => {
  const clients = [
    { id: 1, name: 'Альфа', phone: '', email: '', status_name: null, status_color: null,
      total_orders: '1', total_amount: '1', total_commission: '0', new_orders: '0',
      in_progress_orders: '0', last_order_date: null },
    { id: 2, name: 'Бета', phone: '', email: '', status_name: null, status_color: null,
      total_orders: '1', total_amount: '1', total_commission: '0', new_orders: '0',
      in_progress_orders: '0', last_order_date: null },
  ];
  const { page } = loadDashboard({ clients, status_stats: [], total_clients: 2 });

  page._managerQuery = 'бет';
  const markup = page._renderManagerTable(clients);
  assert.match(markup, /Бета/);
  assert.doesNotMatch(markup, /Альфа/);
});

// --- серверная проверка параметра месяца -----------------------------------
const { parseMonth, monthStart } = require('../src/services/month-param');

test('сервер: месяц принимается только настоящий', () => {
  assert.equal(parseMonth('2026-11'), '2026-11');
  assert.equal(parseMonth('2026-01'), '2026-01');
  assert.equal(parseMonth('2026-12'), '2026-12');

  // '2026-13' раньше проходил регулярку и ронял CAST в Postgres → 500
  for (const bad of ['2026-13', '2026-00', '2026-99', '', null, undefined,
    '2026', 'ноябрь', '2026-1', '2026-11-01', ['2026-11'], ' 2026-11']) {
    assert.equal(parseMonth(bad), null, `для ${JSON.stringify(bad)} месяца быть не должно`);
  }

  assert.equal(monthStart('2026-11'), '2026-11-01');
});
