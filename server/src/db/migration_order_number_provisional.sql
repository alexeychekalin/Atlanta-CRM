-- Номер заказа больше не уникален сам по себе.
--
-- Пока номер был служебным (ORD-0001), UNIQUE имел смысл: это был счётчик.
-- Теперь номер собирается из счёта, а у заказа без счёта он временный — и у
-- двух заказов, заведённых в один день, совпадает по построению:
-- «б/н от 20.11.2026». UNIQUE ронял второй заказ пятисоткой:
--   duplicate key value violates unique constraint "orders_order_number_key"
--
-- Настоящую уникальность даёт частичный индекс orders_invoice_number_date_uidx
-- (номер счёта + дата счёта) из migration_order_invoice_number.sql: два
-- заказа на один счёт по-прежнему невозможны.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_order_number_key;

-- Заказы без счёта, оставшиеся с заводским номером: прошлая миграция
-- переименовывала только заказы со счётом, поэтому демо-заказы из seed.js
-- так и висели как ORD-0001. Теперь у всех без счёта — «б/н от <дата заказа>».
UPDATE orders
   SET order_number = 'б/н от ' || to_char(order_date, 'DD.MM.YYYY')
 WHERE (invoice_number IS NULL OR TRIM(invoice_number) = '')
   AND order_number NOT LIKE 'б/н%';
