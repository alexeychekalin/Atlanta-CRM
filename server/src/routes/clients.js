const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const multer = require('multer');
const path = require('path');
const { validDelay } = require('../services/working-days');
const { hasPermission } = require('../middleware/role');
const { extractCard } = require('../services/client-card-extract');
const { buildRequisitesDocx, requisitesFileName } = require('../services/requisites-docx');
const { contractPreamble } = require('../services/requisites');

const router = express.Router();

// GET /api/clients
router.get('/', auth, async (req, res) => {
  try {
    const { search, page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    let query = `
      SELECT c.*, 
        cws.name AS status_name, cws.color AS status_color,
        cpl.name AS pricing_level_name, cpl.code AS pricing_level_code, cpl.markup_pct AS pricing_markup_pct
      FROM clients c
      LEFT JOIN client_work_statuses cws ON c.status_id = cws.id
      LEFT JOIN client_pricing_levels cpl ON c.pricing_level_id = cpl.id
    `;
    let countQuery = 'SELECT COUNT(*) FROM clients c';
    const params = [];
    const countParams = [];

    if (search) {
      // Ищем и по короткому, и по полному наименованию: в счёте или письме
      // клиент может называться «ООО «РУАТ»», а в разговоре — «РуАуто Трейлер».
      const where = ' WHERE c.name ILIKE $1 OR c.full_name ILIKE $1 OR c.phone ILIKE $1 OR c.email ILIKE $1';
      query += where;
      countQuery += where;
      params.push(`%${search}%`);
      countParams.push(`%${search}%`);
    }

    query += ` ORDER BY c.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const [result, countResult] = await Promise.all([
      db.query(query, params),
      db.query(countQuery, countParams),
    ]);

    res.json({
      data: result.rows,
      total: parseInt(countResult.rows[0].count),
      page: parseInt(page),
      limit: parseInt(limit),
    });
  } catch (err) {
    console.error('Ошибка получения клиентов:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// Проверка ИНН при создании: только карточки с точно совпадающим ИНН.
router.get('/check-inn', auth, hasPermission('clients', 'edit'), async (req, res) => {
  const inn = String(req.query.inn || '').replace(/\s/g, '');
  if (!/^(?:\d{10}|\d{12})$/.test(inn)) return res.status(400).json({ error: 'ИНН должен содержать 10 или 12 цифр' });
  try {
    const result = await db.query("SELECT id, name FROM clients WHERE regexp_replace(COALESCE(inn, ''), '[^0-9]', '', 'g') = $1 ORDER BY id LIMIT 20", [inn]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ matches: result.rows });
  } catch (err) { console.error('Ошибка проверки ИНН:', err.message); res.status(500).json({ error: 'Не удалось проверить ИНН' }); }
});

// Файл обрабатывается только в памяти и не сохраняется в карточке клиента.
const cardUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 0 } }).single('file');
router.post('/import-card', auth, hasPermission('clients', 'edit'), (req, res, next) => {
  cardUpload(req, res, err => {
    if (err) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Файл больше 8 МБ' : 'Не удалось принять файл' });
    return next();
  });
}, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.file) return res.status(400).json({ error: 'Выберите файл PDF или DOCX' });
  const ext = path.extname(req.file.originalname).toLowerCase();
  if (!['.pdf', '.docx'].includes(ext)) return res.status(400).json({ error: 'Поддерживаются только текстовые PDF и DOCX; DOC и сканы пока не поддерживаются' });
  try {
    const result = await extractCard(ext.slice(1), req.file.buffer);
    if (result.error) return res.status(422).json({ error: result.error });
    if (!Object.keys(result.fields || {}).length) return res.status(422).json({ error: 'Текст прочитан, но реквизиты не найдены. Заполните карточку вручную.' });
    res.json(result);
  } catch (err) {
    res.status(err.status || 422).json({ error: err.status ? err.message : 'Не удалось обработать документ. Попробуйте другой файл.' });
  }
});

// GET /api/clients/:id
router.get('/:id', auth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT c.*, 
        cws.name AS status_name, cws.color AS status_color,
        cpl.name AS pricing_level_name, cpl.code AS pricing_level_code, cpl.markup_pct AS pricing_markup_pct
       FROM clients c
       LEFT JOIN client_work_statuses cws ON c.status_id = cws.id
       LEFT JOIN client_pricing_levels cpl ON c.pricing_level_id = cpl.id
       WHERE c.id = $1`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Клиент не найден' });
    }
    // Готовая преамбула договора: юристы сверяют формулировку с письмом
    // контрагента, поэтому она собирается на сервере, а не в интерфейсе
    res.json({ ...result.rows[0], contract_preamble: contractPreamble(result.rows[0]) });
  } catch (err) {
    console.error('Ошибка получения клиента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// GET /api/clients/:id/requisites.docx — карточка предприятия для бухгалтерии
// и отправки контрагенту. Данные — из карточки клиента, без ручного набора.
router.get('/:id/requisites.docx', auth, async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Клиент не найден' });
    }

    const client = result.rows[0];
    let buffer;
    try {
      buffer = await buildRequisitesDocx(client);
    } catch (err) {
      // нечего выгружать — это не сбой сервера, а незаполненная карточка
      return res.status(400).json({ error: err.message });
    }

    const filename = requisitesFileName(client);
    res.setHeader('Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition',
      `attachment; filename="requisites.docx"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    console.error('Ошибка выгрузки реквизитов:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// POST /api/clients
router.post('/', auth, async (req, res) => {
  try {
    const { name, phone, email, address, notes, avatar_path, status_id, pricing_level_id,
            delivery_address, delivery_contact_name, delivery_contact_phone,
            inn, kpp, legal_address, bank_details, ogrnip, telegram, max_messenger, site,
            client_type, ogrn, postal_address, bank_account, bank_name, bik, corr_account, director,
            full_name, name_en, full_name_en, okpo, okved,
            director_position, director_basis } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'Название клиента обязательно' });
    }
    if (req.body.payment_delay_days !== undefined && !validDelay(req.body.payment_delay_days)) return res.status(400).json({ error: 'Отсрочка должна быть целым числом от 0 до 365 рабочих дней' });

    const result = await db.query(
      `INSERT INTO clients (name, phone, email, address, notes, avatar_path, status_id, pricing_level_id,
       delivery_address, delivery_contact_name, delivery_contact_phone,
       inn, kpp, legal_address, bank_details, ogrnip, telegram, max_messenger, site,
       client_type, ogrn, postal_address, bank_account, bank_name, bik, corr_account, director,
       full_name, name_en, full_name_en, okpo, okved, director_position, director_basis, payment_delay_days)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,
               $28,$29,$30,$31,$32,$33,$34,$35) RETURNING *`,
      [name, phone || null, email || null, address || null, notes || null,
       avatar_path || null, status_id || null, pricing_level_id || null,
       delivery_address || null, delivery_contact_name || null, delivery_contact_phone || null,
       inn || null, kpp || null, legal_address || null, bank_details || null, ogrnip || null,
       telegram || null, max_messenger || null, site || null,
       client_type || 'ooo', ogrn || null, postal_address || null, bank_account || null,
       bank_name || null, bik || null, corr_account || null, director || null,
       full_name || null, name_en || null, full_name_en || null, okpo || null, okved || null,
       director_position || null, director_basis || null, req.body.payment_delay_days === undefined ? 0 : Number(req.body.payment_delay_days)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка создания клиента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// PUT /api/clients/:id
router.put('/:id', auth, async (req, res) => {
  try {
    const { name, phone, email, address, notes, avatar_path, status_id, pricing_level_id,
            delivery_address, delivery_contact_name, delivery_contact_phone,
            inn, kpp, legal_address, bank_details, ogrnip, telegram, max_messenger, site,
            client_type, ogrn, postal_address, bank_account, bank_name, bik, corr_account, director,
            full_name, name_en, full_name_en, okpo, okved,
            director_position, director_basis } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'Название клиента обязательно' });
    }
    if (req.body.payment_delay_days !== undefined && !validDelay(req.body.payment_delay_days)) return res.status(400).json({ error: 'Отсрочка должна быть целым числом от 0 до 365 рабочих дней' });

    const result = await db.query(
      `UPDATE clients SET name = $1, phone = $2, email = $3, address = $4, notes = $5, 
       avatar_path = $6, status_id = $7, pricing_level_id = $8,
       delivery_address = $9, delivery_contact_name = $10, delivery_contact_phone = $11,
       inn = $12, kpp = $13, legal_address = $14, bank_details = $15, ogrnip = $16,
       telegram = $17, max_messenger = $18, site = $19,
       client_type = $20, ogrn = $21, postal_address = $22, bank_account = $23,
       bank_name = $24, bik = $25, corr_account = $26, director = $27,
       full_name = $28, name_en = $29, full_name_en = $30, okpo = $31, okved = $32,
       director_position = $33, director_basis = $34, payment_delay_days = COALESCE($36, payment_delay_days)
       WHERE id = $35 RETURNING *`,
      [name, phone || null, email || null, address || null, notes || null, 
       avatar_path !== undefined ? avatar_path : null, status_id || null, pricing_level_id || null,
       delivery_address || null, delivery_contact_name || null, delivery_contact_phone || null,
       inn || null, kpp || null, legal_address || null, bank_details || null, ogrnip || null,
       telegram || null, max_messenger || null, site || null,
       client_type || 'ooo', ogrn || null, postal_address || null, bank_account || null,
       bank_name || null, bik || null, corr_account || null, director || null,
       full_name || null, name_en || null, full_name_en || null, okpo || null, okved || null,
       director_position || null, director_basis || null,
       req.params.id, req.body.payment_delay_days === undefined ? null : Number(req.body.payment_delay_days)]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Клиент не найден' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка обновления клиента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// PATCH /api/clients/:id/avatar — обновить только аватар
router.patch('/:id/avatar', auth, async (req, res) => {
  try {
    const { avatar_path } = req.body;
    const result = await db.query(
      'UPDATE clients SET avatar_path = $1 WHERE id = $2 RETURNING *',
      [avatar_path || null, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Клиент не найден' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/clients/:id/status — обновить только статус
router.patch('/:id/status', auth, async (req, res) => {
  try {
    const { status_id } = req.body;
    const result = await db.query(
      'UPDATE clients SET status_id = $1 WHERE id = $2 RETURNING *',
      [status_id || null, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Клиент не найден' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/clients/:id
router.delete('/:id', auth, async (req, res) => {
  try {
    const result = await db.query('DELETE FROM clients WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Клиент не найден' });
    }
    res.json({ message: 'Клиент удалён' });
  } catch (err) {
    console.error('Ошибка удаления клиента:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

module.exports = router;
