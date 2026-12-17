/* Номер заказа = номер счёта + дата счёта («1809 от 20.11.2026»).

   ORD-0001 был служебным номером: в счёте, УПД и письме клиенту его нет,
   менеджер всё равно называет заказ по счёту. Здесь фиксируем правило
   сборки, временный номер «б/н» и запрет двух заказов на один счёт.
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const number = require('../src/services/order-number');

test('номер: счёт и дата собираются как «1809 от 20.11.2026»', () => {
  assert.equal(number.orderNumber('1809', '2026-11-20'), '1809 от 20.11.2026');
  // пробелы по краям — обычное дело при копировании из письма
  assert.equal(number.orderNumber(' 1809 ', '2026-11-20'), '1809 от 20.11.2026');
  // дата приходит из PG как ISO-строка или Date
  assert.equal(number.orderNumber('1809', '2026-11-20T00:00:00.000Z'), '1809 от 20.11.2026');
  assert.equal(number.orderNumber('1809', new Date(2026, 10, 20)), '1809 от 20.11.2026');
});

test('номер: буквенный номер счёта сохраняется как есть', () => {
  assert.equal(number.orderNumber('СЧ-001', '2026-01-05'), 'СЧ-001 от 05.01.2026');
});

test('номер: без даты счёта остаётся только номер, без «от»', () => {
  assert.equal(number.orderNumber('1809', null), '1809');
  assert.equal(number.orderNumber('1809', ''), '1809');
});

test('номер: без счёта — «б/н», чтобы заказ можно было завести заранее', () => {
  assert.equal(number.orderNumber(null, null), 'б/н');
  assert.equal(number.orderNumber('', ''), 'б/н');
  assert.equal(number.orderNumber(undefined, undefined), 'б/н');
  assert.equal(number.orderNumber(null, '2026-11-20'), 'б/н от 20.11.2026');
  assert.equal(number.isProvisional(null), true);
  assert.equal(number.isProvisional('  '), true);
  assert.equal(number.isProvisional('1809'), false);
});

test('номер: дата счёта — в русском формате и длинная для письма', () => {
  assert.equal(number.formatDate('2026-11-20'), '20.11.2026');
  assert.equal(number.formatDate('20.11.2026'), '20.11.2026');
  assert.equal(number.formatDate(''), '');
  assert.equal(number.formatDateLong('2026-11-20'), '20 ноября 2026');
  assert.equal(number.formatDateLong('2026-01-05'), '5 января 2026');
});

test('схема: дата счёта хранится отдельно и миграция это добавляет', () => {
  const schema = read('server/src/db/schema.sql');
  assert.match(schema, /invoice_date DATE/);

  const migration = read('server/src/db/migration_order_invoice_number.sql');
  assert.match(migration, /ADD COLUMN IF NOT EXISTS invoice_date DATE/);
  // уникальность счёта: один счёт не должен стать двумя заказами
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS orders_invoice_number_date_uidx/);
  // пустые номера (счёт ещё не выставлен) под правило не попадают
  assert.match(migration, /WHERE invoice_number IS NOT NULL AND invoice_number <> ''/);
});

test('маршруты: номер собирается из счёта, ORD- больше не генерируется', () => {
  const orders = read('server/src/routes/orders.js');
  // старый генератор ORD-0001 удалён
  assert.doesNotMatch(orders, /ORD-\$\{/);
  assert.match(orders, /require\('\.\.\/services\/order-number'\)/);
  // номер пересобирается в create, update и при смене счёта
  assert.ok(
    (orders.match(/makeOrderNumber\(/g) || []).length >= 3,
    'номер должен собираться в create, PUT и PATCH /invoice'
  );
  // дубль счёта — 409 с понятным текстом, а не 500 от unique violation
  assert.match(orders, /status\(409\)/);
  assert.match(orders, /уже привязан к другому заказу/);
});

test('маршруты: заказ из КП получает временный номер, а не ORD-', () => {
  const proposals = read('server/src/routes/proposals.js');
  assert.doesNotMatch(proposals, /ORD-/);
  assert.match(proposals, /orderNumberOf\(null, null\)/);
});

test('клиент: правило сборки номера совпадает с серверным', () => {
  const sandbox = {
    window: {}, console,
    document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null },
    API: {}, Table: {}, Toast: {},
  };
  vm.createContext(sandbox);
  vm.runInContext(
    read('client/js/pages/orders.js') + '\n;globalThis.OrderNumber = OrderNumber;',
    sandbox
  );
  const client = sandbox.OrderNumber;

  for (const [num, date] of [['1809', '2026-11-20'], [null, null], [null, '2026-11-20'], ['СЧ-1', '2026-01-05']]) {
    assert.equal(
      client.build(num, date),
      number.orderNumber(num, date),
      `клиент и сервер разошлись на ${num} / ${date}`
    );
  }
  assert.equal(client.formatDateLong('2026-11-20'), number.formatDateLong('2026-11-20'));
});

test('клиент: в форме есть дата счёта и предпросмотр номера', () => {
  const page = read('client/js/pages/orders.js');
  assert.match(page, /id="order-invoice-date"/);
  assert.match(page, /id="order-number-preview"/);
  assert.match(page, /OrdersPage\._updateNumberPreview\(\)/);
  // дата счёта уходит на сервер вместе с номером
  assert.match(page, /invoice_number, invoice_date, invoice_path/);
});

test('номер заказа не уникален: два заказа без счёта за один день — норма', () => {
  const schema = read('server/src/db/schema.sql');
  // UNIQUE на order_number роняла второй «б/н от <дата>» пятисоткой
  const ordersTable = schema.match(/CREATE TABLE IF NOT EXISTS orders \([\s\S]*?\n\);/)[0];
  assert.doesNotMatch(
    ordersTable,
    /order_number[^,\n]*UNIQUE/,
    'order_number снова UNIQUE — два заказа без счёта за один день снова дадут 500'
  );

  const migration = read('server/src/db/migration_order_number_provisional.sql');
  assert.match(migration, /ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_order_number_key/);
  // живая база создана старой схемой: без DROP в миграции UNIQUE останется
  assert.match(migration, /order_number = 'б\/н от '/);
});

test('seed не выдумывает ORD-: демо-заказы без счёта получают «б/н»', () => {
  const seed = read('server/src/db/seed.js');
  assert.doesNotMatch(seed, /ORD-\$\{/, 'seed.js снова генерирует ORD-');
  assert.match(seed, /orderNumber\(null, o\.date\)/);
});

test('демо-лента не ссылается на несуществующие номера ORD-', () => {
  const demo = read('server/dev/demo-seed.js');
  assert.doesNotMatch(demo, /ORD-\d/, 'в демо-ленте остались ORD-номера');
});
