const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const router = express.Router({ mergeParams: true });

function id(value) {
  if (!/^\d+$/.test(String(value || ''))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}
function validate(body) {
  const seller = typeof body.seller === 'string' ? body.seller.trim() : '';
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  const article = typeof body.offered_article === 'string' ? body.offered_article.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const price = String(body.price ?? '').trim().replace(',', '.');
  const type = body.price_type || 'unknown';
  const date = typeof body.checked_on === 'string' ? body.checked_on : '';
  if (!seller || seller.length > 200) return { error: 'Укажите продавца (до 200 символов)' };
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0) return { error: 'Укажите положительную цену в рублях, не более двух знаков после запятой' };
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || url.length > 2000) throw new Error('invalid');
  } catch { return { error: 'Укажите действительную ссылку http или https без логина и пароля' }; }
  if (!['retail', 'small_wholesale', 'wholesale', 'other', 'unknown'].includes(type)) return { error: 'Неизвестный тип цены' };
  if (article.length > 200 || notes.length > 2000) return { error: 'Слишком длинное исполнение или примечание' };
  const parsedDate = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) return { error: 'Укажите корректную дату проверки' };
  return { seller, price, url, price_type: type, offered_article: article || null, notes: notes || null, checked_on: date };
}

// Изделие и исполнение проверяются вместе, чтобы нельзя было привязать
// предложение к исполнению другого изделия.
async function scope(req, res, next) {
  const componentId = id(req.params.id);
  const raw = req.query.modification_id;
  const modificationId = raw === undefined || raw === '' ? null : id(raw);
  if (!componentId || (raw !== undefined && raw !== '' && !modificationId)) return res.status(400).json({ error: 'Неверный идентификатор' });
  try {
    const found = await db.query(`SELECT c.id FROM components c WHERE c.id = $1 AND
      ($2::integer IS NULL OR EXISTS (SELECT 1 FROM component_modifications m WHERE m.id = $2 AND m.component_id = c.id))`, [componentId, modificationId]);
    if (!found.rows.length) return res.status(404).json({ error: 'Изделие или исполнение не найдено' });
    req.offerScope = { componentId, modificationId };
    return next();
  } catch (err) { console.error('Ошибка проверки изделия:', err.message); return res.status(500).json({ error: 'Не удалось проверить изделие' }); }
}
router.use(auth, scope);
router.get('/', async (req, res) => {
  try {
    const { componentId, modificationId } = req.offerScope;
    const result = await db.query(`SELECT * FROM component_price_offers WHERE component_id = $1
      AND modification_id IS NOT DISTINCT FROM $2::integer ORDER BY checked_on DESC, id DESC`, [componentId, modificationId]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: result.rows });
  } catch (err) { console.error('Ошибка загрузки предложений:', err.message); res.status(500).json({ error: 'Не удалось загрузить предложения' }); }
});
router.post('/', async (req, res) => {
  const data = validate(req.body || {});
  if (data.error) return res.status(400).json({ error: data.error });
  try {
    const { componentId, modificationId } = req.offerScope;
    const result = await db.query(`INSERT INTO component_price_offers (component_id, modification_id, seller, price, url, price_type, offered_article, notes, checked_on)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [componentId, modificationId, data.seller, data.price, data.url, data.price_type, data.offered_article, data.notes, data.checked_on]);
    res.status(201).json(result.rows[0]);
  } catch (err) { console.error('Ошибка создания предложения:', err.message); res.status(500).json({ error: 'Не удалось сохранить предложение' }); }
});
router.put('/:offerId', async (req, res) => {
  const offerId = id(req.params.offerId), data = validate(req.body || {});
  if (!offerId || data.error) return res.status(400).json({ error: data.error || 'Неверный идентификатор' });
  try {
    const { componentId, modificationId } = req.offerScope;
    const result = await db.query(`UPDATE component_price_offers SET seller=$1, price=$2, url=$3, price_type=$4, offered_article=$5, notes=$6, checked_on=$7, updated_at=now()
      WHERE id=$8 AND component_id=$9 AND modification_id IS NOT DISTINCT FROM $10::integer RETURNING *`, [data.seller, data.price, data.url, data.price_type, data.offered_article, data.notes, data.checked_on, offerId, componentId, modificationId]);
    if (!result.rows.length) return res.status(404).json({ error: 'Предложение не найдено' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Ошибка изменения предложения:', err.message); res.status(500).json({ error: 'Не удалось изменить предложение' }); }
});
router.delete('/:offerId', async (req, res) => {
  const offerId = id(req.params.offerId);
  if (!offerId) return res.status(400).json({ error: 'Неверный идентификатор' });
  try {
    const { componentId, modificationId } = req.offerScope;
    const result = await db.query('DELETE FROM component_price_offers WHERE id=$1 AND component_id=$2 AND modification_id IS NOT DISTINCT FROM $3::integer RETURNING id', [offerId, componentId, modificationId]);
    if (!result.rows.length) return res.status(404).json({ error: 'Предложение не найдено' });
    res.json({ success: true });
  } catch (err) { console.error('Ошибка удаления предложения:', err.message); res.status(500).json({ error: 'Не удалось удалить предложение' }); }
});
module.exports = router;
