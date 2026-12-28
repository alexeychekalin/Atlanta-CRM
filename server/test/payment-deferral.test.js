const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { dueDate, validDelay } = require('../src/services/working-days');

test('рабочие дни РФ: исключаем день поступления, праздники и учитываем рабочую субботу', () => {
  assert.equal(dueDate('2026-12-20', 15), '2027-01-19');
  assert.equal(dueDate('2026-12-30', 1), '2027-01-11');
  assert.equal(dueDate('2027-02-19', 1), '2027-02-20');
  assert.equal(dueDate('2027-02-20', 1), '2027-02-24');
  assert.equal(dueDate('2027-04-30', 1), '2027-05-04');
  assert.throws(() => dueDate('2027-12-30', 1), /2028/);
  assert.throws(() => dueDate('2026-02-30', 1), /дату/);
  assert.equal(validDelay('0'), true);
  for (const x of [-1, 366, '1.5', null, true, '']) assert.equal(validDelay(x), false);
});

test('заказы: снимок условий, расчёт, оплата, права и вознаграждение в разных месяцах', async () => {
  const pg = new PGlite();
  const db = require('../src/db');
  const oldQuery = db.query, oldConnect = db.pool.connect;
  await pg.exec(fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8'));
  await pg.exec(`INSERT INTO principals (id,name,agent_commission_pct) VALUES (1,'Агент',10);
    INSERT INTO clients (id,name,pricing_level_id,payment_delay_days) VALUES (1,'Клиент',4,15),(2,'Другой',4,0);`);
  db.query = (sql, params) => pg.query(sql, params);
  db.pool.connect = async () => ({ query: (sql, params) => pg.query(sql, params), release() {} });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { if (req.headers['x-role']) req.user = { id: 1, role: req.headers['x-role'] === 'admin' ? 'admin' : 'viewer', permissions: { orders: { view: true }, clients: { view: true }, dashboard: { view: true } } }; next(); });
  const { requirePermission } = require('../src/middleware/access');
  app.use('/api/orders', requirePermission('orders'), require('../src/routes/orders'));
  app.use('/api/clients', requirePermission('clients'), require('../src/routes/clients'));
  app.use('/api/dashboard', requirePermission('dashboard'), require('../src/routes/dashboard'));
  app.use('/api/proposals', requirePermission('orders'), require('../src/routes/proposals'));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const root = `http://127.0.0.1:${server.address().port}/api`;
  async function request(url, method = 'GET', data, role = 'admin') {
    const res = await fetch(root + url, { method, headers: { ...(role ? { 'x-role': role } : {}), ...(data ? { 'content-type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
    return { status: res.status, body: await res.json() };
  }
  const base = { client_id: 1, principal_id: 1, order_date: '2026-12-01', invoice_number: '1809', invoice_date: '2026-11-20', status: 'completed', items: [{ product_name: 'Изделие', base_price: 1000, quantity: 1 }] };
  try {
    assert.equal((await request('/orders/payment-preview?received_date=2026-12-20&days=15', 'GET', null, null)).status, 401);
    assert.equal((await request('/orders', 'POST', base, 'viewer')).status, 403);
    assert.equal((await request('/clients/1', 'PUT', { name: 'Клиент', payment_delay_days: -1 })).status, 400);
    assert.equal((await request('/orders/payment-preview?received_date=2026-12-20&days=15')).body.expected_payment_date, '2027-01-19');
    const created = await request('/orders', 'POST', base);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.order_number, '1809 от 20.11.2026');
    assert.equal(created.body.payment_delay_days, 15);
    const id = created.body.id;
    await pg.query("UPDATE orders SET closed_at='2026-12-22' WHERE id=$1", [id]);
    let dec = await request('/dashboard?month=2026-12');
    assert.equal(dec.status, 200, JSON.stringify(dec.body));
    assert.equal(Number(dec.body.kpi.closed_commission), 0, 'без даты получения не учитываем отсроченный заказ');
    let detail = await request('/dashboard/commission?month=2026-12');
    assert.equal(detail.body.data[0].is_closed, false);
    const updatedClient = await request('/clients/1', 'PUT', { name: 'Клиент', pricing_level_id: 4, payment_delay_days: 30 });
    assert.equal(updatedClient.status, 200, JSON.stringify(updatedClient.body));
    const clientWithoutField = await request('/clients/1', 'PUT', { name: 'Клиент', pricing_level_id: 4 });
    assert.equal(clientWithoutField.body.payment_delay_days, 30, 'старые формы не сбрасывают срок');
    let updated = await request(`/orders/${id}`, 'PUT', { ...base, customer_received_date: '2026-12-20' });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.payment_delay_days, 15, 'смена условий клиента не меняет старые заказы');
    assert.equal(String(updated.body.expected_payment_date).slice(0, 10), '2027-01-19');
    let jan = await request('/dashboard?month=2027-01');
    assert.equal(jan.status, 200, JSON.stringify(jan.body));
    assert.equal(Number(jan.body.kpi.closed_commission), 100);
    assert.equal(Number(jan.body.kpi.forecast_commission), 100);
    dec = await request('/dashboard?month=2026-12');
    assert.equal(Number(dec.body.kpi.closed_commission), 0);
    detail = await request('/dashboard/commission?month=2027-01');
    assert.equal(detail.body.data[0].is_forecast, true);
    const manager = await request('/dashboard/clients?month=2027-01');
    assert.equal(manager.status, 200, JSON.stringify(manager.body));
    assert.equal(Number(manager.body.clients.find(x => x.id === 1).total_commission), 100);
    const duplicate = await request('/orders', 'POST', base); assert.equal(duplicate.status, 409, 'дубль счёта запрещён');
    updated = await request(`/orders/${id}`, 'PUT', { ...base, customer_received_date: '2026-12-20', payment_date: '2026-12-28' });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    dec = await request('/dashboard?month=2026-12'); jan = await request('/dashboard?month=2027-01');
    assert.equal(Number(dec.body.kpi.closed_commission), 100, 'фактическая оплата важнее расчётной');
    assert.equal(Number(dec.body.kpi.forecast_commission), 0);
    assert.equal(Number(jan.body.kpi.closed_commission), 0);
    updated = await request(`/orders/${id}`, 'PUT', { ...base, customer_received_date: '2026-12-20', use_client_payment_delay: true });
    assert.equal(updated.status, 200, JSON.stringify(updated.body)); assert.equal(updated.body.payment_delay_days, 30);
    assert.equal((await request(`/orders/${id}`, 'PUT', { ...base, customer_received_date: '2027-12-30' })).status, 400, 'неизвестный календарь нельзя угадывать');
    const after = await request(`/orders/${id}`); assert.equal(after.body.payment_delay_days, 30);
    assert.equal(String(after.body.customer_received_date).slice(0, 10), '2026-12-20');
    await pg.exec(`INSERT INTO proposals (id,proposal_number,client_id,principal_id) VALUES (10,'КП-10',1,1);
      INSERT INTO proposal_items (proposal_id,product_name,unit_price,quantity,line_total) VALUES (10,'Изделие',1000,1,1000);`);
    const converted = await request('/proposals/10/convert', 'POST', {});
    assert.equal(converted.status, 200, JSON.stringify(converted.body));
    const fromProposal = await request(`/orders/${converted.body.order_id}`);
    assert.equal(fromProposal.body.payment_delay_days, 30, 'КП переносит текущие условия клиента в заказ');
    const old = await request('/orders', 'POST', { ...base, client_id: 2, invoice_number: '1810', payment_date: '2026-12-10' });
    assert.equal(old.status, 201); assert.equal(old.body.payment_delay_days, 0);
    dec = await request('/dashboard?month=2026-12'); assert.equal(Number(dec.body.kpi.closed_commission), 100, 'нулевая отсрочка сохраняет прежнюю логику');
    const prepaid = await request('/orders', 'POST', { ...base, invoice_number: '1811', payment_date: '2027-01-05' });
    assert.equal(prepaid.status, 201); assert.equal(prepaid.body.customer_received_date, null);
    jan = await request('/dashboard?month=2027-01');
    assert.equal(Number(jan.body.kpi.closed_commission), 100, 'фактическая оплата учитывается даже без даты получения');
    assert.equal(Number(jan.body.kpi.forecast_commission), 0);
    assert.equal((await request(`/orders/${prepaid.body.id}`, 'PUT', { status: 'cancelled' })).status, 200);
    jan = await request('/dashboard?month=2027-01');
    assert.equal(Number(jan.body.kpi.closed_commission), 0, 'отменённые заказы не попадают в вознаграждение');
  } finally { db.query = oldQuery; db.pool.connect = oldConnect; await new Promise(resolve => server.close(resolve)); await pg.close(); }
});

test('форма заказа сохраняет условия и показывает только расчётную дату', async () => {
  const vm = require('vm');
  const source = fs.readFileSync(path.join(__dirname, '../../client/js/pages/orders.js'), 'utf8');
  const nodes = {
    'order-delay-block': { dataset: { edit: '1', originalClient: '1', originalDelay: '15' } },
    'order-client': { value: '1', selectedOptions: [{ dataset: { paymentDelay: '30' } }] },
    'order-customer-received': { value: '2026-12-20' },
    'order-expected-payment': { textContent: '' },
    'order-delay-label': { textContent: '' },
    'order-received-wrap': { hidden: false },
    'order-use-client-delay': { checked: false },
  };
  const calls = [];
  const context = { document: { getElementById: id => nodes[id] || null }, API: { get: async url => { calls.push(url); return { expected_payment_date: '2027-01-19' }; } } };
  vm.createContext(context); vm.runInContext(source + '\n;globalThis.page = OrdersPage;', context);
  await context.page._syncPaymentDelay();
  assert.match(nodes['order-delay-label'].textContent, /15 рабочих дней/);
  assert.match(nodes['order-expected-payment'].textContent, /19\.01\.2027.*расчётная/);
  assert.match(calls[0], /days=15/);
  nodes['order-use-client-delay'].checked = true;
  await context.page._syncPaymentDelay();
  assert.match(nodes['order-delay-label'].textContent, /30 рабочих дней/);
  assert.match(calls[1], /days=30/);
  nodes['order-customer-received'].value = '';
  await context.page._syncPaymentDelay();
  assert.match(nodes['order-expected-payment'].textContent, /Без даты/);
});

test('обновлённые клиентские файлы имеют согласованные версии в HTML и service worker', () => {
  const index = fs.readFileSync(path.join(__dirname, '../../client/index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, '../../client/sw.js'), 'utf8');
  for (const file of ['dashboard', 'orders', 'clients', 'client-profile']) {
    const match = index.match(new RegExp(`/js/pages/${file}\\.js\\?v=\\d+`));
    assert.ok(match, `нет версии ${file}`);
    assert.ok(sw.includes(match[0]), `service worker не содержит ${match[0]}`);
    assert.doesNotMatch(index, new RegExp(`${file}\\.js\\?v=\\d+\\?`));
  }
});
