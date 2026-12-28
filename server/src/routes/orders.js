const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const { calculateItems, getVatSettings, calculateVat } = require('../services/pricing');
const { normalizeUploadPath } = require('../utils/files');
const orderNumberOf = require('../services/order-number').orderNumber;
const { closedAtForSave, isoDate } = require('../services/order-closed');
const { dueDate, validDate, validDelay } = require('../services/working-days');
const { agentRate, commissionFor } = require('../services/agent-rate');

const router = express.Router();

// GET /api/orders — список заказов
router.get('/', auth, async (req, res) => {
  try {
    const { status, client_id, principal_id, date_from, date_to, search, page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    const conditions = [];
    const params = [];

    if (status) {
      params.push(status);
      conditions.push(`o.status = $${params.length}`);
    }
    if (client_id) {
      params.push(client_id);
      conditions.push(`o.client_id = $${params.length}`);
    }
    if (principal_id) {
      params.push(principal_id);
      conditions.push(`o.principal_id = $${params.length}`);
    }
    if (date_from) {
      params.push(date_from);
      conditions.push(`o.order_date >= $${params.length}`);
    }
    if (date_to) {
      params.push(date_to);
      conditions.push(`o.order_date <= $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(o.order_number ILIKE $${params.length} OR c.name ILIKE $${params.length})`);
    }

    const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const query = `
      SELECT o.*, c.name as client_name, p.name as principal_name, u.full_name as created_by_name
      FROM orders o
      LEFT JOIN clients c ON o.client_id = c.id
      LEFT JOIN principals p ON o.principal_id = p.id
      LEFT JOIN users u ON o.created_by = u.id
      ${where}
      ORDER BY o.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;
    params.push(limit, offset);

    const countQuery = `
      SELECT COUNT(*) FROM orders o
      LEFT JOIN clients c ON o.client_id = c.id
      ${where}
    `;

    const [result, countResult] = await Promise.all([
      db.query(query, params),
      db.query(countQuery, params.slice(0, -2)),
    ]);

    res.json({
      data: result.rows,
      total: parseInt(countResult.rows[0].count),
      page: parseInt(page),
      limit: parseInt(limit),
    });
  } catch (err) {
    console.error('Ошибка получения заказов:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Расчёт только для предпросмотра. Параметры заказа проверяются повторно при сохранении.
router.get('/payment-preview', auth, (req, res) => {
  try { res.json({ expected_payment_date: dueDate(req.query.received_date, req.query.days) }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

function paymentSchedule(received, delay, previous = null) {
  if (received && !validDate(received)) throw new Error('Укажите корректную дату поступления на склад заказчика');
  if (!delay && received) throw new Error('Дата поступления используется только для заказа с отсрочкой');
  if (!received) return { received: null, expected: null };
  if (previous && Number(previous.payment_delay_days) === delay && isoDate(previous.customer_received_date) === received && previous.expected_payment_date) {
    return { received, expected: isoDate(previous.expected_payment_date) };
  }
  return { received, expected: dueDate(received, delay) };
}
async function clientDelay(runner, clientId) {
  const result = await runner.query('SELECT payment_delay_days FROM clients WHERE id = $1', [clientId]);
  if (!result.rows.length) throw new Error('Клиент не найден');
  const delay = result.rows[0].payment_delay_days;
  if (!validDelay(delay)) throw new Error('Некорректная отсрочка клиента');
  return Number(delay);
}

// GET /api/orders/:id — детали заказа
router.get('/:id', auth, async (req, res) => {
  try {
    const orderResult = await db.query(
      `SELECT o.*, c.name as client_name, c.phone as client_phone, c.email as client_email,
              p.name as principal_name, p.agent_commission_pct as principal_commission_pct,
              u.full_name as created_by_name
       FROM orders o
       LEFT JOIN clients c ON o.client_id = c.id
       LEFT JOIN principals p ON o.principal_id = p.id
       LEFT JOIN users u ON o.created_by = u.id
       WHERE o.id = $1`,
      [req.params.id]
    );

    if (orderResult.rows.length === 0) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    const itemsResult = await db.query(
      `SELECT oi.*, c.article
       FROM order_items oi
       LEFT JOIN components c ON c.id = oi.product_id
       WHERE oi.order_id = $1 ORDER BY oi.id`,
      [req.params.id]
    );

    res.json({
      ...orderResult.rows[0],
      items: itemsResult.rows,
    });
  } catch (err) {
    console.error('Ошибка получения заказа:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

/* Номер заказа = «<номер счёта> от <дата счёта>».
   ORD-0001 жил только внутри CRM: в счёте, УПД и переписке с клиентом его
   не было, и менеджер всё равно называл заказ по счёту. Счёт ещё не
   выставлен — номер «б/н», потом он обновится вместе с номером счёта. */
async function makeOrderNumber(invoiceNumber, invoiceDate, runner = db) {
  return orderNumberOf(invoiceNumber, invoiceDate);
}

/* Один счёт не должен стать двумя заказами. Проверяем до вставки, чтобы
   отдать понятную ошибку, а не «duplicate key value». Уникальный индекс
   в базе остаётся страховкой от гонки. */
async function findInvoiceOwner(runner, invoiceNumber, invoiceDate, excludeId = null) {
  if (!invoiceNumber || !String(invoiceNumber).trim()) return null;
  const params = [String(invoiceNumber).trim(), invoiceDate || null];
  let query = `SELECT id, order_number FROM orders
                WHERE invoice_number = $1
                  AND COALESCE(invoice_date, order_date) = COALESCE($2::date, order_date)`;
  if (excludeId) {
    params.push(excludeId);
    query += ` AND id <> $${params.length}`;
  }
  const result = await runner.query(query + ' LIMIT 1', params);
  return result.rows[0] || null;
}

/* Спецификация к счёту: путь и человеческое имя файла.
   Путь — только из /uploads (как у счёта и УПД). Имя приходит с клиента, но
   ему нельзя верить в HTML, поэтому чистим: убираем путь, угловые скобки и
   ограничиваем длину. Пустое имя не ошибка — покажем имя файла с диска. */
function invoiceSpecName(value) {
  if (value === null || value === undefined) return null;
  const base = String(value).replace(/\\/g, '/').split('/').pop().trim();
  if (!base) return null;
  return base.replace(/[<>"']/g, '').slice(0, 255) || null;
}

/** Ошибка «такой счёт уже занят» в одном месте — для create и update. */
function invoiceConflict(owner) {
  const error = new Error(`Счёт ${owner.order_number} уже привязан к другому заказу`);
  error.status = 409;
  return error;
}

// POST /api/orders — создать заказ
router.post('/', auth, async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const { client_id, principal_id, order_date, status, items, comment,
            invoice_number, invoice_date, payment_date, tracking_number,
            upd_number, upd_date } = req.body;
    const invoice_path = req.body.invoice_path ? normalizeUploadPath(req.body.invoice_path) : null;
    if (req.body.invoice_path && !invoice_path) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Недопустимый путь к счёту' });
    }
    // УПД — отдельный файл документа; путь тоже только из /uploads
    const upd_path = req.body.upd_path ? normalizeUploadPath(req.body.upd_path) : null;
    if (req.body.upd_path && !upd_path) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Недопустимый путь к УПД' });
    }
    // Спецификация к счёту — рядом со счётом, путь тоже только из /uploads
    const invoice_spec_path = req.body.invoice_spec_path
      ? normalizeUploadPath(req.body.invoice_spec_path)
      : null;
    if (req.body.invoice_spec_path && !invoice_spec_path) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Недопустимый путь к спецификации' });
    }
    const invoice_spec_name = invoice_spec_path
      ? invoiceSpecName(req.body.invoice_spec_name)
      : null;

    if (!client_id || !principal_id || !Array.isArray(items) || items.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Клиент, агент и позиции обязательны' });
    }

    const principalResult = await client.query(
      'SELECT id FROM principals WHERE id = $1',
      [principal_id]
    );
    if (principalResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Агент не найден' });
    }
    // Ставка — по паре «агент + клиент»: у одного агента с разными
    // клиентами условия разные. Без своей ставки действует ставка агента.
    const { pct: commPct } = await agentRate(principal_id, client_id, client);

    // Все цены и наценки считает сервер; наценка уровня берётся из БД
    let calculation;
    try {
      calculation = await calculateItems(client_id, items, client);
    } catch (err) {
      await client.query('ROLLBACK');
      return res.status(err.status || 400).json({ error: err.message });
    }

    const vatSettings = await getVatSettings(client);
    const vat = calculateVat(calculation.subtotal, vatSettings);
    const commissionAmount = commissionFor(calculation.subtotal, commPct);
    const total = calculation.subtotal;

    // Номер заказа — по счёту. Дату счёта берём присланную, иначе дату заказа:
    // счёт выставляют в тот же день, что и заводят заказ.
    const orderDate = order_date || new Date();
    const invDate = invoice_date || null;
    const dateForNumber = invDate || orderDate;
    const orderNumber = await makeOrderNumber(invoice_number, dateForNumber, client);

    const owner = await findInvoiceOwner(client, invoice_number, dateForNumber);
    if (owner) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: invoiceConflict(owner).message });
    }

    let delay, schedule;
    try {
      delay = await clientDelay(client, client_id);
      schedule = paymentSchedule(req.body.customer_received_date || null, delay);
    } catch (err) { await client.query('ROLLBACK'); return res.status(400).json({ error: err.message }); }

    // Дата закрытия: есть оплата или заказ сразу отгружен — сделка закрыта
    const closedAt = closedAtForSave({ status: status || 'new', payment_date });

    const orderResult = await client.query(
      `INSERT INTO orders (order_number, client_id, principal_id, order_date, status, subtotal, commission_pct, commission_amount, total,
       level_markup_pct, vat_rate, vat_amount, comment, invoice_path, invoice_number, invoice_date, payment_date, closed_at, tracking_number,
       invoice_spec_path, invoice_spec_name,
       upd_path, upd_number, upd_date, created_by, payment_delay_days, customer_received_date, expected_payment_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28) RETURNING *`,
      [orderNumber, client_id, principal_id, orderDate, status || 'new',
       calculation.subtotal, commPct, commissionAmount, total, calculation.level.markupPct,
       vat.rate, vat.amount, comment || null, invoice_path || null, invoice_number || null,
       invDate, payment_date || null, closedAt, tracking_number || null,
       invoice_spec_path, invoice_spec_name,
       upd_path || null, upd_number || null, upd_date || null, req.user.id, delay, schedule.received, schedule.expected]
    );
    const order = orderResult.rows[0];

    for (const item of calculation.items) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total,
         base_price, markup_pct, markup_rub, level_markup_pct, no_level_markup, is_drawing, drawing_id, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [order.id, item.product_id, item.product_name, item.unit_price, item.quantity, item.line_total,
         item.base_price, item.markup_pct, item.markup_rub, item.level_markup_pct, item.no_level_markup,
         item.is_drawing, item.drawing_id, item.metadata ? JSON.stringify(item.metadata) : null]
      );
    }

    await client.query('COMMIT');

    const fullOrder = await db.query(
      `SELECT o.*, c.name as client_name, p.name as principal_name
       FROM orders o
       LEFT JOIN clients c ON o.client_id = c.id
       LEFT JOIN principals p ON o.principal_id = p.id
       WHERE o.id = $1`,
      [order.id]
    );

    res.status(201).json(fullOrder.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    // Уникальный индекс — страховка от двух одновременных заявок на один счёт
    if (err.code === '23505' && /invoice_number/.test(err.constraint || err.message || '')) {
      return res.status(409).json({ error: 'Этот счёт уже привязан к другому заказу' });
    }
    console.error('Ошибка создания заказа:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  } finally {
    client.release();
  }
});

// PUT /api/orders/:id — обновить заказ
router.put('/:id', auth, async (req, res) => {
  const pgClient = await db.pool.connect();
  try {
    await pgClient.query('BEGIN');

    const { client_id, principal_id, order_date, status, items, comment,
            invoice_number, invoice_date, payment_date, tracking_number,
            upd_number, upd_date } = req.body;
    // Путь к счёту принимаем только из /uploads; иначе сохраняем прежнее значение
    const invoice_path = req.body.invoice_path
      ? normalizeUploadPath(req.body.invoice_path)
      : undefined;
    if (req.body.invoice_path && !invoice_path) {
      await pgClient.query('ROLLBACK');
      return res.status(400).json({ error: 'Недопустимый путь к счёту' });
    }
    const upd_path = req.body.upd_path ? normalizeUploadPath(req.body.upd_path) : undefined;
    if (req.body.upd_path && !upd_path) {
      await pgClient.query('ROLLBACK');
      return res.status(400).json({ error: 'Недопустимый путь к УПД' });
    }
    // Спецификация: поле не прислали — не трогаем; прислали пустое — отвязать
    let invoice_spec_path;
    if (req.body.invoice_spec_path === undefined) {
      invoice_spec_path = undefined;
    } else if (!req.body.invoice_spec_path) {
      invoice_spec_path = null;
    } else {
      invoice_spec_path = normalizeUploadPath(req.body.invoice_spec_path);
      if (!invoice_spec_path) {
        await pgClient.query('ROLLBACK');
        return res.status(400).json({ error: 'Недопустимый путь к спецификации' });
      }
    }
    const invoice_spec_name = invoice_spec_path
      ? invoiceSpecName(req.body.invoice_spec_name)
      : (invoice_spec_path === null ? null : undefined);

    if (status && !items) {
      // Быстрая смена статуса: перевод в «Отгружен» закрывает сделку,
      // возврат в работу — переоткрывает. Дата закрытия ставится один раз.
      const cur = await pgClient.query(
        'SELECT status, payment_date, closed_at FROM orders WHERE id = $1',
        [req.params.id]
      );
      const nextClosedAt = cur.rows.length
        ? closedAtForSave({ status, payment_date: cur.rows[0].payment_date, closed_at: cur.rows[0].closed_at })
        : null;
      const result = await pgClient.query(
        `UPDATE orders SET status = $1, closed_at = $3, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [status, req.params.id, nextClosedAt]
      );
      if (result.rows.length === 0) {
        await pgClient.query('ROLLBACK');
        return res.status(404).json({ error: 'Заказ не найден' });
      }
      await pgClient.query('COMMIT');
      return res.json(result.rows[0]);
    }

    if (!client_id || !principal_id || !Array.isArray(items) || items.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(400).json({ error: 'Клиент, агент и позиции обязательны' });
    }

    const existing = await pgClient.query(
      `SELECT id, client_id, principal_id, commission_pct,
              invoice_path, invoice_spec_path, invoice_spec_name, upd_path,
              order_date, invoice_number, invoice_date, status, payment_date, closed_at, payment_delay_days, customer_received_date, expected_payment_date
         FROM orders WHERE id = $1`,
      [req.params.id]
    );
    if (existing.rows.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    const principalResult = await pgClient.query(
      'SELECT id FROM principals WHERE id = $1',
      [principal_id]
    );
    if (principalResult.rows.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(400).json({ error: 'Агент не найден' });
    }

    // Ставку правка НЕ пересчитывает по справочнику: иначе, поменяв условия
    // агенту, мы бы тихо переписали вознаграждение во всех старых заказах
    // при первом же сохранении. Берём ту, что уже стоит в заказе; заново
    // считаем только если сменили агента или клиента — тогда условия новые.
    const sameAgent = String(existing.rows[0].principal_id) === String(principal_id);
    const sameClient = String(existing.rows[0].client_id) === String(client_id);
    let delay, schedule;
    try {
      delay = (!sameClient || req.body.use_client_payment_delay === true)
        ? await clientDelay(pgClient, client_id) : Number(existing.rows[0].payment_delay_days || 0);
      const received = req.body.customer_received_date !== undefined
        ? (req.body.customer_received_date || null)
        : (sameClient ? isoDate(existing.rows[0].customer_received_date) || null : null);
      schedule = paymentSchedule(received, delay, sameClient ? existing.rows[0] : null);
    } catch (err) { await pgClient.query('ROLLBACK'); return res.status(400).json({ error: err.message }); }
    const commPct = (sameAgent && sameClient)
      ? (Number(existing.rows[0].commission_pct) || 0)
      : (await agentRate(principal_id, client_id, pgClient)).pct;

    let calculation;
    try {
      calculation = await calculateItems(client_id, items, pgClient);
    } catch (err) {
      await pgClient.query('ROLLBACK');
      return res.status(err.status || 400).json({ error: err.message });
    }

    const vatSettings = await getVatSettings(pgClient);
    const vat = calculateVat(calculation.subtotal, vatSettings);
    const commissionAmount = commissionFor(calculation.subtotal, commPct);
    const total = calculation.subtotal;
    const nextInvoicePath = invoice_path !== undefined ? invoice_path : existing.rows[0].invoice_path;
    const nextUpdPath = upd_path !== undefined ? upd_path : existing.rows[0].upd_path;
    // Имя спецификации не теряется, когда менеджер правит заказ без замены
    // файла: новое имя приходит только вместе с новым файлом.
    const nextSpecPath = invoice_spec_path !== undefined
      ? invoice_spec_path
      : existing.rows[0].invoice_spec_path;
    const nextSpecName = invoice_spec_path === undefined
      ? existing.rows[0].invoice_spec_name
      : invoice_spec_name;

    // Дата закрытия: ставится один раз. Если сделка уже была закрыта,
    // правка заказа её не двигает — иначе она «переезжала» бы в другой месяц.
    const nextClosedAt = closedAtForSave({
      status: status || existing.rows[0].status,
      payment_date,
      closed_at: existing.rows[0].closed_at,
    });

    // Номер заказа следует за счётом: поменяли счёт — поменялся и номер.
    // Дата счёта: присланная, иначе прежняя, иначе дата заказа.
    const nextOrderDate = order_date || existing.rows[0].order_date;
    const nextInvoiceNumber = invoice_number || null;
    // Счёт убрали — дата счёта больше не имеет смысла: иначе заказ
    // назывался бы «б/н от 01.12.2026», будто счёт есть.
    const nextInvoiceDate = nextInvoiceNumber
      ? (invoice_date || existing.rows[0].invoice_date || null)
      : null;
    const nextOrderNumber = await makeOrderNumber(
      nextInvoiceNumber,
      nextInvoiceDate || nextOrderDate,
      pgClient
    );

    const owner = await findInvoiceOwner(
      pgClient,
      nextInvoiceNumber,
      nextInvoiceDate || nextOrderDate,
      req.params.id
    );
    if (owner) {
      await pgClient.query('ROLLBACK');
      return res.status(409).json({ error: invoiceConflict(owner).message });
    }

    const orderResult = await pgClient.query(
      `UPDATE orders SET client_id = $1, principal_id = $2, order_date = $3, status = $4,
       subtotal = $5, commission_pct = $6, commission_amount = $7, total = $8,
       level_markup_pct = $9, vat_rate = $10, vat_amount = $11, comment = $12,
       invoice_path = $13, invoice_number = $14, invoice_date = $15, payment_date = $16, tracking_number = $17,
       invoice_spec_path = $18, invoice_spec_name = $19,
       upd_path = $20, upd_number = $21, upd_date = $22,
       order_number = $23, closed_at = $24, payment_delay_days = $26, customer_received_date = $27, expected_payment_date = $28,
       updated_at = NOW()
       WHERE id = $25 RETURNING *`,
      [client_id, principal_id, nextOrderDate, status || 'new',
       calculation.subtotal, commPct, commissionAmount, total,
       calculation.level.markupPct, vat.rate, vat.amount, comment || null,
       nextInvoicePath, nextInvoiceNumber, nextInvoiceDate, payment_date || null, tracking_number || null,
       nextSpecPath, nextSpecName,
       nextUpdPath, upd_number || null, upd_date || null,
       nextOrderNumber, nextClosedAt,
       req.params.id, delay, schedule.received, schedule.expected]
    );

    // Сохраняем metadata старых позиций (состав чертежа), если клиент её не прислал
    const oldItems = await pgClient.query(
      'SELECT product_id, product_name, drawing_id, metadata FROM order_items WHERE order_id = $1',
      [req.params.id]
    );
    const oldMetadata = new Map();
    for (const row of oldItems.rows) {
      oldMetadata.set(`${row.product_id || ''}|${row.drawing_id || ''}|${row.product_name}`, row.metadata);
    }

    await pgClient.query('DELETE FROM order_items WHERE order_id = $1', [req.params.id]);

    for (const item of calculation.items) {
      const key = `${item.product_id || ''}|${item.drawing_id || ''}|${item.product_name}`;
      const metadata = item.metadata || oldMetadata.get(key) || null;
      await pgClient.query(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total,
         base_price, markup_pct, markup_rub, level_markup_pct, no_level_markup, is_drawing, drawing_id, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [req.params.id, item.product_id, item.product_name, item.unit_price, item.quantity, item.line_total,
         item.base_price, item.markup_pct, item.markup_rub, item.level_markup_pct, item.no_level_markup,
         item.is_drawing, item.drawing_id, metadata ? JSON.stringify(metadata) : null]
      );
    }

    await pgClient.query('COMMIT');
    res.json(orderResult.rows[0]);
  } catch (err) {
    await pgClient.query('ROLLBACK');
    console.error('Ошибка обновления заказа:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  } finally {
    pgClient.release();
  }
});

// DELETE /api/orders/:id
router.delete('/:id', auth, async (req, res) => {
  let pgClient;
  try {
    pgClient = await db.pool.connect();
    await pgClient.query('BEGIN');

    // КП, из которого создан заказ, возвращается в работу: снимаем «В заказе»,
    // чтобы предложение можно было перевести в новый заказ.
    await pgClient.query(
      `UPDATE proposals
          SET status = CASE WHEN status = 'converted' THEN 'accepted' ELSE status END,
              updated_at = NOW()
        WHERE order_id = $1`,
      [req.params.id]
    );

    // proposals.order_id обнуляется каскадом (ON DELETE SET NULL)
    const result = await pgClient.query('DELETE FROM orders WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    await pgClient.query('COMMIT');
    res.json({ message: 'Заказ удалён' });
  } catch (err) {
    if (pgClient) await pgClient.query('ROLLBACK').catch(() => {});
    console.error('Ошибка удаления заказа:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  } finally {
    if (pgClient) pgClient.release();
  }
});

// PATCH /api/orders/:id/upd — прикрепить/заменить УПД.
// Один файл на заказ: при исправлениях старый документ заменяется новым.
router.patch('/:id/upd', auth, async (req, res) => {
  try {
    const body = req.body || {};
    const { upd_number, upd_date } = body;

    // upd_path: undefined — «не трогать», null/'' — отвязать, строка — новый файл
    let nextPath;
    if (body.upd_path === undefined) {
      nextPath = undefined;
    } else if (body.upd_path === null || body.upd_path === '') {
      nextPath = null;
    } else {
      nextPath = normalizeUploadPath(body.upd_path);
      if (!nextPath) return res.status(400).json({ error: 'Недопустимый путь к УПД' });
    }

    const result = await db.query(
      `UPDATE orders SET
         upd_path = CASE WHEN $1::boolean THEN $2 ELSE upd_path END,
         upd_number = COALESCE($3, upd_number),
         upd_date = COALESCE($4::date, upd_date),
         updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [nextPath !== undefined, nextPath === undefined ? null : nextPath,
       upd_number || null, upd_date || null, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Заказ не найден' });
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка обновления УПД:', err);
    return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// PATCH /api/orders/:id/invoice-spec — прикрепить/отвязать спецификацию к счёту.
// Один файл на заказ, как у счёта и УПД: при исправлениях заменяется.
router.patch('/:id/invoice-spec', auth, async (req, res) => {
  try {
    const body = req.body || {};
    // invoice_spec_path: undefined — «не трогать», null/'' — отвязать, строка — новый файл
    let nextPath;
    if (body.invoice_spec_path === undefined) {
      nextPath = undefined;
    } else if (body.invoice_spec_path === null || body.invoice_spec_path === '') {
      nextPath = null;
    } else {
      nextPath = normalizeUploadPath(body.invoice_spec_path);
      if (!nextPath) return res.status(400).json({ error: 'Недопустимый путь к спецификации' });
    }

    const result = await db.query(
      `UPDATE orders SET
         invoice_spec_path = CASE WHEN $1::boolean THEN $2 ELSE invoice_spec_path END,
         invoice_spec_name = CASE WHEN $1::boolean THEN $3 ELSE invoice_spec_name END,
         updated_at = NOW()
       WHERE id = $4 RETURNING *`,
      [nextPath !== undefined, nextPath === undefined ? null : nextPath,
       nextPath ? invoiceSpecName(body.invoice_spec_name) : null, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Заказ не найден' });
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка обновления спецификации:', err);
    return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// PATCH /api/orders/:id/invoice — обновить данные счёта/оплаты/трека
router.patch('/:id/invoice', auth, async (req, res) => {
  try {
    const { invoice_number, invoice_date, payment_date, tracking_number } = req.body;
    const invoice_path = req.body.invoice_path ? normalizeUploadPath(req.body.invoice_path) : null;
    if (req.body.invoice_path && !invoice_path) {
      return res.status(400).json({ error: 'Недопустимый путь к счёту' });
    }

    const existing = await db.query(
      `SELECT order_date, invoice_number, invoice_date, status, payment_date, closed_at
         FROM orders WHERE id = $1`,
      [req.params.id]
    );
    if (existing.rows.length === 0) return res.status(404).json({ error: 'Заказ не найден' });

    // Номер заказа = номер счёта + дата счёта, поэтому при смене счёта он
    // пересобирается. Поля, которые не прислали, остаются прежними.
    const nextNumber = invoice_number !== undefined ? invoice_number : existing.rows[0].invoice_number;
    const nextDate = invoice_date !== undefined ? invoice_date : existing.rows[0].invoice_date;
    const dateForNumber = nextDate || existing.rows[0].order_date;
    const nextOrderNumber = await makeOrderNumber(nextNumber, dateForNumber);

    const owner = await findInvoiceOwner(db, nextNumber, dateForNumber, req.params.id);
    if (owner) {
      return res.status(409).json({ error: invoiceConflict(owner).message });
    }

    // Дата оплаты — это закрытие сделки. Заполнили впервые — ставим дату
    // закрытия; стёрли и статус не «Отгружен» — сделка снова открыта.
    const nextPaymentDate = payment_date || existing.rows[0].payment_date;
    const nextClosedAt = closedAtForSave({
      status: existing.rows[0].status,
      payment_date: nextPaymentDate,
      closed_at: existing.rows[0].closed_at,
    });

    const result = await db.query(
      `UPDATE orders SET
       invoice_path = COALESCE($1, invoice_path),
       invoice_number = COALESCE($2, invoice_number),
       invoice_date = COALESCE($3, invoice_date),
       payment_date = COALESCE($4, payment_date),
       tracking_number = COALESCE($5, tracking_number),
       order_number = $6,
       closed_at = $7,
       updated_at = NOW()
       WHERE id = $8 RETURNING *`,
      [invoice_path || null, invoice_number || null, invoice_date || null,
       payment_date || null, tracking_number || null,
       nextOrderNumber, nextClosedAt, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505' && /invoice_number/.test(err.constraint || err.message || '')) {
      return res.status(409).json({ error: 'Этот счёт уже привязан к другому заказу' });
    }
    console.error('Ошибка обновления счёта:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

module.exports = router;
