const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const fs = require('fs');
const path = require('path');

const router = express.Router();

// GET /api/component-categories
router.get('/', auth, async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM component_categories ORDER BY sort_order, name');
    res.json({ data: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/component-categories
router.post('/', auth, async (req, res) => {
  try {
    const { name, sort_order } = req.body;
    if (!name) return res.status(400).json({ error: 'Укажите название категории' });

    const result = await db.query(
      'INSERT INTO component_categories (name, sort_order) VALUES ($1, $2) RETURNING *',
      [name, sort_order || 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/component-categories/:id
router.put('/:id', auth, async (req, res) => {
  try {
    const { name, sort_order } = req.body;
    const hasCover = Object.prototype.hasOwnProperty.call(req.body, 'site_cover_path');
    const cover = req.body.site_cover_path;
    if (hasCover && cover !== null && (typeof cover !== 'string' || !/^\/uploads\/images\/[a-zA-Z0-9_.-]+$/.test(cover) || !fs.existsSync(path.join(__dirname, '../../uploads/images', path.basename(cover))))) {
      return res.status(400).json({ error: 'Выберите загруженное изображение' });
    }
    const result = await db.query(
      'UPDATE component_categories SET name = COALESCE($1, name), sort_order = COALESCE($2, sort_order), site_cover_path = CASE WHEN $4 THEN $5 ELSE site_cover_path END WHERE id = $3 RETURNING *',
      [name, sort_order, req.params.id, hasCover, cover || null]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Категория не найдена' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/component-categories/:id
router.delete('/:id', auth, async (req, res) => {
  try {
    await db.query('DELETE FROM component_categories WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
