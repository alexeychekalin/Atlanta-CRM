-- Предложения сохраняются независимо от применения/отката кода сравнения.
-- Нельзя случайно удалить их вместе с изделием или исполнением.
CREATE TABLE IF NOT EXISTS component_price_offers (
  id SERIAL PRIMARY KEY,
  component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
  modification_id INTEGER REFERENCES component_modifications(id) ON DELETE RESTRICT,
  seller VARCHAR(200) NOT NULL,
  price NUMERIC(14,2) NOT NULL CHECK (price > 0),
  url VARCHAR(2000) NOT NULL,
  price_type VARCHAR(30) NOT NULL DEFAULT 'unknown' CHECK (price_type IN ('retail', 'small_wholesale', 'wholesale', 'other', 'unknown')),
  offered_article VARCHAR(200),
  notes TEXT,
  checked_on DATE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_component_price_offers_scope ON component_price_offers(component_id, modification_id);
