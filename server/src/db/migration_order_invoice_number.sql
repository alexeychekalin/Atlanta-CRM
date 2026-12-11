-- Номер заказа = номер счёта + дата счёта.
--
-- ORD-0001 был служебным номером внутри CRM: он не совпадал ни со счётом,
-- ни с УПД, и менеджер всё равно называл заказ по счёту. Теперь номер
-- собирается из этих полей, а дату счёта нужно хранить отдельно от даты
-- заказа: счёт может быть выставлен раньше или позже заказа.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_date DATE;

-- Заполняем дату счёта у старых заказов, где номер счёта уже есть:
-- иначе номер показывался бы без даты.
UPDATE orders SET invoice_date = order_date
 WHERE invoice_date IS NULL AND invoice_number IS NOT NULL AND invoice_number <> '';

-- Старые заказы, у которых счёт уже был вписан, переименовываем по новому
-- правилу: «1809 от 20.11.2026» вместо ORD-0001. Дубли (один счёт в двух
-- заказах) не трогаем — их разберёт менеджер, а не миграция.
UPDATE orders o
   SET order_number = TRIM(o.invoice_number) || ' от ' ||
       to_char(COALESCE(o.invoice_date, o.order_date), 'DD.MM.YYYY')
 WHERE o.invoice_number IS NOT NULL
   AND TRIM(o.invoice_number) <> ''
   AND NOT EXISTS (
     SELECT 1 FROM orders d
      WHERE d.id <> o.id
        AND d.invoice_number = o.invoice_number
        AND COALESCE(d.invoice_date, d.order_date) = COALESCE(o.invoice_date, o.order_date)
   )
   AND NOT EXISTS (
     SELECT 1 FROM orders n
      WHERE n.id <> o.id
        AND n.order_number = TRIM(o.invoice_number) || ' от ' ||
            to_char(COALESCE(o.invoice_date, o.order_date), 'DD.MM.YYYY')
   );

-- Один счёт не может стать двумя заказами: номер + дата уникальны.
-- Пустые номера (счёт ещё не выставлен) под правило не попадают.
CREATE UNIQUE INDEX IF NOT EXISTS orders_invoice_number_date_uidx
  ON orders (invoice_number, invoice_date)
  WHERE invoice_number IS NOT NULL AND invoice_number <> '';
