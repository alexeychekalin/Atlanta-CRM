/* Reports Page — Отчёты для принципала */
const ReportsPage = {
  /** Выбранный месяц «2026-11». Пусто — период задан датами. */
  month: null,
  /** Показывать произвольный период вместо месяца. */
  manualRange: false,

  async render() {
    const content = document.getElementById('content-area');

    const principalsRes = await API.get('/principals');
    const principals = principalsRes.data;

    // По умолчанию — текущий месяц: бухгалтерии и менеджеру нужен он, а не
    // «последние 30 дней», которые наполовину залезают в прошлый.
    const today = new Date().toISOString().split('T')[0];
    if (!this.month) this.month = PeriodPicker.currentMonth();
    const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];
    const monthOptions = PeriodPicker.recentMonths(24, PeriodPicker.currentMonth())
      .map(m => `<option value="${m.month}" ${m.month === this.month ? 'selected' : ''}>${esc(m.label)}</option>`)
      .join('');

    content.innerHTML = `
      <div class="report-filters">
        <div class="form-group report-filters__month">
          <label>Месяц</label>
          <div class="period-nav">
            <button type="button" class="period-nav__btn" onclick="ReportsPage.shiftMonth(-1)" title="Предыдущий месяц" aria-label="Предыдущий месяц">←</button>
            <select class="form-control" id="report-month" onchange="ReportsPage.setMonth(this.value)" aria-label="Месяц отчёта">
              <option value="">Произвольный период</option>
              ${monthOptions}
            </select>
            <button type="button" class="period-nav__btn" onclick="ReportsPage.shiftMonth(1)" title="Следующий месяц" aria-label="Следующий месяц">→</button>
          </div>
        </div>
        <div class="form-group report-filters__range">
          <label>Период с</label>
          <input type="date" class="form-control" id="report-from" value="${monthAgo}" onchange="ReportsPage.setRange()">
        </div>
        <div class="form-group report-filters__range">
          <label>Период по</label>
          <input type="date" class="form-control" id="report-to" value="${today}" onchange="ReportsPage.setRange()">
        </div>
        <div class="form-group">
          <label>Принципал</label>
          <select class="form-control" id="report-principal">
            <option value="">Все</option>
            ${principals.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}
          </select>
        </div>
        <button class="btn btn-primary" onclick="ReportsPage.loadReport()">📊 Сформировать</button>
        ${API.can('reports', 'export') ? `
          <button class="btn btn-secondary" onclick="ReportsPage.exportExcel()">📥 Excel</button>
          <button class="btn btn-secondary" onclick="ReportsPage.exportPDF()">📄 PDF</button>
        ` : ''}
      </div>
      <div id="report-content">${Table.loading()}</div>
    `;

    this._syncRangeVisibility();
    this.loadReport();
  },

  /** Стрелки: сдвиг месяца и сразу перезагрузка. */
  shiftMonth(delta) {
    this.month = PeriodPicker.shiftMonth(this.month || PeriodPicker.currentMonth(), delta);
    this.manualRange = false;
    const select = document.getElementById('report-month');
    if (select) {
      // В списке только последние 24 месяца; для более старых — добавляем
      if (![...select.options].some(o => o.value === this.month)) {
        const opt = document.createElement('option');
        opt.value = this.month;
        opt.textContent = PeriodPicker.monthLabel(this.month);
        select.appendChild(opt);
      }
      select.value = this.month;
    }
    this._syncRangeVisibility();
    this.loadReport();
  },

  setMonth(month) {
    if (!month) {
      // «Произвольный период»: показываем даты, месяц больше не задаёт диапазон
      this.month = null;
      this.manualRange = true;
      this._syncRangeVisibility();
      return;
    }
    this.month = month;
    this.manualRange = false;
    this._syncRangeVisibility();
    this.loadReport();
  },

  setRange() {
    this.month = null;
    this.manualRange = true;
    const select = document.getElementById('report-month');
    if (select) select.value = '';
    this._syncRangeVisibility();
  },

  /** Даты нужны только в режиме произвольного периода — иначе прячем. */
  _syncRangeVisibility() {
    const showRange = !this.month;
    document.querySelectorAll('.report-filters__range').forEach(el => {
      el.style.display = showRange ? '' : 'none';
    });
  },

  getFilters() {
    const from = document.getElementById('report-from')?.value || '';
    const to = document.getElementById('report-to')?.value || '';
    const range = PeriodPicker.resolveRange({ month: this.month, from, to });
    return {
      date_from: range.from,
      date_to: range.to,
      principal_id: document.getElementById('report-principal')?.value || '',
      month: range.month,
    };
  },

  buildParams() {
    const f = this.getFilters();
    const params = new URLSearchParams();
    if (f.date_from) params.set('date_from', f.date_from);
    if (f.date_to) params.set('date_to', f.date_to);
    if (f.principal_id) params.set('principal_id', f.principal_id);
    return params.toString();
  },

  /** Подпись периода: «Ноябрь 2026» или «01.11.2026 — 30.11.2026». */
  periodLabel(filters = this.getFilters()) {
    if (filters.month) return PeriodPicker.monthLabel(filters.month);
    const fmt = value => (value ? Table.formatDate(value) : '');
    const from = fmt(filters.date_from);
    const to = fmt(filters.date_to);
    if (from && to) return `${from} — ${to}`;
    return from || to || 'за всё время';
  },

  async loadReport() {
    const container = document.getElementById('report-content');
    container.innerHTML = Table.loading();

    try {
      const qs = this.buildParams();
      const [summary, byClient, byPrincipal, ordersDetail] = await Promise.all([
        API.get('/reports/summary?' + qs),
        API.get('/reports/by-client?' + qs),
        API.get('/reports/by-principal?' + qs),
        API.get('/reports/orders-detail?' + qs),
      ]);

      const s = summary.summary;
      // Суммы печатаем без «(с НДС)» в скобках: НДС вынесен отдельной полосой
      const money = v => Table.formatMoneyRaw(v);
      const live = Number(s.total_orders) - Number(s.cancelled_count);
      const commShare = Number(s.total_subtotal) > 0
        ? `${SummaryTiles.percent(Number(s.total_commission) / Number(s.total_subtotal) * 100)} от суммы`
        : 'нет заказов';
      const cancelled = Number(s.cancelled_count) || 0;

      container.innerHTML = `
        <div class="report-period">Период: <strong>${esc(this.periodLabel())}</strong></div>

        <!-- Сводные цифры: 4 плитки вместо 4 карточек.
             «Итого» дублировало «Сумму» (orders.total = subtotal), поэтому
             четвёртая плитка показывает отмены — то, чего больше нигде нет. -->
        <div class="summary-tiles">
          ${SummaryTiles.tile({
            label: 'Заказов',
            value: s.total_orders,
            sub: `в работе: ${Number(s.new_count) + Number(s.in_progress_count)} · готово: ${Number(s.paid_count) + Number(s.completed_count)}`,
            tone: 'blue',
          })}
          ${SummaryTiles.tile({
            label: 'Сумма без НДС',
            value: money(s.total_subtotal),
            sub: `средний чек ${SummaryTiles.average(s.total_subtotal, live)}`,
            tone: 'green',
          })}
          ${SummaryTiles.tile({
            label: 'Вознаграждение агента',
            value: money(s.total_commission),
            sub: commShare,
            tone: 'violet',
          })}
          ${SummaryTiles.tile({
            label: 'Отменено',
            // ноль не разбавляем процентом: «0» и так однозначно
            value: cancelled
              ? `${cancelled} <span class="summary-tile__pct">${SummaryTiles.cancelledShare(cancelled, s.total_orders)}</span>`
              : '0',
            sub: cancelled ? 'в сумму не входят' : 'ни одного',
            tone: cancelled ? 'red' : '',
          })}
        </div>
        ${SummaryTiles.vatStrip({
          net: s.total_subtotal,
          vat: s.total_vat,
          gross: Number(s.total_subtotal) + Number(s.total_vat),
          rate: s.vat_rate,
        })}

        <!-- Статусы: одной строкой чипсов, без отдельной карточки-заголовка.
             Порядок и суммы те же, что в плитке «Заказов», — цифры сходятся. -->
        <div class="report-statuses mb-3">
          <span class="badge badge-new">Новые: ${s.new_count}</span>
          <span class="badge badge-in_progress">В работе: ${s.in_progress_count}</span>
          <span class="badge badge-paid">Оплачены: ${s.paid_count}</span>
          <span class="badge badge-completed">Отгружены: ${s.completed_count}</span>
          <span class="badge badge-cancelled">Отменены: ${s.cancelled_count}</span>
        </div>

        <!-- По клиентам -->
        <div class="report-section">
          <div class="card">
            <div class="card-header"><div class="card-title">Отчёт по клиентам</div></div>
            ${byClient.data.length > 0 ? `
              <div class="report-list">
                ${byClient.data.map(r => `
                  <div class="report-row${r.client_id ? ' is-clickable' : ''}"
                       ${r.client_id ? `onclick="ReportsPage.showClientOrdersModal(${r.client_id}, ${esc(JSON.stringify(r.client_name || 'Не указан'))})"` : ''}>
                    <div class="report-row__top">
                      <span class="report-row__name">👤 ${esc(r.client_name || 'Не указан')}</span>
                      <span class="report-row__sum">${money(r.total_amount)}</span>
                    </div>
                    <div class="report-row__calc">
                      <span>${r.orders_count} ${this._plural(r.orders_count, 'заказ', 'заказа', 'заказов')}</span>
                      <span class="report-row__sep">·</span>
                      <span>сумма ${money(r.total_subtotal)}</span>
                      <span class="report-row__sep">·</span>
                      <span>вознаграждение ${money(r.total_commission)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : Table.emptyState('Нет данных')}
          </div>
        </div>

        <!-- По принципалам -->
        <div class="report-section">
          <div class="card">
            <div class="card-header"><div class="card-title">Отчёт по принципалам</div></div>
            ${byPrincipal.data.length > 0 ? `
              <div class="report-list">
                ${byPrincipal.data.map(r => `
                  <div class="report-row">
                    <div class="report-row__top">
                      <span class="report-row__name">${esc(r.principal_name || 'Не указан')}${Number(r.agent_commission_pct) ? ` <span class="report-row__tag">${Number(r.agent_commission_pct)}%</span>` : ''}</span>
                      <span class="report-row__sum">${money(r.total_amount)}</span>
                    </div>
                    <div class="report-row__calc">
                      <span>${r.orders_count} ${this._plural(r.orders_count, 'заказ', 'заказа', 'заказов')}</span>
                      <span class="report-row__sep">·</span>
                      <span>сумма ${money(r.total_subtotal)}</span>
                      <span class="report-row__sep">·</span>
                      <span>вознаграждение ${money(r.total_commission)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : Table.emptyState('Нет данных')}
          </div>
        </div>

        <!-- Детализация заказов -->
        <div class="report-section">
          <div class="card">
            <div class="card-header"><div class="card-title">Детализация заказов <span class="mstats-block__count">${ordersDetail.data.length}</span></div></div>
            ${ordersDetail.data.length > 0 ? `
              <div class="report-list">
                ${ordersDetail.data.map(o => `
                  <div class="report-row is-clickable" onclick="OrdersPage.viewOrder(${o.id})" title="Нажмите для просмотра заказа">
                    <div class="report-row__top">
                      <span class="report-row__name font-mono">${esc(o.order_number)}</span>
                      <span class="report-row__sum">${money(o.total)}</span>
                    </div>
                    <div class="report-row__mid">
                      <span>${esc(o.client_name) || '—'}</span>
                      <span class="report-row__sep">·</span>
                      <span>${esc(o.principal_name) || '—'}</span>
                    </div>
                    <div class="report-row__calc">
                      ${Table.statusBadge(o.status)}
                      <span>${Table.formatDate(o.order_date)}</span>
                      <span class="report-row__sep">·</span>
                      <span>сумма ${money(o.subtotal)}</span>
                      <span class="report-row__sep">·</span>
                      <span>вознаграждение ${money(o.commission_amount)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : Table.emptyState('Нет заказов за период')}
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-text">${err.message}</div></div>`;
    }
  },

  /** Русские окончания — как в карточке клиента. */
  _plural(n, one, few, many) {
    const num = Math.abs(Number(n) || 0) % 100;
    const last = num % 10;
    if (num > 10 && num < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  },

  // Модальное окно со списком заказов выбранного клиента за период
  async showClientOrdersModal(clientId, clientName) {
    try {
      const f = this.getFilters();
      const periodLabel = [];
      if (f.date_from) periodLabel.push(`с ${new Date(f.date_from).toLocaleDateString('ru-RU')}`);
      if (f.date_to) periodLabel.push(`по ${new Date(f.date_to).toLocaleDateString('ru-RU')}`);
      const periodStr = periodLabel.length > 0 ? ` (${periodLabel.join(' ')})` : '';

      Modal.open({
        title: `Заказы клиента: ${clientName}${periodStr}`,
        wide: true,
        body: Table.loading(),
        footer: '',
      });

      const qs = this.buildParams();
      const res = await API.get(`/reports/orders-detail?client_id=${clientId}&` + qs);
      const orders = res.data || [];

      let totalSubtotal = 0;
      let totalCommission = 0;
      let totalAmount = 0;

      orders.forEach(o => {
        totalSubtotal += parseFloat(o.subtotal) || 0;
        totalCommission += parseFloat(o.commission_amount) || 0;
        totalAmount += parseFloat(o.total) || 0;
      });

      const bodyHtml = `
        <div style="display:flex;flex-direction:column;gap:14px">
          <!-- Сводные KPI по клиенту за период -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(130px, 1fr));gap:10px">
            <div class="kpi-card" style="padding:12px">
              <div class="kpi-label">Заказов</div>
              <div class="kpi-value" style="font-size:1.2rem">${orders.length}</div>
            </div>
            <div class="kpi-card" style="padding:12px">
              <div class="kpi-label">Сумма без НДС</div>
              <div class="kpi-value" style="font-size:1.2rem">${Table.formatMoney(totalSubtotal)}</div>
            </div>
            <div class="kpi-card" style="padding:12px">
              <div class="kpi-label">Вознаграждение</div>
              <div class="kpi-value" style="font-size:1.2rem">${Table.formatMoney(totalCommission)}</div>
            </div>
            <div class="kpi-card" style="padding:12px">
              <div class="kpi-label">Итого</div>
              <div class="kpi-value" style="font-size:1.2rem;color:var(--accent-teal)">${Table.formatMoney(totalAmount)}</div>
            </div>
          </div>

          <!-- Таблица заказов -->
          ${orders.length === 0 ? `
            <div style="padding:24px;text-align:center;color:var(--text-muted);background:var(--bg-tertiary);border-radius:10px">
              Заказов за выбранный период не найдено
            </div>
          ` : `
            <div class="table-wrapper" style="max-height:350px;overflow-y:auto">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>№ заказа</th>
                    <th>Дата</th>
                    <th>Принципал</th>
                    <th>Статус</th>
                    <th class="text-right">Сумма</th>
                    <th class="text-right">Вознаграждение</th>
                    <th class="text-right">Итого</th>
                    <th class="text-right"></th>
                  </tr>
                </thead>
                <tbody>
                  ${orders.map(o => `
                    <tr style="cursor:pointer" onclick="OrdersPage.viewOrder(${o.id})" title="Нажмите для просмотра деталей заказа">
                      <td class="font-mono"><strong>${o.order_number}</strong></td>
                      <td>${Table.formatDate(o.order_date)}</td>
                      <td>${o.principal_name || '—'}</td>
                      <td>${Table.statusBadge(o.status)}</td>
                      <td class="text-right">${Table.formatMoney(o.subtotal)}</td>
                      <td class="text-right" style="color:var(--text-secondary)">${Table.formatMoney(o.commission_amount)}</td>
                      <td class="text-right" style="font-weight:700;color:var(--accent-teal)">${Table.formatMoney(o.total)}</td>
                      <td class="text-right" onclick="event.stopPropagation()">
                        <button class="btn btn-icon btn-sm" onclick="OrdersPage.viewOrder(${o.id})" title="Просмотр заказа">👁️</button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      `;

      const footerHtml = `
        <div style="display:flex;justify-content:space-between;width:100%;align-items:center">
          <button class="btn btn-secondary btn-sm" onclick="Modal.close();App.navigateTo('client-profile', ${clientId})">
            👤 Перейти в карточку клиента
          </button>
          <button class="btn btn-primary btn-sm" onclick="Modal.close()">Закрыть</button>
        </div>
      `;

      Modal.open({
        title: `📦 Заказы клиента: ${clientName}${periodStr}`,
        wide: true,
        body: bodyHtml,
        footer: footerHtml,
      });

    } catch (err) {
      Toast.error('Ошибка загрузки заказов клиента: ' + err.message);
    }
  },

  async exportExcel() {
    try {
      const blob = await API.getBlob('/reports/export/excel?' + this.buildParams());
      downloadBlob(blob, `report_${Date.now()}.xlsx`);
      Toast.success('Excel отчёт скачан');
    } catch (err) {
      Toast.error('Ошибка экспорта Excel');
    }
  },

  async exportPDF() {
    try {
      const blob = await API.getBlob('/reports/export/pdf?' + this.buildParams());
      downloadBlob(blob, `report_${Date.now()}.pdf`);
      Toast.success('PDF отчёт скачан');
    } catch (err) {
      Toast.error('Ошибка экспорта PDF');
    }
  },
};
