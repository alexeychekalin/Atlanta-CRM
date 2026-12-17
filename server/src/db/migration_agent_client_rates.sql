-- =============================================
-- Ставка вознаграждения на паре «агент + клиент»
-- =============================================
--
-- По умолчанию агент получает 10% от суммы заказа. Но с отдельным клиентом
-- условия могут быть свои: одному 7%, другому 12%. Ставка живёт на паре,
-- а не на агенте — иначе пришлось бы заводить копию агента под каждый договор.
--
-- Записи нет — работает ставка агента из principals.agent_commission_pct,
-- а если и её нет, то 10%. Поэтому таблица заполняется только исключениями,
-- и заводить строки на каждую пару не нужно.

CREATE TABLE IF NOT EXISTS agent_client_rates (
    id SERIAL PRIMARY KEY,
    principal_id INT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    client_id INT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    commission_pct NUMERIC(5,2) NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    -- Одна ставка на пару: вторую строку та же пара не заведёт.
    CONSTRAINT agent_client_rates_pair_uq UNIQUE (principal_id, client_id),
    CONSTRAINT agent_client_rates_pct_chk CHECK (commission_pct >= 0 AND commission_pct <= 100)
);

-- Поиск ставки идёт всегда парой — по нему и индекс.
CREATE INDEX IF NOT EXISTS agent_client_rates_pair_idx
    ON agent_client_rates(principal_id, client_id);
