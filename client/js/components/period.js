/* Период для отчётов и дашборда: месяц-селектор + произвольный диапазон.

   Один и тот же код в двух местах (Отчёты и Дашборд), поэтому вынесен
   в хелпер. Месяц задаётся строкой «2026-11» — это же значение отдаёт
   <input type="month">, так что нативный выбор и наши стрелки совместимы.

   Диапазон считается включительно: «2026-11» → с 1 по 30 ноября.
   Даты — строками YYYY-MM-DD, как ждёт API (?date_from=&date_to=).
*/
(function () {
  /** 'YYYY-MM' → { from: 'YYYY-MM-01', to: 'YYYY-MM-<последний день>' } */
  function monthRange(month) {
    const value = String(month || '').trim();
    if (!/^\d{4}-\d{2}$/.test(value)) return null;
    const [year, mon] = value.split('-').map(Number);
    if (mon < 1 || mon > 12) return null;
    // День 0 следующего месяца — последний день текущего
    const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
    return {
      from: `${value}-01`,
      to: `${value}-${String(lastDay).padStart(2, '0')}`,
    };
  }

  /** Текущий месяц в формате YYYY-MM (по местному времени пользователя). */
  function currentMonth(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  /** Сдвиг месяца: −1 предыдущий, +1 следующий. */
  function shiftMonth(month, delta) {
    const value = String(month || '').trim();
    if (!/^\d{4}-\d{2}$/.test(value)) return currentMonth();
    const [year, mon] = value.split('-').map(Number);
    const date = new Date(year, mon - 1 + Number(delta || 0), 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  /** «2026-11» → «Ноябрь 2026». Для подписи в шапке и списке. */
  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

  function monthLabel(month) {
    const value = String(month || '').trim();
    if (!/^\d{4}-\d{2}$/.test(value)) return '';
    const [year, mon] = value.split('-').map(Number);
    return `${MONTHS[mon - 1]} ${year}`;
  }

  /** Последние n месяцев до текущего включительно, новые сверху. */
  function recentMonths(n = 12, from = currentMonth()) {
    const out = [];
    let value = from;
    for (let i = 0; i < n; i += 1) {
      out.push({ month: value, label: monthLabel(value) });
      value = shiftMonth(value, -1);
    }
    return out;
  }

  /** Разбор диапазона: месяц важнее ручных дат. */
  function resolveRange({ month, from, to }) {
    const range = month ? monthRange(month) : null;
    if (range) return { ...range, month, mode: 'month' };
    return { from: from || '', to: to || '', month: null, mode: 'range' };
  }

  window.PeriodPicker = {
    monthRange, currentMonth, shiftMonth, monthLabel, recentMonths, resolveRange,
  };
})();
