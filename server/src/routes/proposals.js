const express = require('express');
const { fullArticle } = require('../utils/article');
const db = require('../db');
const auth = require('../middleware/auth');
const { calculateItems, getVatSettings, calculateVat } = require('../services/pricing');
const { normalizeUploadPath } = require('../utils/files');
const orderNumberOf = require('../services/order-number').orderNumber;
const { agentRate, commissionFor } = require('../services/agent-rate');
const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');

const router = express.Router();

// =================== Номер КП ===================
async function generateProposalNumber() {
  const result = await db.query("SELECT proposal_number FROM proposals ORDER BY id DESC LIMIT 1");
  if (result.rows.length === 0) return 'КП-0001';
  const last = result.rows[0].proposal_number;
  const num = parseInt(last.replace(/\D/g, '')) || 0;
  return `КП-${String(num + 1).padStart(4, '0')}`;
}

// =================== GET /api/proposals ===================
router.get('/', auth, async (req, res) => {
  try {
    const { client_id, status, search, page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    let where = [];
    let params = [];
    let idx = 1;

    if (client_id) { where.push(`p.client_id = $${idx++}`); params.push(client_id); }
    if (status) { where.push(`p.status = $${idx++}`); params.push(status); }
    if (search) { where.push(`(p.proposal_number ILIKE $${idx} OR c.name ILIKE $${idx})`); params.push(`%${search}%`); idx++; }

    const whereStr = where.length ? 'WHERE ' + where.join(' AND ') : '';

    const countResult = await db.query(
      `SELECT COUNT(*) FROM proposals p JOIN clients c ON c.id = p.client_id ${whereStr}`, params
    );
    const total = parseInt(countResult.rows[0].count);

    const result = await db.query(
      `SELECT p.*, c.name as client_name, pr.name as principal_name, u.full_name as created_by_name,
       (SELECT COALESCE(SUM(line_total), 0) FROM proposal_items WHERE proposal_id = p.id) as total
       FROM proposals p
       LEFT JOIN clients c ON c.id = p.client_id
       LEFT JOIN principals pr ON pr.id = p.principal_id
       LEFT JOIN users u ON u.id = p.created_by
       ${whereStr}
       ORDER BY p.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );

    res.json({ data: result.rows, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error('Ошибка получения КП:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// =================== GET /api/proposals/:id ===================
router.get('/:id', auth, async (req, res) => {
  try {
    const proposal = await db.query(
      `SELECT p.*, c.name as client_name, c.full_name as client_full_name,
       c.phone as client_phone, c.email as client_email,
       c.address as client_address, c.inn as client_inn, c.kpp as client_kpp,
       c.legal_address as client_legal_address, c.bank_details as client_bank_details,
       c.bank_account as client_bank_account, c.bank_name as client_bank_name,
       c.bik as client_bik, c.corr_account as client_corr_account,
       pr.name as principal_name, pr.agent_commission_pct,
       u.full_name as created_by_name
       FROM proposals p
       LEFT JOIN clients c ON c.id = p.client_id
       LEFT JOIN principals pr ON pr.id = p.principal_id
       LEFT JOIN users u ON u.id = p.created_by
       WHERE p.id = $1`, [req.params.id]
    );
    if (proposal.rows.length === 0) return res.status(404).json({ error: 'КП не найдено' });

    const items = await db.query(
      `SELECT pi.*, c.article
       FROM proposal_items pi
       LEFT JOIN components c ON c.id = pi.product_id
       WHERE pi.proposal_id = $1 ORDER BY pi.id`, [req.params.id]
    );

    const data = proposal.rows[0];
    data.items = items.rows;
    data.total = items.rows.reduce((s, i) => s + parseFloat(i.line_total), 0);
    res.json(data);
  } catch (err) {
    console.error('Ошибка получения КП:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// =================== POST /api/proposals ===================
router.post('/', auth, async (req, res) => {
  const pgClient = await db.pool.connect();
  try {
    await pgClient.query('BEGIN');
    const { client_id, principal_id, valid_until, status, items, comment } = req.body;

    if (!client_id || !Array.isArray(items) || items.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(400).json({ error: 'Клиент и позиции обязательны' });
    }

    let calculation;
    try {
      calculation = await calculateItems(client_id, items, pgClient);
    } catch (err) {
      await pgClient.query('ROLLBACK');
      return res.status(err.status || 400).json({ error: err.message });
    }
    const vat = calculateVat(calculation.subtotal, await getVatSettings(pgClient));

    const proposalNumber = await generateProposalNumber();

    const proposalResult = await pgClient.query(
      `INSERT INTO proposals (proposal_number, client_id, principal_id, valid_until, status, comment,
       subtotal, vat_rate, vat_amount, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [proposalNumber, client_id, principal_id || null, valid_until || null, status || 'draft', comment || null,
       calculation.subtotal, vat.rate, vat.amount, req.user.id]
    );
    const proposal = proposalResult.rows[0];

    for (const item of calculation.items) {
      await pgClient.query(
        `INSERT INTO proposal_items (proposal_id, product_id, product_name, description, unit_price, quantity,
         line_total, is_drawing, drawing_id, image_path, base_price, markup_pct, markup_rub, level_markup_pct,
         no_level_markup)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [proposal.id, item.product_id, item.product_name, item.description || null,
         item.unit_price, item.quantity, item.line_total, item.is_drawing,
         item.drawing_id, item.image_path ? normalizeUploadPath(item.image_path) : null, item.base_price, item.markup_pct, item.markup_rub,
         item.level_markup_pct, item.no_level_markup]
      );
    }

    await pgClient.query('COMMIT');
    res.status(201).json(proposal);
  } catch (err) {
    await pgClient.query('ROLLBACK');
    console.error('Ошибка создания КП:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  } finally {
    pgClient.release();
  }
});

// =================== PUT /api/proposals/:id ===================
router.put('/:id', auth, async (req, res) => {
  const pgClient = await db.pool.connect();
  try {
    await pgClient.query('BEGIN');
    const { client_id, principal_id, valid_until, status, items, comment } = req.body;

    if (!client_id || !Array.isArray(items) || items.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(400).json({ error: 'Клиент и позиции обязательны' });
    }

    const existing = await pgClient.query('SELECT id FROM proposals WHERE id = $1', [req.params.id]);
    if (existing.rows.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(404).json({ error: 'КП не найдено' });
    }

    let calculation;
    try {
      calculation = await calculateItems(client_id, items, pgClient);
    } catch (err) {
      await pgClient.query('ROLLBACK');
      return res.status(err.status || 400).json({ error: err.message });
    }
    const vat = calculateVat(calculation.subtotal, await getVatSettings(pgClient));

    const proposalResult = await pgClient.query(
      `UPDATE proposals SET client_id = $1, principal_id = $2, valid_until = $3, status = $4,
       comment = $5, subtotal = $6, vat_rate = $7, vat_amount = $8, updated_at = NOW()
       WHERE id = $9 RETURNING *`,
      [client_id, principal_id || null, valid_until || null, status || 'draft', comment || null,
       calculation.subtotal, vat.rate, vat.amount, req.params.id]
    );

    await pgClient.query('DELETE FROM proposal_items WHERE proposal_id = $1', [req.params.id]);
    for (const item of calculation.items) {
      await pgClient.query(
        `INSERT INTO proposal_items (proposal_id, product_id, product_name, description, unit_price, quantity,
         line_total, is_drawing, drawing_id, image_path, base_price, markup_pct, markup_rub, level_markup_pct,
         no_level_markup)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [req.params.id, item.product_id, item.product_name, item.description || null,
         item.unit_price, item.quantity, item.line_total, item.is_drawing,
         item.drawing_id, item.image_path ? normalizeUploadPath(item.image_path) : null, item.base_price, item.markup_pct, item.markup_rub,
         item.level_markup_pct, item.no_level_markup]
      );
    }

    await pgClient.query('COMMIT');
    res.json(proposalResult.rows[0]);
  } catch (err) {
    await pgClient.query('ROLLBACK');
    console.error('Ошибка обновления КП:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  } finally {
    pgClient.release();
  }
});

// =================== DELETE /api/proposals/:id ===================
router.delete('/:id', auth, async (req, res) => {
  try {
    const result = await db.query('DELETE FROM proposals WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'КП не найдено' });
    res.json({ message: 'КП удалено' });
  } catch (err) {
    console.error('Ошибка удаления КП:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

// =================== POST /api/proposals/:id/convert — перевод в заказ ===================
router.post('/:id/convert', auth, async (req, res) => {
  const pgClient = await db.pool.connect();
  try {
    await pgClient.query('BEGIN');

    // Получаем КП с позициями
    const proposalRes = await pgClient.query('SELECT * FROM proposals WHERE id = $1', [req.params.id]);
    if (proposalRes.rows.length === 0) {
      await pgClient.query('ROLLBACK');
      return res.status(404).json({ error: 'КП не найдено' });
    }
    const proposal = proposalRes.rows[0];
    if (proposal.order_id) {
      await pgClient.query('ROLLBACK');
      return res.status(400).json({ error: 'КП уже переведено в заказ' });
    }

    const itemsRes = await pgClient.query('SELECT * FROM proposal_items WHERE proposal_id = $1', [req.params.id]);
    const items = itemsRes.rows;

    // Считаем суммы
    const subtotal = items.reduce((s, i) => s + parseFloat(i.line_total), 0);
    // Та же ставка, что и в заказе: пара «агент + клиент», иначе ставка
    // агента. Иначе КП и созданный из него заказ разойдутся в цифрах.
    const { pct: commPct } = await agentRate(proposal.principal_id, proposal.client_id, pgClient);
    const commissionAmount = commissionFor(subtotal, commPct);

    // Счёт на этом шаге ещё не выставлен: номер заказа — «б/н», потом
    // менеджер впишет счёт, и номер пересоберётся как «1809 от 20.11.2026».
    const orderNum = orderNumberOf(null, null);

    // Создаём заказ
    const orderResult = await pgClient.query(
      `INSERT INTO orders (order_number, client_id, principal_id, order_date, status, subtotal,
       commission_pct, commission_amount, total, level_markup_pct, vat_rate, vat_amount,
       comment, created_by, payment_delay_days)
       VALUES ($1, $2, $3, NOW(), 'new', $4, $5, $6, $7, $8, $9, $10, $11, $12, COALESCE((SELECT payment_delay_days FROM clients WHERE id = $2), 0)) RETURNING *`,
      [orderNum, proposal.client_id, proposal.principal_id, subtotal, commPct, commissionAmount, subtotal,
       parseFloat(items[0]?.level_markup_pct) || 0, proposal.vat_rate, proposal.vat_amount,
       `Создан из КП ${proposal.proposal_number}`, req.user.id]
    );
    const order = orderResult.rows[0];

    // Копируем позиции
    for (const item of items) {
      let metadata = null;

      if (item.is_drawing && item.drawing_id) {
        // Загружаем компоненты чертежа для полных метаданных
        const dcRes = await pgClient.query(
          `SELECT dc.*, c.name as component_name, c.article, c.price, c.image_path,
                  cm.code AS modification_code, cm.full_article AS modification_full_article, cm.name AS modification_name, cm.price_override AS modification_price
           FROM drawing_components dc
           LEFT JOIN components c ON c.id = dc.component_id
           LEFT JOIN component_modifications cm ON cm.id = dc.modification_id
           WHERE dc.drawing_id = $1`,
          [item.drawing_id]
        );
        const drawingComps = dcRes.rows;

        const componentsData = drawingComps.map(c => {
          const effectivePrice = c.modification_price !== null && c.modification_price !== undefined
            ? parseFloat(c.modification_price) : (parseFloat(c.price) || 0);
          const qty = parseFloat(c.quantity) || 1;
          const baseTotal = effectivePrice * qty;
          const markupPct = parseFloat(c.item_markup_pct) || 0;
          const markupRub = parseFloat(c.item_markup_rub) || 0;
          const markupPctAmount = baseTotal * markupPct / 100;
          const lineTotal = baseTotal + markupPctAmount + markupRub;
          return {
            name: c.component_name || 'Компонент',
            article: fullArticle(c.article, c.modification_code, c.modification_full_article),
            modification_name: c.modification_name || null,
            price: effectivePrice,
            quantity: qty,
            base_total: baseTotal,
            markup_pct: markupPct,
            markup_rub: markupRub,
            markup_pct_amount: markupPctAmount,
            line_total: lineTotal,
            image_path: c.image_path || null,
          };
        });

        const componentsTotal = componentsData.reduce((s, c) => s + c.base_total, 0);
        const itemMarkupsTotal = componentsData.reduce((s, c) => s + c.markup_pct_amount + c.markup_rub, 0);
        const grandTotal = parseFloat(item.line_total) || (componentsTotal + itemMarkupsTotal);

        metadata = {
          type: 'calculator_drawing',
          drawing_id: item.drawing_id,
          components: componentsData,
          components_total: componentsTotal,
          item_markups_total: itemMarkupsTotal,
          global_markup_pct: 0,
          global_markup_rub: 0,
          global_markup_pct_amount: 0,
          grand_total: grandTotal,
        };
      }

      await pgClient.query(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total,
         base_price, markup_pct, markup_rub, level_markup_pct, no_level_markup, is_drawing, drawing_id, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [order.id, item.product_id, item.product_name, item.unit_price, item.quantity, item.line_total,
         item.base_price !== null && item.base_price !== undefined ? item.base_price : item.unit_price,
         item.markup_pct || 0, item.markup_rub || 0, item.level_markup_pct || 0,
         item.no_level_markup || false,
         item.is_drawing || false, item.drawing_id || null,
         metadata ? JSON.stringify(metadata) : null]
      );
    }

    // Обновляем КП
    await pgClient.query(
      "UPDATE proposals SET status = 'converted', order_id = $1, updated_at = NOW() WHERE id = $2",
      [order.id, req.params.id]
    );

    await pgClient.query('COMMIT');
    res.json({ message: 'КП переведено в заказ', order_id: order.id, order_number: order.order_number });
  } catch (err) {
    await pgClient.query('ROLLBACK');
    console.error('Ошибка конвертации КП:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  } finally {
    pgClient.release();
  }
});

// =================== GET /api/proposals/:id/pdf — генерация PDF ===================
router.get('/:id/pdf', auth, async (req, res) => {
  try {
    // Получаем данные КП
    const proposalRes = await db.query(
      `SELECT p.*, c.name as client_name, c.full_name as client_full_name,
       c.phone as client_phone, c.email as client_email,
       c.address as client_address, c.inn as client_inn, c.kpp as client_kpp,
       c.legal_address as client_legal_address, c.bank_details as client_bank_details,
       c.bank_account as client_bank_account, c.bank_name as client_bank_name,
       c.bik as client_bik, c.corr_account as client_corr_account,
       pr.name as principal_name
       FROM proposals p
       LEFT JOIN clients c ON c.id = p.client_id
       LEFT JOIN principals pr ON pr.id = p.principal_id
       WHERE p.id = $1`, [req.params.id]
    );
    if (proposalRes.rows.length === 0) return res.status(404).json({ error: 'КП не найдено' });
    const proposal = proposalRes.rows[0];

    const itemsRes = await db.query(
      `SELECT pi.*, c.article
       FROM proposal_items pi
       LEFT JOIN components c ON c.id = pi.product_id
       WHERE pi.proposal_id = $1 ORDER BY pi.id`, [req.params.id]
    );
    const items = itemsRes.rows;

    // Цены в системе указаны БЕЗ НДС: НДС начисляется сверху от суммы позиций.
    const itemsTotal = items.reduce((s, i) => s + parseFloat(i.line_total), 0);
    const storedSubtotal = proposal.subtotal !== null && proposal.subtotal !== undefined
      ? parseFloat(proposal.subtotal) : 0;
    const totalWithoutVAT = storedSubtotal > 0 ? storedSubtotal : itemsTotal;

    let vatRate = proposal.vat_rate !== null && proposal.vat_rate !== undefined
      ? parseFloat(proposal.vat_rate)
      : null;

    if (vatRate === null) {
      try {
        const vatRes = await db.query("SELECT value FROM system_settings WHERE key = 'vat'");
        vatRate = vatRes.rows.length > 0 ? (parseFloat(vatRes.rows[0].value.rate) || 0) : 22;
      } catch {
        vatRate = parseFloat(req.query.vat_rate) || 22;
      }
    }

    const vatAmount = proposal.vat_amount !== null && proposal.vat_amount !== undefined
      ? parseFloat(proposal.vat_amount)
      : calculateVat(totalWithoutVAT, { rate: vatRate }).amount;
    const totalWithVAT = Math.round((totalWithoutVAT + vatAmount) * 100) / 100;

    // Создаём PDF
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: {
      Title: `Коммерческое предложение ${proposal.proposal_number}`,
      Author: 'ООО «Атланта»',
    }});

    // Регистрируем шрифты для кириллицы
    const fontDir = path.join(__dirname, '..', '..', 'assets', 'fonts');
    const hasCustomFonts = fs.existsSync(path.join(fontDir, 'Roboto-Regular.ttf'));
    
    if (hasCustomFonts) {
      doc.registerFont('Regular', path.join(fontDir, 'Roboto-Regular.ttf'));
      doc.registerFont('Bold', path.join(fontDir, 'Roboto-Bold.ttf'));
    } else {
      // Fallback — встроенные шрифты (без кириллицы, поэтому скачаем)
      doc.registerFont('Regular', 'Helvetica');
      doc.registerFont('Bold', 'Helvetica-Bold');
    }

    const fontRegular = hasCustomFonts ? 'Regular' : 'Helvetica';
    const fontBold = hasCustomFonts ? 'Bold' : 'Helvetica-Bold';

    const pageWidth = doc.page.width - 80; // margin 40 * 2

    // === ШАПКА ===
    const logoPath = path.join(__dirname, '..', '..', 'assets', 'logo.png');
    if (fs.existsSync(logoPath)) {
      doc.image(logoPath, 40, 30, { width: 80 });
    }

    // Реквизиты компании — правая сторона
    doc.font(fontBold).fontSize(11).text('ООО «Атланта»', 140, 35, { width: pageWidth - 100 });
    doc.font(fontRegular).fontSize(6.8);
    doc.text('ОГРН 1024800730800, ИНН 4816005385, КПП 481601001', 140, 50);
    doc.text('399334, Липецкая обл., Усманский р-н, с. Московка, ул. Центральная, зд. 53', 140, 59);
    doc.text('Р/С 40702810835180100303, К/С 30101810200000000604', 140, 68);
    doc.text('Банк: Алтайское отд. №8644 ПАО Сбербанк г. Барнаул, БИК 040173604', 140, 77);
    doc.text('Тел. (47472) 3-64-12, 3-63-84, 8 (985) 964-11-23', 140, 86);
    doc.text('E-mail: alexey.chekalin@gmail.com, atlanta-shop@bk.ru', 140, 95);

    // Линия-разделитель
    doc.moveTo(40, 108).lineTo(555, 108).strokeColor('#4a90a4').lineWidth(2).stroke();

    // === ЗАГОЛОВОК ===
    doc.font(fontBold).fontSize(16).fillColor('#1a1a2e')
       .text(`КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ`, 40, 123, { align: 'center', width: pageWidth });
    doc.font(fontBold).fontSize(12).fillColor('#4a90a4')
       .text(`№ ${proposal.proposal_number} от ${new Date(proposal.created_at).toLocaleDateString('ru-RU')}`, 40, 145, { align: 'center', width: pageWidth });

    let y = 168;

    // === РЕКВИЗИТЫ КЛИЕНТА ===
    doc.font(fontBold).fontSize(9).fillColor('#333')
       .text('Заказчик:', 40, y);
    y += 14;
    doc.font(fontRegular).fontSize(9).fillColor('#333');

    // В официальном документе — полное наименование, если карточка его знает
    const writeWrapped = (text, width = pageWidth) => {
      doc.text(text, 40, y, { width });
      y += Math.max(doc.heightOfString(text, { width }), 11) + 1;
    };
    writeWrapped(proposal.client_full_name || proposal.client_name);
    if (proposal.client_inn) { writeWrapped(`ИНН ${proposal.client_inn}${proposal.client_kpp ? ' / КПП ' + proposal.client_kpp : ''}`); }
    if (proposal.client_legal_address) { writeWrapped(proposal.client_legal_address); }
    else if (proposal.client_address) { writeWrapped(proposal.client_address); }

    // Банковские реквизиты: сначала старое свободное поле, иначе собираем из карточки
    const bankLine = proposal.client_bank_details || [
      proposal.client_bank_account ? `Р/С ${proposal.client_bank_account}` : '',
      proposal.client_bank_name ? `Банк: ${proposal.client_bank_name}` : '',
      proposal.client_corr_account ? `К/С ${proposal.client_corr_account}` : '',
      proposal.client_bik ? `БИК ${proposal.client_bik}` : '',
    ].filter(Boolean).join(', ');
    if (bankLine) writeWrapped(bankLine);
    if (proposal.client_phone) { writeWrapped(`Тел.: ${proposal.client_phone}`); }
    if (proposal.client_email) { writeWrapped(`Email: ${proposal.client_email}`); }

    y += 8;

    // === ТАБЛИЦА ПОЗИЦИЙ ===
    // Колонки: №, Артикул, Наименование, Кол-во, Цена без НДС, Цена с НДС, Сумма с НДС
    const colW = [22, 55, 155, 33, 75, 80, 95];

    const fmtMoney = (v) => parseFloat(v).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const drawTableHeader = (rowY) => {
      const headerCols = ['№', 'Артикул', 'Наименование', 'Кол-во', 'Цена, ₽', 'с НДС, ₽', 'Сумма с НДС, ₽'];
      let x = 40;
      doc.rect(x, rowY, pageWidth, 22).fill('#4a90a4');
      doc.font(fontBold).fontSize(7).fillColor('#fff');
      headerCols.forEach((text, i) => {
        const align = (i >= 3) ? 'right' : 'left';
        doc.text(text, x + 2, rowY + 6, { width: colW[i] - 4, align });
        x += colW[i];
      });
    };

    // Шапка
    drawTableHeader(y);
    y += 24;

    // Строки
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const article = item.article || (item.is_drawing ? '—' : '—');
      // В позиции хранится цена без НДС
      const unitPrice = parseFloat(item.unit_price);
      const unitPriceVAT = unitPrice * (1 + vatRate / 100);
      const lineTotalVAT = parseFloat(item.line_total) * (1 + vatRate / 100);

      // Вычисляем высоту строки по самому длинному тексту (наименование)
      doc.font(fontRegular).fontSize(8);
      const nameHeight = doc.heightOfString(item.product_name, { width: colW[2] - 8 });
      const rowHeight = Math.max(22, nameHeight + 10);

      // Проверяем, нужна ли новая страница
      if (y + rowHeight > doc.page.height - 100) {
        doc.addPage();
        y = 40;
        drawTableHeader(y);
        y += 24;
      }

      // Полоска для чётных строк
      if (i % 2 === 0) {
        doc.rect(40, y, pageWidth, rowHeight).fill('#f8f9fa');
      }

      const textY = y + 5;
      let x = 40;
      doc.font(fontRegular).fontSize(8).fillColor('#333');

      // №
      doc.text(String(i + 1), x + 2, textY, { width: colW[0] - 4, align: 'center' });
      x += colW[0];

      // Артикул
      doc.font(fontRegular).fontSize(6.5).fillColor('#4a90a4');
      doc.text(article, x + 2, textY + 1, { width: colW[1] - 4 });
      x += colW[1];

      // Наименование — с переносом
      doc.font(fontRegular).fontSize(8).fillColor('#333');
      doc.text(item.product_name, x + 2, textY, { width: colW[2] - 6, lineGap: 1 });
      x += colW[2];

      // Кол-во
      doc.text(String(item.quantity), x + 2, textY, { width: colW[3] - 4, align: 'right' });
      x += colW[3];

      // Цена без НДС
      doc.text(fmtMoney(unitPrice), x + 2, textY, { width: colW[4] - 4, align: 'right' });
      x += colW[4];

      // Цена с НДС
      doc.text(fmtMoney(unitPriceVAT), x + 2, textY, { width: colW[5] - 4, align: 'right' });
      x += colW[5];

      // Сумма с НДС
      doc.font(fontBold).fontSize(8).fillColor('#333');
      doc.text(fmtMoney(lineTotalVAT), x + 2, textY, { width: colW[6] - 4, align: 'right' });

      // Нижняя линия
      doc.moveTo(40, y + rowHeight).lineTo(40 + pageWidth, y + rowHeight).strokeColor('#e0e0e0').lineWidth(0.5).stroke();
      y += rowHeight;
    }

    // === ИТОГО ===
    y += 8;
    const totalsX = 40 + pageWidth - 250;
    const totalsW = 250;

    // Стоимость без НДС
    doc.font(fontRegular).fontSize(9).fillColor('#333');
    doc.text('Итого без НДС:', totalsX, y, { width: 130 });
    doc.font(fontRegular).fontSize(9).fillColor('#333');
    doc.text(fmtMoney(totalWithoutVAT) + ' ₽', totalsX + 130, y, { width: totalsW - 130, align: 'right' });
    y += 16;

    // Сумма НДС
    doc.font(fontRegular).fontSize(9).fillColor('#333');
    doc.text(`НДС (${vatRate}%):`, totalsX, y, { width: 130 });
    doc.text(fmtMoney(vatAmount) + ' ₽', totalsX + 130, y, { width: totalsW - 130, align: 'right' });
    y += 18;

    // Итого с НДС — выделенный блок
    doc.rect(totalsX - 5, y - 2, totalsW + 10, 26).fill('#4a90a4');
    doc.font(fontBold).fontSize(11).fillColor('#fff');
    doc.text('ИТОГО с НДС:', totalsX, y + 4, { width: 130 });
    doc.text(fmtMoney(totalWithVAT) + ' ₽', totalsX + 130, y + 4, { width: totalsW - 130, align: 'right' });
    y += 35;

    // === Комментарий ===
    if (proposal.comment) {
      doc.font(fontBold).fontSize(8.5).fillColor('#333').text('Примечание:', 40, y);
      y += 12;
      doc.font(fontRegular).fontSize(8.5).fillColor('#555').text(proposal.comment, 40, y, { width: pageWidth });
      y += 20;
    }

    // === Срок действия ===
    if (proposal.valid_until) {
      y += 5;
      doc.font(fontRegular).fontSize(8.5).fillColor('#666')
         .text(`Предложение действительно до: ${new Date(proposal.valid_until).toLocaleDateString('ru-RU')}`, 40, y);
      y += 20;
    }

    // === Подпись ===
    y += 10;
    doc.moveTo(40, y).lineTo(555, y).strokeColor('#ccc').lineWidth(0.5).stroke();
    y += 10;
    doc.font(fontRegular).fontSize(8).fillColor('#666');
    doc.text('Директор ООО «Атланта»', 40, y);
    doc.text('_________________ Мешков В.Н.', 350, y);

    // === Отправка ===
    const safeFilename = proposal.proposal_number.replace(/[^\w\d-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}.pdf"; filename*=UTF-8''${encodeURIComponent(proposal.proposal_number + '.pdf')}`);
    doc.pipe(res);
    doc.end();
  } catch (err) {
    console.error('Ошибка генерации PDF:', err);
    res.status(500).json({ error: 'Ошибка генерации PDF' });
  }
});

module.exports = router;
