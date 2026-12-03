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
      formatMoneyRaw: v => `${Number(v).toFixed(2)}`,
      getVATSettings: () => ({ enabled: true, rate: 22 }),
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
  vm.runInContext(read('components/summary-tiles.js'), sandbox);
  sandbox.esc = sandbox.window.esc;
  sandbox.PeriodPicker = sandbox.window.PeriodPicker;
  sandbox.SummaryTiles = sandbox.window.SummaryTiles;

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

test('дашборд: «Общий» показывает продажи за месяц и кто не закрыт', async () => {
  const response = {
    kpi: {
      total_orders: 12, closed_orders: 7, closed_amount: '121628.00',
      closed_commission: '13239.00', closed_vat: '0',
      open_orders: 4, open_amount: '57426.00', open_commission: '5855.00',
      new_orders: 2, in_progress_orders: 2, paid_orders: 0,
      completed_orders: 1, cancelled_orders: 1, total_clients: 6,
    },
    monthly: [{ month: '2026-10', month_label: 'Oct 2026', count: 1, amount: '13308.00' }],
    recent_orders: [
      { id: 1, order_number: 'СЧ-2026-171 от 16.10.2026', order_date: '2026-10-16',
        status: 'completed', total: '13308.00', is_closed: true, client_name: 'ООО «АгроТрак»' },
    ],
    unpaid_clients: [
      { client_id: 3, client_name: 'ООО «ТрансПрицеп»', orders_count: '2',
        amount: '35814.00', commission: '3600.00', oldest_order_date: '2026-08-28' },
    ],
    month: null,
  };

  const { page } = loadDashboard(response);
  await page.renderGeneral();
  const markup = page._fakeContainer.innerHTML;

  // четыре плитки под модель «агент продаёт, принципал смотрит»
  for (const label of ['Продажи', 'Моё вознаграждение', 'В работе', 'Ждут закрытия']) {
    assert.ok(markup.includes(label), `нет плитки «${label}»`);
  }
  // продажи — закрытые сделки, а не все заказы подряд
  assert.match(markup, /121628\.00/);
  assert.match(markup, /13239\.00/);
  // работа в процессе — отдельной плиткой, не в сумме продаж
  assert.match(markup, /57426\.00/);

  // кто не закрыт: по клиентам, с суммой и датой старейшей сделки
  assert.match(markup, /Ждут закрытия/);
  assert.match(markup, /ООО «ТрансПрицеп»/);
  assert.match(markup, /35814\.00/);
  assert.match(markup, /2026-08-28/);

  // в последних заказах видно, что сделка закрыта
  assert.match(markup, /закрыта/);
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

// --- плотные плитки вместо крупных KPI-карточек ------------------------------
function loadTiles() {
  const sandbox = {
    window: {},
    console,
    Table: {
      formatMoneyRaw: v => Number(v).toFixed(2),
      getVATSettings: () => ({ enabled: true, rate: 22 }),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(clientDir, 'components/escape.js'), 'utf8'), sandbox);
  sandbox.esc = sandbox.window.esc;
  vm.runInContext(fs.readFileSync(path.join(clientDir, 'components/summary-tiles.js'), 'utf8'), sandbox);
  return sandbox.window.SummaryTiles;
}

test('плитки: средний чек и доля отмен не делят на ноль', () => {
  const T = loadTiles();
  assert.equal(T.average(1000, 4), '250.00');
  assert.equal(T.average(1000, 0), '—');
  assert.equal(T.average(0, 1), '0.00');
  assert.equal(T.cancelledShare(2, 10), '20%');
  assert.equal(T.cancelledShare(0, 0), '0%');
});

test('плитки: НДС отдельной полосой, а не в скобках внутри суммы', () => {
  const T = loadTiles();
  const strip = T.vatStrip({ net: 1000, vat: 220, gross: 1220, rate: 22 });
  assert.match(strip, /Без НДС/);
  assert.match(strip, /НДС 22%/);
  assert.match(strip, /С НДС/);
  assert.match(strip, /1220\.00/);

  // без НДС полосы нет вовсе — не рисуем пустой «0.00 ₽»
  assert.equal(T.vatStrip({ net: 1000, vat: 0, gross: 1000, rate: 0 }), '');
});

test('плитки: одна плитка — подпись, значение, приписка, без «с НДС» в значении', () => {
  const T = loadTiles();
  const tile = T.tile({ label: 'Сумма без НДС', value: '21612.00', sub: 'средний чек 10806.00', tone: 'green' });
  assert.match(tile, /summary-tile--green/);
  assert.match(tile, /Сумма без НДС/);
  assert.match(tile, /21612\.00/);
  assert.match(tile, /средний чек/);
  assert.doesNotMatch(tile, /с НДС/);
  // пустая приписка не оставляет пустую строку
  assert.doesNotMatch(T.tile({ label: 'Клиенты', value: 7 }), /summary-tile__sub/);
});

test('плитки: проценты по-русски, ноль без выдуманной доли', () => {
  const T = loadTiles();
  assert.equal(T.percent(9.3333), '9,3 %');
  assert.equal(T.percent(10, 0), '10 %');
  assert.equal(T.percent(NaN), '—');
});
