/* Когда сделка закрыта и как считается продажа за месяц.

   Деньги по сделке пришли — это и есть закрытие. Закрыта, если есть дата
   оплаты ИЛИ заказ отгружен. Бухгалтер не всегда говорит, пришли деньги,
   зато отгрузку агент знает всегда. Здесь фиксируем правило, чтобы дашборд,
   отчёты и карточки считали «сколько я продал» одинаково.
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const closed = require('../src/services/order-closed');

test('закрытие: дата оплаты или статус «Отгружен», и ничего больше', () => {
  // оплата есть — закрыта, даже если заказ ещё «В работе»
  assert.equal(closed.isClosed({ status: 'in_progress', payment_date: '2026-11-20' }), true);
  // отгружен — закрыта, даже если даты оплаты бухгалтер не дал
  assert.equal(closed.isClosed({ status: 'completed', order_date: '2026-11-20' }), true);
  // ни того, ни другого — открыта
  assert.equal(closed.isClosed({ status: 'new' }), false);
  assert.equal(closed.isClosed({ status: 'paid' }), false, 'статус «Оплачен» без даты не закрывает');
  // отменённый заказ в продажи не идёт, даже со случайной датой оплаты
  assert.equal(closed.isClosed({ status: 'cancelled', payment_date: '2026-11-20' }), false);
});

test('дата закрытия: оплата важнее отгрузки, отгрузка важнее даты заказа', () => {
  assert.equal(closed.closedAt({ status: 'completed', payment_date: '2026-11-25', order_date: '2026-11-01' }), '2026-11-25');
  assert.equal(closed.closedAt({ status: 'completed', order_date: '2026-11-01', closed_at: '2026-11-10' }), '2026-11-10');
  assert.equal(closed.closedAt({ status: 'completed', order_date: '2026-11-01' }), '2026-11-01');
  assert.equal(closed.closedAt({ status: 'new' }), null);
});

test('дата закрытия ставится один раз и не двигается при правке заказа', () => {
  // первый раз отгрузили — дата появилась
  const first = closed.closedAtForSave({ status: 'completed' });
  assert.match(first, /^\d{4}-\d{2}-\d{2}$/);

  // правка через месяц: та же дата, иначе сделка «переехала» бы в другой месяц
  const again = closed.closedAtForSave({ status: 'completed', closed_at: first });
  assert.equal(again, first);

  // появилась дата оплаты — она точнее, берём её
  assert.equal(
    closed.closedAtForSave({ status: 'completed', payment_date: '2026-11-20', closed_at: first }),
    '2026-11-20'
  );

  // переоткрыли сделку — дата сбрасывается
  assert.equal(closed.closedAtForSave({ status: 'in_progress', closed_at: first }), null);
  // отмена тоже сбрасывает
  assert.equal(closed.closedAtForSave({ status: 'cancelled', closed_at: first }), null);
});

test('схема и миграция: дата закрытия хранится и заполняется для старых заказов', () => {
  assert.match(read('server/src/db/schema.sql'), /closed_at DATE/);
  const migration = read('server/src/db/migration_order_closed_at.sql');
  assert.match(migration, /ADD COLUMN IF NOT EXISTS closed_at DATE/);
  // старым заказам: сначала дата оплаты, потом дата заказа для отгруженных
  assert.match(migration, /SET closed_at = payment_date/);
  assert.match(migration, /AND status = 'completed'/);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS orders_closed_at_idx/);
});

test('дашборд: продажи считаются по закрытым сделкам и дате закрытия', () => {
  const dashboard = read('server/src/routes/dashboard.js');
  // правило берётся из общего модуля, а не пишется заново в запросе
  assert.match(dashboard, /require\('\.\.\/services\/order-closed'\)/);
  assert.match(dashboard, /CLOSED_SQL/);
  assert.match(dashboard, /CLOSED_AT_SQL/);
  // месяц — по дате закрытия, иначе деньги за октябрь уезжали бы в ноябрь
  assert.match(dashboard, /closedAmount|closed_amount/);
  // список «кто не закрыт» — по клиентам
  assert.match(dashboard, /unpaid_clients/);
});

test('маршруты заказов ставят дату закрытия при создании, правке и смене статуса', () => {
  const orders = read('server/src/routes/orders.js');
  assert.match(orders, /closedAtForSave\(/);
  assert.match(orders, /closed_at = \$/);
  // быстрая смена статуса тоже закрывает/переоткрывает сделку
  assert.match(orders, /SELECT status, payment_date, closed_at FROM orders/);
});

test('в интерфейсе нет «комиссии» и «Выполнен» — только вознаграждение и отгрузка', () => {
  const files = ['client/js/pages/dashboard.js', 'client/js/pages/orders.js',
    'client/js/pages/reports.js', 'client/js/pages/client-profile.js',
    'client/js/components/table.js'];
  for (const file of files) {
    const src = read(file);
    assert.doesNotMatch(src, /Комисси|комисси/, `${file}: осталась «комиссия»`);
  }
  assert.match(read('client/js/components/table.js'), /'completed': 'Отгружен'/);
});

test('дашборд: четыре плитки под продажи агента', () => {
  const page = read('client/js/pages/dashboard.js');
  for (const label of ['Продажи', 'Моё вознаграждение', 'В работе', 'Ждут закрытия']) {
    assert.match(page, new RegExp(label), `нет плитки «${label}»`);
  }
});

test('интерфейс говорит «агент», а не «принципал»', () => {
  // Раньше поле в заказе называлось «Принципал», а по умолчанию туда
  // подставлялся ИП Чекалин — то есть агент. Слова не совпадали с делом.
  // Теперь подпись одна. Идентификаторы (principal_id, /api/principals)
  // остались историческими: их не видит пользователь, а переименование
  // сломало бы маршруты, индексы и внешние ключи.
  const uiFiles = ['client/js/pages/orders.js', 'client/js/pages/proposals.js',
    'client/js/pages/reports.js', 'client/js/pages/settings.js',
    'client/js/pages/client-profile.js', 'client/js/pages/calculator.js',
    'client/index.html'];

  for (const file of uiFiles) {
    const src = read(file);
    assert.doesNotMatch(src, /ринципал/i, `${file}: осталось старое слово`);
  }

  // маршруты и поля БД не тронуты — иначе сломается API и миграции
  assert.match(read('server/src/routes/orders.js'), /principal_id/);
  assert.match(read('server/src/db/schema.sql'), /CREATE TABLE IF NOT EXISTS principals/);
  assert.match(read('server/src/routes/principals.js'), /router\.get\('\/'/);
});

test('демо-данные: агент по умолчанию — ИП Чекалин, и он находится', () => {
  const demo = read('server/dev/demo-seed.js');
  assert.match(demo, /ИП Чекалин А\.Э\./);
  // именно его ищет форма заказа по слову «чекалин»
  assert.match(demo, /чекалин/i);
});
