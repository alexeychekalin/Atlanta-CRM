-- УПД (универсальный передаточный документ) в заказе.
-- Один финальный файл на заказ: при исправлениях менеджер заменяет файл,
-- хранить историю версий не нужно. Путь к файлу — как у счёта, в uploads.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS upd_path VARCHAR(500);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS upd_number VARCHAR(100);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS upd_date DATE;
