/* Дата для вознаграждения не меняет статус продажи или фактическую оплату. */
const COMMISSION_READY_SQL = `(o.status <> 'cancelled' AND (o.payment_date IS NOT NULL OR (o.payment_delay_days > 0 AND o.expected_payment_date IS NOT NULL) OR (o.payment_delay_days = 0 AND o.status = 'completed')))`;
const COMMISSION_DATE_SQL = `(CASE WHEN o.payment_date IS NOT NULL THEN o.payment_date WHEN o.payment_delay_days > 0 THEN o.expected_payment_date ELSE COALESCE(o.closed_at, o.order_date) END)`;
const COMMISSION_FORECAST_SQL = `(o.payment_delay_days > 0 AND o.payment_date IS NULL AND o.expected_payment_date IS NOT NULL)`;
module.exports = { COMMISSION_READY_SQL, COMMISSION_DATE_SQL, COMMISSION_FORECAST_SQL };
