/* Preview and apply an agent/client's current rate to dated invoices. */
const crypto = require('crypto');
const { agentRate, commissionFor } = require('./agent-rate');

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && Number(s.slice(0, 4)) >= 1900;
}
function validateParams({ from, to }) {
  if (!validDate(from) || (to && !validDate(to)) || (to && from > to)) {
    const error = new Error('Укажите корректный период: дата начала обязательна, дата окончания не раньше начала');
    error.status = 400; throw error;
  }
}
async function preview(runner, principalId, clientId, from, to, lock = false) {
  validateParams({ from, to });
  const agent = await runner.query('SELECT id FROM principals WHERE id = $1', [principalId]);
  const customer = await runner.query('SELECT id FROM clients WHERE id = $1', [clientId]);
  if (!agent.rows.length || !customer.rows.length) {
    const error = new Error('Агент или клиент не найден'); error.status = 404; throw error;
  }
  const rate = await agentRate(principalId, clientId, runner);
  const result = await runner.query(
    `SELECT id, order_number, TO_CHAR(invoice_date, 'YYYY-MM-DD') AS invoice_date,
            subtotal, commission_pct, commission_amount, status
       FROM orders WHERE principal_id = $1 AND client_id = $2
        AND invoice_date >= $3::date AND ($4::date IS NULL OR invoice_date <= $4::date)
        AND status <> 'cancelled' ORDER BY invoice_date, id ${lock ? 'FOR UPDATE' : ''}`,
    [principalId, clientId, from, to || null]);
  const rows = result.rows.map(row => ({ ...row, new_pct: rate.pct,
    new_amount: commissionFor(row.subtotal, rate.pct) }));
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ principalId: String(principalId), clientId: String(clientId), from, to: to || null, rate, rows })).digest('hex');
  return { rows, rate: rate.pct, fingerprint };
}
async function apply(runner, principalId, clientId, from, to, fingerprint) {
  await runner.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  try {
    const result = await preview(runner, principalId, clientId, from, to, true);
    if (typeof fingerprint !== 'string' || result.fingerprint !== fingerprint) {
      const error = new Error('Данные или ставка изменились. Выполните предварительный просмотр заново.');
      error.status = 409; throw error;
    }
    for (const row of result.rows) {
      await runner.query('UPDATE orders SET commission_pct = $1, commission_amount = $2 WHERE id = $3', [row.new_pct, row.new_amount, row.id]);
    }
    await runner.query('COMMIT');
    return { updated: result.rows.length };
  } catch (err) {
    await runner.query('ROLLBACK');
    throw err;
  }
}
module.exports = { validDate, validateParams, preview, apply };
