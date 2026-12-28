/* Карточка заказа на мобильном: рендер в песочнице.

   Раньше позиции выводились таблицей с min-width:580px — на телефоне она
   уезжала за экран, и менеджер ловил строки пальцем. Теперь позиции —
   карточками, а главное (номер, сумма, контакты клиента) стоит в шапке.
   Тесты фиксируют это поведение, чтобы вёрстка не откатилась обратно. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const clientDir = path.join(__dirname, '../../client/js');

function loadOrdersPage(overrides = {}) {
  const sandbox = {
    window: {},
    console,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)} ₽`,
      formatMoneyRaw: v => Number(v).toFixed(2),
      formatDate: v => String(v || '').slice(0, 10),
      statusBadge: s => `<span class="badge badge-${s}">${s}</span>`,
      loading: () => '',
      emptyState: () => '',
      actionBtn: () => '',
      renderDrawingMetadata: () => '',
      ...overrides.table,
    },
    API: { can: () => true, isAdmin: true, get: async () => ({}), post: async () => ({}), ...overrides.api },
    Toast: { error: () => {}, success: () => {}, info: () => {} },
    Modal: { open: () => {}, close: () => {} },
    ConfirmDialog: { delete: async () => true },
    App: { navigateTo: () => {} },
    ...overrides.globals,
  };
  vm.createContext(sandbox);
  for (const helper of ['components/escape.js', 'components/article.js']) {
    vm.runInContext(fs.readFileSync(path.join(clientDir, helper), 'utf8'), sandbox);
  }
  sandbox.esc = sandbox.window.esc;
  sandbox.safeUrl = sandbox.window.safeUrl;
  sandbox.COPY_ICON = sandbox.window.COPY_ICON;
  sandbox.copyButton = sandbox.window.copyButton;
  sandbox.phoneLinks = sandbox.window.phoneLinks;
  sandbox.toggleCardGroup = sandbox.window.toggleCardGroup;
  sandbox.isCardGroupOpen = sandbox.window.isCardGroupOpen;
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/orders.js'), 'utf8')
      + '\n;globalThis.OrdersPage = OrdersPage;',
    sandbox
  );
  return { page: sandbox.OrdersPage, sandbox };
}

const baseOrder = {
  id: 42,
  order_number: 'З-2026-0042',
  client_id: 7,
  client_name: 'ООО «Ромашка»',
  client_phone: '+7 (985) 964-11-23',
  client_email: 'buyer@romashka.ru',
  principal_name: 'Атланта',
  order_date: '2026-11-20T00:00:00.000Z',
  status: 'in_progress',
  subtotal: 10000,
  vat_rate: 20,
  vat_amount: 2000,
  total: 12000,
  commission_pct: 5,
  commission_amount: 600,
  level_markup_pct: 0,
  items: [
    {
      article: 'А.3731.010-01',
      product_name: 'Фонарь габаритный передний левый',
      unit_price: 1200,
      quantity: 5,
      line_total: 6000,
    },
    {
      article: 'А.3731.010-02',
      product_name: 'Фонарь габаритный передний правый',
      unit_price: 1000,
      quantity: 4,
      line_total: 4000,
      no_level_markup: true,
    },
  ],
};

test('карточка заказа: позиции карточками, а не таблицей', async () => {
  let modal = null;
  const { page } = loadOrdersPage({
    api: { get: async () => baseOrder },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewOrder(42);

  assert.ok(modal, 'карточка открылась');
  assert.equal(modal.className, 'modal-comp', 'плотный вариант модалки, как у компонента');
  assert.equal(modal.autoFocus, false, 'фокус не прыгает в первое поле');

  // Таблица с min-width не влезает в телефон — её здесь быть не должно
  assert.ok(!/<table/.test(modal.body), 'позиции не таблицей: на телефоне она уезжает за экран');
  assert.match(modal.body, /order-items__list/);
  assert.equal((modal.body.match(/class="order-item"/g) || []).length, 2, 'по карточке на позицию');

  // В карточке позиции: артикул, название, цена × количество, сумма строки
  assert.match(modal.body, /А\.3731\.010-01/);
  assert.match(modal.body, /Фонарь габаритный передний левый/);
  assert.match(modal.body, /1200\.00 ₽/);
  assert.match(modal.body, /6000\.00 ₽/);
  assert.match(modal.body, /без наценки/, 'пометка о позиции без наценки сохраняется');
});

test('карточка заказа: номер, статус и сумма — в шапке', async () => {
  let modal = null;
  const { page } = loadOrdersPage({
    api: { get: async () => baseOrder },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewOrder(42);

  assert.equal(modal.title, 'З-2026-0042', 'номер заказа в заголовке окна');
  assert.match(modal.titleAction, /class="copy-btn"/, 'номер копируется кнопкой');
  assert.match(modal.titleAction, /data-copy="З-2026-0042"/);

  // Сумма и статус видны до прокрутки, а не в конце длинной простыни
  const headEnd = modal.body.indexOf('order-view__people');
  const totalAt = modal.body.indexOf('order-view__total');
  assert.ok(totalAt > 0 && totalAt < headEnd, 'итог стоит в шапке, до контактов');
  assert.match(modal.body, /badge-in_progress/);
  // в шапке номер дублируется — без кнопки, чтобы не было двух одинаковых
  assert.match(modal.body, /order-view__number/);
});

test('карточка заказа: телефон и почта клиента — сразу в карточке', async () => {
  let modal = null;
  const { page } = loadOrdersPage({
    api: { get: async () => baseOrder },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewOrder(42);

  // На телефоне звонок клиенту — типовое действие; уходить в карточку
  // клиента ради номера телефона не нужно.
  assert.match(modal.body, /href="tel:\+79859641123"/, 'телефон клиента — ссылка tel:');
  assert.match(modal.body, /href="mailto:buyer@romashka\.ru"/, 'почта — ссылка mailto:');
  // и ссылка в карточку клиента осталась
  assert.match(modal.body, /navigateTo\('client-profile',7\)/);
});

test('карточка заказа: разбивка суммы без расчётов в голове', async () => {
  let modal = null;
  const { page } = loadOrdersPage({
    api: { get: async () => baseOrder },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewOrder(42);

  assert.match(modal.body, /Сумма позиций/);
  assert.match(modal.body, /НДС 20%/);
  assert.match(modal.body, /2000\.00 ₽/, 'сумма НДС');
  assert.match(modal.body, /Вознаграждение агента \(5%\)/);
  assert.match(modal.body, /600\.00 ₽/, 'сумма комиссии');
});

test('карточка заказа: проценты с базы читаются как числа', async () => {
  // Postgres отдаёт numeric строками: '7.50' — это 7.5, а не «7.50%»
  let modal = null;
  const { page } = loadOrdersPage({
    api: { get: async () => ({ ...baseOrder, level_markup_pct: '7.50' }) },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewOrder(42);

  assert.match(modal.body, /<span>7\.5%<\/span>/, 'наценка уровня — числом, без хвостовых нулей');
  assert.ok(!/7\.50%/.test(modal.body), 'лишний ноль из numeric не выводится');
});

test('карточка заказа: пустые блоки не занимают место', async () => {
  let modal = null;
  const order = {
    ...baseOrder,
    client_phone: null,
    client_email: null,
    vat_rate: 0,
    vat_amount: 0,
    commission_amount: 0,
    comment: null,
    invoice_number: null,
    invoice_path: null,
    payment_date: null,
    tracking_number: null,
  };
  const { page } = loadOrdersPage({
    api: { get: async () => order },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewOrder(42);

  assert.ok(!/order-view__contacts/.test(modal.body), 'нет контактов — нет пустого блока');
  assert.match(modal.body, /order-view__note/, 'комиссия выводится отдельно от контактов');
  assert.ok(!/order-view__group/.test(modal.body), 'нет счёта и доставки — нет свёрнутого блока');
  assert.ok(!/order-view__comment/.test(modal.body), 'нет комментария — нет плашки');
  assert.ok(!/href="tel:/.test(modal.body));
});

test('карточка заказа: счёт свёрнут при открытии, раскрытое переживает перерисовку', async () => {
  const order = {
    ...baseOrder,
    invoice_number: 'СЧ-001',
    tracking_number: 'RU123456789',
    payment_date: '2026-11-22T00:00:00.000Z',
  };

  // Окно «открыто» — так карточка понимает, что её рисуют повторно
  const overlay = { style: { display: 'none' } };
  const openModal = () => {
    let captured = null;
    const { page } = loadOrdersPage({
      api: { get: async () => order },
      globals: {
        Modal: { open: o => { captured = o; }, close: () => {} },
        document: { getElementById: id => (id === 'modal-overlay' ? overlay : null), querySelectorAll: () => [] },
      },
    });
    return { page, get modal() { return captured; } };
  };

  // Первое открытие: карточка новая, блоки свёрнуты
  const first = openModal();
  await first.page.viewOrder(42);
  assert.match(first.modal.body, /id="order-docs" hidden/, 'счёт свёрнут: не занимает экран');
  assert.match(first.modal.body, /aria-expanded="false"/);

  // Повторная отрисовка той же карточки: раскрытый блок не должен схлопнуться
  overlay.style.display = 'flex';
  first.page._openGroups = new Set(['order-docs']);
  await first.page.viewOrder(42);
  assert.ok(!/id="order-docs" hidden/.test(first.modal.body), 'раскрытый блок не схлопывается');
  assert.match(first.modal.body, /aria-expanded="true"/);
  assert.match(first.modal.body, /СЧ-001/);
  assert.match(first.modal.body, /RU123456789/);
});

test('карточка заказа: переключение блока меняет hidden и aria-expanded', async () => {
  const attrs = {};
  const body = { hidden: true };
  const button = { setAttribute: (key, value) => { attrs[key] = value; } };
  const { page } = loadOrdersPage({
    globals: { document: { getElementById: () => body, querySelectorAll: () => [] } },
  });

  page.toggleGroup(button, 'order-docs');
  assert.ok(page.isGroupOpen('order-docs'), 'блок раскрыт');
  assert.equal(body.hidden, false);
  assert.equal(attrs['aria-expanded'], 'true');

  page.toggleGroup(button, 'order-docs');
  assert.ok(!page.isGroupOpen('order-docs'), 'блок снова свёрнут');
  assert.equal(body.hidden, true);
  assert.equal(attrs['aria-expanded'], 'false');
});

test('карточка клиента: заказ открывается той же карточкой, а не своей копией', async () => {
  // Раньше в client-profile.js жила отдельная модалка со своей таблицей:
  // один и тот же заказ выглядел по-разному в зависимости от того,
  // откуда его открыли. Теперь вид один.
  const profile = fs.readFileSync(path.join(clientDir, 'pages/client-profile.js'), 'utf8');

  assert.ok(!/<table class="data-table">[\s\S]{0,400}Позиции заказа/.test(profile),
    'в карточке клиента не должно быть своей таблицы позиций');
  assert.match(profile, /OrdersPage\.viewOrder\(orderId, \{ fromClient: true \}\)/,
    'карточка клиента делегирует общий просмотр заказа');

  // И это работает: подкладываем обе страницы в одну песочницу, как в браузере
  const sandbox = {
    window: {}, console,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)} ₽`,
      formatMoneyRaw: v => Number(v).toFixed(2),
      formatDate: v => String(v || '').slice(0, 10),
      statusBadge: s => `<span class="badge badge-${s}">${s}</span>`,
      renderDrawingMetadata: () => '',
      loading: () => '', emptyState: () => '',
    },
    API: {
      can: () => true, isAdmin: () => true,
      get: async url => (url.startsWith('/orders/') ? baseOrder : { data: [] }),
      post: async () => ({}),
    },
    Toast: { error: () => {}, success: () => {}, info: () => {} },
    Modal: { open: () => {}, close: () => {} },
    ConfirmDialog: { delete: async () => true },
    App: { navigateTo: () => {} },
  };
  vm.createContext(sandbox);
  for (const helper of ['components/escape.js', 'components/article.js']) {
    vm.runInContext(fs.readFileSync(path.join(clientDir, helper), 'utf8'), sandbox);
  }
  sandbox.esc = sandbox.window.esc;
  sandbox.safeUrl = sandbox.window.safeUrl;
  sandbox.COPY_ICON = sandbox.window.COPY_ICON;
  sandbox.copyButton = sandbox.window.copyButton;
  sandbox.phoneLinks = sandbox.window.phoneLinks;
  sandbox.toggleCardGroup = sandbox.window.toggleCardGroup;
  sandbox.isCardGroupOpen = sandbox.window.isCardGroupOpen;
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/orders.js'), 'utf8') + '\n;globalThis.OrdersPage = OrdersPage;',
    sandbox
  );
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/client-profile.js'), 'utf8') + '\n;globalThis.ClientProfilePage = ClientProfilePage;',
    sandbox
  );

  let modal = null;
  sandbox.Modal.open = o => { modal = o; };
  await sandbox.ClientProfilePage.viewOrder(42);

  assert.ok(modal, 'карточка открылась');
  assert.equal(modal.title, 'З-2026-0042', 'тот же заголовок, что в разделе «Заказы»');
  assert.equal(modal.className, 'modal-comp', 'та же плотная модалка');
  assert.match(modal.body, /order-items__list/, 'позиции карточками');
  assert.ok(!/<table/.test(modal.body), 'таблицы позиций нет');
  // из карточки клиента логичнее уйти к списку заказов, чем в редактирование
  assert.match(modal.footer, /Перейти к заказам/);
});

/* ---------- Карточка КП: тот же каркас, что у заказа ---------- */

function loadProposalsPage(overrides = {}) {
  const sandbox = {
    window: {}, console,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)} ₽`,
      formatMoneyRaw: v => Number(v).toFixed(2),
      formatDate: v => String(v || '').slice(0, 10),
      statusBadge: s => `<span class="badge badge-${s}">${s}</span>`,
      renderDrawingMetadata: () => '',
      loading: () => '', emptyState: () => '',
    },
    API: { can: () => true, isAdmin: () => true, get: async () => ({}), post: async () => ({}), ...overrides.api },
    Toast: { error: () => {}, success: () => {}, info: () => {} },
    Modal: { open: () => {}, close: () => {} },
    ConfirmDialog: { delete: async () => true },
    App: { navigateTo: () => {} },
    ...overrides.globals,
  };
  vm.createContext(sandbox);
  for (const helper of ['components/escape.js', 'components/article.js']) {
    vm.runInContext(fs.readFileSync(path.join(clientDir, helper), 'utf8'), sandbox);
  }
  for (const key of ['esc', 'safeUrl', 'COPY_ICON', 'copyButton', 'phoneLinks', 'toggleCardGroup', 'isCardGroupOpen']) {
    sandbox[key] = sandbox.window[key];
  }
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/proposals.js'), 'utf8') + '\n;globalThis.ProposalsPage = ProposalsPage;',
    sandbox
  );
  return sandbox.ProposalsPage;
}

const baseProposal = {
  id: 4,
  proposal_number: 'КП-0004',
  client_id: 19,
  client_name: 'ООО «СИС Плюс»',
  client_full_name: 'Общество с ограниченной ответственностью «СТРОЙИНВЕСТСЕРВИС ПЛЮС»',
  client_phone: '+7 (953) 818-60-61, +7 (919) 201-47-97',
  client_email: 'semenov-orel2010@yandex.ru',
  client_inn: '5752200319',
  client_kpp: '575101001',
  client_legal_address: '302006, Орловская область, г. Орёл, ул. Московская, д. 155',
  client_bank_account: '40702810247000004419',
  client_bank_name: 'Орловское отделение №8595 ПАО Сбербанк',
  client_bik: '045402601',
  client_corr_account: '30101810300000000601',
  principal_name: '«АвтоЭлектроника Плюс»',
  agent_commission_pct: '8.00',
  status: 'sent',
  valid_until: '2026-12-31T00:00:00.000Z',
  created_at: '2026-11-30T00:00:00.000Z',
  subtotal: '16800.00',
  vat_rate: '22.00',
  vat_amount: '3696.00',
  total: 16800,
  comment: 'Срок поставки 2 недели',
  order_id: null,
  items: [
    { article: 'А.3731.010-01', product_name: 'Фонарь габаритный передний левый', unit_price: '1200.00', quantity: 5, line_total: '6000.00' },
    { article: 'А.3731.010-02', product_name: 'Фонарь габаритный передний правый', unit_price: '1000.00', quantity: 4, line_total: '4000.00', no_level_markup: true },
  ],
};

test('карточка КП: позиции карточками, шапка с номером и итогом', async () => {
  let modal = null;
  const page = loadProposalsPage({
    api: { get: async () => baseProposal },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewProposal(4);

  assert.equal(modal.className, 'modal-comp', 'та же плотная модалка, что у заказа');
  assert.equal(modal.autoFocus, false);
  assert.equal(modal.title, 'КП-0004');
  assert.ok(!/<table/.test(modal.body), 'позиции не таблицей — на телефоне она уезжает за экран');
  assert.equal((modal.body.match(/class="order-item"/g) || []).length, 2);
  assert.match(modal.body, /order-items__list/);
  assert.match(modal.body, /Отправлено/, 'статус человеческим словом');
  assert.match(modal.body, /действ\. до 2026-12-31/);
  assert.match(modal.body, /без наценки/);
});

test('карточка КП: телефон двумя номерами — две отдельные tel-ссылки', async () => {
  // В базе телефон часто записан строкой «+7 (953) ..., +7 (919) ...».
  // Склеенный tel: не дозвонится никуда, поэтому номеров должно быть два.
  let modal = null;
  const page = loadProposalsPage({
    api: { get: async () => baseProposal },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewProposal(4);

  const tels = [...modal.body.matchAll(/href="tel:([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(tels, ['+79538186061', '+79192014797']);
  assert.match(modal.body, /mailto:semenov-orel2010@yandex\.ru/);
});

test('карточка КП: короткое имя клиента, реквизиты свёрнуты', async () => {
  let modal = null;
  const page = loadProposalsPage({
    api: { get: async () => baseProposal },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewProposal(4);

  assert.match(modal.body, /ООО «СИС Плюс»/);
  assert.ok(!/Общество с ограниченной ответственностью/.test(modal.body),
    'полное юрлицо занимает пол-экрана телефона — оно не нужно в шапке');
  assert.match(modal.body, /id="proposal-requisites" hidden/, 'реквизиты свёрнуты');
  assert.match(modal.body, /ИНН \/ КПП/);
});

test('карточка КП: деньги и статус перехода в заказ', async () => {
  let modal = null;
  const page = loadProposalsPage({
    api: { get: async () => baseProposal },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.viewProposal(4);

  assert.match(modal.body, /Сумма позиций/);
  assert.match(modal.body, /НДС 22%/, 'ставка НДС с базы — числом');
  assert.match(modal.body, /3696\.00 ₽/);
  assert.match(modal.body, /вознаграждение 8%/, 'ставка вознаграждения — числом');
  assert.match(modal.footer, /В заказ/, 'КП ещё не в заказе — предлагаем перевести');

  // КП уже переведено — предлагаем перейти к заказу, а не переводить снова
  let converted = null;
  const page2 = loadProposalsPage({
    api: { get: async () => ({ ...baseProposal, order_id: 77, status: 'converted' }) },
    globals: { Modal: { open: o => { converted = o; }, close: () => {} } },
  });
  await page2.viewProposal(4);
  assert.match(converted.footer, /Перейти к заказу/);
  assert.ok(!/В заказ<|✅ В заказ/.test(converted.footer), 'повторно переводить не предлагаем');
  assert.match(converted.body, /переведено в заказ/);
});

/* ---------- Карточка чертежа: состав карточками вместо 8 колонок ---------- */

function loadDrawingsPage(overrides = {}) {
  const sandbox = {
    window: {}, console,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)} ₽`,
      formatMoneyRaw: v => Number(v).toFixed(2),
      formatDate: v => String(v || '').slice(0, 10),
      statusBadge: s => `<span class="badge badge-${s}">${s}</span>`,
      renderDrawingMetadata: () => '',
      loading: () => '', emptyState: () => '', actionBtn: () => '',
      viewIcon: '', editIcon: '', deleteIcon: '',
    },
    API: { can: () => true, isAdmin: () => true, get: async () => ({}), post: async () => ({}), ...overrides.api },
    Toast: { error: () => {}, success: () => {}, info: () => {} },
    Modal: { open: () => {}, close: () => {} },
    ConfirmDialog: { delete: async () => true },
    App: { navigateTo: () => {} },
    ...overrides.globals,
  };
  vm.createContext(sandbox);
  for (const helper of ['components/escape.js', 'components/article.js']) {
    vm.runInContext(fs.readFileSync(path.join(clientDir, helper), 'utf8'), sandbox);
  }
  for (const key of ['esc', 'safeUrl', 'COPY_ICON', 'copyButton', 'phoneLinks', 'fullArticle', 'toggleCardGroup', 'isCardGroupOpen']) {
    sandbox[key] = sandbox.window[key];
  }
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/drawings.js'), 'utf8') + '\n;globalThis.DrawingsPage = DrawingsPage;',
    sandbox
  );
  return sandbox.DrawingsPage;
}

const baseDrawing = {
  id: 1,
  name: 'Полуприцеп 9.5 м — комплект освещения 24В',
  client_id: 1,
  client_name: 'ООО «ТрансПрицеп»',
  client_phone: '+7 (495) 741-22-08',
  client_email: 'buy@transpricep.ru',
  author_name: 'Администратор',
  created_at: '2026-11-14T15:56:53.975Z',
  description: 'Базовый комплект',
  notes: null,
  clients: [{ client_id: 1, client_name: 'ООО «ТрансПрицеп»', price: { total: 15651.5 } }],
  price: {
    subtotal: 13610, levelMarkupPct: 15, levelMarkupAmount: 2041.5,
    globalMarkupPct: 0, globalMarkupRub: 0, globalMarkupPctAmount: 0,
    fixedPrice: null, total: 15651.5, fixedWithoutBom: false,
  },
  components: [
    { article: 'БК-102', component_name: 'Блок коммутации 24В', category_name: 'Блок коммутации', price: '2150.00', modification_price: null, quantity: '1.00', item_markup_pct: '0.00', item_markup_rub: '0.00' },
    { article: 'ГФ-202', component_name: 'Фонарь габаритный', category_name: 'Фонари', price: '720.00', modification_price: '600.00', modification_code: '01', quantity: '6.00', item_markup_pct: '5.00', item_markup_rub: '0.00' },
  ],
};

test('карточка чертежа: состав карточками, а не таблицей на 8 колонок', async () => {
  let modal = null;
  const page = loadDrawingsPage({
    api: { get: async () => baseDrawing },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.openDrawingModal(1);

  assert.equal(modal.className, 'modal-comp', 'тот же плотный вид, что у заказа и КП');
  assert.equal(modal.autoFocus, false);
  assert.equal(modal.title, baseDrawing.name);
  assert.ok(!/<table/.test(modal.body), 'таблицы состава нет — на телефоне она уезжала за экран');
  assert.match(modal.body, /order-items__list/);
  // две строки состава + одна строка привязанного клиента
  assert.equal((modal.body.match(/class="order-item"/g) || []).length, 3);
  assert.match(modal.body, /БК-102/);
  assert.match(modal.body, /Блок коммутации 24В/);
  assert.match(modal.body, /order-view__total/, 'итог в шапке');
});

test('карточка чертежа: база состава в карточке равна базе в расчёте сервера', async () => {
  // Сервер считает subtotal через bomSubtotalFromRows: база + наценки позиций.
  // Клиент должен считать так же, иначе на экране одна база, а в итоге другая.
  let modal = null;
  const page = loadDrawingsPage({
    api: { get: async () => baseDrawing },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.openDrawingModal(1);

  // 2150*1 + 600*6*1.05 = 2150 + 3780 = 5930
  assert.match(modal.body, /Базовые цены состава[^<]*<\/span><span>5930\.00 ₽/,
    'в базе состава учтены наценки позиций');
  assert.match(modal.body, /Наценка уровня \(15%\)/, 'ставка уровня — числом');
  assert.match(modal.body, /2041\.50 ₽/);
});

test('карточка чертежа: телефон клиента и цены по клиентам свёрнуты', async () => {
  let modal = null;
  const page = loadDrawingsPage({
    api: { get: async () => baseDrawing },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });

  await page.openDrawingModal(1);

  const tels = [...modal.body.matchAll(/href="tel:([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(tels, ['+74957412208']);
  assert.match(modal.body, /mailto:buy@transpricep\.ru/);
  assert.match(modal.body, /id="drawing-prices" hidden/, 'цены по клиентам свёрнуты');
});

test('карточка чертежа: пустой состав, фикс без BOM и архив', async () => {
  const noComponents = {
    ...baseDrawing,
    components: [],
    price: { ...baseDrawing.price, subtotal: 5000, levelMarkupPct: 0, levelMarkupAmount: 0, total: 5000, fixedWithoutBom: true, fixedPrice: 5000 },
  };
  let modal = null;
  const page = loadDrawingsPage({
    api: { get: async () => noComponents },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });
  await page.openDrawingModal(1);
  assert.match(modal.body, /order-items__empty/, 'пустой состав — понятная плашка');
  assert.match(modal.body, /без BOM/);
  assert.match(modal.body, /5000\.00 ₽/);

  // В архиве: нет кнопки калькулятора, есть возврат
  let archived = null;
  const page2 = loadDrawingsPage({
    api: { get: async () => ({ ...baseDrawing, archived_at: '2026-11-20' }) },
    globals: { Modal: { open: o => { archived = o; }, close: () => {} } },
  });
  await page2.openDrawingModal(1);
  assert.match(archived.body, /В архиве/);
  assert.match(archived.footer, /Вернуть из архива/);
  assert.ok(!/калькулятор/i.test(archived.footer), 'из архива в калькулятор не отправляем');
});

/* ---------- Карточка расчёта в карточке клиента ---------- */

function loadClientProfilePage(overrides = {}) {
  const sandbox = {
    window: {}, console,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    Table: {
      formatMoney: v => `${Number(v).toFixed(2)} ₽`,
      formatMoneyRaw: v => Number(v).toFixed(2),
      formatDate: v => String(v || '').slice(0, 10),
      statusBadge: s => `<span class="badge badge-${s}">${s}</span>`,
      renderDrawingMetadata: () => '',
      loading: () => '', emptyState: () => '', actionBtn: () => '',
      viewIcon: '', editIcon: '', deleteIcon: '',
    },
    API: { can: () => true, isAdmin: () => true, get: async () => ({ data: [] }), post: async () => ({}), ...overrides.api },
    Toast: { error: () => {}, success: () => {}, info: () => {} },
    Modal: { open: () => {}, close: () => {} },
    ConfirmDialog: { delete: async () => true },
    App: { navigateTo: () => {} },
    ...overrides.globals,
  };
  vm.createContext(sandbox);
  for (const helper of ['components/escape.js', 'components/article.js']) {
    vm.runInContext(fs.readFileSync(path.join(clientDir, helper), 'utf8'), sandbox);
  }
  for (const key of ['esc', 'safeUrl', 'COPY_ICON', 'copyButton', 'phoneLinks', 'fullArticle', 'toggleCardGroup', 'isCardGroupOpen']) {
    sandbox[key] = sandbox.window[key];
  }
  vm.runInContext(
    fs.readFileSync(path.join(clientDir, 'pages/client-profile.js'), 'utf8') + '\n;globalThis.ClientProfilePage = ClientProfilePage;',
    sandbox
  );
  return sandbox.ClientProfilePage;
}

const baseCalculation = {
  ...baseDrawing,
  components: [
    { article: 'БК-102', component_name: 'Блок коммутации 24В', category_name: 'Блок коммутации', price: '2150.00', modification_price: null, quantity: '1.00', item_markup_pct: '0.00', item_markup_rub: '0.00' },
    { article: 'КМ-503', component_name: 'Кабель монтажный', category_name: 'Кабель', price: '540.00', modification_price: null, quantity: '2.00', item_markup_pct: '0.00', item_markup_rub: '0.00' },
  ],
  // серверная цена включает наценку уровня клиента (15%)
  price: { subtotal: 3630, levelMarkupPct: 15, levelMarkupAmount: 544.5, globalMarkupPct: 0, globalMarkupRub: 0, globalMarkupPctAmount: 0, fixedPrice: null, total: 4174.5, fixedWithoutBom: false },
};

test('карточка расчёта: состав карточками, итог — серверный с наценкой уровня', async () => {
  let modal = null;
  const page = loadClientProfilePage({
    api: { get: async () => baseCalculation },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });
  page.clientId = 1;

  await page.viewCalculation(1);

  assert.equal(modal.className, 'modal-comp');
  assert.equal(modal.autoFocus, false);
  assert.ok(!/<table/.test(modal.body), 'таблица на 7 колонок убрана');
  assert.equal((modal.body.match(/class="order-item"/g) || []).length, 2);
  assert.match(modal.body, /order-view__money/);
  // 2150 + 1080 = 3230 база, +15% = 3714.50 — но итог берём у сервера (4174.50)
  assert.match(modal.body, /Наценка уровня \(15%\)/);
  assert.match(modal.body, /4174\.50 ₽/);
  assert.match(modal.footer, /В калькуляторе/);
});

test('карточка расчёта: итог не пересчитывается в браузере мимо сервера', async () => {
  // Сервер знает про наценку уровня и фикс-цены — его total и есть истина.
  let modal = null;
  const page = loadClientProfilePage({
    api: { get: async () => ({ ...baseCalculation, price: { ...baseCalculation.price, total: 9999 } }) },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });
  page.clientId = 1;

  await page.viewCalculation(1);

  assert.match(modal.body, /9999\.00 ₽/, 'в шапке — серверный итог');
  assert.match(modal.body, /order-view__money-row--sum[\s\S]*?9999\.00 ₽/, 'в разбивке — тот же итог');
});

test('карточка расчёта: пустой состав и файл чертежа', async () => {
  let modal = null;
  const page = loadClientProfilePage({
    api: { get: async () => ({ ...baseCalculation, components: [], price: { total: 0 } }) },
    globals: { Modal: { open: o => { modal = o; }, close: () => {} } },
  });
  page.clientId = 1;
  await page.viewCalculation(1);
  assert.match(modal.body, /order-items__empty/);

  // Картинка чертежа — в свёрнутом блоке, PDF — просто ссылкой
  let withImage = null;
  const page2 = loadClientProfilePage({
    api: { get: async () => ({ ...baseCalculation, file_path: '/uploads/drawings/1.png', file_type: 'png' }) },
    globals: { Modal: { open: o => { withImage = o; }, close: () => {} } },
  });
  page2.clientId = 1;
  await page2.viewCalculation(1);
  assert.match(withImage.body, /id="calc-file" hidden/, 'картинка свёрнута');

  let withPdf = null;
  const page3 = loadClientProfilePage({
    api: { get: async () => ({ ...baseCalculation, file_path: '/uploads/drawings/1.pdf', file_type: 'pdf' }) },
    globals: { Modal: { open: o => { withPdf = o; }, close: () => {} } },
  });
  page3.clientId = 1;
  await page3.viewCalculation(1);
  assert.match(withPdf.body, /class="order-view__link"[^>]*>Открыть ↗/);
});
