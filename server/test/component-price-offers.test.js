const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { PGlite } = require('@electric-sql/pglite');
const vm = require('vm');

test('offers persist per product and modification, protect permissions, prices and deletion', async () => {
  const pg = new PGlite();
  const db = require('../src/db');
  const oldQuery = db.query;
  await pg.exec(`CREATE TABLE components (id SERIAL PRIMARY KEY, price NUMERIC(14,2));
    CREATE TABLE component_modifications (id SERIAL PRIMARY KEY, component_id INTEGER REFERENCES components(id) ON DELETE CASCADE, price_override NUMERIC(14,2));
    INSERT INTO components VALUES (1,100), (2,200);
    INSERT INTO component_modifications VALUES (10,1,125), (20,2,225);`);
  await pg.exec(fs.readFileSync(path.join(__dirname, '../src/db/migration_z_component_price_offers.sql'), 'utf8'));
  db.query = (sql, params) => pg.query(sql, params);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const role = req.headers['x-role'];
    if (role) req.user = { role: 'manager', permissions: { components: { view: true, edit: role === 'edit' || role === 'delete', delete: role === 'delete' } } };
    next();
  });
  app.use('/api/components/:id/price-offers', require('../src/middleware/access').requirePermission('components'), require('../src/routes/component-price-offers'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const root = `http://127.0.0.1:${server.address().port}/api/components`;
  async function req(url, method = 'GET', body, role = 'edit') {
    const response = await fetch(root + url, { method, headers: { ...(role ? { 'x-role': role } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  const a = { seller: 'Продавец А', price: '1234,56', url: 'https://example.com/product', price_type: 'retail', checked_on: '2026-10-20', offered_article: 'А.1-01', notes: 'за шт, НДС уточнить' };
  try {
    assert.equal((await req('/1/price-offers', 'GET', null, null)).status, 401);
    assert.equal((await req('/1/price-offers', 'POST', a, 'view')).status, 403);
    assert.equal((await req('/1/price-offers?modification_id=20')).status, 404);
    assert.equal((await req('/1/price-offers', 'POST', { ...a, url: 'javascript:alert(1)' })).status, 400);
    assert.equal((await req('/1/price-offers', 'POST', { ...a, checked_on: '2026-02-30' })).status, 400);
    assert.equal((await req('/1/price-offers', 'POST', { ...a, price: '-10' })).status, 400);
    const one = await req('/1/price-offers', 'POST', a); assert.equal(one.status, 201);
    const two = await req('/1/price-offers?modification_id=10', 'POST', { ...a, seller: 'Продавец Б' }); assert.equal(two.status, 201);
    const list = await req('/1/price-offers'); assert.equal(list.body.data.length, 1); assert.equal(list.body.data[0].seller, 'Продавец А'); assert.equal(String(list.body.data[0].checked_on).slice(0, 10), '2026-10-20');
    const modList = await req('/1/price-offers?modification_id=10'); assert.equal(modList.body.data.length, 1); assert.equal(modList.body.data[0].seller, 'Продавец Б');
    assert.equal((await req(`/1/price-offers/${one.body.id}?modification_id=10`, 'PUT', a)).status, 404);
    assert.equal((await req(`/1/price-offers/${one.body.id}`, 'PUT', { ...a, seller: 'Продавец В', checked_on: '2026-10-21' })).body.seller, 'Продавец В');
    assert.equal((await req(`/1/price-offers/${one.body.id}`, 'DELETE', null, 'edit')).status, 403);
    await assert.rejects(pg.query('DELETE FROM components WHERE id = 1'), e => ['23503', '23001'].includes(e.code));
    await assert.rejects(pg.query('DELETE FROM component_modifications WHERE id = 10'), e => ['23503', '23001'].includes(e.code));
    assert.equal((await pg.query('SELECT price FROM components WHERE id=1')).rows[0].price, '100.00');
    assert.equal((await pg.query('SELECT price_override FROM component_modifications WHERE id=10')).rows[0].price_override, '125.00');
    assert.equal((await req(`/1/price-offers/${one.body.id}`, 'DELETE', null, 'delete')).status, 200);
    assert.equal((await req('/1/price-offers')).body.data.length, 0);
    assert.equal((await req('/1/price-offers?modification_id=10')).body.data.length, 1);
  } finally { db.query = oldQuery; await new Promise(resolve => server.close(resolve)); await pg.close(); }
});

test('comparison UI uses actual article and safe search links, never changes product prices', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../../client/js/pages/component-price-comparison.js'), 'utf8');
  let options;
  const apiCalls = [];
  const context = {
    API: { can: () => true, get: async url => { apiCalls.push(url); return url === '/components/1' ? { article: 'А.3731.027', name: 'Фонарь', modifications: [{ id: 10, code: '01.02', full_article: 'А.3731.027-01.02' }] } : { data: [] }; } },
    fullArticle: (article, code, full) => full || `${article}-${code}`,
    esc: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    Modal: { open: value => { options = value; } }, Toast: { error: message => { throw new Error(message); } },
    safeUrl: x => x,
  };
  vm.createContext(context); vm.runInContext(source + '\n;globalThis.comparison = ComponentPriceComparison;', context);
  await context.comparison.open(1, 10);
  assert.equal(context.comparison.state.article, 'А.3731.027-01.02');
  assert.deepEqual(apiCalls, ['/components/1', '/components/1/price-offers?modification_id=10']);
  assert.match(options.body, /Искать по артикулу/); assert.match(options.body, /target="_blank"/);
  assert.match(options.body, /Цены каталога не изменяются/);
  assert.doesNotMatch(source, /API\.put\(`?\/components\/\$\{s\.componentId\}`?\s*,/);
});

test('UI sends manual offer only to comparison endpoint, leaving prices unchanged', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../../client/js/pages/component-price-comparison.js'), 'utf8');
  const values = { 'price-offer-seller': 'Магазин', 'price-offer-price': '1250', 'price-offer-url': 'https://example.com/product', 'price-offer-type': 'retail', 'price-offer-date': '2026-10-21', 'price-offer-article': 'А.1-02', 'price-offer-notes': 'Цена за штуку' };
  const nodes = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }]));
  nodes['price-offer-save'] = { disabled: false }; nodes['modal-overlay'] = { style: { display: 'flex' } };
  const calls = [];
  const context = { document: { getElementById: id => nodes[id] }, API: { post: async (url, data) => { calls.push({ url, data }); return { id: 9, ...data }; } }, Toast: { success() {}, error(message) { throw new Error(message); } } };
  vm.createContext(context); vm.runInContext(source + '\n;globalThis.comparison = ComponentPriceComparison;', context);
  context.comparison.state = { componentId: 1, modificationId: 10, offers: [], editing: null, busy: false };
  context.comparison.render = () => {};
  await context.comparison.save();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/components/1/price-offers?modification_id=10');
  assert.equal(calls[0].data.price, '1250');
  assert.equal(context.comparison.state.offers[0].seller, 'Магазин');
});

test('offer migration runs after components and leaves table on rollback', () => {
  const dbDir = path.join(__dirname, '../src/db');
  const files = fs.readdirSync(dbDir).filter(name => /^migration_.*\.sql$/i.test(name)).sort((a, b) => a.localeCompare(b, 'en'));
  assert.ok(files.indexOf('migration_z_component_price_offers.sql') > files.indexOf('migration_components.sql'));
  const migration = fs.readFileSync(path.join(dbDir, 'migration_z_component_price_offers.sql'), 'utf8');
  assert.match(migration, /ON DELETE RESTRICT/);
  assert.doesNotMatch(migration, /DROP\s+TABLE/i);
});
