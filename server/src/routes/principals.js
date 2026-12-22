const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const { hasPermission } = require('../middleware/role');

const router = express.Router();

// GET /api/principals
router.get('/', auth, async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM principals ORDER BY name ASC');
    res.json({ data: result.rows });
  } catch (err) {
    console.error('Ошибка получения агентов:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// GET /api/principals/:id
router.get('/:id', auth, async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM principals WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Агент не найден' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка получения агента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// POST /api/principals
router.post('/', auth, hasPermission('settings', 'edit'), async (req, res) => {
  try {
    const { name, agent_commission_pct, phone, email, notes } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'Название агента обязательно' });
    }

    const result = await db.query(
      `INSERT INTO principals (name, agent_commission_pct, phone, email, notes)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [name, agent_commission_pct || 10, phone || null, email || null, notes || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка создания агента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// PUT /api/principals/:id
router.put('/:id', auth, hasPermission('settings', 'edit'), async (req, res) => {
  try {
    const { name, agent_commission_pct, phone, email, notes, is_active } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'Название агента обязательно' });
    }

    const result = await db.query(
      `UPDATE principals SET name = $1, agent_commission_pct = $2, phone = $3, email = $4, notes = $5, is_active = $6
       WHERE id = $7 RETURNING *`,
      [name, agent_commission_pct || 10, phone || null, email || null, notes || null, is_active !== false, req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Агент не найден' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка обновления агента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// DELETE /api/principals/:id
router.delete('/:id', auth, hasPermission('settings', 'edit'), async (req, res) => {
  try {
    const result = await db.query('DELETE FROM principals WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Агент не найден' });
    }
    res.json({ message: 'Агент удалён' });
  } catch (err) {
    console.error('Ошибка удаления агента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// ===== Ставки по парам «агент + клиент» =====
// По умолчанию действует ставка агента (10%). Здесь — исключения: у одного
// клиента 7%, у другого 12%. Строка заводится только под исключение.

// GET /api/principals/:id/rates — ставки агента по клиентам
router.get('/:id/rates', auth, async (req, res) => {
  try {
    const agent = await db.query(
      'SELECT id, name, agent_commission_pct FROM principals WHERE id = $1',
      [req.params.id]
    );
    if (agent.rows.length === 0) {
      return res.status(404).json({ error: 'Агент не найден' });
    }

    // Все клиенты, у которых есть заказы у этого агента, плюс уже заданные
    // ставки: настраивать имеет смысл только тех, с кем реально работаем.
    const result = await db.query(
      `SELECT c.id AS client_id, c.name AS client_name,
              r.commission_pct,
              EXISTS (
                SELECT 1 FROM orders o
                 WHERE o.client_id = c.id AND o.principal_id = $1
              ) AS has_orders
         FROM clients c
         LEFT JOIN agent_client_rates r
                ON r.client_id = c.id AND r.principal_id = $1
        WHERE r.id IS NOT NULL
           OR EXISTS (SELECT 1 FROM orders o2
                       WHERE o2.client_id = c.id AND o2.principal_id = $1)
        ORDER BY c.name`,
      [req.params.id]
    );

    res.json({
      agent: agent.rows[0],
      // Ставка агента — то, что действует по умолчанию
      base_pct: Number(agent.rows[0].agent_commission_pct) || 0,
      rates: result.rows,
    });
  } catch (err) {
    console.error('Ошибка ставок агента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// GET /api/principals/:id/rates/:clientId — какая ставка действует для пары.
// Нужен форме заказа: показать в итогах именно ту цифру, по которой посчитают.
router.get('/:id/rates/:clientId', auth, async (req, res) => {
  try {
    const { agentRate } = require('../services/agent-rate');
    const clientId = Number(req.params.clientId) || null;
    const rate = await agentRate(req.params.id, clientId);
    res.json({ commission_pct: rate.pct, source: rate.source });
  } catch (err) {
    console.error('Ошибка ставки агента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// PUT /api/principals/:id/rates/:clientId — задать ставку паре.
// commission_pct: null — убрать исключение, вернуться к ставке агента.
router.put('/:id/rates/:clientId', auth, hasPermission('settings', 'edit'), async (req, res) => {
  try {
    const { commission_pct } = req.body;

    // Убрать исключение — значит вернуться к ставке агента
    if (commission_pct === null || commission_pct === '') {
      await db.query(
        'DELETE FROM agent_client_rates WHERE principal_id = $1 AND client_id = $2',
        [req.params.id, req.params.clientId]
      );
      return res.json({ commission_pct: null });
    }

    const pct = Number(commission_pct);
    if (Number.isNaN(pct) || pct < 0 || pct > 100) {
      return res.status(400).json({ error: 'Ставка должна быть от 0 до 100' });
    }

    // ON CONFLICT: одна ставка на пару, повторное сохранение её обновляет
    const result = await db.query(
      `INSERT INTO agent_client_rates (principal_id, client_id, commission_pct)
       VALUES ($1, $2, $3)
       ON CONFLICT (principal_id, client_id)
       DO UPDATE SET commission_pct = EXCLUDED.commission_pct, updated_at = NOW()
       RETURNING commission_pct`,
      [req.params.id, req.params.clientId, pct]
    );

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка сохранения ставки:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Предварительный просмотр: никаких изменений данных.
router.get('/:id/rates/:clientId/recalculate', auth, hasPermission('settings', 'edit'), hasPermission('orders', 'edit'), async (req, res) => {
  try {
    const { preview } = require('../services/commission-recalculation');
    res.json(await preview(db, req.params.id, req.params.clientId, req.query.from, req.query.to));
  } catch (err) {
    if (!err.status) console.error('Ошибка предпросмотра пересчёта:', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Не удалось подготовить пересчёт' });
  }
});

// Транзакция заново проверяет все строки и ставку перед применением.
router.post('/:id/rates/:clientId/recalculate', auth, hasPermission('settings', 'edit'), hasPermission('orders', 'edit'), async (req, res) => {
  let client;
  try {
    const { apply } = require('../services/commission-recalculation');
    client = await db.pool.connect();
    const result = await apply(client, req.params.id, req.params.clientId, req.body.from, req.body.to, req.body.fingerprint);
    res.json(result);
  } catch (err) {
    if (!err.status && err.code !== '40001') console.error('Ошибка пересчёта:', err);
    res.status(err.status || (err.code === '40001' ? 409 : 500)).json({ error: err.status ? err.message : err.code === '40001' ? 'Данные изменились. Повторите просмотр.' : 'Не удалось выполнить пересчёт' });
  } finally { if (client) client.release(); }
});

module.exports = router;
