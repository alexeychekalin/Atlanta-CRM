require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { orderNumber } = require('../services/order-number');

async function seed() {
  // Демо-записи (3 клиента, 5 услуг, 4 заказа) нужны только для витрины.
  // Боевая установка идёт с SEED_DEMO=0: остаются справочники, роли и admin.
  const withDemo = process.env.SEED_DEMO !== '0';
  console.log('🚀 Инициализация базы данных...\n');

  try {
    // Выполнить schema.sql
    const schemaSQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await db.query(schemaSQL);
    console.log('✅ Таблицы созданы');

    // Создать администратора
    const passwordHash = await bcrypt.hash('admin123', 10);
    await db.query(
      `INSERT INTO users (username, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      ['admin', passwordHash, 'Администратор', 'admin']
    );
    console.log('✅ Пользователь admin создан (пароль: admin123)');

    // Создать пользователя-просмотрщика
    const viewerHash = await bcrypt.hash('viewer123', 10);
    await db.query(
      `INSERT INTO users (username, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      ['viewer', viewerHash, 'Просмотр', 'viewer']
    );
    console.log('✅ Пользователь viewer создан (пароль: viewer123)');

    // Базовый агент по умолчанию
    await db.query(
      `INSERT INTO principals (name, agent_commission_pct, phone, email, notes)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      ['ИП Чекалин А.Э.', 10.00, '+7 (999) 123-45-67', 'info@atlanta.ru', 'Агент по умолчанию']
    );
    console.log('✅ Агент «ИП Чекалин А.Э.» создан (вознаграждение 10%)');

    if (!withDemo) {
      console.log('⏭️  Демо-данные пропущены (SEED_DEMO=0): клиенты, услуги и заказы не создаются');
    } else {
      // Тестовые клиенты
      const clients = [
        ['ООО «Меридиан»', '+7 (495) 111-22-33', 'meridian@mail.ru', 'г. Москва, ул. Ленина, 15', ''],
        ['ИП Петров А.С.', '+7 (812) 444-55-66', 'petrov@gmail.com', 'г. Санкт-Петербург, пр. Невский, 42', 'VIP клиент'],
        ['ЗАО «Сибирь»', '+7 (383) 777-88-99', 'siberia@yandex.ru', 'г. Новосибирск, ул. Красная, 7', ''],
      ];
      for (const c of clients) {
        // Повторный seed (deploy на существующей базе) не должен дублировать записи
        await db.query(
          `INSERT INTO clients (name, phone, email, address, notes)
           SELECT v.name, v.phone, v.email, v.address, v.notes
             FROM (VALUES ($1::text, $2::text, $3::text, $4::text, $5::text))
               AS v(name, phone, email, address, notes)
            WHERE NOT EXISTS (SELECT 1 FROM clients c WHERE lower(c.name) = lower(v.name))`,
          c
        );
      }
      console.log('✅ Тестовые клиенты готовы (3 шт.)');

      // Тестовые товары
      const products = [
        ['Консультация (1 час)', 5000.00, 'час', 'Консультационные услуги', true],
        ['Разработка сайта', 150000.00, 'проект', 'Создание сайта под ключ', true],
        ['Техническая поддержка', 25000.00, 'мес.', 'Ежемесячная техподдержка', true],
        ['Дизайн логотипа', 30000.00, 'шт.', 'Разработка фирменного логотипа', true],
        ['SEO-продвижение', 40000.00, 'мес.', 'Комплексное SEO-продвижение', true],
      ];
      for (const p of products) {
        await db.query(
          `INSERT INTO products (name, base_price, unit, description, is_active)
           SELECT v.name, v.base_price, v.unit, v.description, v.is_active
             FROM (VALUES ($1::text, $2::numeric, $3::text, $4::text, $5::boolean))
               AS v(name, base_price, unit, description, is_active)
            WHERE NOT EXISTS (SELECT 1 FROM products p WHERE lower(p.name) = lower(v.name))`,
          p
        );
      }
      console.log('✅ Тестовые товары/услуги готовы (5 шт.)');

      // Тестовые заказы
      const orderData = [
        { clientId: 1, principalId: 1, status: 'completed', date: '2024-07-10', items: [{ productId: 1, name: 'Консультация (1 час)', price: 5000, qty: 3 }, { productId: 2, name: 'Разработка сайта', price: 150000, qty: 1 }] },
        { clientId: 2, principalId: 1, status: 'paid', date: '2024-07-25', items: [{ productId: 3, name: 'Техническая поддержка', price: 25000, qty: 6 }] },
        { clientId: 3, principalId: 1, status: 'in_progress', date: '2024-08-01', items: [{ productId: 4, name: 'Дизайн логотипа', price: 30000, qty: 1 }, { productId: 5, name: 'SEO-продвижение', price: 40000, qty: 3 }] },
        { clientId: 1, principalId: 1, status: 'new', date: '2024-08-10', items: [{ productId: 2, name: 'Разработка сайта', price: 150000, qty: 1 }] },
      ];

      for (const o of orderData) {
        const subtotal = o.items.reduce((sum, item) => sum + item.price * item.qty, 0);
        const commPct = 10;
        // Вознаграждение уже заложено в цену — выделяем из суммы, итого = сумма
        const commAmount = subtotal * commPct / 100;
        const total = subtotal;

        // Демо-заказы заводятся без счёта — значит и номер у них временный,
        // «б/н от <дата заказа>», как у любого заказа до выставления счёта.
        // Такой же номер старым демо-заказам присвоит миграция, поэтому
        // проверка по номеру не даст задвоить их при повторном deploy.
        const orderNumberValue = orderNumber(null, o.date);
        const existing = await db.query(
          'SELECT id FROM orders WHERE order_number = $1', [orderNumberValue]);
        if (existing.rows.length > 0) {
          continue;
        }

        const res = await db.query(
          `INSERT INTO orders (order_number, client_id, principal_id, order_date, status, subtotal, commission_pct, commission_amount, total, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [orderNumberValue, o.clientId, o.principalId, o.date, o.status, subtotal, commPct, commAmount, total, 1]
        );
        const orderId = res.rows[0].id;

        for (const item of o.items) {
          await db.query(
            `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [orderId, item.productId, item.name, item.price, item.qty, item.price * item.qty]
          );
        }
      }
      console.log('✅ Тестовые заказы готовы (4 шт.)');
    }

    console.log('\n🎉 Инициализация завершена!');
    console.log('   Вход: admin / admin123');
    console.log('   Просмотр: viewer / viewer123');
    process.exit(0);
  } catch (err) {
    console.error('❌ Ошибка инициализации:', err.message);
    process.exit(1);
  }
}

seed();
