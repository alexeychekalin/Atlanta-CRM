const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { preview, validDate, apply } = require('../src/services/commission-recalculation');

test('корректные границы дат', () => {
  assert.equal(validDate('2026-02-28'), true);
  for (const s of ['2026-02-30', '2026-13-01', '', '26-01-01']) assert.equal(validDate(s), false);
});

test('предпросмотр: даты счёта, пара и отмены; нулевая ставка; изменения обнаруживаются', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE principals (id integer primary key, agent_commission_pct numeric);
      CREATE TABLE clients (id integer primary key);
      CREATE TABLE agent_client_rates (principal_id integer, client_id integer, commission_pct numeric);
      CREATE TABLE orders (id integer primary key, principal_id integer, client_id integer, order_number text,
        invoice_date date, subtotal numeric, commission_pct numeric, commission_amount numeric, status text);
      INSERT INTO principals VALUES (1, 10), (2, 10);
      INSERT INTO clients VALUES (1), (2);
      INSERT INTO agent_client_rates VALUES (1, 1, 0);
      INSERT INTO orders VALUES
        (1,1,1,'101','2026-01-01',100,10,10,'new'),
        (2,1,1,'102','2026-01-31',200,10,20,'completed'),
        (3,1,1,'103','2026-02-01',300,10,30,'new'),
        (4,1,1,'104','2026-01-20',400,10,40,'cancelled'),
        (5,1,1,'105',NULL,500,10,50,'new'),
        (6,1,2,'106','2026-01-10',600,10,60,'new'),
        (7,2,1,'107','2026-01-10',700,10,70,'new');
    `);
    const before = await preview(db, '1', '1', '2026-01-01', '2026-01-31');
    assert.deepEqual(before.rows.map(r => r.id), [1, 2]);
    assert.equal(before.rate, 0);
    assert.deepEqual(before.rows.map(r => r.new_amount), [0, 0]);
    assert.equal((await db.query('SELECT commission_amount FROM orders WHERE id=1')).rows[0].commission_amount, '10');
    await db.query('UPDATE orders SET subtotal=101 WHERE id=1');
    const changed = await preview(db, '1', '1', '2026-01-01', '2026-01-31');
    assert.notEqual(before.fingerprint, changed.fingerprint);
    await db.query('UPDATE agent_client_rates SET commission_pct=7');
    const rateChanged = await preview(db, '1', '1', '2026-01-01', '2026-01-31');
    assert.notEqual(changed.fingerprint, rateChanged.fingerprint);
    assert.equal(rateChanged.rows[0].new_amount, 7.07);
    await assert.rejects(() => apply(db, '1', '1', '2026-01-01', '2026-01-31', changed.fingerprint), e => e.status === 409);
    assert.equal((await db.query('SELECT commission_amount FROM orders WHERE id=1')).rows[0].commission_amount, '10');
    assert.deepEqual(await apply(db, '1', '1', '2026-01-01', '2026-01-31', rateChanged.fingerprint), { updated: 2 });
    const updated = (await db.query('SELECT id, commission_pct, commission_amount, subtotal FROM orders ORDER BY id')).rows;
    assert.equal(Number(updated[0].commission_amount), 7.07);
    assert.equal(Number(updated[1].commission_amount), 14);
    assert.equal(Number(updated[2].commission_amount), 30); // за пределами периода
    assert.equal(Number(updated[3].commission_amount), 40); // отменён
    assert.equal(Number(updated[0].subtotal), 101); // сумма счёта не меняется
    await assert.rejects(() => preview(db, '1', '1', '2026-02-01', '2026-01-01'), /период/);
  } finally { await db.close(); }
});
