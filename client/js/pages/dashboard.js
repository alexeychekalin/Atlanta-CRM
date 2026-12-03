/* Dashboard Page */
const DashboardPage = {
  activeView: 'general',
  /** Выбранный месяц «2026-11». null — за всё время. */
  month: null,
  /** Поиск по клиентам на вкладке «Руководитель» (переживает перерисовку). */
  _managerQuery: '',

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
      const openCount = parseInt(kpi.open_orders) || 0;
      const openAmount = Number(kpi.open_amount) || 0;
      const activeClients = (data.unpaid_clients || []).length;
      const paidDeals = closedCount;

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
            tone: 'green',
          })}
          ${SummaryTiles.tile({
            label: 'Моё вознаграждение',
            value: SummaryTiles.money(closedCommission),
            sub: closedAmount > 0
              ? `${SummaryTiles.percent(closedCommission / closedAmount * 100)} от продаж`
              : 'нет закрытых сделок',
            tone: 'violet',
          })}
          ${SummaryTiles.tile({
            label: 'В работе',
            value: SummaryTiles.money(openAmount),
            sub: `${openCount} ${this._plural(openCount, 'сделка', 'сделки', 'сделок')} · ещё ${SummaryTiles.money(Number(kpi.open_commission) || 0)}`,
            tone: 'blue',
          })}
          ${SummaryTiles.tile({
            label: 'Ждут закрытия',
            value: activeClients,
            sub: activeClients
              ? `${this._plural(activeClients, 'клиент', 'клиента', 'клиентов')} с долгом`
              : 'все закрыты',
            tone: activeClients ? 'amber' : '',
          })}
        </div>
        ${SummaryTiles.vatStrip({
          net: closedAmount,
          vat: Number(kpi.closed_vat) || 0,
          gross: closedAmount + (Number(kpi.closed_vat) || 0),
          rate: Table.getVATSettings().rate,
        })}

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

        <div class="card">
          <div class="card-header">
            <div class="card-title">Последние заказы</div>
            ${this.month ? `<span class="dash-card-note">${esc(PeriodPicker.monthLabel(this.month))}</span>` : ''}
          </div>
          ${data.recent_orders.length > 0
            ? this._renderRecentOrders(data.recent_orders)
            : Table.emptyState('Нет заказов')}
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

      // Рисуем графики
      if (data.monthly.length > 0) {
        Charts.drawBarChart('chart-monthly', data.monthly.map(m => ({
          label: m.month_label || m.month,
          value: parseFloat(m.amount),
        })));
      }

      const statusData = [
        { key: 'new', label: 'Новые', value: parseInt(kpi.new_orders) },
        { key: 'in_progress', label: 'В работе', value: parseInt(kpi.in_progress_orders) },
        { key: 'paid', label: 'Оплачены', value: parseInt(kpi.paid_orders) },
        { key: 'completed', label: 'Отгружены', value: parseInt(kpi.completed_orders) },
        { key: 'cancelled', label: 'Отменены', value: parseInt(kpi.cancelled_orders) },
      ].filter(d => d.value > 0);

      if (statusData.length > 0) {
        Charts.drawDonutChart('chart-statuses', statusData);
      }

    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">${err.message}</div></div>`;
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
              <th class="text-right">Сумма</th>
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
                <td class="text-right">${Table.formatMoney(o.total)}</td>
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
              <span class="report-row__sum">${Table.formatMoney(o.total)}</span>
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
            sub: totalAmount > 0
              ? `${SummaryTiles.percent(totalCommission / totalAmount * 100)} от оборота`
              : 'нет заказов',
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
