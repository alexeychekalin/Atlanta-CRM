-- Старые заказы не меняют условия; для действующего заказа их можно применить вручную.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS payment_delay_days INTEGER NOT NULL DEFAULT 0 CHECK (payment_delay_days BETWEEN 0 AND 365);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_delay_days INTEGER NOT NULL DEFAULT 0 CHECK (payment_delay_days BETWEEN 0 AND 365);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_received_date DATE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS expected_payment_date DATE;
