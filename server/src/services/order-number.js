/* Номер заказа = номер счёта и дата счёта.
 *
 * Внутри CRM раньше жил номер вида ORD-0001, но он нигде, кроме CRM, не
 * используется: ни в счёте, ни в УПД, ни в переписке с клиентом. Менеджер
 * всё равно называет заказ по счёту. Поэтому номер заказа собирается из
 * того, что менеджер и так вписывает: «1809 от 20.11.2026».
 *
 * Модуль без зависимостей от БД: и маршруты, и тесты используют одно и то
 * же правило — иначе список и карточка показывали бы номер по-разному.
 */

/** Русские месяцы в родительном падеже — как в документах. */
const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

/** Подпись для заказа, у которого счёт ещё не выставлен. */
const NO_INVOICE = 'б/н';

/** Приводит дату к 'YYYY-MM-DD'. Принимает Date, ISO-строку и дату из PG. */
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
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const ru = text.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})/);
  if (ru) {
    const d = ru[1].padStart(2, '0');
    const m = ru[2].padStart(2, '0');
    return `${ru[3]}-${m}-${d}`;
  }
  return '';
}

/** '2026-11-20' → '20.11.2026'. Пусто → пусто. */
function formatDate(value) {
  const iso = isoDate(value);
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** '2026-11-20' → '20 ноября 2026'. Для письма и устной речи. */
function formatDateLong(value) {
  const iso = isoDate(value);
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/**
 * Номер заказа по счёту.
 * @param {string|null} invoiceNumber — как вписал менеджер («1809», «СЧ-001»)
 * @param {string|Date|null} invoiceDate — дата выставления счёта
 * @returns {string} «1809 от 20.11.2026», «1809» или «б/н от 20.11.2026»
 */
function orderNumber(invoiceNumber, invoiceDate) {
  const number = String(invoiceNumber === null || invoiceNumber === undefined ? '' : invoiceNumber).trim();
  const date = formatDate(invoiceDate);
  const head = number || NO_INVOICE;
  return date ? `${head} от ${date}` : head;
}

/** Счёт ещё не выставлен: номер заказа — «б/н», а не «б/н от <пусто>». */
function isProvisional(invoiceNumber) {
  return !String(invoiceNumber === null || invoiceNumber === undefined ? '' : invoiceNumber).trim();
}

module.exports = {
  NO_INVOICE,
  isoDate,
  formatDate,
  formatDateLong,
  orderNumber,
  isProvisional,
};
