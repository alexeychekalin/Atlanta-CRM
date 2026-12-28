/* Orders Page — расширенная версия */
/* Номер заказа = номер счёта + дата счёта («1809 от 20.11.2026»).
   Правило одно и то же на сервере (services/order-number.js) и здесь:
   в списке и карточке номер должен собираться так же, как в базе. */
const OrderNumber = {
  MONTHS: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],

  isoDate(value) {
    if (!value) return '';
    const text = String(value);
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const ru = text.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})/);
    if (ru) return `${ru[3]}-${ru[2].padStart(2, '0')}-${ru[1].padStart(2, '0')}`;
    return '';
  },

  /** '2026-11-20' → '20.11.2026' */
  formatDate(value) {
    const iso = this.isoDate(value);
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}.${m}.${y}`;
  },

  /** '2026-11-20' → '20 ноября 2026' */
  formatDateLong(value) {
    const iso = this.isoDate(value);
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${Number(d)} ${this.MONTHS[Number(m) - 1]} ${y}`;
  },

  /** «1809 от 20.11.2026», «1809» или «б/н» */
  build(invoiceNumber, invoiceDate) {
    const number = String(invoiceNumber || '').trim();
    const date = this.formatDate(invoiceDate);
    const head = number || 'б/н';
    return date ? `${head} от ${date}` : head;
  },
};

const OrdersPage = {
  filters: { status: '', client_id: '', search: '', page: 1, groupBy: '' },
  clients: [],
  principals: [],
  components: [],
  searchTimeout: null,

  async render() {
    const content = document.getElementById('content-area');
    const canEdit = API.can('orders', 'edit');

    // Загрузить справочники
    const [clientsRes, principalsRes, componentsRes] = await Promise.all([
      API.get('/clients?limit=1000'),
      API.get('/principals'),
      API.get('/components?active=true'),
    ]);
    this.clients = clientsRes.data;
    this.principals = principalsRes.data;
    this.components = componentsRes.data;

    content.innerHTML = `
      <div class="toolbar">
        <div class="search-input">
          <input type="text" id="orders-search" placeholder="Поиск по номеру или клиенту..." value="${this.filters.search}">
        </div>
        <div class="filter-group">
          <select class="filter-select" id="orders-status-filter">
            <option value="">Все статусы</option>
            <option value="new" ${this.filters.status === 'new' ? 'selected' : ''}>Новый</option>
            <option value="in_progress" ${this.filters.status === 'in_progress' ? 'selected' : ''}>В работе</option>
            <option value="paid" ${this.filters.status === 'paid' ? 'selected' : ''}>Оплачен</option>
            <option value="completed" ${this.filters.status === 'completed' ? 'selected' : ''}>Отгружен</option>
            <option value="cancelled" ${this.filters.status === 'cancelled' ? 'selected' : ''}>Отменён</option>
          </select>
          <select class="filter-select" id="orders-client-filter">
            <option value="">Все клиенты</option>
            ${this.clients.map(c => `<option value="${c.id}" ${this.filters.client_id == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          <select class="filter-select" id="orders-group-filter">
            <option value="">Без группировки</option>
            <option value="client" ${this.filters.groupBy === 'client' ? 'selected' : ''}>По клиенту</option>
          </select>
        </div>
        ${canEdit ? '<button class="btn btn-primary" onclick="OrdersPage.openCreateModal()">+ Новый заказ</button>' : ''}
      </div>
      <div id="orders-table-container">${Table.loading()}</div>
    `;

    document.getElementById('orders-search').addEventListener('input', (e) => {
      clearTimeout(this.searchTimeout);
      this.searchTimeout = setTimeout(() => {
        this.filters.search = e.target.value;
        this.filters.page = 1;
        this.loadOrders();
      }, 300);
    });

    document.getElementById('orders-status-filter').addEventListener('change', (e) => {
      this.filters.status = e.target.value;
      this.filters.page = 1;
      this.loadOrders();
    });

    document.getElementById('orders-client-filter').addEventListener('change', (e) => {
      this.filters.client_id = e.target.value;
      this.filters.page = 1;
      this.loadOrders();
    });

    document.getElementById('orders-group-filter').addEventListener('change', (e) => {
      this.filters.groupBy = e.target.value;
      this.loadOrders();
    });

    this.loadOrders();
  },

  async loadOrders() {
    const container = document.getElementById('orders-table-container');
    const canEdit = API.can('orders', 'edit');
    const canDelete = API.can('orders', 'delete');

    try {
      const params = new URLSearchParams();
      if (this.filters.status) params.set('status', this.filters.status);
      if (this.filters.client_id) params.set('client_id', this.filters.client_id);
      if (this.filters.search) params.set('search', this.filters.search);
      params.set('page', this.filters.page);
      params.set('limit', 200);

      const res = await API.get('/orders?' + params.toString());
      const orders = res.data;

      if (orders.length === 0) {
        container.innerHTML = Table.emptyState('Нет заказов');
        return;
      }

      // Группировка
      if (this.filters.groupBy === 'client') {
        container.innerHTML = this._renderGroupedByClient(orders, canEdit);
      } else {
        container.innerHTML = this._renderFlatTable(orders, res.total, canEdit, canDelete);
      }
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">${err.message}</div></div>`;
    }
  },

  _renderFlatTable(orders, total, canEdit, canDelete) {
    return `
      <div class="table-wrapper">
        <table class="data-table">
          <thead>
            <tr>
              <th>№ заказа</th>
              <th>Дата</th>
              <th>Клиент</th>
              <th>Агент</th>
              <th>Статус</th>
              <th class="text-right">Сумма</th>
              <th class="text-right">в т.ч. вознаграждение</th>
              <th class="text-right">Действия</th>
            </tr>
          </thead>
          <tbody>
            ${orders.map(o => `
              <tr style="cursor:pointer" onclick="OrdersPage.viewOrder(${o.id})" title="Нажмите для просмотра заказа">
                <td class="font-mono">${esc(o.order_number)}${o.tracking_number ? ' <span title="Трек" style="font-size:0.75rem">🚚</span>' : ''}${o.invoice_path ? ' <span title="Есть файл счёта" style="font-size:0.75rem">📄</span>' : ''}</td>
                <td>${Table.formatDate(o.order_date)}</td>
                <td><a href="#" onclick="event.stopPropagation();App.navigateTo('client-profile',${o.client_id});return false" class="client-link">${esc(o.client_name) || '—'}</a></td>
                <td>${esc(o.principal_name) || '—'}</td>
                <td>${Table.statusBadge(o.status)}</td>
                <td class="text-right" style="font-weight:600">${Table.formatMoney(o.total)}</td>
                <td class="text-right" style="color:var(--text-secondary);font-size:0.85rem">${Table.formatMoney(o.commission_amount)}</td>
                <td class="text-right" onclick="event.stopPropagation()">
                  <div class="table-actions" style="justify-content:flex-end">
                    ${Table.actionBtn(Table.viewIcon, 'Просмотр', `OrdersPage.viewOrder(${o.id})`)}
                    ${canEdit ? Table.actionBtn(Table.editIcon, 'Редактировать', `OrdersPage.openEditModal(${o.id})`) : ''}
                    ${canDelete ? Table.actionBtn(Table.deleteIcon, 'Удалить', `OrdersPage.deleteOrder(${o.id})`, 'btn-danger') : ''}
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <span class="pagination-info">Показано ${orders.length} из ${total}</span>
        <div class="pagination-buttons">
          <button class="pagination-btn" ${this.filters.page <= 1 ? 'disabled' : ''} onclick="OrdersPage.changePage(${this.filters.page - 1})">← Назад</button>
          <button class="pagination-btn active">${this.filters.page}</button>
          <button class="pagination-btn" ${orders.length < 200 ? 'disabled' : ''} onclick="OrdersPage.changePage(${this.filters.page + 1})">Вперёд →</button>
        </div>
      </div>
    `;
  },

  _renderGroupedByClient(orders, isAdmin) {
    // Группируем по клиенту
    const groups = {};
    orders.forEach(o => {
      const key = o.client_id || 0;
      if (!groups[key]) groups[key] = { name: o.client_name || 'Без клиента', client_id: o.client_id, orders: [], totalAmount: 0, totalCommission: 0 };
      groups[key].orders.push(o);
      groups[key].totalAmount += parseFloat(o.total) || 0;
      groups[key].totalCommission += parseFloat(o.commission_amount) || 0;
    });

    const sorted = Object.values(groups).sort((a, b) => b.totalAmount - a.totalAmount);

    return sorted.map(group => `
      <div class="card mb-2">
        <div class="flex items-center justify-between mb-1">
          <div>
            <a href="#" onclick="App.navigateTo('client-profile',${group.client_id});return false" class="client-link" style="font-size:1.1rem"><strong>${esc(group.name)}</strong></a>
            <span style="color:var(--text-muted);font-size:0.85rem;margin-left:8px">${group.orders.length} заказ(ов)</span>
          </div>
          <div style="text-align:right">
            <div style="font-size:0.8rem;color:var(--text-muted)">Итого</div>
            <div style="font-weight:700;color:var(--accent-teal)">${Table.formatMoney(group.totalAmount)}</div>
          </div>
        </div>
        <div class="table-wrapper">
          <table class="data-table">
            <thead>
              <tr>
                <th>№ заказа</th>
                <th>Дата</th>
                <th>Статус</th>
                <th class="text-right">Сумма</th>
                <th class="text-right">в т.ч. вознаграждение</th>
                <th class="text-right">Действия</th>
              </tr>
            </thead>
            <tbody>
              ${group.orders.map(o => `
                <tr style="cursor:pointer" onclick="OrdersPage.viewOrder(${o.id})" title="Нажмите для просмотра заказа">
                  <td class="font-mono">${esc(o.order_number)}</td>
                  <td>${Table.formatDate(o.order_date)}</td>
                  <td>${Table.statusBadge(o.status)}</td>
                  <td class="text-right" style="font-weight:600">${Table.formatMoney(o.total)}</td>
                  <td class="text-right" style="color:var(--text-secondary);font-size:0.85rem">${Table.formatMoney(o.commission_amount)}</td>
                  <td class="text-right" onclick="event.stopPropagation()">
                    <div class="table-actions" style="justify-content:flex-end">
                      ${Table.actionBtn(Table.viewIcon, 'Просмотр', `OrdersPage.viewOrder(${o.id})`)}
                      ${isAdmin ? Table.actionBtn(Table.editIcon, 'Ред.', `OrdersPage.openEditModal(${o.id})`) : ''}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `).join('');
  },

  changePage(page) {
    this.filters.page = page;
    this.loadOrders();
  },

  /** Копирование номера/трека: та же иконка, что у артикулов в каталоге. */
  _copyButton(text, label = 'Номер') {
    return window.copyButton(text, label);
  },

  /** Карточка заказа. Открывается и из раздела «Заказы», и из карточки
   *  клиента — вид один, иначе в двух местах живут разные карточки.
   *  options.fromClient — пришли из карточки клиента: там нужна ссылка
   *  «Перейти к заказам», а не «Редактировать». */
  async viewOrder(id, options = {}) {
    try {
      const order = await API.get(`/orders/${id}`);
      const canEdit = API.can('orders', 'edit');

      // Повторное открытие той же карточки (обновление данных) не должно
      // схлопывать раскрытые блоки и ронять прокрутку в начало.
      const overlay = document.getElementById('modal-overlay');
      const cardOpen = Boolean(overlay && overlay.style.display === 'flex');
      const sameOrder = cardOpen && String(this._viewOrderId) === String(id);
      if (!sameOrder || !this._openGroups) this._openGroups = new Set();
      const bodyBefore = document.getElementById('modal-body');
      const prevScroll = sameOrder && bodyBefore ? bodyBefore.scrollTop : 0;

      const money = v => Table.formatMoney(v);
      const items = order.items || [];
      const chevron = `<svg class="order-view__chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;

      // --- Шапка: номер, статус, сумма. Главное — на первом экране телефона.
      const commissionPct = Number(order.commission_pct) || 0;
      const vatRatePct = Number(order.vat_rate) || 0;
      const headHtml = `
        <div class="order-view__head">
          <div class="order-view__head-main">
            <div class="order-view__number">${esc(order.order_number)}${this._copyButton(order.order_number, 'Номер заказа')}</div>
            <div class="order-view__sub">
              ${order.invoice_number
                ? `Счёт ${esc(order.invoice_number)}${order.invoice_date ? ` от ${Table.formatDate(order.invoice_date)}` : ''}`
                : (order.invoice_date ? `Счёт от ${Table.formatDate(order.invoice_date)} — номер не указан` : 'Счёт ещё не выставлен')}
            </div>
            <div class="order-view__badges">
              ${Table.statusBadge(order.status)}
              <span class="order-view__date">${Table.formatDate(order.order_date)}</span>
              ${order.payment_date ? `<span class="order-view__paid">оплачен ${Table.formatDate(order.payment_date)}</span>` : ''}
            </div>
          </div>
          <div class="order-view__total">
            <span class="order-view__total-label">Итого</span>
            ${money(order.total)}
          </div>
        </div>
      `;

      // --- Контакты и участники: клиент, агент, наше вознаграждение, автор.
      //     Телефон и почта клиента уже приходят в заказе — на телефоне это
      //     первое, что нужно, чтобы позвонить, не уходя в карточку клиента.
      const clientLine = [
        phoneLinks(order.client_phone),
        order.client_email ? `<a href="mailto:${esc(order.client_email)}" class="order-view__contact">✉️ ${esc(order.client_email)}</a>` : '',
      ].filter(Boolean).join('');
      const peopleHtml = `
        <div class="order-view__people">
          <div class="order-view__person">
            <span class="order-view__person-label">Клиент</span>
            <a href="#" class="client-link order-view__person-name" onclick="event.preventDefault();Modal.close();App.navigateTo('client-profile',${order.client_id})">${esc(order.client_name) || '—'}</a>
            ${clientLine ? `<div class="order-view__contacts">${clientLine}</div>` : ''}
          </div>
          <div class="order-view__person">
            <span class="order-view__person-label">Агент</span>
            <div class="order-view__person-name">${esc(order.principal_name) || '—'}</div>
            ${commissionPct ? `<div class="order-view__note">вознаграждение ${commissionPct}% · ${money(order.commission_amount)}</div>` : ''}
          </div>
        </div>
      `;

      // --- Деньги: разбивка, которую раньше приходилось считать в голове.
      const vatRate = vatRatePct;
      const totalsHtml = `
        <div class="order-view__money">
          ${order.subtotal != null ? `<div class="order-view__money-row"><span>Сумма позиций</span><span>${money(order.subtotal)}</span></div>` : ''}
          ${vatRate ? `<div class="order-view__money-row"><span>в т.ч. НДС ${vatRate}%</span><span>${money(order.vat_amount)}</span></div>` : ''}
          <div class="order-view__money-row order-view__money-row--sum"><span>Итого</span><span>${money(order.total)}</span></div>
          ${commissionPct ? `<div class="order-view__money-row"><span>Вознаграждение агента (${commissionPct}%)</span><span>${money(order.commission_amount)}</span></div>` : ''}
          ${Number(order.level_markup_pct) ? `<div class="order-view__money-row"><span>Наценка уровня клиента</span><span>${Number(order.level_markup_pct)}%</span></div>` : ''}
        </div>
      `;

      // --- Блок «Счёт, оплата, доставка»: свёрнут, если пуст.
      const hasDocs = order.invoice_number || order.invoice_path || order.invoice_spec_path
        || order.payment_date || order.tracking_number || order.upd_path || order.upd_number || order.payment_delay_days;
      const docsOpen = this.isGroupOpen('order-docs');
      const docsHtml = hasDocs ? `
        <div class="order-view__group">
          <button type="button" class="order-view__disclosure" aria-expanded="${docsOpen ? 'true' : 'false'}" onclick="OrdersPage.toggleGroup(this, 'order-docs')">
            <span>Счёт и доставка</span>${chevron}
          </button>
          <div class="order-view__group-body" id="order-docs"${docsOpen ? '' : ' hidden'}>
            <div class="order-view__field-grid">
              ${order.invoice_number || order.invoice_path ? `
                <div class="order-view__field">
                  <span class="order-view__field-label">Счёт</span>
                  <span class="order-view__field-value">
                    ${order.invoice_number ? esc(order.invoice_number) : 'файл'}${order.invoice_date ? ` от ${Table.formatDate(order.invoice_date)}` : ''}
                    ${order.invoice_path ? `<a href="${safeUrl(order.invoice_path)}" target="_blank" rel="noopener" class="order-view__link">Открыть ↗</a>` : ''}
                  </span>
                </div>` : ''}
              ${order.invoice_spec_path ? `
                <div class="order-view__field">
                  <span class="order-view__field-label">Спецификация</span>
                  <span class="order-view__field-value">
                    <span class="order-view__file-name">${esc(order.invoice_spec_name || 'файл')}</span>
                    <a href="${safeUrl(order.invoice_spec_path)}" target="_blank" rel="noopener" class="order-view__link">Открыть ↗</a>
                  </span>
                </div>` : ''}
              ${order.upd_path || order.upd_number ? `
                <div class="order-view__field">
                  <span class="order-view__field-label">УПД</span>
                  <span class="order-view__field-value">
                    ${order.upd_number ? esc(order.upd_number) : 'файл'}${order.upd_date ? ` от ${Table.formatDate(order.upd_date)}` : ''}
                    ${order.upd_path ? `<a href="${safeUrl(order.upd_path)}" target="_blank" rel="noopener" class="order-view__link">Открыть ↗</a>` : ''}
                  </span>
                </div>` : ''}
              ${Number(order.payment_delay_days) > 0 ? `<div class="order-view__field"><span class="order-view__field-label">Отсрочка</span><span class="order-view__field-value">${Number(order.payment_delay_days)} рабочих дней</span></div>
              <div class="order-view__field"><span class="order-view__field-label">Получено заказчиком</span><span class="order-view__field-value">${order.customer_received_date ? Table.formatDate(order.customer_received_date) : 'дата не указана'}</span></div>
              <div class="order-view__field"><span class="order-view__field-label">Ожидаемая оплата (расчёт)</span><span class="order-view__field-value">${order.expected_payment_date ? Table.formatDate(order.expected_payment_date) : 'не рассчитана'}</span></div>` : ''}
              ${order.payment_date ? `
                <div class="order-view__field">
                  <span class="order-view__field-label">Оплата</span>
                  <span class="order-view__field-value is-success">${Table.formatDate(order.payment_date)}</span>
                </div>` : ''}
              ${order.tracking_number ? `
                <div class="order-view__field">
                  <span class="order-view__field-label">Трек-номер</span>
                  <span class="order-view__field-value font-mono">${esc(order.tracking_number)}${this._copyButton(order.tracking_number, 'Трек-номер')}</span>
                </div>` : ''}
            </div>
          </div>
        </div>` : '';

      // --- Комментарий: свёрнут до двух строк, целиком — в заголовке.
      const commentHtml = order.comment ? `
        <div class="order-view__comment">${esc(order.comment)}</div>` : '';

      // --- Позиции: на телефоне таблица уезжала за экран. Теперь карточки:
      //     артикул и название сверху, цена × количество = сумма строкой ниже.
      const itemsHtml = `
        <section class="order-items">
          <div class="order-items__title">Позиции <span class="order-items__count">${items.length}</span></div>
          <div class="order-items__list">
            ${items.map(item => {
              const qty = Number(item.quantity) || 0;
              const unit = Number(item.unit_price) || 0;
              const isDrawing = item.metadata?.type === 'calculator_drawing';
              const mark = isDrawing ? ' 📐' : (item.is_drawing ? ' 📎' : '');
              return `
                <div class="order-item">
                  <div class="order-item__top">
                    <span class="order-item__article font-mono">${esc(item.article) || '—'}</span>
                    <span class="order-item__sum">${money(item.line_total)}</span>
                  </div>
                  <div class="order-item__name">${esc(item.product_name)}${mark}</div>
                  <div class="order-item__calc">
                    <span>${money(unit)}</span>
                    <span class="order-item__times">×</span>
                    <span>${qty}</span>
                    ${item.no_level_markup ? '<span class="order-item__tag">без наценки</span>' : ''}
                  </div>
                </div>`;
            }).join('')}
          </div>
        </section>
      `;

      // --- Чертежи: в свёрнутом виде, чтобы не растягивать карточку.
      const drawingMeta = Table.renderDrawingMetadata(items);
      const drawingsOpen = this.isGroupOpen('order-drawings');
      const drawingsHtml = drawingMeta ? `
        <div class="order-view__group">
          <button type="button" class="order-view__disclosure" aria-expanded="${drawingsOpen ? 'true' : 'false'}" onclick="OrdersPage.toggleGroup(this, 'order-drawings')">
            <span>Состав чертежей</span>${chevron}
          </button>
          <div class="order-view__group-body" id="order-drawings"${drawingsOpen ? '' : ' hidden'}>${drawingMeta}</div>
        </div>` : '';

      Modal.open({
        // номер заказа — первым: его ищут и называют в разговоре
        title: order.order_number,
        titleAction: this._copyButton(order.order_number, 'Номер заказа'),
        wide: true,
        className: 'modal-comp',
        autoFocus: false,
        body: `${headHtml}${peopleHtml}${totalsHtml}${docsHtml}${commentHtml}${itemsHtml}${drawingsHtml}`,
        footer: `
          <button class="btn btn-secondary" onclick="Modal.close()">Закрыть</button>
          ${options.fromClient && API.can('orders', 'view')
            ? `<button class="btn btn-primary" onclick="Modal.close();App.navigateTo('orders')">📋 Перейти к заказам</button>`
            : (canEdit ? `<button class="btn btn-primary" onclick="Modal.close();OrdersPage.openEditModal(${order.id})">✏️ Редактировать</button>` : '')}
        `,
      });

      this._viewOrderId = id;
      if (prevScroll) {
        const body = document.getElementById('modal-body');
        if (body) body.scrollTop = prevScroll;
      }
    } catch (err) {
      Toast.error(err.message);
    }
  },

  /** Раскрытие/сворачивание блоков карточки; состояние живёт до её закрытия. */
  isGroupOpen(name) {
    return isCardGroupOpen(this, name);
  },

  toggleGroup(button, name) {
    return toggleCardGroup(this, button, name);
  },

  /**
   * Новый заказ. options.clientId — предзаполнить клиента (из карточки клиента),
   * options.items — готовые позиции (например, из чертежа).
   */
  openCreateModal(prefillItems, options = {}) {
    this._openOrderModal(null, prefillItems, options);
  },

  async openEditModal(id) {
    try {
      const order = await API.get(`/orders/${id}`);
      this._openOrderModal(order);
    } catch (err) {
      Toast.error(err.message);
    }
  },

  /**
   * Заказ, созданный из карточки клиента: справочники на странице заказов
   * к этому моменту не загружены (пользователь туда не заходил), поэтому
   * тянем клиентов и агентов здесь. Ошибку показываем — молча открыть
   * пустую форму хуже, чем честное сообщение.
   */
  async openCreateForClient(clientId) {
    try {
      const [clientsRes, principalsRes, componentsRes] = await Promise.all([
        API.get('/clients?limit=1000'),
        this.principals.length ? Promise.resolve({ data: this.principals }) : API.get('/principals'),
        API.get('/components?active=true'),
      ]);
      this.clients = clientsRes.data;
      this.principals = principalsRes.data;
      this.components = componentsRes.data;
      this.openCreateModal([], { clientId });
    } catch (err) {
      Toast.error(err.message);
    }
  },

  /** Агент по умолчанию — ИП Чекалин А.Э.; если его нет, первый в списке. */
  _defaultPrincipalId() {
    const want = 'чекалин';
    const found = this.principals.find(p =>
      String(p.name || '').toLowerCase().includes(want));
    return found ? found.id : (this.principals[0]?.id ?? '');
  },

  _clientDrawings: [],

  _openOrderModal(order, prefillItems, options = {}) {
    const isEdit = !!order;
    const title = isEdit ? `Редактировать ${order.order_number}` : 'Новый заказ';
    const items = isEdit && order.items ? order.items : (prefillItems || []);
    // Уровень цен нужен уже при отрисовке строк: в поле «Цена» показываем итог
    const selectedClient = isEdit ? this.clients.find(c => String(c.id) === String(order.client_id)) : null;
    const initialLevelPct = parseFloat(selectedClient?.pricing_markup_pct) || 0;
    const pricedItems = items.filter(item => !item.is_drawing);
    const allNoMarkup = pricedItems.length > 0 && pricedItems.every(item => item.no_level_markup === true);

    // Агент по умолчанию — ИП Чекалин А.Э. (тот, от чьего имени работаем)
    const defaultPrincipalId = isEdit ? order.principal_id : this._defaultPrincipalId();
    // Клиент: при редактировании — из заказа, при создании из карточки клиента — из options
    const defaultClientId = isEdit ? order.client_id : (options.clientId ?? '');

    this._clientDrawings = [];

    Modal.open({
      title,
      wide: true,
      body: `
        <form id="order-form">
          <div class="form-row">
            <div class="form-group">
              <label>Клиент *</label>
              <select class="form-control" id="order-client" required>
                <option value="">Выберите клиента</option>
                ${this.clients.map(c => `<option value="${c.id}" data-markup="${c.pricing_markup_pct || 0}" data-level="${esc(c.pricing_level_name)}" data-payment-delay="${Number(c.payment_delay_days || 0)}" ${defaultClientId == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
              </select>
              <div id="order-client-level" style="margin-top:4px;font-size:0.78rem"></div>
              <label class="markup-switch" id="order-markup-switch" title="Снять галочку — все позиции пойдут по базовой цене, без наценки уровня клиента">
                <input type="checkbox" id="order-level-markup" ${allNoMarkup ? '' : 'checked'}
                       onchange="OrdersPage.toggleLevelMarkup(this.checked)">
                <span id="order-markup-switch-label">Наценка клиента</span>
              </label>
            </div>
            <div class="form-group">
              <label>Агент *</label>
              <select class="form-control" id="order-principal" required>
                <option value="">Выберите агента</option>
                ${this.principals.map(p => `<option value="${p.id}" data-comm="${p.agent_commission_pct}" ${p.id == defaultPrincipalId ? 'selected' : ''}>${esc(p.name)} (${p.agent_commission_pct}%)</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Дата заказа</label>
              <input type="date" class="form-control" id="order-date" value="${isEdit ? order.order_date.split('T')[0] : new Date().toISOString().split('T')[0]}">
            </div>
            <div class="form-group">
              <label>Статус</label>
              <select class="form-control" id="order-status">
                <option value="new" ${isEdit && order.status === 'new' ? 'selected' : ''}>Новый</option>
                <option value="in_progress" ${isEdit && order.status === 'in_progress' ? 'selected' : ''}>В работе</option>
                <option value="paid" ${isEdit && order.status === 'paid' ? 'selected' : ''}>Оплачен</option>
                <option value="completed" ${isEdit && order.status === 'completed' ? 'selected' : ''}>Отгружен</option>
                <option value="cancelled" ${isEdit && order.status === 'cancelled' ? 'selected' : ''}>Отменён</option>
              </select>
            </div>
          </div>
          <div class="form-group" id="order-delay-block" data-original-client="${isEdit ? Number(order.client_id) : ''}" data-original-delay="${isEdit ? Number(order.payment_delay_days || 0) : 0}" data-edit="${isEdit ? '1' : '0'}">
            <div id="order-delay-label"></div>
            ${isEdit ? '<label><input type="checkbox" id="order-use-client-delay" onchange="OrdersPage._syncPaymentDelay()"> Применить к этому заказу текущую отсрочку клиента</label>' : ''}
            <div id="order-received-wrap"><label>Дата поступления на склад заказчика</label><input type="date" class="form-control" id="order-customer-received" value="${isEdit && order.customer_received_date ? order.customer_received_date.split('T')[0] : ''}" onchange="OrdersPage._syncPaymentDelay()"><small id="order-expected-payment"></small></div>
          </div>
          <div class="form-group">
            <label>Комментарий</label>
            <textarea class="form-control" id="order-comment" rows="2">${isEdit ? esc(order.comment) : ''}</textarea>
          </div>

          <!-- Счёт, оплата и доставка — служебные реквизиты, а не основной
               сюжет формы. В сетке по три поля они занимают три строки вместо
               шести, а файлы стоят рядом с тем, к чему относятся. -->
          <div class="order-docs">
            <div class="order-docs__head">📄 Счёт, оплата и доставка</div>
            <div class="order-docs__grid">
              <div class="form-group">
                <label>Номер счёта <span class="form-hint" id="order-number-preview" title="Номер заказа"></span></label>
                <input type="text" class="form-control" id="order-invoice-number"
                       value="${isEdit ? esc(order.invoice_number) : ''}" placeholder="1809"
                       oninput="OrdersPage._updateNumberPreview()">
              </div>
              <div class="form-group">
                <label>Дата счёта</label>
                <input type="date" class="form-control" id="order-invoice-date"
                       value="${isEdit && order.invoice_date ? order.invoice_date.split('T')[0] : ''}"
                       onchange="OrdersPage._updateNumberPreview()">
              </div>
              <div class="form-group">
                <label>Дата оплаты</label>
                <input type="date" class="form-control" id="order-payment-date" value="${isEdit && order.payment_date ? order.payment_date.split('T')[0] : ''}">
              </div>
              <div class="form-group">
                <label>Трек-номер</label>
                <input type="text" class="form-control" id="order-tracking-number" value="${isEdit ? (order.tracking_number || '') : ''}" placeholder="Номер отслеживания">
              </div>
              <div class="form-group order-docs__cell--file">
                <label>Файл счёта</label>
                <div class="doc-file">
                  <input type="hidden" id="order-invoice-path" value="${isEdit ? (order.invoice_path || '') : ''}">
                  <button type="button" class="btn btn-secondary btn-sm" id="order-invoice-upload-btn" onclick="OrdersPage._uploadInvoice()">
                    ${isEdit && order.invoice_path ? '✅ Заменить' : '📎 Прикрепить'}
                  </button>
                  <a href="${isEdit && order.invoice_path ? safeUrl(order.invoice_path) : '#'}" target="_blank" rel="noopener"
                     class="doc-file__link" id="order-invoice-open" ${isEdit && order.invoice_path ? '' : 'hidden'}>Открыть ↗</a>
                  <button type="button" class="btn btn-icon btn-sm btn-danger" id="order-invoice-clear"
                          onclick="OrdersPage._clearInvoice()" title="Отвязать файл"
                          ${isEdit && order.invoice_path ? '' : 'hidden'}>✕</button>
                </div>
              </div>

              <!-- Спецификация к счёту: перечень позиций и согласованные цены.
                   Один файл, как у счёта и УПД; при исправлениях заменяется. -->
              <div class="form-group order-docs__cell--file">
                <label>Спецификация <span class="form-hint">DOC, PDF, PNG, JPEG</span></label>
                <div class="doc-file">
                  <input type="hidden" id="order-invoice-spec-path" value="${isEdit ? (order.invoice_spec_path || '') : ''}">
                  <input type="hidden" id="order-invoice-spec-name" value="${isEdit ? esc(order.invoice_spec_name || '') : ''}">
                  <button type="button" class="btn btn-secondary btn-sm doc-file__btn--name" id="order-invoice-spec-upload-btn"
                          onclick="OrdersPage._uploadInvoiceSpec()" title="${isEdit && order.invoice_spec_path ? 'Заменить спецификацию' : 'Прикрепить спецификацию'}">
                    ${isEdit && order.invoice_spec_path ? `📄 ${esc(order.invoice_spec_name || 'файл')}` : '📎 Прикрепить'}
                  </button>
                  <a href="${isEdit && order.invoice_spec_path ? safeUrl(order.invoice_spec_path) : '#'}" target="_blank" rel="noopener"
                     class="doc-file__link" id="order-invoice-spec-open" ${isEdit && order.invoice_spec_path ? '' : 'hidden'}>Открыть ↗</a>
                  <button type="button" class="btn btn-icon btn-sm btn-danger" id="order-invoice-spec-clear"
                          onclick="OrdersPage._clearInvoiceSpec()" title="Отвязать файл"
                          ${isEdit && order.invoice_spec_path ? '' : 'hidden'}>✕</button>
                </div>
              </div>

              <!-- УПД: один финальный файл на заказ. Если документ исправят,
                   старый заменяется новым — истории версий не держим. -->
              <div class="form-group">
                <label>Номер УПД</label>
                <input type="text" class="form-control" id="order-upd-number" value="${isEdit ? esc(order.upd_number || '') : ''}" placeholder="УПД-001">
              </div>
              <div class="form-group">
                <label>Дата УПД</label>
                <input type="date" class="form-control" id="order-upd-date" value="${isEdit && order.upd_date ? order.upd_date.split('T')[0] : ''}">
              </div>
              <div class="form-group order-docs__cell--file">
                <label>Файл УПД <span class="form-hint">PDF, PNG, JPEG</span></label>
                <div class="doc-file">
                  <input type="hidden" id="order-upd-path" value="${isEdit ? (order.upd_path || '') : ''}">
                  <button type="button" class="btn btn-secondary btn-sm" id="order-upd-upload-btn" onclick="OrdersPage._uploadUpd()">
                    ${isEdit && order.upd_path ? '✅ Заменить' : '📎 Прикрепить'}
                  </button>
                  <a href="${isEdit && order.upd_path ? safeUrl(order.upd_path) : '#'}" target="_blank" rel="noopener"
                     class="doc-file__link" id="order-upd-open" ${isEdit && order.upd_path ? '' : 'hidden'}>Открыть ↗</a>
                  <button type="button" class="btn btn-icon btn-sm btn-danger" id="order-upd-clear"
                          onclick="OrdersPage._clearUpd()" title="Отвязать файл"
                          ${isEdit && order.upd_path ? '' : 'hidden'}>✕</button>
                </div>
              </div>
            </div>
          </div>

          <h4 class="mb-1 mt-2" style="color:var(--text-secondary)">Позиции заказа</h4>
          <div id="order-items-list">
            ${items.map((item, i) => this._renderItemCard(item, i, initialLevelPct)).join('')}
          </div>

          <div class="flex gap-1 mt-1" style="flex-wrap:wrap">
            <button type="button" class="btn btn-primary btn-sm" onclick="OrdersPage.openComponentCatalog()">📦 Из каталога</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="OrdersPage.addCustomItem()">✏️ Произвольная позиция</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-add-drawing" onclick="OrdersPage.openDrawingPicker()">📐 Добавить чертёж</button>
          </div>

          <div class="mt-2" id="order-totals" style="text-align:right; font-size:0.95rem;"></div>
        </form>
      `,
      footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">Отмена</button>
        <button class="btn btn-primary" onclick="OrdersPage.saveOrder(${isEdit ? order.id : 'null'})">${isEdit ? 'Сохранить' : 'Создать'}</button>
      `,
    });

    // Bind events
    document.getElementById('order-principal').addEventListener('change', () => this._loadPairRate());
    document.getElementById('order-client').addEventListener('change', () => { this._onClientChange(); this._syncPaymentDelay(); });
    this._syncPaymentDelay();

    // Если клиент уже выбран (редактирование), загрузить чертежи
    if (isEdit && order.client_id) {
      this._onClientChange();
    }

    this._loadPairRate();
    // Номер по счёту показываем сразу: при создании это «б/н», при
    // редактировании — уже собранный номер
    this._updateNumberPreview();
    if (!isEdit) {
      // дата счёта по умолчанию — сегодня: счёт обычно выставляют в день заказа
      const dateInput = document.getElementById('order-invoice-date');
      if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().split('T')[0];
        this._updateNumberPreview();
      }
    }
  },

  async _syncPaymentDelay() {
    const block = document.getElementById('order-delay-block');
    const select = document.getElementById('order-client');
    const received = document.getElementById('order-customer-received');
    const preview = document.getElementById('order-expected-payment');
    if (!block?.dataset || !select || !received || !preview) return;
    const sameClient = block.dataset.edit === '1' && select.value === block.dataset.originalClient;
    const useClient = document.getElementById('order-use-client-delay')?.checked || !sameClient;
    const delay = useClient ? Number(select.selectedOptions[0]?.dataset.paymentDelay || 0) : Number(block.dataset.originalDelay || 0);
    block.dataset.activeDelay = String(delay);
    block.dataset.previewKey = `${select.value}:${delay}:${received.value}`;
    document.getElementById('order-delay-label').textContent = `Отсрочка заказа: ${delay} рабочих дней${sameClient && !useClient ? ' (условие сохранено в заказе)' : ''}`;
    document.getElementById('order-received-wrap').hidden = delay === 0 && !received.value;
    if (!delay) { preview.textContent = received.value ? 'Чтобы применить нулевую отсрочку, сначала очистите дату поступления.' : ''; return; }
    if (!received.value) { preview.textContent = 'Без даты вознаграждение по отсрочке не будет отнесено к месяцу.'; return; }
    const key = `${select.value}:${delay}:${received.value}`;
    block.dataset.previewKey = key;
    preview.textContent = 'Рассчитываем ожидаемую дату…';
    try {
      const data = await API.get(`/orders/payment-preview?received_date=${encodeURIComponent(received.value)}&days=${delay}`);
      if (document.getElementById('order-delay-block') === block && block.dataset.previewKey === key) preview.textContent = `Ожидаемая оплата: ${OrderNumber.formatDate(data.expected_payment_date)} (расчётная дата)`;
    } catch (err) {
      if (document.getElementById('order-delay-block') === block && block.dataset.previewKey === key) preview.textContent = err.message;
    }
  },

  /**
   * Ставка вознаграждения для выбранной пары «агент + клиент».
   * Сервер знает точное правило, поэтому спрашиваем его, а не гадаем
   * по data-атрибуту агента: у клиента может быть своя ставка.
   * Пока ответа нет — показываем ставку агента, чтобы цифра не мигала.
   */
  async _loadPairRate() {
    const principalId = document.getElementById('order-principal')?.value;
    const clientId = document.getElementById('order-client')?.value;
    if (!principalId) { this._pairRate = null; return; }

    try {
      const res = await API.get(`/principals/${principalId}/rates/${clientId || 0}`);
      this._pairRate = {
        pct: Number(res.commission_pct) || 0,
        source: res.source,
      };
    } catch {
      this._pairRate = null;
    }
    this.recalcTotals();
  },

  async _onClientChange() {
    const clientSelect = document.getElementById('order-client');
    const clientId = clientSelect.value;
    const levelEl = document.getElementById('order-client-level');

    if (!clientId) {
      // Чертёж можно выбрать и без клиента — покажем все доступные.
      // Кнопку не прячем: иначе непонятно, что такая возможность есть.
      this._clientDrawings = [];
      if (levelEl) levelEl.innerHTML = '';
      this.recalcTotals();
      return;
    }

    // Показать бейдж уровня цен
    const opt = clientSelect.selectedOptions[0];
    const levelName = opt?.dataset?.level || '';
    const markupPct = parseFloat(opt?.dataset?.markup) || 0;
    if (levelEl) {
      if (levelName) {
        const color = markupPct > 0 ? 'var(--accent-teal)' : markupPct < 0 ? 'var(--accent-blue)' : 'var(--text-muted)';
        levelEl.innerHTML = `<span style="padding:2px 10px;border-radius:12px;background:${color}15;color:${color};border:1px solid ${color}40;font-weight:600">💰 ${levelName} (${markupPct > 0 ? '+' : ''}${markupPct}%)</span>`;
      } else {
        levelEl.innerHTML = '<span style="color:var(--accent-red);font-weight:600">⚠️ Уровень цен не задан</span>';
      }
    }

    this._refreshAllPrices();
  },

  async openDrawingPicker() {
    const clientId = document.getElementById('order-client')?.value;
    try {
      let url = '/drawings?limit=500';
      if (clientId) url += `&client_id=${clientId}`;
      const res = await API.get(url);
      const drawings = res.data || [];
      if (drawings.length === 0) {
        Toast.info(clientId
          ? 'У выбранного клиента нет чертежей. Смените клиента или создайте чертёж.'
          : 'Доступных чертежей нет');
        return;
      }
      this._loadedDrawings = drawings;

      const overlay = document.createElement('div');
      overlay.id = 'drawing-picker-overlay';
      overlay.className = 'drawing-picker';
      overlay.innerHTML = `
        <div class="drawing-picker__panel" role="dialog" aria-label="Выбор чертежа">
          <div class="drawing-picker__head">
            <div>
              <div class="drawing-picker__title">Выберите чертёж</div>
              <div class="drawing-picker__sub">${clientId ? 'Чертежи выбранного клиента' : 'Все доступные чертежи'} · ${drawings.length}</div>
            </div>
            <button type="button" class="drawing-picker__close" aria-label="Закрыть" onclick="document.getElementById('drawing-picker-overlay').remove()">✕</button>
          </div>
          ${drawings.length > 6 ? `
            <div class="drawing-picker__search">
              <input type="text" class="form-control" id="drawing-picker-search" placeholder="Поиск по названию или клиенту...">
            </div>` : ''}
          <div class="drawing-picker__list" id="drawing-picker-list"></div>
        </div>
      `;
      document.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

      const renderList = (filter = '') => {
        const q = filter.trim().toLowerCase();
        const list = drawings.filter(d => !q
          || String(d.title || d.name || '').toLowerCase().includes(q)
          || String(d.client_name || '').toLowerCase().includes(q));
        const box = document.getElementById('drawing-picker-list');
        if (!box) return;
        box.innerHTML = list.length === 0
          ? '<div class="drawing-picker__empty">Ничего не найдено</div>'
          : list.map(d => {
            const name = d.title || d.name || `Чертёж #${d.id}`;
            // Уже добавленный чертёж не предлагаем второй раз
            const added = this._drawingAlreadyAdded(d.id);
            return `
              <button type="button" class="drawing-picker__item${added ? ' is-added' : ''}"
                      ${added ? 'disabled' : ''} onclick="OrdersPage.addDrawingItem(${d.id})">
                <span class="drawing-picker__icon">📐</span>
                <span class="drawing-picker__body">
                  <span class="drawing-picker__name">${esc(name)}</span>
                  <span class="drawing-picker__meta">${esc(d.client_name) || '—'}${d.created_at ? ` · ${Table.formatDate(d.created_at)}` : ''}</span>
                </span>
                <span class="drawing-picker__sum">${Table.formatMoneyRaw(d.total_cost || 0)}</span>
                ${added ? '<span class="drawing-picker__flag">уже в заказе</span>' : ''}
              </button>`;
          }).join('');
      };
      renderList();

      const search = document.getElementById('drawing-picker-search');
      if (search) {
        search.addEventListener('input', (e) => renderList(e.target.value));
        search.focus();
      }
    } catch (err) {
      Toast.error(err.message);
    }
  },

  /** Чертёж уже стоит в позициях заказа — второй раз не добавляем. */
  _drawingAlreadyAdded(drawingId) {
    return [...document.querySelectorAll('[data-item-row]')].some(row => {
      const field = row.querySelector('.item-drawing-id');
      return field && String(field.value) === String(drawingId);
    });
  },

  addDrawingItem(drawingId) {
    const drawing = (this._loadedDrawings || []).find(d => Number(d.id) === Number(drawingId));
    if (!drawing) return;

    if (this._drawingAlreadyAdded(drawingId)) {
      Toast.info('Этот чертёж уже добавлен в заказ');
      return;
    }

    const container = document.getElementById('order-items-list');
    if (!container) return;
    const overlay = document.getElementById('drawing-picker-overlay');
    if (overlay) overlay.remove();
    const idx = container.querySelectorAll('[data-item-row]').length;
    const drawingName = drawing.title || drawing.name || `Чертёж #${drawingId}`;
    container.insertAdjacentHTML('beforeend', this._renderItemCard({
      product_name: `Чертёж: ${drawingName}`,
      unit_price: parseFloat(drawing.total_cost) || 0,
      quantity: 1,
      is_drawing: true,
      drawing_id: drawing.id,
    }, idx));
    this.recalcTotals();
    Toast.success(`Чертёж «${drawingName}» добавлен`);
  },

  /** Уровень цен клиента, выбранного в форме. */
  _levelPct() {
    const select = document.getElementById('order-client');
    const opt = select && select.selectedOptions ? select.selectedOptions[0] : null;
    return parseFloat(opt?.dataset?.markup) || 0;
  },

  /** Цена в строке — итоговая для клиента; базовая лежит в скрытом поле. */
  _renderItemCard(item, index, levelPct) {
    const idx = index !== undefined ? index : this._itemIndex++;
    const markupPct = item.markup_pct || 0;
    const isDrawing = item.is_drawing || false;
    const isCustom = item._custom || (!item.product_id && !isDrawing && item.product_name);
    const displayName = item.product_name || (isDrawing ? 'Чертёж' : 'Позиция');
    const icon = isDrawing ? '📎' : (isCustom ? '✏️' : '📦');
    const article = item.article || '';
    const level = isDrawing ? 0 : (levelPct !== undefined ? Number(levelPct) || 0 : this._levelPct());
    // Базовая цена без наценок; менеджеру показываем итог для клиента
    const basePrice = item.base_price !== null && item.base_price !== undefined
      ? Number(item.base_price)
      : (Number(item.unit_price) || 0);
    // Новая позиция наследует общий переключатель: если наценка на документ
    // выключена, добавленная строка тоже идёт по базовой цене.
    const docBox = document.getElementById('order-level-markup');
    const docNoMarkup = Boolean(docBox && docBox.checked === false);
    const noLevel = item.no_level_markup === undefined || item.no_level_markup === null
      ? docNoMarkup
      : item.no_level_markup === true;
    const price = isDrawing ? basePrice : MarkupMath.toFinal(basePrice, level, markupPct, noLevel);
    const markupLabel = !level ? '0%' : (noLevel ? 'без' : `${level > 0 ? '+' : ''}${level}%`);
    const markupClass = isDrawing || !level ? 'is-disabled' : (noLevel ? 'is-off' : 'is-on');
    const markupTitle = isDrawing
      ? 'Для чертежей цена уже итоговая: наценки к ней не применяются'
      : !level
        ? 'У клиента не задан уровень цен — наценка не применяется'
        : noLevel
          ? `Наценка клиента ${level > 0 ? '+' : ''}${level}% отключена: позиция идёт по базовой цене. Нажмите, чтобы вернуть`
          : `Наценка клиента ${level > 0 ? '+' : ''}${level}% применяется. Нажмите, чтобы продать по базовой цене`;
    const qty = item.quantity || 1;
    const sw = 'display:flex;align-items:stretch;border-radius:6px;border:1px solid var(--border);overflow:hidden;height:32px';
    const sb = 'width:26px;border:none;background:var(--bg-tertiary);color:var(--text-secondary);cursor:pointer;font-size:0.95rem;font-weight:700;display:flex;align-items:center;justify-content:center;transition:all 0.15s;flex-shrink:0';
    const hi = "this.style.background='var(--accent-teal)';this.style.color='#fff'";
    const ho = "this.style.background='var(--bg-tertiary)';this.style.color='var(--text-secondary)'";
    const si = 'flex:1;text-align:center;font-size:0.85rem;font-weight:600;border:none;border-left:1px solid var(--border);border-right:1px solid var(--border);border-radius:0;padding:0;-moz-appearance:textfield;min-width:0';
    return `
      <div data-item-row="${idx}" style="margin-bottom:6px;padding:8px 12px;background:var(--bg-main);border-radius:10px;border:1px solid var(--border);transition:border-color 0.15s" onmouseenter="this.style.borderColor='var(--accent-teal)'" onmouseleave="this.style.borderColor='var(--border)'">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span style="font-size:1rem;flex-shrink:0">${icon}</span>
          ${isCustom ? `<input type="text" class="form-control item-name" value="${esc(displayName)}" placeholder="Название позиции" style="flex:1;font-weight:600;font-size:0.82rem;min-width:80px;padding:4px 8px">` :
            `<div style="flex:1;min-width:80px;overflow:hidden">
              <div style="display:flex;align-items:baseline;gap:6px">
                ${article ? `<span class="font-mono" style="font-weight:700;font-size:0.82rem;color:var(--accent-teal);white-space:nowrap">${esc(article)}</span>` : ''}
                <span style="font-size:0.78rem;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(displayName)}">${esc(displayName)}</span>
                ${item.product_id && item.doc_count > 0 ? `<a href="/api/components/${item.product_id}/documents/download-all" title="Скачать документы (${item.doc_count})" style="text-decoration:none;cursor:pointer;flex-shrink:0">📎<sup style="font-size:0.6rem;color:var(--accent-teal)">${item.doc_count}</sup></a>` : ''}
              </div>
            </div>
            <input type="hidden" class="item-name" value="${esc(displayName)}">`}
          <div style="flex-shrink:0;width:140px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Цена ₽</div>
            <div style="${sw}">
              <button type="button" onclick="var inp=this.nextElementSibling;inp.value=Math.max(0,(parseFloat(inp.value||0)-10)).toFixed(2);inp.dispatchEvent(new Event('change'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">−</button>
              <input type="number" step="0.01" class="form-control item-price" value="${price}" min="0" style="${si}" title="Итоговая цена для клиента. Базовая: ${basePrice} ₽" onchange="OrdersPage._onPriceManualChange(this)">
              <button type="button" onclick="var inp=this.previousElementSibling;inp.value=(parseFloat(inp.value||0)+10).toFixed(2);inp.dispatchEvent(new Event('change'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">+</button>
            </div>
          </div>
          <div style="flex-shrink:0;width:78px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Наценка</div>
            <button type="button" class="markup-toggle ${markupClass}" style="width:100%;height:32px"
                    onclick="OrdersPage.toggleRowMarkup(this)" title="${esc(markupTitle)}">${markupLabel}</button>
          </div>
          <div style="flex-shrink:0;width:95px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Кол-во</div>
            <div style="${sw}">
              <button type="button" onclick="var inp=this.nextElementSibling;inp.value=Math.max(1,parseInt(inp.value||1)-1);OrdersPage.recalcTotals()" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">−</button>
              <input type="number" class="form-control item-qty" value="${qty}" min="1" step="1" style="${si};font-weight:700" onchange="OrdersPage.recalcTotals()">
              <button type="button" onclick="var inp=this.previousElementSibling;inp.value=parseInt(inp.value||1)+1;OrdersPage.recalcTotals()" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">+</button>
            </div>
          </div>
          <div style="flex-shrink:0;width:95px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Нац. %</div>
            <div style="${sw}">
              <button type="button" onclick="var inp=this.nextElementSibling;inp.value=parseInt(inp.value||0)-1;inp.dispatchEvent(new Event('change'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">−</button>
              <input type="number" class="form-control item-markup-pct" value="${markupPct}" step="0.5" style="${si}" onchange="OrdersPage._applyMarkup(this)" placeholder="±%">
              <button type="button" onclick="var inp=this.previousElementSibling;inp.value=parseInt(inp.value||0)+1;inp.dispatchEvent(new Event('change'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">+</button>
            </div>
          </div>
          <div style="flex-shrink:0;width:90px;text-align:right">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Сумма</div>
            <div class="item-total" style="font-weight:700;font-size:0.95rem;color:var(--accent-teal);line-height:32px">—</div>
          </div>
          <button type="button" onclick="OrdersPage.removeItemRow(${idx})" style="flex-shrink:0;width:28px;height:28px;border-radius:6px;border:1px solid var(--border);background:var(--bg-tertiary);color:var(--accent-red);cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:0.75rem;transition:all 0.15s;margin-top:10px" onmouseenter="this.style.background='var(--accent-red)';this.style.color='#fff';this.style.borderColor='var(--accent-red)'" onmouseleave="this.style.background='var(--bg-tertiary)';this.style.color='var(--accent-red)';this.style.borderColor='var(--border)'">✕</button>
        </div>
        <input type="hidden" class="item-product" value="${item.product_id || (isDrawing ? 'drawing_' + (item.drawing_id || '') : '')}">
        <input type="hidden" class="item-is-drawing" value="${isDrawing ? '1' : ''}">
        <input type="hidden" class="item-drawing-id" value="${item.drawing_id || ''}">
        <input type="hidden" class="item-base-price" value="${basePrice}">
        <input type="hidden" class="item-no-level" value="${noLevel ? '1' : ''}">
        <input type="hidden" class="item-metadata" value="${item.metadata ? String(JSON.stringify(item.metadata)).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : ''}">
      </div>
    `;
  },

  /** Перерисовать подпись тумблера наценки в строке. */
  _paintRowMarkup(row) {
    const btn = row.querySelector('.markup-toggle');
    if (!btn) return;
    const isDrawing = row.querySelector('.item-is-drawing')?.value === '1';
    const level = this._levelPct();
    const noLevel = row.querySelector('.item-no-level')?.value === '1';
    btn.classList.toggle('is-on', !isDrawing && !!level && !noLevel);
    btn.classList.toggle('is-off', !isDrawing && !!level && noLevel);
    btn.classList.toggle('is-disabled', isDrawing || !level);
    btn.textContent = isDrawing || !level ? (isDrawing ? '—' : '0%') : (noLevel ? 'без' : `${level > 0 ? '+' : ''}${level}%`);
  },

  /** Наценка клиента на одну позицию: выключить или вернуть. */
  toggleRowMarkup(button) {
    const row = button.closest('[data-item-row]');
    if (!row) return;
    if (row.querySelector('.item-is-drawing')?.value === '1') return;
    if (!this._levelPct()) return;
    const hidden = row.querySelector('.item-no-level');
    if (!hidden) return;
    hidden.value = hidden.value === '1' ? '' : '1';
    this._paintRowMarkup(row);
    this._refreshRowPrice(row);
    this.recalcTotals();
  },

  /** Общий тумблер: включить или выключить наценку клиента на все позиции. */
  toggleLevelMarkup(checked) {
    document.querySelectorAll('[data-item-row]').forEach(row => {
      if (row.querySelector('.item-is-drawing')?.value === '1') return;
      const hidden = row.querySelector('.item-no-level');
      if (!hidden) return;
      hidden.value = checked ? '' : '1';
      this._paintRowMarkup(row);
      this._refreshRowPrice(row);
    });
    this.recalcTotals();
  },

  /** Согласовать общий тумблер со строками: смешанное состояние — «частично». */
  _syncDocMarkup(levelPct) {
    const box = document.getElementById('order-level-markup');
    const label = document.getElementById('order-markup-switch-label');
    const level = levelPct !== undefined ? levelPct : this._levelPct();
    if (label) label.textContent = level ? `Наценка клиента ${level > 0 ? '+' : ''}${level}%` : 'Наценка клиента не задана';
    if (!box) return;
    box.disabled = !level;
    const rows = [...document.querySelectorAll('[data-item-row]')]
      .filter(row => row.querySelector('.item-is-drawing')?.value !== '1');
    const off = rows.filter(row => row.querySelector('.item-no-level')?.value === '1').length;
    box.checked = rows.length > 0 && off === 0;
    box.indeterminate = rows.length > 0 && off > 0 && off < rows.length;
  },

  /** Показать в поле цены итог, посчитанный из базовой: после смены наценок. */
  _refreshRowPrice(row, levelPct) {
    const input = row.querySelector('.item-price');
    if (!input) return;
    const base = parseFloat(row.querySelector('.item-base-price')?.value) || 0;
    const manual = parseFloat(row.querySelector('.item-markup-pct')?.value) || 0;
    const isDrawing = row.querySelector('.item-is-drawing')?.value === '1';
    const noLevel = row.querySelector('.item-no-level')?.value === '1';
    const level = levelPct !== undefined ? levelPct : this._levelPct();
    const final = isDrawing ? base : MarkupMath.toFinal(base, level, manual, noLevel);
    input.value = final.toFixed(2);
    input.title = `Итоговая цена для клиента. Базовая: ${base.toFixed(2)} ₽`;
  },

  _refreshAllPrices() {
    const level = this._levelPct();
    document.querySelectorAll('[data-item-row]').forEach(row => {
      this._paintRowMarkup(row);
      this._refreshRowPrice(row, level);
    });
    this.recalcTotals();
  },

  /** Ручная наценка %: базовая цена не меняется, итог пересчитывается. */
  _applyMarkup(input) {
    const row = input.closest('[data-item-row]');
    if (row) this._refreshRowPrice(row);
    this.recalcTotals();
  },

  /** Правка поля «Цена»: менеджер задаёт итог — базовую цену считаем обратно. */
  _onPriceManualChange(input) {
    const row = input.closest('[data-item-row]');
    if (row) {
      const final = parseFloat(input.value) || 0;
      const isDrawing = row.querySelector('.item-is-drawing')?.value === '1';
      const manual = parseFloat(row.querySelector('.item-markup-pct')?.value) || 0;
      const noLevel = row.querySelector('.item-no-level')?.value === '1';
      const base = isDrawing ? final : MarkupMath.toBase(final, this._levelPct(), manual, noLevel);
      const hidden = row.querySelector('.item-base-price');
      if (hidden) hidden.value = base.toFixed(2);
      input.title = `Итоговая цена для клиента. Базовая: ${base.toFixed(2)} ₽`;
    }
    this.recalcTotals();
  },

  _itemIndex: 0,

  // Каталог компонентов — как в калькуляторе
  openComponentCatalog() {
    let filterCat = '';
    let filterSearch = '';
    const categories = [...new Set(this.components.map(c => c.category_name).filter(Boolean))];

    const renderList = () => {
      let filtered = this.components;
      if (filterCat) filtered = filtered.filter(c => c.category_name === filterCat);
      if (filterSearch) {
        const s = filterSearch.toLowerCase();
        filtered = filtered.filter(c => (c.article || '').toLowerCase().includes(s) || c.name.toLowerCase().includes(s));
      }

      return filtered.length > 0 ? `
        <div class="table-wrapper" style="max-height:350px;overflow-y:auto">
          <table class="data-table">
            <thead><tr><th></th><th>Артикул</th><th>Название</th><th>Категория</th><th class="text-right">Цена</th><th></th></tr></thead>
            <tbody>
              ${filtered.map(c => {
                const modCount = parseInt(c.modifications_count) || 0;
                return `
                  <tr style="cursor:pointer" onclick="OrdersPage._addCatalogComponent(${c.id})">
                    <td>${c.image_path ? `<img src="${esc(c.image_path)}" style="width:32px;height:32px;object-fit:cover;border-radius:4px">` : '📦'}</td>
                    <td class="font-mono" style="color:var(--accent-teal)">${esc(c.article)}</td>
                    <td>${esc(c.name)}${modCount > 0 ? `<span style="margin-left:6px;padding:1px 6px;border-radius:8px;font-size:0.65rem;font-weight:600;background:var(--accent-teal);color:#fff">${modCount} мод.</span>` : ''}</td>
                    <td><span class="badge badge-in_progress" style="font-size:0.7rem">${esc(c.category_name) || '—'}</span></td>
                    <td class="text-right">${Table.formatMoney(c.price)}</td>
                    <td class="text-right"><button class="btn btn-primary btn-sm" onclick="event.stopPropagation();OrdersPage._addCatalogComponent(${c.id})">+</button></td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      ` : Table.emptyState('Компоненты не найдены');
    };

    const overlay = document.createElement('div');
    overlay.id = 'order-catalog-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:10000;display:flex;align-items:center;justify-content:center';
    overlay.innerHTML = `
      <div style="background:var(--bg-card);border-radius:16px;padding:24px;width:700px;max-width:95vw;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.4)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
          <h3 style="margin:0;color:var(--text-primary)">Каталог компонентов</h3>
          <button onclick="document.getElementById('order-catalog-overlay').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-muted);padding:4px 8px">✕</button>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:12px">
          <input type="text" class="form-control" id="order-cat-search" placeholder="Поиск по артикулу или названию..." style="flex:1">
          <select class="form-control" id="order-cat-filter" style="width:180px">
            <option value="">Все категории</option>
            ${categories.map(cat => `<option value="${esc(cat)}">${esc(cat)}</option>`).join('')}
          </select>
        </div>
        <div id="order-cat-list" style="flex:1;overflow-y:auto">${renderList()}</div>
      </div>
    `;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);

    document.getElementById('order-cat-search').addEventListener('input', (e) => {
      filterSearch = e.target.value;
      document.getElementById('order-cat-list').innerHTML = renderList();
    });
    document.getElementById('order-cat-filter').addEventListener('change', (e) => {
      filterCat = e.target.value;
      document.getElementById('order-cat-list').innerHTML = renderList();
    });
  },

  async _addCatalogComponent(compId) {
    const comp = this.components.find(c => c.id === compId);
    if (!comp) return;

    const modCount = parseInt(comp.modifications_count) || 0;
    if (modCount > 0) {
      try {
        const detail = await API.get(`/components/${compId}`);
        const mods = (detail.modifications || []).filter(m => m.is_active !== false);
        if (mods.length > 0) {
          this._showModPicker(comp, mods);
          return;
        }
      } catch (e) { /* fallback */ }
    }

    this._insertCatalogItem(comp, null);
  },

  _showModPicker(comp, mods) {
    const overlay = document.getElementById('order-catalog-overlay');
    if (!overlay) return;
    const content = overlay.querySelector('div');
    content.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <h3 style="margin:0;color:var(--text-primary)">Модификации: ${esc(comp.article)}</h3>
        <button onclick="document.getElementById('order-catalog-overlay').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-muted);padding:4px 8px">✕</button>
      </div>
      <div style="margin-bottom:12px;font-size:0.85rem;color:var(--text-muted)">Выберите модификацию или базовый компонент</div>
      <div style="display:flex;flex-direction:column;gap:8px;overflow-y:auto;max-height:60vh">
        <div style="background:var(--bg-main);border:1px solid var(--border);border-radius:10px;padding:10px 14px;cursor:pointer;transition:border-color 0.2s"
             onclick="OrdersPage._insertCatalogItem(OrdersPage.components.find(c=>c.id===${comp.id}), null);OrdersPage._backToCatalog()"
             onmouseenter="this.style.borderColor='var(--accent-teal)'" onmouseleave="this.style.borderColor='var(--border)'">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <div>
              <div class="font-mono" style="font-weight:700">${esc(comp.article)}</div>
              <div style="font-size:0.85rem;color:var(--text-secondary)">Базовый компонент</div>
            </div>
            <div style="font-weight:600">${Table.formatMoney(comp.price)}</div>
          </div>
        </div>
        ${mods.map(m => {
          const modArticle = fullArticle(comp.article, m.code, m.full_article);
          const price = m.price_override !== null ? m.price_override : comp.price;
          return `
            <div style="background:var(--bg-main);border:1px solid var(--border);border-radius:10px;padding:10px 14px;cursor:pointer;transition:border-color 0.2s"
                 onclick="OrdersPage._insertModItem(${comp.id}, ${m.id});OrdersPage._backToCatalog()"
                 onmouseenter="this.style.borderColor='var(--accent-teal)'" onmouseleave="this.style.borderColor='var(--border)'">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <div style="flex:1">
                  <span class="font-mono" style="font-weight:700;color:var(--accent-teal)">${esc(modArticle)}</span>
                  ${m.name ? `<div style="font-size:0.82rem;color:var(--text-secondary);margin-top:2px">${esc(m.name)}</div>` : ''}
                </div>
                <div style="font-weight:600;margin-left:12px">${Table.formatMoney(price)}</div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
      <div style="margin-top:16px;text-align:right">
        <button class="btn btn-secondary btn-sm" onclick="OrdersPage._backToCatalog()">← К каталогу</button>
      </div>
    `;
  },

  _backToCatalog() {
    const overlay = document.getElementById('order-catalog-overlay');
    if (overlay) overlay.remove();
    this.openComponentCatalog();
  },

  _insertCatalogItem(comp, modId) {
    const container = document.getElementById('order-items-list');
    if (!container) return;
    const idx = container.querySelectorAll('[data-item-row]').length;
    container.insertAdjacentHTML('beforeend', this._renderItemCard({
      product_id: comp.id,
      product_name: comp.name,
      article: comp.article || '',
      unit_price: parseFloat(comp.price),
      doc_count: parseInt(comp.doc_count) || 0,
      quantity: 1,
    }, idx));
    this.recalcTotals();
    Toast.success(`${comp.name} добавлен`);
  },

  _insertModItem(compId, modId) {
    const comp = this.components.find(c => c.id === compId);
    if (!comp) return;
    API.get(`/components/${compId}`).then(detail => {
      const mod = (detail.modifications || []).find(m => m.id === modId);
      if (!mod) return;
      const price = mod.price_override !== null ? parseFloat(mod.price_override) : parseFloat(comp.price);
      const modArticle = fullArticle(comp.article, mod.code, mod.full_article);
      const name = comp.name + ' — ' + (mod.name || mod.code);
      const container = document.getElementById('order-items-list');
      if (!container) return;
      const idx = container.querySelectorAll('[data-item-row]').length;
      container.insertAdjacentHTML('beforeend', this._renderItemCard({
        product_id: comp.id,
        product_name: name,
        article: modArticle,
        unit_price: price,
        doc_count: parseInt(comp.doc_count) || 0,
        quantity: 1,
      }, idx));
      this.recalcTotals();
      Toast.success(`${name} добавлен`);
    }).catch(() => {});
  },

  addCustomItem() {
    const container = document.getElementById('order-items-list');
    if (!container) return;
    const idx = container.querySelectorAll('[data-item-row]').length;
    container.insertAdjacentHTML('beforeend', this._renderItemCard({
      product_name: '',
      unit_price: 0,
      quantity: 1,
      _custom: true,
    }, idx));
  },

  removeItemRow(idx) {
    const row = document.querySelector(`[data-item-row="${idx}"]`);
    if (row) {
      row.remove();
      this.recalcTotals();
    }
  },

  recalcTotals() {
    // Получить наценку уровня клиента
    const clientSelect = document.getElementById('order-client');
    const clientOpt = clientSelect?.selectedOptions[0];
    const levelMarkupPct = parseFloat(clientOpt?.dataset?.markup) || 0;
    const levelName = clientOpt?.dataset?.level || '';

    const rows = document.querySelectorAll('[data-item-row]');
    let subtotalBase = 0;
    let subtotalFinal = 0;
    let levelPartSum = 0;
    let withoutLevel = 0;
    let priced = 0;

    rows.forEach(row => {
      const basePrice = parseFloat(row.querySelector('.item-base-price')?.value) || 0;
      const qty = parseFloat(row.querySelector('.item-qty')?.value) || 0;
      const manualMarkupPct = parseFloat(row.querySelector('.item-markup-pct')?.value) || 0;
      const isDrawingRow = row.querySelector('.item-is-drawing')?.value === '1' ||
        (row.querySelector('.item-product')?.value || '').startsWith('drawing_');
      const noLevel = row.querySelector('.item-no-level')?.value === '1';
      // Чертёж — цена уже итоговая, наценки к ней не применяются
      const effectivePrice = isDrawingRow
        ? basePrice
        : MarkupMath.toFinal(basePrice, levelMarkupPct, manualMarkupPct, noLevel);
      const lineTotal = effectivePrice * qty;
      subtotalBase += basePrice * qty;
      subtotalFinal += lineTotal;
      if (!isDrawingRow) {
        priced += 1;
        if (noLevel) withoutLevel += 1;
        // Сколько в цене именно наценки уровня клиента (без ручной наценки)
        levelPartSum += (effectivePrice - basePrice * (1 + manualMarkupPct / 100)) * qty;
      }

      const totalEl = row.querySelector('.item-total');
      if (totalEl) totalEl.textContent = Table.formatMoneyRaw(lineTotal);
    });

    const principalSelect = document.getElementById('order-principal');
    const selectedOption = principalSelect?.selectedOptions[0];
    // Ставка пары важнее ставки агента: у клиента могут быть свои условия
    const agentPct = parseFloat(selectedOption?.dataset?.comm) || 0;
    const commPct = this._pairRate ? this._pairRate.pct : agentPct;
    const rateNote = this._pairRate && this._pairRate.source === 'client'
      ? ' · своя ставка для клиента' : '';
    const commission = subtotalFinal * commPct / 100;
    const total = subtotalFinal;

    this._syncDocMarkup(levelMarkupPct);

    const levelHint = !levelMarkupPct || priced === 0
      ? ''
      : withoutLevel === priced
        ? '<div style="font-size:0.82rem;color:var(--text-muted);margin-top:4px">💰 Наценка клиента отключена — цены базовые</div>'
        : `<div style="font-size:0.82rem;color:var(--text-secondary);margin-top:4px">💰 Наценка уровня${levelName ? ` «${esc(levelName)}»` : ''} (${levelMarkupPct > 0 ? '+' : ''}${levelMarkupPct}%): <strong>${levelPartSum >= 0 ? '+' : ''}${Table.formatMoneyRaw(levelPartSum)}</strong>${withoutLevel > 0 ? ` · без наценки: ${withoutLevel} из ${priced}` : ''}</div>`;

    const totalsEl = document.getElementById('order-totals');
    if (totalsEl) {
      totalsEl.innerHTML = `
        <div style="font-size:1.1rem;">Итого: <strong style="color:var(--accent-teal)">${Table.formatMoney(total)}</strong></div>
        ${levelHint}
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px">Базовая сумма: ${Table.formatMoneyRaw(subtotalBase)}</div>
        <div style="font-size:0.82rem;color:var(--text-muted);margin-top:2px">в т.ч. вознаграждение агента (${commPct}%${rateNote}): ${Table.formatMoney(commission)}</div>
      `;
    }
  },

  /** Живой предпросмотр: «1809 от 20.11.2026», пока менеджер вписывает счёт. */
  _updateNumberPreview() {
    const node = document.getElementById('order-number-preview');
    if (!node) return;
    const number = (document.getElementById('order-invoice-number')?.value || '').trim();
    const date = document.getElementById('order-invoice-date')?.value || '';
    if (!number) {
      // Счёт ещё не вписан: «б/н от 05.12.2026» выглядело бы так, будто
      // счёт уже выставлен. Говорим прямо, что номер появится позже.
      // Коротко: подпись стоит в одной строке с названием поля.
      node.textContent = 'б/н, пока нет счёта';
      node.title = 'Номер заказа появится, когда впишете счёт';
      return;
    }
    const built = OrderNumber.build(number, date);
    node.textContent = built;
    // Подпись может обрезаться в узкой колонке — полный номер в подсказке
    node.title = `Номер заказа: ${built}`;
  },

  async saveOrder(id) {
    const client_id = document.getElementById('order-client').value;
    const principal_id = document.getElementById('order-principal').value;
    const order_date = document.getElementById('order-date').value;
    const status = document.getElementById('order-status').value;
    const comment = document.getElementById('order-comment').value;
    const invoice_number = document.getElementById('order-invoice-number')?.value.trim() || null;
    const invoice_date = document.getElementById('order-invoice-date')?.value || null;
    const invoice_path = document.getElementById('order-invoice-path')?.value || null;
    const payment_date = document.getElementById('order-payment-date')?.value || null;
    const customer_received_date = document.getElementById('order-customer-received')?.value || null;
    const use_client_payment_delay = !!document.getElementById('order-use-client-delay')?.checked;
    const tracking_number = document.getElementById('order-tracking-number')?.value.trim() || null;
    // Спецификация: пустая строка — осознанное «файла нет», а не «не трогать»
    const invoice_spec_path = document.getElementById('order-invoice-spec-path')?.value || '';
    const invoice_spec_name = document.getElementById('order-invoice-spec-name')?.value || '';
    const upd_number = document.getElementById('order-upd-number')?.value.trim() || null;
    const upd_date = document.getElementById('order-upd-date')?.value || null;
    // upd_path в форме есть всегда (скрытое поле), поэтому пустая строка —
    // это осознанное «файла нет», а не «не трогать»
    const upd_path = document.getElementById('order-upd-path')?.value || '';

    if (!client_id || !principal_id) {
      Toast.error('Выберите клиента и агента');
      return;
    }

    const rows = document.querySelectorAll('[data-item-row]');
    const items = [];
    rows.forEach(row => {
      const productInput = row.querySelector('.item-product');
      const nameInput = row.querySelector('.item-name');
      const priceInput = row.querySelector('.item-price');
      const qtyInput = row.querySelector('.item-qty');
      const isDrawingInput = row.querySelector('.item-is-drawing');

      const product_id = productInput ? (productInput.value && !productInput.value.startsWith('drawing_') ? productInput.value : null) : null;
      const product_name = nameInput ? nameInput.value : '';
      const isDrawing = isDrawingInput && isDrawingInput.value === '1';

      // В поле «Цена» — итог для клиента, сервер считает его из базовой
      const finalPrice = parseFloat(priceInput.value) || 0;
      const basePrice = parseFloat(row.querySelector('.item-base-price')?.value);
      const noLevelMarkup = row.querySelector('.item-no-level')?.value === '1';
      if (product_name && (finalPrice > 0 || basePrice > 0)) {
        const manualMarkupPct = parseFloat(row.querySelector('.item-markup-pct')?.value) || 0;
        const drawingId = parseInt(row.querySelector('.item-drawing-id')?.value) || null;
        const metadataRaw = row.querySelector('.item-metadata')?.value || '';
        let metadata;
        if (metadataRaw) {
          try { metadata = JSON.parse(metadataRaw); } catch (e) { metadata = undefined; }
        }
        // Наценку уровня и итоговую цену рассчитывает сервер
        items.push({
          product_id,
          product_name,
          base_price: Number.isFinite(basePrice) ? basePrice : finalPrice,
          markup_pct: manualMarkupPct,
          markup_rub: 0,
          no_level_markup: noLevelMarkup,
          quantity: Math.round(parseFloat(qtyInput.value)) || 1,
          is_drawing: isDrawing,
          drawing_id: drawingId,
          metadata,
        });
      }
    });

    if (items.length === 0) {
      Toast.error('Добавьте хотя бы одну позицию');
      return;
    }

    try {
      const payload = { client_id, principal_id, order_date, status, comment, items,
                        invoice_number, invoice_date, invoice_path, payment_date, tracking_number, customer_received_date, use_client_payment_delay,
                        invoice_spec_path, invoice_spec_name,
                        upd_number, upd_date, upd_path };
      if (id) {
        await API.put(`/orders/${id}`, payload);
        Toast.success('Заказ обновлён');
      } else {
        await API.post('/orders', payload);
        Toast.success('Заказ создан');
      }
      Modal.close();
      this.loadOrders();
    } catch (err) {
      Toast.error(err.message);
    }
  },

  // === Загрузка файла счёта ===
  _uploadInvoice() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx';
    input.onchange = async (e) => {
      if (!e.target.files[0]) return;
      const btn = document.getElementById('order-invoice-upload-btn');
      const prev = btn ? btn.textContent : '';
      if (btn) btn.textContent = '⏳ Загрузка…';
      try {
        const formData = new FormData();
        formData.append('file', e.target.files[0]);
        const res = await API.upload('/upload/drawing', formData);
        document.getElementById('order-invoice-path').value = res.path;
        if (btn) btn.textContent = '✅ Заменить';
        this._showDocLink('order-invoice-open', 'order-invoice-clear', res.path);
        Toast.success('Счёт загружен');
      } catch (err) {
        if (btn) btn.textContent = prev;
        Toast.error(err.message);
      }
    };
    input.click();
  },

  /** Счёт отвязан: заказ сохранится без файла, сам файл остаётся в uploads. */
  _clearInvoice() {
    const field = document.getElementById('order-invoice-path');
    if (field) field.value = '';
    const btn = document.getElementById('order-invoice-upload-btn');
    if (btn) btn.textContent = '📎 Прикрепить';
    this._showDocLink('order-invoice-open', 'order-invoice-clear', '');
  },

  // === Спецификация к счёту: один файл, при исправлении заменяется ===
  _uploadInvoiceSpec() {
    const input = document.createElement('input');
    input.type = 'file';
    // ровно то, что принимает сервер: рабочий документ поставщика
    input.accept = '.doc,.docx,.pdf,.png,.jpg,.jpeg';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const btn = document.getElementById('order-invoice-spec-upload-btn');
      const prev = btn ? btn.textContent : '';
      if (btn) btn.textContent = '⏳ Загрузка…';
      try {
        const formData = new FormData();
        formData.append('file', file);
        const res = await API.upload('/upload/order-spec', formData);
        document.getElementById('order-invoice-spec-path').value = res.path;
        // Имя с диска (spec_1759...docx) менеджеру ничего не говорит —
        // сохраняем то, как файл назывался у него
        const name = res.originalname || file.name || '';
        const nameField = document.getElementById('order-invoice-spec-name');
        if (nameField) nameField.value = name;
        if (btn) btn.textContent = `📄 ${name || 'файл'}`;
        this._showDocLink('order-invoice-spec-open', 'order-invoice-spec-clear', res.path);
        Toast.success('Спецификация загружена');
      } catch (err) {
        if (btn) btn.textContent = prev;
        Toast.error(err.message);
      }
    };
    input.click();
  },

  _clearInvoiceSpec() {
    for (const id of ['order-invoice-spec-path', 'order-invoice-spec-name']) {
      const field = document.getElementById(id);
      if (field) field.value = '';
    }
    const btn = document.getElementById('order-invoice-spec-upload-btn');
    if (btn) btn.textContent = '📎 Прикрепить';
    this._showDocLink('order-invoice-spec-open', 'order-invoice-spec-clear', '');
  },

  /** Показать/спрятать «Открыть» и крестик у файла: путь пуст — файла нет. */
  _showDocLink(linkId, clearId, path) {
    const link = document.getElementById(linkId);
    const clear = document.getElementById(clearId);
    if (link) {
      link.href = path || '#';
      link.hidden = !path;
    }
    if (clear) clear.hidden = !path;
  },

  // === УПД: один файл на заказ, при исправлении заменяется ===
  _uploadUpd() {
    const input = document.createElement('input');
    input.type = 'file';
    // ровно те форматы, что принимает сервер: скан или PDF от бухгалтерии
    input.accept = '.pdf,.png,.jpg,.jpeg';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const btn = document.getElementById('order-upd-upload-btn');
      const prev = btn ? btn.textContent : '';
      if (btn) btn.textContent = '⏳ Загрузка...';
      try {
        const formData = new FormData();
        formData.append('file', file);
        const res = await API.upload('/upload/order-upd', formData);
        document.getElementById('order-upd-path').value = res.path;
        if (btn) btn.textContent = '✅ Загружен · Заменить';
        this._showUpdLink(res.path);
        Toast.success('УПД загружен');
      } catch (err) {
        if (btn) btn.textContent = prev;
        Toast.error(err.message);
      }
    };
    input.click();
  },

  /** Показать ссылку «Открыть» и крестик после загрузки/в форме с файлом. */
  _showUpdLink(path) {
    this._showDocLink('order-upd-open', 'order-upd-clear', path);
  },

  // Файл отвязан: заказ сохранится без УПД, сам файл остаётся в uploads
  _clearUpd() {
    const field = document.getElementById('order-upd-path');
    if (field) field.value = '';
    const btn = document.getElementById('order-upd-upload-btn');
    if (btn) btn.textContent = '📎 Прикрепить УПД';
    this._showUpdLink('');
  },

  async deleteOrder(id) {
    if (!await ConfirmDialog.delete('Удалить этот заказ?')) return;
    try {
      await API.del(`/orders/${id}`);
      Toast.success('Заказ удалён');
      this.loadOrders();
    } catch (err) {
      Toast.error(err.message);
    }
  },
};
