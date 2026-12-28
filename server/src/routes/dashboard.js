const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const { parseMonth } = require('../services/month-param');
const { CLOSED_SQL, CLOSED_AT_SQL } = require('../services/order-closed');
const { COMMISSION_READY_SQL, COMMISSION_DATE_SQL, COMMISSION_FORECAST_SQL } = require('../services/commission-period');
const { getVatSettings } = require('../services/pricing');

const router = express.Router();

// Детализация двух плиток по тем же границам, что и KPI.
router.get('/commission', auth, async (req, res) => {
  try {
    const month = parseMonth(req.query.month);
    if (req.query.month && !month) return res.status(400).json({ error: 'Некорректный месяц' });
    const closedPeriod = month ? `AND ${COMMISSION_DATE_SQL} >= $1::date AND ${COMMISSION_DATE_SQL} < ($1::date + INTERVAL '1 month')` : '';
    const openPeriod = month ? "AND o.order_date >= $1::date AND o.order_date < ($1::date + INTERVAL '1 month')" : '';
    const result = await db.query(`SELECT o.id, o.order_number, o.order_date, o.commission_pct,
      o.commission_amount, o.total, (${COMMISSION_READY_SQL}) AS is_closed, (${COMMISSION_FORECAST_SQL}) AS is_forecast, (o.payment_delay_days > 0 AND o.payment_date IS NULL AND o.expected_payment_date IS NULL) AS is_waiting_receipt, ${COMMISSION_DATE_SQL} AS commission_date, c.name AS client_name
      FROM orders o LEFT JOIN clients c ON c.id = o.client_id
      WHERE ((${COMMISSION_READY_SQL} ${closedPeriod}) OR (NOT ${COMMISSION_READY_SQL} AND o.status <> 'cancelled' ${openPeriod}))
      ORDER BY is_closed DESC, o.order_date DESC, o.id DESC`, month ? [`${month}-01`] : []);
    res.json({ data: result.rows });
  } catch (err) {
    console.error('Ошибка детализации вознаграждения:', err);
    res.status(500).json({ error: 'Не удалось получить детализацию' });
  }
});

// GET /api/dashboard?month=2026-11 — месяц для KPI и последних заказов.
// Без параметра считается «за всё время», как было раньше.
router.get('/', auth, async (req, res) => {
  try {
    // Месяц 'YYYY-MM' → границы включительно: с 1-го по последний день.
    // Считаем в SQL, а не в JS: сервер и база в одной зоне.
    const month = parseMonth(req.query.month);
    const periodParams = month ? [`${month}-01`] : [];

    // Ставка НДС нужна внутри SUM: у старых заказов vat_amount пуст, и без
    // неё «с НДС» совпадало бы с суммой без НДС. Подставляем числом, а не
    // параметром: $1 уже занят месяцем, а toFixed гарантирует, что в SQL
    // попадёт число, а не строка из настроек.
    const vat = await getVatSettings();
    const rate = Number(vat.rate) > 0 ? Number(vat.rate).toFixed(2) : '0';

    // Период по ДАТЕ ЗАКРЫТИЯ, а не по дате заказа: продажи считаются
    // тогда, когда деньги пришли. Иначе деньги за октябрь попадали
    // бы в октябрь, хотя пришли в ноябре.
    const closedPeriod = month
      ? `AND ${CLOSED_AT_SQL} >= $1::date AND ${CLOSED_AT_SQL} < ($1::date + INTERVAL '1 month')`
      : '';
    const commissionPeriod = month
      ? `AND ${COMMISSION_DATE_SQL} >= $1::date AND ${COMMISSION_DATE_SQL} < ($1::date + INTERVAL '1 month')`
      : '';
    // Заказы, которые ещё не закрыты: считаем по дате заказа — другого
    // ориентира у них нет.
    const orderPeriod = month
      ? "AND o.order_date >= $1::date AND o.order_date < ($1::date + INTERVAL '1 month')"
      : '';

    // Заказы, которые числятся за этим месяцем по дате, но закрылись в
    // другом: деньги ушли в свой месяц, и в плитках они не видны — хотя в
    // списке заказов лежат. Без пояснения это выглядит как «заказ есть,
    // а денег нигде нет». При «за всё время» такого разрыва не бывает.
    const deferredCondition = month
      ? `${CLOSED_SQL} ${orderPeriod}
         AND NOT (${CLOSED_AT_SQL} >= $1::date
                  AND ${CLOSED_AT_SQL} < ($1::date + INTERVAL '1 month'))`
      : 'FALSE';

    // KPI: продажи (закрытые сделки) и работа в процессе.
    const kpiQuery = `
      SELECT
        COUNT(*) FILTER (WHERE o.status <> 'cancelled') AS total_orders,
        COUNT(*) FILTER (WHERE ${CLOSED_SQL} ${closedPeriod}) AS closed_orders,
        COALESCE(SUM(o.total) FILTER (WHERE ${CLOSED_SQL} ${closedPeriod}), 0) AS closed_amount,
        COALESCE(SUM(o.commission_amount) FILTER (WHERE ${COMMISSION_READY_SQL} ${commissionPeriod}), 0) AS closed_commission,
        COUNT(*) FILTER (WHERE ${COMMISSION_READY_SQL} ${commissionPeriod}) AS commission_orders,
        COALESCE(SUM(o.commission_amount) FILTER (WHERE ${COMMISSION_READY_SQL} AND ${COMMISSION_FORECAST_SQL} ${commissionPeriod}), 0) AS forecast_commission,
        COUNT(*) FILTER (WHERE ${COMMISSION_READY_SQL} AND ${COMMISSION_FORECAST_SQL} ${commissionPeriod}) AS forecast_commission_orders,
        COALESCE(SUM(o.vat_amount) FILTER (WHERE ${CLOSED_SQL} ${closedPeriod}), 0) AS closed_vat,
        -- Суммы «с НДС»: у старых заказов vat_amount пуст, поэтому берём
        -- сумму с начисленным НДС, а пустой vat_amount добиваем ставкой из
        -- настроек. Иначе плитка показывала бы «с НДС» равным сумме без НДС.
        COALESCE(SUM(o.total + COALESCE(o.vat_amount, o.total * ${rate} / 100))
          FILTER (WHERE ${CLOSED_SQL} ${closedPeriod}), 0) AS closed_gross,
        COALESCE(SUM(o.total) FILTER (WHERE ${CLOSED_SQL} ${closedPeriod}), 0)
          AS total_amount,
        COALESCE(SUM(o.subtotal) FILTER (WHERE o.status <> 'cancelled' ${orderPeriod}), 0) AS total_subtotal,
        COALESCE(SUM(o.commission_amount) FILTER (WHERE o.status <> 'cancelled' ${orderPeriod}), 0) AS total_commission,
        COALESCE(SUM(o.vat_amount) FILTER (WHERE o.status <> 'cancelled' ${orderPeriod}), 0) AS total_vat,
        COUNT(*) FILTER (WHERE NOT ${CLOSED_SQL} AND o.status <> 'cancelled' ${orderPeriod}) AS open_orders,
        COALESCE(SUM(o.total) FILTER (WHERE NOT ${CLOSED_SQL} AND o.status <> 'cancelled' ${orderPeriod}), 0) AS open_amount,
        COALESCE(SUM(o.total + COALESCE(o.vat_amount, o.total * ${rate} / 100))
          FILTER (WHERE NOT ${CLOSED_SQL} AND o.status <> 'cancelled' ${orderPeriod}), 0) AS open_gross,
        COALESCE(SUM(o.commission_amount) FILTER (WHERE NOT ${COMMISSION_READY_SQL} AND o.status <> 'cancelled' ${orderPeriod}), 0) AS open_commission,
        COUNT(*) FILTER (WHERE ${deferredCondition}) AS deferred_orders,
        COALESCE(SUM(o.total) FILTER (WHERE ${deferredCondition}), 0) AS deferred_amount,
        -- Если все такие сделки закрылись в одном месяце, его и назовём;
        -- иначе честнее сказать «в других месяцах».
        COUNT(DISTINCT TO_CHAR(${CLOSED_AT_SQL}, 'YYYY-MM')) FILTER (WHERE ${deferredCondition}) AS deferred_months,
        TO_CHAR(MIN(${CLOSED_AT_SQL}) FILTER (WHERE ${deferredCondition}), 'YYYY-MM') AS deferred_month,
        COUNT(CASE WHEN o.status = 'new' THEN 1 END) as new_orders,
        COUNT(CASE WHEN o.status = 'in_progress' THEN 1 END) as in_progress_orders,
        COUNT(CASE WHEN o.status = 'paid' THEN 1 END) as paid_orders,
        COUNT(CASE WHEN o.status = 'completed' THEN 1 END) as completed_orders,
        COUNT(CASE WHEN o.status = 'cancelled' THEN 1 END) as cancelled_orders
      FROM orders o
      WHERE 1 = 1
    `;

    // Количество клиентов
    const clientsQuery = 'SELECT COUNT(*) as total_clients FROM clients';

    // Продажи по месяцам — по дате закрытия. Только закрытые сделки:
    // «в работе» в историю не попадает, иначе столбик месяца менялся бы
    // задним числом, когда заказ закроют.
    const monthlyQuery = `
      SELECT
        TO_CHAR(${CLOSED_AT_SQL}, 'YYYY-MM') as month,
        TO_CHAR(${CLOSED_AT_SQL}, 'Mon YYYY') as month_label,
        COUNT(*) as count,
        COALESCE(SUM(o.total), 0) as amount
      FROM orders o
      WHERE ${CLOSED_SQL}
        AND ${CLOSED_AT_SQL} >= NOW() - INTERVAL '12 months'
      GROUP BY TO_CHAR(${CLOSED_AT_SQL}, 'YYYY-MM'), TO_CHAR(${CLOSED_AT_SQL}, 'Mon YYYY')
      ORDER BY month
    `;

    // Последние 5 заказов
    const recentQuery = `
      SELECT o.id, o.order_number, o.order_date, o.status, o.total, o.vat_amount,
             (o.total + COALESCE(o.vat_amount, o.total * ${rate} / 100)) AS gross,
             o.payment_date, o.closed_at,
             (${CLOSED_SQL}) AS is_closed,
             c.name as client_name
      FROM orders o
      LEFT JOIN clients c ON o.client_id = c.id
      WHERE 1 = 1 ${month ? "AND o.order_date >= $1::date AND o.order_date < ($1::date + INTERVAL '1 month')" : ''}
      -- «Последние» — по дате заказа, а не по моменту создания записи:
      -- заказ, заведённый вчера задним числом, не должен прыгать наверх.
      ORDER BY o.order_date DESC, o.id DESC
      LIMIT 5
    `;

    // Кто не закрыт: по клиентам, а не по заказам. Ради этого списка
    // дашборд и открывают — кому звонить и сколько ждать.
    const unpaidQuery = `
      SELECT c.id AS client_id, c.name AS client_name,
             COUNT(*) AS orders_count,
             COALESCE(SUM(o.total), 0) AS amount,
             COALESCE(SUM(o.total + COALESCE(o.vat_amount, o.total * ${rate} / 100)), 0) AS gross,
             COALESCE(SUM(o.commission_amount), 0) AS commission,
             MIN(o.order_date) AS oldest_order_date,
             MAX(o.order_date) AS last_order_date
      FROM orders o
      LEFT JOIN clients c ON o.client_id = c.id
      WHERE NOT ${CLOSED_SQL} AND o.status <> 'cancelled'
      ${month ? "AND o.order_date >= $1::date AND o.order_date < ($1::date + INTERVAL '1 month')" : ''}
      GROUP BY c.id, c.name
      ORDER BY amount DESC
    `;

    // Все заказы периода: кнопка «Показать все» под последними заказами.
    // Отдельный endpoint, а не /api/orders?limit=1000 — там своя пагинация
    // и фильтры, а здесь нужен ровно текущий период дашборда.
    const allOrdersQuery = `
      SELECT o.id, o.order_number, o.order_date, o.status, o.total, o.vat_amount,
             (o.total + COALESCE(o.vat_amount, o.total * ${rate} / 100)) AS gross,
             o.payment_date, o.closed_at,
             (${CLOSED_SQL}) AS is_closed,
             c.name as client_name
      FROM orders o
      LEFT JOIN clients c ON o.client_id = c.id
      WHERE 1 = 1 ${month ? "AND o.order_date >= $1::date AND o.order_date < ($1::date + INTERVAL '1 month')" : ''}
      ORDER BY o.order_date DESC, o.id DESC
    `;

    const [kpiResult, clientsResult, monthlyResult, recentResult, unpaidResult, allOrdersResult] = await Promise.all([
      db.query(kpiQuery, periodParams),
      db.query(clientsQuery),
      db.query(monthlyQuery),
      db.query(recentQuery, periodParams),
      db.query(unpaidQuery, periodParams),
      db.query(allOrdersQuery, periodParams),
    ]);

    res.json({
      kpi: {
        ...kpiResult.rows[0],
        total_clients: clientsResult.rows[0].total_clients,
      },
      monthly: monthlyResult.rows,
      recent_orders: recentResult.rows,
      all_orders: allOrdersResult.rows,
      unpaid_clients: unpaidResult.rows,
      month,
    });
  } catch (err) {
    console.error('Ошибка получения дашборда:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// GET /api/dashboard/clients — список клиентов для вкладки «Руководитель»
router.get('/clients', auth, async (req, res) => {
  try {
    const month = parseMonth(req.query.month);
    const monthFilter = month
      ? "AND o.order_date >= $1::date AND o.order_date < ($1::date + INTERVAL '1 month')"
      : '';
    const params = month ? [`${month}-01`] : [];
    const managerDue = COMMISSION_DATE_SQL.replace(/\bo\./g, 'co.');
    const managerReady = COMMISSION_READY_SQL.replace(/\bo\./g, 'co.');
    const managerCommissionPeriod = month
      ? `AND ((co.payment_delay_days = 0 AND co.order_date >= $1::date AND co.order_date < ($1::date + INTERVAL '1 month')) OR (co.payment_delay_days > 0 AND ${managerDue} >= $1::date AND ${managerDue} < ($1::date + INTERVAL '1 month')))` : '';

    const result = await db.query(`
      SELECT c.id, c.name, c.phone, c.email, c.avatar_path, c.status_id, c.created_at,
        cws.name AS status_name, cws.color AS status_color,
        COUNT(o.id) AS total_orders,
        COALESCE(SUM(o.total) FILTER (WHERE o.status <> 'cancelled'), 0) AS total_amount,
        COALESCE((SELECT SUM(co.commission_amount) FROM orders co WHERE co.client_id = c.id AND co.status <> 'cancelled'
          AND (co.payment_delay_days = 0 OR ${managerReady}) ${managerCommissionPeriod}), 0) AS total_commission,
        COALESCE(SUM(o.total) FILTER (WHERE ${CLOSED_SQL}), 0) AS closed_amount,
        COALESCE(SUM(o.commission_amount) FILTER (WHERE ${CLOSED_SQL}), 0) AS closed_commission,
        COUNT(*) FILTER (WHERE ${CLOSED_SQL}) AS closed_orders,
        COUNT(CASE WHEN o.status = 'new' THEN 1 END) AS new_orders,
        COUNT(CASE WHEN o.status = 'in_progress' THEN 1 END) AS in_progress_orders,
        COUNT(CASE WHEN o.status = 'completed' THEN 1 END) AS completed_orders,
        MAX(o.order_date) AS last_order_date
      FROM clients c
      LEFT JOIN client_work_statuses cws ON c.status_id = cws.id
      LEFT JOIN orders o ON c.id = o.client_id ${monthFilter}
      GROUP BY c.id, c.name, c.phone, c.email, c.avatar_path, c.status_id, c.created_at,
               cws.name, cws.color
      ORDER BY total_amount DESC
    `, params);

    // Статистика по статусам клиентов
    const statusStats = await db.query(`
      SELECT cws.name, cws.color, COUNT(c.id) AS count
      FROM client_work_statuses cws
      LEFT JOIN clients c ON c.status_id = cws.id
      GROUP BY cws.id, cws.name, cws.color
      ORDER BY cws.sort_order
    `);

    res.json({
      clients: result.rows,
      status_stats: statusStats.rows,
      total_clients: result.rows.length,
      month,
    });
  } catch (err) {
    console.error('Ошибка дашборда клиентов:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

module.exports = router;
