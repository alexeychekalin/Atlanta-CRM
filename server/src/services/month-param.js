/* Месяц из query-параметра (?month=YYYY-MM).

   Раньше проверка была регуляркой /^\d{4}-\d{2}$/, и «2026-13» проходил её
   целиком: строка уезжала в Postgres как '2026-13-01', CAST падал, и клиент
   получал 500 вместо данных. Пользователь мог набрать такое в адресе руками
   или после сбоя в ссылке — поэтому месяц проверяем по номеру, а не только
   по форме.

   Возвращает 'YYYY-MM' либо null. null — «фильтра нет»: дашборд показывает
   всё время, как до появления селектора.
*/
function parseMonth(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return value;
}

/** Значение для SQL-параметра: '2026-11' → '2026-11-01'. */
function monthStart(month) {
  return `${month}-01`;
}

module.exports = { parseMonth, monthStart };
