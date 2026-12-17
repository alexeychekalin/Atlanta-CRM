/* Когда сделка считается закрытой.
 *
 * Деньги по сделке пришли — это дата оплаты. Но бухгалтер не всегда
 * говорит, пришли деньги, зато отгрузку менеджер знает всегда. Поэтому
 * сделка закрыта, если есть ЛЮБОЕ из двух:
 *   • дата оплаты (payment_date);
 *   • статус «Отгружен» (completed) — раньше он назывался «Выполнен».
 *
 * Отмена закрытием не считается, даже если у заказа случайно осталась дата
 * оплаты: отменённый заказ в продажи не идёт.
 *
 * Правило живёт в одном модуле: дашборд, отчёты и карточки считают продажи
 * одинаково, иначе «сколько я продал» на разных экранах не сойдётся.
 */

/** Статусы, которыми сделка закрывается. */
const CLOSED_STATUSES = ['completed'];

/** SQL-выражение «сделка закрыта». Только для запросов по таблице orders. */
const CLOSED_SQL = `(o.status <> 'cancelled' AND (o.payment_date IS NOT NULL OR o.status = 'completed'))`;

/** SQL-выражение даты закрытия. Для периода «продажи за месяц». */
const CLOSED_AT_SQL = `COALESCE(o.payment_date, o.closed_at, o.order_date)`;

/**
 * Момент закрытия заказа в JS — тот же порядок, что в SQL.
 * @returns {string|null} 'YYYY-MM-DD' или null, если сделка не закрыта
 */
function closedAt(order) {
  if (!order || order.status === 'cancelled') return null;
  const paid = isoDate(order.payment_date);
  if (paid) return paid;
  if (CLOSED_STATUSES.includes(order.status)) {
    return isoDate(order.closed_at) || isoDate(order.order_date) || null;
  }
  return null;
}

/** Закрыта ли сделка. */
function isClosed(order) {
  return closedAt(order) !== null;
}

/** 'YYYY-MM-DD' из Date или строки; пусто → ''. */
function isoDate(value) {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const text = String(value);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : '';
}

/**
 * Дата закрытия для записи в БД при сохранении заказа.
 *
 * Ставится один раз: если сделка уже закрыта, дата не двигается — иначе
 * правка комментария через месяц переносила бы сделку в другой месяц.
 * Переоткрыли (сняли дату оплаты и статус) — дата сбрасывается, и при
 * следующем закрытии поставится новая.
 *
 * @param {{status?: string, payment_date?: string|null, closed_at?: string|null}} next
 *        итоговые значения полей после сохранения
 * @returns {string|null}
 */
function closedAtForSave(next) {
  const status = next.status || 'new';
  if (status === 'cancelled') return null;
  const paid = isoDate(next.payment_date);
  const already = isoDate(next.closed_at);
  if (paid) return paid;
  if (CLOSED_STATUSES.includes(status)) return already || isoDate(new Date());
  return null;
}

module.exports = {
  CLOSED_STATUSES,
  CLOSED_SQL,
  CLOSED_AT_SQL,
  closedAt,
  closedAtForSave,
  isClosed,
  isoDate,
};
