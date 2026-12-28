/* Dashboard Page */
const DashboardPage = {
  activeView: 'general',
  /** Выбранный месяц «2026-11». null — за всё время. */
  month: null,
  /** Поиск по клиентам на вкладке «Руководитель» (переживает перерисовку). */
  _managerQuery: '',
  /** Графики свёрнуты по умолчанию: на телефоне это пол-экрана ради картинки. */
  chartsOpen: false,
  /** «Показать все заказы» под последними заказами. */
  allOrdersOpen: false,
  /** Последние данные «Общего» — нужны при раскрытии графиков без перезапроса. */
  _general: null,

  /** Месяц по умолчанию — текущий: в статистике нужен он, а не «всё время». */
  currentMonth() {
    return PeriodPicker.currentMonth();
  },

  async render() {
    const content = document.getElementById('content-area');
    if (!this.month) this.month = this.currentMonth();

    content.innerHTML = `
      <div class="dash-top">
        <div class="dash-tabs">
          <button class="tab-btn ${this.activeView === 'general' ? 'active' : ''}" onclick="DashboardPage.switchView('general')">📊 Общий</button>
          <button class="tab-btn ${this.activeView === 'manager' ? 'active' : ''}" onclick="DashboardPage.switchView('manager')">👔 Руководитель</button>
        </div>
        ${this._renderPeriodNav()}
      </div>
      <div id="dashboard-content">${Table.loading()}</div>
    `;

    if (this.activeView === 'general') {
      this.renderGeneral();
    } else {
      this.renderManager();
    }
  },

  /** Месяц + стрелки + «за всё время». Один блок на обе вкладки. */
  _renderPeriodNav() {
    const options = PeriodPicker.recentMonths(24, this.currentMonth())
      .map(m => `<option value="${m.month}" ${m.month === this.month ? 'selected' : ''}>${esc(m.label)}</option>`)
      .join('');
    return `
      <div class="period-nav">
        <button type="button" class="period-nav__btn" onclick="DashboardPage.shiftMonth(-1)" title="Предыдущий месяц" aria-label="Предыдущий месяц">←</button>
        <select class="form-control" id="dashboard-month" onchange="DashboardPage.setMonth(this.value)" aria-label="Месяц">
          <option value="" ${this.month ? '' : 'selected'}>За всё время</option>
          ${options}
        </select>
        <button type="button" class="period-nav__btn" onclick="DashboardPage.shiftMonth(1)" title="Следующий месяц" aria-label="Следующий месяц">→</button>
      </div>
    `;
  },

  /** Перерисовать только шапку с периодом — список опций меняется при сдвиге. */
  _refreshPeriodNav() {
    const nav = document.querySelector('#content-area .period-nav');
    if (nav) nav.outerHTML = this._renderPeriodNav();
  },

  shiftMonth(delta) {
    this.month = PeriodPicker.shiftMonth(this.month || this.currentMonth(), delta);
    this._refreshPeriodNav();
    this._reload();
  },

  setMonth(month) {
    this.month = month || null;
    this._reload();
  },

  _reload() {
    if (this.activeView === 'general') this.renderGeneral();
    else this.renderManager();
  },

  switchView(view) {
    this.activeView = view;
    this.render();
  },

  _query() {
    return this.month ? `?month=${encodeURIComponent(this.month)}` : '';
  },

  _periodCaption() {
    return this.month
      ? `Период: <strong>${esc(PeriodPicker.monthLabel(this.month))}</strong>`
      : 'Период: <strong>за всё время</strong>';
  },

  /**
   * Диапазон дат внутри месяца: «01.11 — 30.11». Нужен рядом с заказами:
   * заказ с датой 25.10 в ноябре не появится, сколько ни листай, и человек
   * должен видеть, по какой границе его отсекло.
   */
  _monthRangeCaption() {
    if (!this.month) return '';
    const [y, m] = this.month.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const pad = n => String(n).padStart(2, '0');
    return `${pad(1)}.${pad(m)} — ${pad(last)}.${pad(m)}`;
  },

  async openCommissionDetails() {
    try {
      const response = await API.get('/dashboard/commission' + this._query());
      const rows = response.data || [];
      const section = (kind) => {
        const items = rows.filter(row => kind === 'forecast' ? row.is_forecast : kind === 'waiting' ? row.is_waiting_receipt : kind === 'closed' ? row.is_closed && !row.is_forecast : !row.is_closed && !row.is_waiting_receipt);
        const sum = items.reduce((n, r) => n + Number(r.commission_amount || 0), 0);
        const title = kind === 'closed' ? 'Закрытые сделки' : kind === 'forecast' ? 'Расчётная оплата — не подтверждена' : kind === 'waiting' ? 'Ожидается дата получения товара' : 'Открытые сделки';
        return `<h3>${title} — ${Table.formatMoneyRaw(sum)}</h3>
          ${items.length ? `<div class="table-wrapper"><table class="data-table"><thead><tr><th>Заказ</th><th>Клиент</th><th>Ставка</th><th>Сумма заказа</th><th>Вознаграждение</th><th>Основание</th></tr></thead><tbody>${items.map(r => `<tr><td>${esc(r.order_number)}</td><td>${esc(r.client_name || '—')}</td><td>${esc(r.commission_pct)}%</td><td>${Table.formatMoneyRaw(r.total)}</td><td>${Table.formatMoneyRaw(r.commission_amount)}</td><td>${kind === 'forecast' ? `Ожидается ${r.commission_date ? Table.formatDate(r.commission_date) : ''}` : kind === 'closed' ? 'Закрыта' : kind === 'waiting' ? 'Нет даты получения' : 'Открыта'}</td></tr>`).join('')}</tbody></table></div>` : '<p>Нет сделок</p>'}`;
      };
      Modal.open({ title: 'Вознаграждение по сделкам', wide: true,
        body: `<p>${this._periodCaption()}</p><p class="form-hint">Оплата указывается фактически или расчётно по отсрочке; прогноз не подтверждает поступление денег. Открытые — по дате заказа. Отменённые не показаны. Суммы без НДС.</p>${section('closed')}${section('forecast')}${section('waiting')}${section('open')}`,
        footer: '<button class="btn btn-secondary" onclick="Modal.close()">Закрыть</button>' });
    } catch (err) { Toast.error(err.message); }
  },

  // === Общий дашборд ===
  async renderGeneral() {
    const container = document.getElementById('dashboard-content');
    try {
      const data = await API.get('/dashboard' + this._query());
      const kpi = data.kpi;
      // Продажи — только закрытые сделки: есть дата оплаты или заказ отгружен.
      // Работа в процессе показывается отдельной плиткой, а не подмешивается
      // в сумму: иначе «сколько я продал» завышено на всё, что ещё в работе.
      const closedCount = parseInt(kpi.closed_orders) || 0;
      const closedAmount = Number(kpi.closed_amount) || 0;
      const closedCommission = Number(kpi.closed_commission) || 0;
      const forecastCommission = Number(kpi.forecast_commission) || 0;
      const forecastCount = Number(kpi.forecast_commission_orders) || 0;
      const openCount = parseInt(kpi.open_orders) || 0;
      const openAmount = Number(kpi.open_amount) || 0;
      const unpaid = data.unpaid_clients || [];
      const activeClients = unpaid.length;
      const paidDeals = closedCount;

      // Суммы с НДС считает сервер по фактическому vat_amount каждого заказа;
      // «Ждут закрытия» складываем из списка клиентов — это те же цифры.
      const vatRate = Table.getVATSettings().rate;
      const closedGross = Number(kpi.closed_gross) || 0;
      // НДС на вознаграждение: агент выставляет принципалу счёт на свою
      // услугу, и налог считается от той же ставки, что и в заказах.
      // Округляем до копеек сразу — иначе в подписи всплывут третьи знаки.
      const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
      const commissionGross = round2(closedCommission * (1 + vatRate / 100));
      const openGross = Number(kpi.open_gross) || 0;

      // Сделки, заведённые в этом месяце, но закрытые в другом: в продажи
      // они не попали, в «В работе» их тоже нет — поясняем словами, иначе
      // человек видит заказ в списке и не находит его ни в одной плитке.
      const deferredCount = parseInt(kpi.deferred_orders) || 0;
      const deferredAmount = Number(kpi.deferred_amount) || 0;
      const deferredMonths = parseInt(kpi.deferred_months) || 0;
      const deferredNote = deferredCount > 0
        ? SummaryTiles.deferredNote(
            deferredCount,
            deferredAmount,
            // Если месяц закрытия один — называем его, иначе не гадаем
            deferredMonths === 1 && kpi.deferred_month
              ? PeriodPicker.monthLabel(kpi.deferred_month)
              : '',
            (n, a, b, c) => this._plural(n, a, b, c))
        : '';
      // «Ждут закрытия» — сумма долга по клиентам с НДС.
      const unpaidGross = unpaid.reduce((sum, u) => sum + (Number(u.gross) || 0), 0);
      // Если с НДС и без НДС совпали (НДС нигде не заполнен), строка «с НДС»
      // повторяла бы верхнюю цифру и только занимала место.
      const grossLine = (net, gross) =>
        (Number(gross) > 0 && Math.abs(Number(gross) - Number(net)) >= 0.01 ? Number(gross) : null);
      // «Все заказы» — тот же период, что и дашборд. Если месяц не выбран,
      // это все заказы вообще; список приходит с сервера целиком.
      const allOrders = data.all_orders || data.recent_orders || [];
      const ordersShown = this.allOrdersOpen ? allOrders : data.recent_orders;
      this._general = data;

      container.innerHTML = `
        <div class="report-period">${this._periodCaption()}</div>

        <!-- Те же плотные плитки, что в отчётах: одна цифра — одна плитка.
             «Итого» здесь не нужно: total в базе равен subtotal, а НДС
             начисляется сверху и показан полосой ниже. -->
        <div class="summary-tiles">
          ${SummaryTiles.tile({
            label: 'Продажи',
            value: SummaryTiles.money(closedAmount),
            sub: `${closedCount} ${this._plural(closedCount, 'сделка', 'сделки', 'сделок')}`,
            gross: grossLine(closedAmount, closedGross),
            rate: vatRate,
            tone: 'green',
          })}
          <button type="button" class="summary-tile-button" onclick="DashboardPage.openCommissionDetails()" aria-label="Моё вознаграждение — показать сделки">
          ${SummaryTiles.tile({
            label: 'Моё вознаграждение',
            value: SummaryTiles.money(closedCommission),
            sub: forecastCount > 0 ? `в том числе расчётно ${SummaryTiles.money(forecastCommission)} (${forecastCount})` : 'по датам оплаты и закрытия',
            gross: grossLine(closedCommission, commissionGross),
            rate: vatRate,
            tone: 'violet',
          })}</button>
          ${SummaryTiles.tile({
            label: 'В работе',
            value: SummaryTiles.money(openAmount),
            sub: `${openCount} ${this._plural(openCount, 'сделка', 'сделки', 'сделок')} · вознаграждение без даты ${SummaryTiles.money(Number(kpi.open_commission) || 0)}`,
            gross: grossLine(openAmount, openGross),
            rate: vatRate,
            note: deferredNote,
            tone: 'blue',
          })}
          ${SummaryTiles.tile({
            label: 'Ждут закрытия',
            value: activeClients,
            sub: activeClients
              ? `${this._plural(activeClients, 'клиент', 'клиента', 'клиентов')} с долгом`
              : 'все закрыты',
            gross: grossLine(unpaid.reduce((sum, u) => sum + (Number(u.amount) || 0), 0), unpaidGross),
            rate: vatRate,
            tone: activeClients ? 'amber' : '',
          })}
        </div>

        <!-- Графики в свёрнутой панели: это справочная картинка, а не ответ
             на вопрос «сколько я продал». По умолчанию закрыты — на телефоне
             два графика занимали пол-экрана до самих заказов. -->
        <div class="dash-panel${this.chartsOpen ? ' is-open' : ''}" id="dash-charts">
          <button type="button" class="dash-panel__head" onclick="DashboardPage.toggleCharts()"
                  aria-expanded="${this.chartsOpen ? 'true' : 'false'}" aria-controls="dash-charts-body">
            <span class="dash-panel__chevron" aria-hidden="true">▸</span>
            <span class="dash-panel__title">Графики</span>
            <span class="dash-panel__hint">${data.monthly.length} ${this._plural(data.monthly.length, 'месяц', 'месяца', 'месяцев')} с продажами</span>
          </button>
          <div class="dash-panel__body" id="dash-charts-body">
            <div class="charts-grid">
              <div class="card">
                <div class="card-header">
                  <div class="card-title">Заказы по месяцам</div>
                </div>
                <div class="chart-container">
                  <canvas id="chart-monthly"></canvas>
                </div>
              </div>
              <div class="card">
                <div class="card-header">
                  <div class="card-title">Статусы заказов</div>
                </div>
                <div class="chart-container">
                  <canvas id="chart-statuses"></canvas>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="card" id="dash-orders">
          <div class="card-header">
            <div class="card-title">${this.allOrdersOpen
              ? `Все заказы · ${allOrders.length}`
              : `Последние 5 из ${allOrders.length}`}</div>
            <div class="card-header__side">
              <span class="dash-card-note">${this._rangeNote()}</span>
              ${this._ordersToggle(allOrders.length, data.recent_orders.length)}
            </div>
          </div>
          ${ordersShown.length > 0
            ? this._renderRecentOrders(ordersShown)
            : Table.emptyState('Нет заказов')}
          ${this._foldNote(ordersShown.length, allOrders.length)}
        </div>

        <!-- Кто ещё не закрыт: по клиентам, а не по заказам. Вопрос, ради
             которого дашборд открывают — кому звонить и сколько ждать. -->
        ${(data.unpaid_clients || []).length > 0 ? `
          <div class="card">
            <div class="card-header">
              <div class="card-title">Ждут закрытия</div>
              ${this.month ? `<span class="dash-card-note">${esc(PeriodPicker.monthLabel(this.month))}</span>` : ''}
            </div>
            <div class="table-wrapper dash-desktop-only">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Клиент</th>
                    <th class="text-center">Сделок</th>
                    <th>Старейшая</th>
                    <th class="text-right">Сумма</th>
                    <th class="text-right">Вознаграждение</th>
                  </tr>
                </thead>
                <tbody>
                  ${data.unpaid_clients.map(u => `
                    <tr style="cursor:pointer" onclick="App.navigateTo('client-profile', ${u.client_id})" title="Открыть карточку клиента">
                      <td><strong>${esc(u.client_name) || '—'}</strong></td>
                      <td class="text-center">${u.orders_count}</td>
                      <td style="font-size:0.85rem;color:var(--text-secondary)">${u.oldest_order_date ? Table.formatDate(u.oldest_order_date) : '—'}</td>
                      <td class="text-right" style="font-weight:600">${Table.formatMoney(u.amount)}</td>
                      <td class="text-right" style="color:var(--text-secondary)">${Table.formatMoney(u.commission)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
            <div class="report-list dash-mobile-only">
              ${data.unpaid_clients.map(u => `
                <div class="report-row is-clickable" onclick="App.navigateTo('client-profile', ${u.client_id})">
                  <div class="report-row__top">
                    <span class="report-row__name">${esc(u.client_name) || '—'}</span>
                    <span class="report-row__sum">${Table.formatMoney(u.amount)}</span>
                  </div>
                  <div class="report-row__calc">
                    <span>${u.orders_count} ${this._plural(u.orders_count, 'сделка', 'сделки', 'сделок')}</span>
                    ${u.oldest_order_date ? `<span class="report-row__sep">·</span><span>с ${Table.formatDate(u.oldest_order_date)}</span>` : ''}
                    <span class="report-row__sep">·</span><span>вознаграждение ${Table.formatMoney(u.commission)}</span>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      `;

      // Графики рисуем только в раскрытой панели: в скрытой у canvas нулевая
      // ширина, и диаграмма получилась бы пустой. При раскрытии — перерисуем.
      if (this.chartsOpen) this._drawCharts(data);

    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">${err.message}</div></div>`;
    }
  },

  /** «Ноябрь 2026 · 01.11 — 30.11» — чтобы была видна граница отбора. */
  _rangeNote() {
    if (!this.month) return 'за всё время';
    const range = this._monthRangeCaption();
    return `${esc(PeriodPicker.monthLabel(this.month))}${range ? ` · ${range}` : ''}`;
  },

  /**
   * Кнопка под последними заказами. Если заказов ровно столько же, сколько
   * уместилось в «последние», раскрывать нечего — кнопку не показываем.
   * Аргумент total приходит из данных, а не считается снова.
   */
  _ordersToggle(total, recentCount) {
    if (total <= recentCount) return '';
    return this.allOrdersOpen
      ? `<button type="button" class="btn btn-secondary btn-sm dash-orders-toggle" onclick="DashboardPage.toggleAllOrders()">Свернуть</button>`
      : `<button type="button" class="btn btn-secondary btn-sm dash-orders-toggle" onclick="DashboardPage.toggleAllOrders()">Показать все ${total} →</button>`;
  },

  /**
   * Раскрыть/свернуть полный список. Данные уже пришли вместе с дашбордом,
   * поэтому повторного запроса нет — только перерисовка блока заказов.
   * Страницу не перерисовываем целиком: иначе слетит прокрутка и панель
   * графиков схлопнется обратно.
   */
  toggleAllOrders() {
    this.allOrdersOpen = !this.allOrdersOpen;
    const data = this._general;
    if (!data) return;
    const card = document.getElementById('dash-orders');
    if (!card) return;

    const allOrders = data.all_orders || data.recent_orders || [];
    const ordersShown = this.allOrdersOpen ? allOrders : data.recent_orders;
    this._paintOrders(card, ordersShown);
  },

  /** Перерисовывает только карточку заказов — шапку с кнопкой и список. */
  _paintOrders(card, orders) {
    const recentCount = (this._general?.recent_orders || []).length;
    const total = (this._general?.all_orders || []).length;
    card.innerHTML = `
      <div class="card-header">
        <div class="card-title">${this.allOrdersOpen
          ? `Все заказы · ${total}`
          : `Последние 5 из ${total}`}</div>
        <div class="card-header__side">
          <span class="dash-card-note">${this._rangeNote()}</span>
          ${this._ordersToggle(total, recentCount)}
        </div>
      </div>
      ${orders.length > 0
        ? this._renderRecentOrders(orders)
        : Table.emptyState('Нет заказов')}
      ${this._foldNote(orders.length, total)}
    `;
  },

  /**
   * Подпись под свёрнутым списком: «Ещё 2 заказа — нажмите, чтобы показать».
   * Без неё человек видит пять строк, не находит свой заказ и решает, что
   * его нет, хотя он посчитан в плитке и лежит в списке целиком.
   */
  _foldNote(shown, total) {
    if (this.allOrdersOpen || total <= shown) return '';
    const rest = total - shown;
    return `<button type="button" class="dash-fold-note" onclick="DashboardPage.toggleAllOrders()">
      Ещё ${rest} ${this._plural(rest, 'заказ', 'заказа', 'заказов')} ${this._plural(rest, 'не показан', 'не показаны', 'не показаны')} — показать все
    </button>`;
  },

  /**
   * Рисует оба графика по последним данным. Вызывается только когда панель
   * раскрыта: у скрытого canvas нулевая ширина.
   */
  _drawCharts(data) {
    if (!data) return;
    const monthly = data.monthly || [];
    if (monthly.length > 0) {
      Charts.drawBarChart('chart-monthly', monthly.map(m => ({
        label: m.month_label || m.month,
        value: parseFloat(m.amount),
      })));
    }

    const kpi = data.kpi || {};
    const statusData = [
      { key: 'new', label: 'Новые', value: parseInt(kpi.new_orders) || 0 },
      { key: 'in_progress', label: 'В работе', value: parseInt(kpi.in_progress_orders) || 0 },
      { key: 'paid', label: 'Оплачены', value: parseInt(kpi.paid_orders) || 0 },
      { key: 'completed', label: 'Отгружены', value: parseInt(kpi.completed_orders) || 0 },
      { key: 'cancelled', label: 'Отменены', value: parseInt(kpi.cancelled_orders) || 0 },
    ].filter(d => d.value > 0);

    if (statusData.length > 0) {
      Charts.drawDonutChart('chart-statuses', statusData);
    }
  },

  /**
   * Раскрыть/свернуть графики. Состояние запоминаем в флаге, а не читаем из
   * DOM: перерисовка по смене месяца вернёт панель в то же положение.
   * Рисуем в следующем кадре — браузер должен сначала разложить панель,
   * иначе canvas всё ещё нулевой ширины.
   */
  toggleCharts() {
    this.chartsOpen = !this.chartsOpen;
    const panel = document.getElementById('dash-charts');
    if (!panel) return;
    panel.classList.toggle('is-open', this.chartsOpen);
    const head = panel.querySelector('.dash-panel__head');
    if (head) head.setAttribute('aria-expanded', this.chartsOpen ? 'true' : 'false');
    if (this.chartsOpen) {
      requestAnimationFrame(() => this._drawCharts(this._general));
    }
  },

  /** Последние заказы: на узком экране — строки-карточки, на широком — таблица.
   *  Прячем таблицу и дублируем данные карточками; так одно и то же
   *  содержимое читается и там, и там без горизонтального скролла. */
  _renderRecentOrders(orders) {
    return `
      <div class="table-wrapper dash-desktop-only">
        <table class="data-table">
          <thead>
            <tr>
              <th>№ заказа</th>
              <th>Дата</th>
              <th>Клиент</th>
              <th>Статус</th>
              <th>Закрыта</th>
              <th class="text-right">Без НДС</th>
              <th class="text-right">С НДС</th>
            </tr>
          </thead>
          <tbody>
            ${orders.map(o => `
              <tr style="cursor:pointer" onclick="OrdersPage.viewOrder(${o.id})" title="Нажмите для просмотра заказа">
                <td class="font-mono">${esc(o.order_number)}</td>
                <td>${Table.formatDate(o.order_date)}</td>
                <td>${esc(o.client_name) || '—'}</td>
                <td>${Table.statusBadge(o.status)}</td>
                <td style="font-size:0.85rem;color:${o.is_closed ? 'var(--accent-teal)' : 'var(--text-muted)'}">${o.is_closed ? 'да' : '—'}</td>
                <td class="text-right">${Table.formatMoneyRaw(o.total)}</td>
                <td class="text-right" style="font-weight:600">${Table.formatMoneyRaw(o.gross ?? o.total)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="report-list dash-mobile-only">
        ${orders.map(o => `
          <div class="report-row is-clickable" onclick="OrdersPage.viewOrder(${o.id})" title="Нажмите для просмотра заказа">
            <div class="report-row__top">
              <span class="report-row__name font-mono">${esc(o.order_number)}</span>
              <span class="report-row__sum">${Table.formatMoneyRaw(o.gross ?? o.total)}</span>
            </div>
            <div class="report-row__mid">${esc(o.client_name) || '—'}</div>
            <div class="report-row__calc">
              ${Table.statusBadge(o.status)}
              <span>${Table.formatDate(o.order_date)}</span>
              ${o.is_closed ? '<span class="report-row__tag">закрыта</span>' : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  },

  // === Дашборд руководителя ===
  async renderManager() {
    const container = document.getElementById('dashboard-content');
    try {
      const data = await API.get('/dashboard/clients' + this._query());
      const clients = data.clients;
      const statusStats = data.status_stats;

      // Считаем суммарные KPI
      const totalOrders = clients.reduce((s, c) => s + parseInt(c.total_orders), 0);
      const totalAmount = clients.reduce((s, c) => s + parseFloat(c.total_amount), 0);
      const totalCommission = clients.reduce((s, c) => s + parseFloat(c.total_commission), 0);
      const withStatus = clients.filter(c => c.status_name).length;
      const activeClients = clients.filter(c => parseInt(c.total_orders) > 0).length;

      container.innerHTML = `
        <div class="report-period">${this._periodCaption()}</div>

        <!-- Те же плитки, что на «Общем»: Оборот и Вознаграждение больше не
             повторяют друг друга формулировкой «Сумма заказов»/«Итого»,
             вместо них — то, чего на экране не было: активные клиенты
             и доля вознаграждения. -->
        <div class="summary-tiles">
          ${SummaryTiles.tile({
            label: 'Клиентов',
            value: data.total_clients,
            sub: `со статусом: ${withStatus}`,
            tone: 'amber',
          })}
          ${SummaryTiles.tile({
            label: 'С заказами',
            value: activeClients,
            sub: this.month ? 'за выбранный месяц' : 'за всё время',
            tone: 'blue',
          })}
          ${SummaryTiles.tile({
            label: 'Оборот',
            value: Table.formatMoneyRaw(totalAmount),
            sub: `${totalOrders} ${this._plural(totalOrders, 'заказ', 'заказа', 'заказов')}`,
            tone: 'green',
          })}
          ${SummaryTiles.tile({
            label: 'Вознаграждение',
            value: Table.formatMoneyRaw(totalCommission),
            sub: 'по заказам; с отсрочкой — по оплате или расчётной дате',
            tone: 'violet',
          })}
        </div>

        <!-- Статусы клиентов -->
        ${statusStats.length > 0 ? `
          <div class="card mb-2">
            <div class="card-header"><div class="card-title">Статусы клиентов</div></div>
            <div class="report-statuses">
              ${statusStats.map(s => `
                <div class="badge" style="background:${s.color}15;border-color:${s.color}30;color:${s.color}">
                  <span class="dash-dot" style="background:${esc(s.color)}"></span>
                  ${esc(s.name)}: <strong>${s.count}</strong>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <!-- Клиенты -->
        <div class="card">
          <div class="card-header">
            <div class="card-title">Клиенты</div>
            <input type="text" class="form-control dash-search" id="manager-client-search"
                   placeholder="Поиск..." value="${esc(this._managerQuery)}">
          </div>
          <div id="manager-clients-table">
            ${this._renderManagerTable(clients)}
          </div>
        </div>
      `;

      // Поиск
      const search = document.getElementById('manager-client-search');
      if (search) {
        search.addEventListener('input', (e) => {
          this._managerQuery = e.target.value;
          const q = this._managerQuery.toLowerCase();
          const filtered = clients.filter(c =>
            c.name.toLowerCase().includes(q) ||
            (c.phone || '').toLowerCase().includes(q) ||
            (c.email || '').toLowerCase().includes(q) ||
            (c.status_name || '').toLowerCase().includes(q)
          );
          document.getElementById('manager-clients-table').innerHTML = this._renderManagerTable(filtered);
        });
      }

    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">${err.message}</div></div>`;
    }
  },

  /** Тот же список клиентов: таблица на широком, карточки на телефоне. */
  _renderManagerTable(clients) {
    const q = (this._managerQuery || '').trim().toLowerCase();
    if (q) {
      clients = clients.filter(c =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.status_name || '').toLowerCase().includes(q)
      );
    }
    if (clients.length === 0) return Table.emptyState('Нет клиентов');

    return `
      <div class="table-wrapper dash-desktop-only">
        <table class="data-table">
          <thead>
            <tr>
              <th></th>
              <th>Клиент</th>
              <th>Статус</th>
              <th class="text-center">Заказов</th>
              <th class="text-right">Сумма</th>
              <th class="text-right">Вознаграждение</th>
              <th>Посл. заказ</th>
              <th class="text-right" style="width:30px"></th>
            </tr>
          </thead>
          <tbody>
            ${clients.map(c => {
              const activeOrders = parseInt(c.new_orders) + parseInt(c.in_progress_orders);
              return `
                <tr style="cursor:pointer" onclick="App.navigateTo('client-profile', ${c.id})">
                  <td>${this._avatar(c)}</td>
                  <td>
                    <div style="font-weight:600">${esc(c.name)}</div>
                    <div style="font-size:0.75rem;color:var(--text-muted)">${esc(c.phone || c.email || '')}</div>
                  </td>
                  <td>${this._statusBadge(c)}</td>
                  <td class="text-center">
                    <span style="font-weight:600">${c.total_orders}</span>
                    ${activeOrders > 0 ? `<span style="font-size:0.7rem;color:var(--accent-teal);margin-left:4px">(${activeOrders} акт.)</span>` : ''}
                  </td>
                  <td class="text-right" style="font-weight:600">${Table.formatMoney(c.total_amount)}</td>
                  <td class="text-right" style="color:var(--accent-teal)">${Table.formatMoney(c.total_commission)}</td>
                  <td style="font-size:0.85rem;color:var(--text-secondary)">${c.last_order_date ? Table.formatDate(c.last_order_date) : '—'}</td>
                  <td class="text-right">
                    ${this._chevron()}
                  </td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>

      <div class="report-list dash-mobile-only">
        ${clients.map(c => {
          const activeOrders = parseInt(c.new_orders) + parseInt(c.in_progress_orders);
          return `
            <div class="report-row is-clickable" onclick="App.navigateTo('client-profile', ${c.id})">
              <div class="report-row__top">
                <span class="report-row__name">${esc(c.name)}</span>
                <span class="report-row__sum">${Table.formatMoney(c.total_amount)}</span>
              </div>
              <div class="report-row__calc">
                ${this._statusBadge(c)}
                <span>${c.total_orders} ${this._plural(c.total_orders, 'заказ', 'заказа', 'заказов')}</span>
                ${activeOrders > 0 ? `<span class="report-row__tag">${activeOrders} в работе</span>` : ''}
              </div>
              <div class="report-row__calc">
                <span>вознаграждение ${Table.formatMoney(c.total_commission)}</span>
                ${c.last_order_date ? `<span class="report-row__sep">·</span><span>посл. ${Table.formatDate(c.last_order_date)}</span>` : ''}
                ${c.phone ? `<span class="report-row__sep">·</span><span>${esc(c.phone)}</span>` : ''}
              </div>
            </div>`;
        }).join('')}
      </div>
    `;
  },

  _avatar(c) {
    if (c.avatar_path) {
      return `<img src="${esc(c.avatar_path)}" alt="" style="width:36px;height:36px;object-fit:cover;border-radius:50%">`;
    }
    return `<div style="width:36px;height:36px;border-radius:50%;background:linear-gradient(135deg,#14b8a6,#3b82f6);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:0.85rem">${esc((c.name || '?').charAt(0).toUpperCase())}</div>`;
  },

  _statusBadge(c) {
    if (!c.status_name) return '<span class="dash-muted">—</span>';
    return `<span class="badge" style="background:${c.status_color}15;border-color:${c.status_color}30;color:${c.status_color}">
      <span class="dash-dot" style="background:${esc(c.status_color)}"></span>${esc(c.status_name)}
    </span>`;
  },

  _chevron() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16" style="color:var(--text-muted)"><polyline points="9 18 15 12 9 6"/></svg>';
  },

  /** Русские окончания — как в отчётах. */
  _plural(n, one, few, many) {
    const num = Math.abs(Number(n) || 0) % 100;
    const last = num % 10;
    if (num > 10 && num < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  },
};
