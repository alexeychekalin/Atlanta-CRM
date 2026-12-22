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
    // В браузере панель сначала раскладывается, потом рисуем графики.
    // В тестах кадра нет — выполняем сразу, иначе графики не нарисуются.
    requestAnimationFrame: (fn) => fn(),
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
  // Панель графиков и карточка заказов: заглушки, которые запоминают классы.
  const panels = {};
  const stub = (id) => {
    if (panels[id]) return panels[id];
    const el = {
      id,
      innerHTML: '',
      _classes: new Set(),
      querySelector: () => ({ setAttribute: () => {} }),
    };
    // Методы замыкаются на el, а не на this: страница вызывает
    // panel.classList.toggle(...) в отрыве от объекта.
    el.classList = {
      toggle: (name, on) => {
        if (on === undefined) return el._classes.has(name);
        if (on) el._classes.add(name); else el._classes.delete(name);
      },
      contains: (name) => el._classes.has(name),
      add: (name) => el._classes.add(name),
      remove: (name) => el._classes.delete(name),
    };
    panels[id] = el;
    return el;
  };
  panels['dash-charts'] = stub('dash-charts');
  panels['dash-orders'] = stub('dash-orders');

  sandbox.document.getElementById = (id) => {
    if (id === 'dashboard-content') return page._fakeContainer;
    if (id === 'dash-charts' || id === 'dash-orders') return panels[id];
    return null;
  };
  sandbox.__panels = panels;

  return { page, sandbox, requested, html, panels };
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

  // четыре плитки под модель «агент продаёт, агент смотрит»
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

// --- Запрос 21: сумма с НДС, все заказы, скрытые графики -------------------

test('плитка показывает сумму с НДС отдельной строкой', () => {
  const { sandbox } = loadDashboard(generalResponse);
  const T = sandbox.SummaryTiles;

  const html = T.tile({ label: 'Продажи', value: T.money(1000), gross: 1220, rate: 22 });
  assert.match(html, /summary-tile__value/, 'основная цифра без НДС');
  assert.match(html, /summary-tile__gross/, 'сумма с НДС внизу');
  assert.match(html, /с НДС 22%/, 'ставка в подписи');
  assert.match(html, /1\s*220/, 'сумма с НДС');

  // без gross строки нет — не показываем пустую «с НДС — 0 ₽»
  const plain = T.tile({ label: 'Клиентов', value: 5 });
  assert.doesNotMatch(plain, /summary-tile__gross/);
});

test('«Ждут закрытия»: с НДС считается по клиентам, а не подставляется чужое', async () => {
  const response = {
    kpi: {
      total_orders: 3, closed_orders: 1, closed_amount: '1000.00', closed_gross: '1220.00',
      closed_commission: '100.00', closed_vat: '220.00',
      open_orders: 2, open_amount: '500.00', open_gross: '610.00', open_commission: '50.00',
      new_orders: 2, in_progress_orders: 0, paid_orders: 0, completed_orders: 1,
      cancelled_orders: 0, total_clients: 2,
    },
    monthly: [], recent_orders: [], all_orders: [],
    unpaid_clients: [
      { client_id: 1, client_name: 'Альфа', orders_count: '1', amount: '300.00',
        gross: '366.00', commission: '30.00', oldest_order_date: '2026-09-01' },
      { client_id: 2, client_name: 'Бета', orders_count: '1', amount: '200.00',
        gross: '244.00', commission: '20.00', oldest_order_date: '2026-09-02' },
    ],
    month: null,
  };

  const { page } = loadDashboard(response);
  await page.renderGeneral();
  const markup = page._fakeContainer.innerHTML;

  // 366 + 244 = 610 — сумма по клиентам, а не общий оборот «в работе»
  const block = markup.split('Ждут закрытия')[1] || '';
  assert.match(block, /610/, 'сумма с НДС по клиентам');
  // у вознаграждения тоже есть строка налога: агент выставляет счёт
  // принципалу на услугу, и НДС считается от той же ставки.
  // 100,00 × 1,22 = 122,00 — сумма уникальна для этой плитки,
  // у «Продаж» 1220, у «В работе» 610.
  assert.match(markup, /с НДС 22% — 122\.00/, 'у вознаграждения есть строка «с НДС»');
});

test('графики спрятаны в свёрнутую панель и не рисуются, пока её не откроют', async () => {
  const { page, sandbox, panels } = loadDashboard(generalResponse);
  const drawn = [];
  sandbox.Charts.drawBarChart = (id) => drawn.push(id);
  sandbox.Charts.drawDonutChart = (id) => drawn.push(id);

  await page.renderGeneral();
  const markup = page._fakeContainer.innerHTML;

  // панель есть, но закрыта
  assert.match(markup, /class="dash-panel"/);
  assert.doesNotMatch(markup, /class="dash-panel is-open"/);
  assert.match(markup, /Графики/);
  assert.equal(drawn.length, 0, 'в скрытой панели canvas нулевой ширины — не рисуем');

  // открыли — canvas появился в раскладке, графики рисуются
  page.toggleCharts();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(page.chartsOpen, true);
  assert.ok(panels['dash-charts']._classes.has('is-open'), 'панель раскрыта');
  assert.deepEqual(drawn, ['chart-monthly', 'chart-statuses']);
});

test('кнопка «все заказы» раскрывает список за месяц и сворачивает обратно', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1, order_number: `СЧ-${i + 1}`, order_date: '2026-11-02', status: 'new',
    total: '1000.00', gross: '1220.00', is_closed: false, client_name: 'Клиент',
  }));

  const { page, panels } = loadDashboard({
    ...generalResponse,
    recent_orders: many.slice(0, 5),
    all_orders: many,
  });
  page._general = { recent_orders: many.slice(0, 5), all_orders: many };

  // кнопка появляется, только если заказов больше, чем в «последних»
  assert.match(page._ordersToggle(12, 5), /Показать все 12/);
  assert.equal(page._ordersToggle(5, 5), '', 'раскрывать нечего — кнопки нет');

  const card = panels['dash-orders'];
  page.allOrdersOpen = false;
  page.month = null;

  page.toggleAllOrders();
  assert.match(card.innerHTML, /Все заказы · 12/);
  assert.match(card.innerHTML, /Свернуть/);
  const rows = (card.innerHTML.match(/OrdersPage\.viewOrder/g) || []).length / 2;
  assert.equal(rows, 12, 'показаны все заказы периода');

  page.toggleAllOrders();
  assert.match(card.innerHTML, /Последние 5 из 12/);
  const folded = (card.innerHTML.match(/OrdersPage\.viewOrder/g) || []).length / 2;
  assert.equal(folded, 5);
});

test('сервер: sum с НДС и список всех заказов периода', () => {
  const dashboard = read('../../server/src/routes/dashboard.js');
  assert.match(dashboard, /closed_gross/);
  assert.match(dashboard, /open_gross/);
  assert.match(dashboard, /all_orders/);
  // ставка НДС подставляется числом, иначе в SQL попадёт строка
  assert.match(dashboard, /toFixed\(2\)/);
});

// --- Запрос 22: почему заказа нет в списке ---------------------------------

test('список заказов говорит, сколько всего и что осталось за кадром', async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({
    id: i + 1, order_number: `СЧ-${i + 1}`, order_date: '2026-11-02', status: 'new',
    total: '1000.00', gross: '1220.00', is_closed: false, client_name: 'Клиент',
  }));

  const { page } = loadDashboard({
    ...generalResponse,
    recent_orders: many.slice(0, 5),
    all_orders: many,
  });
  page.allOrdersOpen = false;
  page.month = '2026-11';
  await page.renderGeneral();
  const markup = page._fakeContainer.innerHTML;

  // заголовок честно говорит, что показаны не все
  assert.match(markup, /Последние 5 из 7/);
  assert.doesNotMatch(markup, /Все заказы · 7/, 'в свёрнутом виде — «последние»');

  // и под списком сказано, сколько осталось
  assert.match(markup, /Ещё 2 заказа не показаны/);

  // граница отбора видна: заказ с датой 25.10 в ноябре не появится
  assert.match(markup, /01\.11 — 30\.11/);
});

test('подпись «ещё N» склоняется и её нет, когда показано всё', () => {
  const { page } = loadDashboard(generalResponse);
  page.allOrdersOpen = false;

  assert.match(page._foldNote(5, 6), /Ещё 1 заказ не показан/);
  assert.match(page._foldNote(5, 7), /Ещё 2 заказа не показаны/);
  assert.match(page._foldNote(5, 12), /Ещё 7 заказов не показаны/);
  assert.equal(page._foldNote(5, 5), '', 'всё показано — подписи нет');
  assert.equal(page._foldNote(0, 0), '');

  // в раскрытом виде подписи тоже нет: она звала бы раскрыть уже раскрытое
  page.allOrdersOpen = true;
  assert.equal(page._foldNote(5, 12), '');
});

test('диапазон месяца считается по-настоящему, включая февраль', () => {
  const { page } = loadDashboard(generalResponse);

  page.month = '2026-11';
  assert.equal(page._monthRangeCaption(), '01.11 — 30.11');
  page.month = '2026-02';
  assert.equal(page._monthRangeCaption(), '01.02 — 28.02', 'февраль 2026 не високосный');
  page.month = '2028-02';
  assert.equal(page._monthRangeCaption(), '01.02 — 29.02', 'а 2028 — високосный');
  page.month = null;
  assert.equal(page._monthRangeCaption(), '', 'за всё время границы нет');
});

// --- Запрос 23: «заказ есть, а денег нигде нет» -----------------------------

test('плитка «В работе» говорит, что часть сделок закроется в другом месяце', async () => {
  // Ноябрь: сделка заведена 20.11, оплата 08.12. В продажи ноября она
  // не попала (деньги в декабре), в «В работе» её тоже нет (уже закрыта).
  // Без пояснения человек видит заказ в списке и не находит ни в одной плитке.
  const response = {
    kpi: {
      total_orders: 1, closed_orders: 0, closed_amount: '0', closed_gross: '0',
      closed_commission: '0', closed_vat: '0',
      open_orders: 0, open_amount: '0', open_gross: '0', open_commission: '0',
      deferred_orders: 1, deferred_amount: '100000.00', deferred_months: 1,
      deferred_month: '2026-12',
      new_orders: 1, in_progress_orders: 0, paid_orders: 1, completed_orders: 0,
      cancelled_orders: 0, total_clients: 1,
    },
    monthly: [], recent_orders: [], all_orders: [], unpaid_clients: [], month: '2026-11',
  };

  const { page } = loadDashboard(response);
  page.month = '2026-11';
  await page.renderGeneral();
  const markup = page._fakeContainer.innerHTML;

  assert.match(markup, /summary-tile__note/, 'пояснение есть');
  assert.match(markup, /закроется — в декабре 2026/, 'месяц в предложном падеже');
  // цифры падежей: «сделка закроется», а не «сделка закроются»
  assert.doesNotMatch(markup, /сделка .* закроются/);
});

test('пояснение склоняется и не появляется, когда разрыва нет', () => {
  const { sandbox } = loadDashboard(generalResponse);
  const T = sandbox.SummaryTiles;
  const pl = (n, a, b, c) => (n === 1 ? a : (n >= 2 && n <= 4 ? b : c));

  assert.match(T.deferredNote(1, 100000, 'Декабрь 2026', pl), /сделка на .* закроется — в декабре 2026/);
  assert.match(T.deferredNote(2, 50000, 'Декабрь 2026', pl), /сделки на .* закроются — в декабре 2026/);
  assert.match(T.deferredNote(5, 250000, 'Январь 2027', pl), /сделок на .* закроются — в январе 2027/);
  // месяцы закрытия разные — не гадаем, говорим «позже»
  assert.match(T.deferredNote(3, 90000, '', pl), /закроются — позже/);
  assert.equal(T.deferredNote(0, 0, '', pl), '', 'нечего пояснять — строки нет');

  // падеж: «декабре», а не «Декабрь»
  assert.equal(T.inMonth('Декабрь 2026'), 'декабре 2026');
  assert.equal(T.inMonth('Май 2027'), 'мае 2027');
  assert.equal(T.inMonth(''), '');
});

test('сервер считает отложенные сделки по дате закрытия, а не по дате заказа', () => {
  const dashboard = read('../../server/src/routes/dashboard.js');
  assert.match(dashboard, /deferred_orders/);
  assert.match(dashboard, /deferred_amount/);
  assert.match(dashboard, /deferred_month/);
  // «за всё время» разрыва не бывает — условие выключается
  assert.match(dashboard, /: 'FALSE'/);
});

test('детализация вознаграждения: закрытые и открытые раздельно за выбранный месяц', async () => {
  const { page, sandbox, requested, html } = loadDashboard(url => url.startsWith('/dashboard/commission') ? {
    data: [
      { order_number: '1809 от 20.11.2026', client_name: 'Клиент А', is_closed: true, commission_pct: 7, total: 1000, commission_amount: 70 },
      { order_number: '1810 от 21.11.2026', client_name: 'Клиент Б', is_closed: false, commission_pct: 10, total: 2000, commission_amount: 200 },
    ],
  } : generalResponse);
  let modal;
  sandbox.Modal = { open: data => { modal = data; } };
  sandbox.Toast = { error: message => { throw Error(message); } };
  page.month = '2026-11';
  await page.renderGeneral();
  assert.match(html.join(''), /DashboardPage\.openCommissionDetails/);
  await page.openCommissionDetails();
  assert.equal(requested.at(-1), '/dashboard/commission?month=2026-11');
  assert.match(modal.body, /Закрытые сделки — 70\.00/);
  assert.match(modal.body, /Открытые сделки — 200\.00/);
  assert.match(modal.body, /Клиент А/);
  assert.match(modal.body, /Клиент Б/);
  assert.match(modal.body, /1809 от 20\.11\.2026/);
});
