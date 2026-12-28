/* Ставка вознаграждения агента — одно правило на весь сервер.

 * Раньше ставка жила на агенте, и это неверно: у одного агента с разными
 * клиентами условия разные. Одному 7%, другому 12%, остальным — 10%.
 *
 * Порядок поиска:
 *   1. ставка пары «агент + клиент» из agent_client_rates;
 *   2. ставка агента из principals.agent_commission_pct;
 *   3. 10% — значение по умолчанию из DEFAULT_RATE.
 *
 * Правило в одном месте, чтобы заказ, КП и пересчёт не разошлись в цифрах:
 * расхождение на десятые доли процента потом ищут в бухгалтерии.
 */

const DEFAULT_RATE = 10;

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/**
 * Ставка для пары «агент + клиент», в процентах.
 * runner — клиент БД внутри транзакции; иначе берётся общий пул.
 */
async function agentRate(principalId, clientId, runner = null) {
  const database = runner || require('../db');

  // Клиента может не быть (КП без клиента) — тогда действует ставка агента.
  if (principalId && clientId) {
    const pair = await database.query(
      `SELECT commission_pct FROM agent_client_rates
        WHERE principal_id = $1 AND client_id = $2`,
      [principalId, clientId]
    );
    if (pair.rows.length > 0) {
      return { pct: Number(pair.rows[0].commission_pct) || 0, source: 'client' };
    }
  }

  if (principalId) {
    const agent = await database.query(
      'SELECT agent_commission_pct FROM principals WHERE id = $1',
      [principalId]
    );
    if (agent.rows.length > 0) {
      const pct = Number(agent.rows[0].agent_commission_pct);
      // Ставка 0 — это осознанное «работаем без вознаграждения», а не
      // отсутствие настройки. Поэтому проверяем именно на NaN.
      if (!Number.isNaN(pct)) return { pct, source: 'agent' };
    }
  }

  return { pct: DEFAULT_RATE, source: 'default' };
}

/** Сколько составит вознаграждение с суммы. */
function commissionFor(subtotal, pct) {
  return round2((Number(subtotal) || 0) * (Number(pct) || 0) / 100);
}

module.exports = { DEFAULT_RATE, agentRate, commissionFor, round2 };
