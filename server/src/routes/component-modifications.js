const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const { normalizeUploadPath } = require('../utils/files');
const { usageColumn, usageOrder } = require('../services/modification-order');

const router = express.Router({ mergeParams: true });

// GET /api/components/:id/modifications — список модификаций компонента
router.get('/', auth, async (req, res) => {
  try {
    // Ходовые исполнения — выше. Порядок тот же, что в карточке компонента
    // и калькуляторе (см. services/modification-order).
    const modsRes = await db.query(
      `SELECT cm.*,
        ${usageColumn('cm')},
        COALESCE(
          (SELECT json_agg(json_build_object('id', cmi.id, 'image_path', cmi.image_path, 'sort_order', cmi.sort_order) ORDER BY cmi.sort_order, cmi.id)
           FROM component_modification_images cmi WHERE cmi.modification_id = cm.id
          ), '[]'::json
        ) as images
       FROM component_modifications cm
       WHERE cm.component_id = $1
       ORDER BY ${usageOrder('cm')}`,
      [req.params.id]
    );
    res.json({ data: modsRes.rows });
  } catch (err) {
    console.error('Ошибка загрузки модификаций:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/components/:id/modifications — создать модификацию
router.post('/', auth, async (req, res) => {
  try {
    const { code, name, full_article, price_override, is_active, sort_order } = req.body;
    if (!code) return res.status(400).json({ error: 'Укажите код модификации' });

    const result = await db.query(
      `INSERT INTO component_modifications (component_id, code, name, full_article, price_override, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [req.params.id, code.trim(), name || null, full_article || null, price_override || null,
       is_active !== false, sort_order || 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'Модификация с таким кодом уже существует для этого компонента' });
    }
    console.error('Ошибка создания модификации:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/components/:id/modifications/:modId — обновить модификацию
router.put('/:modId', auth, async (req, res) => {
  try {
    const { code, name, full_article, price_override, is_active, sort_order } = req.body;
    const result = await db.query(
      `UPDATE component_modifications SET
        code = COALESCE($1, code),
        name = $2,
        full_article = CASE WHEN $3::text IS NULL THEN full_article ELSE NULLIF($3, '') END,
        price_override = $4,
        is_active = COALESCE($5, is_active),
        sort_order = COALESCE($6, sort_order)
       WHERE id = $7 AND component_id = $8 RETURNING *`,
      [code, name || null, full_article === undefined ? null : String(full_article).trim(),
       price_override || null, is_active, sort_order, req.params.modId, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Модификация не найдена' });
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'Модификация с таким кодом уже существует' });
    }
    console.error('Ошибка обновления модификации:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/components/:id/modifications/:modId — удалить модификацию
router.delete('/:modId', auth, async (req, res) => {
  try {
    await db.query(
      'DELETE FROM component_modifications WHERE id = $1 AND component_id = $2',
      [req.params.modId, req.params.id]
    );
    res.json({ success: true });
  } catch (err) {
    if (['23503', '23001'].includes(err.code) && String(err.constraint || '').startsWith('component_price_offers_')) return res.status(409).json({ error: 'Сначала удалите сохранённые предложения цен этого исполнения' });
    console.error('Ошибка удаления модификации:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/components/:id/modifications/:modId/images — добавить фото
router.post('/:modId/images', auth, async (req, res) => {
  try {
    const { image_path, sort_order } = req.body;
    if (!image_path) return res.status(400).json({ error: 'Укажите путь к изображению' });

    const normalizedImage = normalizeUploadPath(image_path);
    if (!normalizedImage) {
      return res.status(400).json({ error: 'Недопустимый путь к изображению' });
    }

    const exists = await db.query(
      `SELECT id, deleted_at FROM component_modification_images
        WHERE modification_id = $1 AND image_path = $2
        ORDER BY deleted_at NULLS FIRST LIMIT 1`,
      [req.params.modId, normalizedImage]
    );
    if (exists.rows.length > 0) {
      const row = exists.rows[0];
      if (row.deleted_at) {
        await db.query('UPDATE component_modification_images SET deleted_at = NULL WHERE id = $1', [row.id]);
        return res.status(201).json({ ...row, deleted_at: null, restored: true });
      }
      return res.status(400).json({ error: 'Это фото уже есть у исполнения' });
    }

    const result = await db.query(
      `INSERT INTO component_modification_images (modification_id, image_path, sort_order)
       VALUES ($1, $2, $3) RETURNING *`,
      [req.params.modId, normalizedImage, sort_order || 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Ошибка добавления фото:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/components/:id/modifications/:modId/images/removed — убранные фото
router.get('/:modId/images/removed', auth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, image_path, sort_order, deleted_at
         FROM component_modification_images
        WHERE modification_id = $1 AND deleted_at IS NOT NULL
        ORDER BY deleted_at DESC, id`,
      [req.params.modId]
    );
    res.json({ data: result.rows });
  } catch (err) {
    console.error('Ошибка загрузки убранных фото исполнения:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/components/:id/modifications/:modId/images/:imgId — убрать фото
//
// Пометка вместо удаления: иначе импорт каталога приложил бы снимок заново.
router.delete('/:modId/images/:imgId', auth, async (req, res) => {
  try {
    const removed = await db.query(
      `UPDATE component_modification_images SET deleted_at = now()
        WHERE id = $1 AND modification_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [req.params.imgId, req.params.modId]
    );
    if (removed.rows.length === 0) return res.status(404).json({ error: 'Фото не найдено' });
    res.json({ success: true, hidden: true });
  } catch (err) {
    console.error('Ошибка удаления фото:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/components/:id/modifications/:modId/images/:imgId/restore — вернуть фото
router.post('/:modId/images/:imgId/restore', auth, async (req, res) => {
  try {
    const restored = await db.query(
      `UPDATE component_modification_images SET deleted_at = NULL
        WHERE id = $1 AND modification_id = $2 AND deleted_at IS NOT NULL
        RETURNING id`,
      [req.params.imgId, req.params.modId]
    );
    if (restored.rows.length === 0) return res.status(404).json({ error: 'Убранное фото не найдено' });
    res.json({ success: true, restored: true });
  } catch (err) {
    console.error('Ошибка возврата фото:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
