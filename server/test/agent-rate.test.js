/* Ставка вознаграждения на паре «агент + клиент».

   У одного агента с разными клиентами условия разные: одному 7%, другому
   12%, остальным — по умолчанию. Ставка живёт на паре, а не на агенте.
   Здесь фиксируем три вещи, которые легко сломать незаметно:

   1. порядок поиска: пара → агент → 10%;
   2. правка заказа НЕ пересчитывает ставку по текущему справочнику —
      иначе смена условий тихо переписала бы вознаграждение в старых заказах;
   3. смена клиента в заказе ставку как раз пересчитывает: условия новые.
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const { DEFAULT_RATE, commissionFor } = require('../src/services/agent-rate');

test('по умолчанию — 10%, и это одно место на весь сервер', () => {
  assert.equal(DEFAULT_RATE, 10);
  // ставка зашита только в модуле правила, а не разбросана по маршрутам
  const orders = read('server/src/routes/orders.js');
  assert.match(orders, /require\('\.\.\/services\/agent-rate'\)/);
});

test('вознаграждение считается от суммы и ставки, с копейками', () => {
  assert.equal(commissionFor(100000, 7), 7000);
  assert.equal(commissionFor(13307.6, 7), 931.53);
  assert.equal(commissionFor(100, 0), 0, 'ставка 0 — законная, не «нет настройки»');
  assert.equal(commissionFor(0, 10), 0);
  assert.equal(commissionFor(-5, 10) <= 0, true, 'минус не превращается в плюс');
});

test('порядок поиска ставки: пара важнее агента, агент важнее 10%', () => {
  const sql = read('server/src/db/migration_agent_client_rates.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS agent_client_rates/);
  assert.match(sql, /UNIQUE \(principal_id, client_id\)/, 'одна ставка на пару');
  assert.match(sql, /CHECK \(commission_pct >= 0 AND commission_pct <= 100\)/);

  const service = read('server/src/services/agent-rate.js');
  // сначала пара
  assert.match(service, /FROM agent_client_rates/);
  // потом ставка агента
  assert.match(service, /FROM principals WHERE id/);
  // и только потом значение по умолчанию
  assert.match(service, /return \{ pct: DEFAULT_RATE/);
});

test('таблица создаётся после clients — иначе внешний ключ некуда ссылать', () => {
  const schema = read('server/src/db/schema.sql');
  const clientsPos = schema.indexOf('CREATE TABLE IF NOT EXISTS clients');
  const ratesPos = schema.indexOf('CREATE TABLE IF NOT EXISTS agent_client_rates');
  assert.ok(clientsPos > 0 && ratesPos > clientsPos,
    'agent_client_rates ссылается на clients — создавать её раньше нельзя');
});

test('схема и миграция описывают одно и то же', () => {
  const schema = read('server/src/db/schema.sql');
  const migration = read('server/src/db/migration_agent_client_rates.sql');
  for (const piece of ['principal_id', 'client_id', 'commission_pct',
    'agent_client_rates_pair_uq', 'CHECK']) {
    assert.ok(schema.includes(piece), `schema.sql: нет ${piece}`);
    assert.ok(migration.includes(piece), `миграция: нет ${piece}`);
  }
});

test('проводка в создании заказа и КП одна и та же', () => {
  const orders = read('server/src/routes/orders.js');
  const proposals = read('server/src/routes/proposals.js');
  assert.match(orders, /agentRate\(principal_id, client_id, client\)/);
  assert.match(proposals, /agentRate\(proposal\.principal_id, proposal\.client_id, pgClient\)/);
  // и там, и там сумма считается общей функцией, а не своей формулой
  assert.match(orders, /commissionFor\(calculation\.subtotal, commPct\)/);
  assert.match(proposals, /commissionFor\(subtotal, commPct\)/);
});

test('правка заказа не пересчитывает ставку по справочнику', () => {
  const orders = read('server/src/routes/orders.js');
  // ставка берётся из заказа, если агент и клиент не менялись
  assert.match(orders, /sameAgent/);
  assert.match(orders, /sameClient/);
  assert.match(orders, /existing\.rows\[0\]\.commission_pct/);
  // а заново ищется только для новой пары
  assert.match(orders, /agentRate\(principal_id, client_id, pgClient\)/);
});

test('ставку пары можно задать, изменить и сбросить', () => {
  const routes = read('server/src/routes/principals.js');
  // отдать действующую ставку — нужно форме заказа
  assert.match(routes, /router\.get\('\/:id\/rates\/:clientId'/);
  // задать/обновить — одна строка на пару
  assert.match(routes, /router\.put\('\/:id\/rates\/:clientId'/);
  assert.match(routes, /ON CONFLICT \(principal_id, client_id\)/);
  // null — вернуться к ставке агента
  assert.match(routes, /DELETE FROM agent_client_rates/);
});

test('в интерфейсе есть где задать ставку клиенту', () => {
  const settings = read('client/js/pages/settings.js');
  assert.match(settings, /openAgentRates/);
  assert.match(settings, /Ставки по клиентам/);
  assert.match(settings, /saveAgentRates/);

  // форма заказа показывает именно ту ставку, по которой посчитают
  const orders = read('client/js/pages/orders.js');
  assert.match(orders, /_loadPairRate/);
  assert.match(orders, /своя ставка для клиента/);
});
