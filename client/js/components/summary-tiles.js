/* Summary tiles — плотный блок ключевых цифр для отчётов и дашборда.

   Зачем не `.kpi-grid`: она рассчитана на 4 крупные карточки-витрины
   (minmax(220px) + отступы 20px/24px). В отчётах четвёртая карточка дублировала
   вторую — `orders.total` в базе равен `subtotal` (НДС не входит в total,
   начисляется сверху и показывается в скобках). Плюс `formatMoney()` по
   умолчанию добавляет «(26 006 ₽ с НДС)» прямо в значение — на телефоне это
   превращалось в две строки мелкого текста в каждой карточке.

   Здесь: сумма без НДС крупно, НДС и сумма с НДС — одной строкой ниже.
   То же содержимое, но без повторов и вдвое меньше высоты.

   Разметка:
     <div class="summary-tiles">
       <div class="summary-tile">...</div>
     </div>
   Полоса налогов идёт отдельной строкой на всю ширину через .summary-strip.
*/
const SummaryTiles = {
  /** Деньги без «с НДС» в скобках: в плотных плитках НДС показан отдельно. */
  money(value) {
    return Table.formatMoneyRaw(value);
  },

  /**
   * Сумма с НДС: «с НДС 148 386 ₽». Считается по фактическому vat_amount
   * заказа, а не умножением на ставку из настроек — у части заказов НДС
   * мог быть нулевым или считаться по другой ставке.
   */
  grossCaption(gross, rate) {
    const pct = Number(rate) || Number(Table.getVATSettings().rate) || 0;
    const label = pct ? `с НДС ${pct}%` : 'с НДС';
    return `${label} — ${this.money(gross)}`;
  },

  /**
   * Одна плитка: подпись, значение, мелкая приписка.
   * `gross` — сумма с НДС, показывается последней строкой: именно её
   * называют, когда спрашивают «на сколько продал». Основная цифра
   * остаётся без НДС, чтобы не смешивать базу и налог.
   */
  tile({ label, value, sub = '', gross = null, rate = 0, tone = '', icon = '' }) {
    const hasGross = gross !== null && gross !== '' && isFinite(Number(gross));
    return `
      <div class="summary-tile${tone ? ` summary-tile--${tone}` : ''}">
        <div class="summary-tile__label">${icon ? `<span class="summary-tile__icon">${icon}</span>` : ''}${esc(label)}</div>
        <div class="summary-tile__value">${value}</div>
        ${sub ? `<div class="summary-tile__sub">${sub}</div>` : ''}
        ${hasGross ? `<div class="summary-tile__gross">${this.grossCaption(gross, rate)}</div>` : ''}
      </div>
    `;
  },

  /**
   * Подпись НДС: «в т.ч. НДС 22% — 4 754,64 ₽».
   * rate берём из фактических данных, если он есть, иначе из настроек.
   */
  vatCaption(rate, amount) {
    const pct = Number(rate) || Number(Table.getVATSettings().rate) || 0;
    if (!pct) return '';
    return `в т.ч. НДС ${pct}% — ${this.money(amount)}`;
  },

  /** Полоса под плитками: оборот без НДС → НДС → с НДС.
   *  На дашборде не используется — там сумма с НДС стоит в самой плитке. */
  vatStrip({ net, vat, gross, rate }) {
    const pct = Number(rate) || Number(Table.getVATSettings().rate) || 0;
    if (!pct || !Number(vat)) return '';
    return `
      <div class="summary-strip">
        <span class="summary-strip__item"><span class="summary-strip__label">Без НДС</span> ${this.money(net)}</span>
        <span class="summary-strip__sep">+</span>
        <span class="summary-strip__item"><span class="summary-strip__label">НДС ${pct}%</span> ${this.money(vat)}</span>
        <span class="summary-strip__sep">=</span>
        <span class="summary-strip__item summary-strip__item--total"><span class="summary-strip__label">С НДС</span> ${this.money(gross)}</span>
      </div>
    `;
  },

  /** Средний чек: 0 заказов → прочерк, а не деление на ноль. */
  average(total, count) {
    const n = Number(count) || 0;
    if (!n) return '—';
    return this.money(Number(total) / n);
  },

  /** Доля отменённых в процентах — одна цифра вместо ещё одной строки. */
  cancelledShare(cancelled, total) {
    const all = Number(total) || 0;
    if (!all) return '0%';
    return `${Math.round((Number(cancelled) || 0) / all * 100)}%`;
  },

  /** Проценты по-русски: «9,3 %», а не «9.3%». */
  percent(value, digits = 1) {
    const num = Number(value);
    if (!isFinite(num)) return '—';
    return `${num.toLocaleString('ru-RU', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })} %`;
  },
};

window.SummaryTiles = SummaryTiles;
