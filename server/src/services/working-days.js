/* Производственный календарь РФ, пятидневная неделя. Сокращённый день — рабочий.
 * Источники: постановления Правительства №1466 от 24.09.2025 и №1187 от 17.09.2026,
 * https://duma.gov.ru/news/62123/ и https://duma.gov.ru/news/64101/.
 * Годы необходимо обновлять после утверждения. Не угадываем неизвестный календарь.
 */
const YEARS = {
  2026: { holidays: ['01-01','01-02','01-03','01-04','01-05','01-06','01-07','01-08','01-09','02-23','03-08','03-09','05-01','05-09','05-11','06-12','11-04','12-31'], workdays: [] },
  2027: { holidays: ['01-01','01-02','01-03','01-04','01-05','01-06','01-07','01-08','02-22','02-23','03-08','05-01','05-03','05-09','05-10','06-12','06-14','11-04','11-05','12-31'], workdays: ['02-20'] },
};

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function validDelay(value) {
  return typeof value !== 'boolean' && /^\d{1,3}$/.test(String(value)) && Number(value) <= 365;
}
function dueDate(received, delay) {
  if (!validDate(received)) throw new Error('Укажите корректную дату поступления на склад заказчика');
  if (!validDelay(delay) || Number(delay) < 1) throw new Error('Отсрочка должна составлять от 1 до 365 рабочих дней');
  const date = new Date(received + 'T00:00:00Z');
  let remaining = Number(delay);
  if (!YEARS[date.getUTCFullYear()]) throw new Error(`Производственный календарь на ${date.getUTCFullYear()} год не загружен`);
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const year = date.getUTCFullYear(), calendar = YEARS[year];
    if (!calendar) throw new Error(`Производственный календарь на ${year} год не загружен. Расчёт невозможен до его обновления.`);
    const md = date.toISOString().slice(5, 10), weekday = date.getUTCDay();
    if (calendar.workdays.includes(md) || ((weekday !== 0 && weekday !== 6) && !calendar.holidays.includes(md))) remaining--;
  }
  return date.toISOString().slice(0, 10);
}
module.exports = { validDate, validDelay, dueDate, YEARS };
