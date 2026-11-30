/* Proposals Page — Коммерческие предложения */
const ProposalsPage = {
  filters: { status: '', client_id: '', search: '', page: 1 },
  clients: [],
  principals: [],
  components: [],
  searchTimeout: null,

  async render() {
    const content = document.getElementById('content-area');
    const canEdit = API.can('orders', 'edit');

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
          <input type="text" id="proposals-search" placeholder="Поиск по номеру или клиенту..." value="${this.filters.search}">
        </div>
        <div class="filter-group">
          <select class="filter-select" id="proposals-status-filter">
            <option value="">Все статусы</option>
            <option value="draft" ${this.filters.status === 'draft' ? 'selected' : ''}>Черновик</option>
            <option value="sent" ${this.filters.status === 'sent' ? 'selected' : ''}>Отправлено</option>
            <option value="accepted" ${this.filters.status === 'accepted' ? 'selected' : ''}>Принято</option>
            <option value="rejected" ${this.filters.status === 'rejected' ? 'selected' : ''}>Отклонено</option>
            <option value="converted" ${this.filters.status === 'converted' ? 'selected' : ''}>В заказе</option>
          </select>
          <select class="filter-select" id="proposals-client-filter">
            <option value="">Все клиенты</option>
            ${this.clients.map(c => `<option value="${c.id}" ${this.filters.client_id == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        ${canEdit ? '<button class="btn btn-primary" onclick="ProposalsPage.openCreateModal()">+ Новое КП</button>' : ''}
      </div>
      <div id="proposals-table-container">${Table.loading()}</div>
    `;

    document.getElementById('proposals-search').addEventListener('input', (e) => {
      clearTimeout(this.searchTimeout);
      this.searchTimeout = setTimeout(() => { this.filters.search = e.target.value; this.filters.page = 1; this.loadProposals(); }, 300);
    });
    document.getElementById('proposals-status-filter').addEventListener('change', (e) => { this.filters.status = e.target.value; this.filters.page = 1; this.loadProposals(); });
    document.getElementById('proposals-client-filter').addEventListener('change', (e) => { this.filters.client_id = e.target.value; this.filters.page = 1; this.loadProposals(); });

    this.loadProposals();
  },

  async loadProposals() {
    const container = document.getElementById('proposals-table-container');
    const canEdit = API.can('orders', 'edit');
    const canDelete = API.can('orders', 'delete');

    try {
      const params = new URLSearchParams();
      if (this.filters.status) params.set('status', this.filters.status);
      if (this.filters.client_id) params.set('client_id', this.filters.client_id);
      if (this.filters.search) params.set('search', this.filters.search);
      params.set('page', this.filters.page);
      params.set('limit', 30);

      const res = await API.get('/proposals?' + params.toString());
      const proposals = res.data;
      const total = res.total;

      if (proposals.length === 0) {
        container.innerHTML = Table.emptyState('Нет коммерческих предложений');
        return;
      }

      const statusMap = {
        draft: { label: 'Черновик', color: '#6b7280' },
        sent: { label: 'Отправлено', color: '#3b82f6' },
        accepted: { label: 'Принято', color: '#22c55e' },
        rejected: { label: 'Отклонено', color: '#ef4444' },
        converted: { label: 'В заказе', color: '#8b5cf6' },
      };

      container.innerHTML = `
        <div class="table-wrapper">
          <table class="data-table">
            <thead>
              <tr>
                <th>№ КП</th>
                <th>Дата</th>
                <th>Клиент</th>
                <th>Статус</th>
                <th class="text-right">Сумма</th>
                <th>Действ. до</th>
                <th class="text-right">Действия</th>
              </tr>
            </thead>
            <tbody>
              ${proposals.map(p => {
                const st = statusMap[p.status] || statusMap.draft;
                return `
                  <tr style="cursor:pointer" onclick="ProposalsPage.viewProposal(${p.id})" title="Нажмите для просмотра">
                    <td class="font-mono" style="font-weight:600">${esc(p.proposal_number)}</td>
                    <td>${Table.formatDate(p.created_at)}</td>
                    <td><a href="#" onclick="event.stopPropagation();App.navigateTo('client-profile',${p.client_id});return false" class="client-link">${esc(p.client_name) || '—'}</a></td>
                    <td>
                      <span class="badge" style="background:${st.color}15;color:${st.color};border:1px solid ${st.color}30;font-size:0.75rem;padding:2px 8px;border-radius:12px;font-weight:600">
                        ${st.label}
                      </span>
                    </td>
                    <td class="text-right" style="font-weight:600">${Table.formatMoney(p.total)}</td>
                    <td>${p.valid_until ? Table.formatDate(p.valid_until) : '<span class="text-muted">—</span>'}</td>
                    <td class="text-right" onclick="event.stopPropagation()">
                      <div class="table-actions" style="justify-content:flex-end">
                        <button class="action-btn" title="Скачать PDF" onclick="ProposalsPage.downloadPDF(${p.id})">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><polyline points="9 15 12 18 15 15"/></svg>
                        </button>
                        ${Table.actionBtn(Table.viewIcon, 'Просмотр', `ProposalsPage.viewProposal(${p.id})`)}
                        ${canEdit ? Table.actionBtn(Table.editIcon, 'Редактировать', `ProposalsPage.openEditModal(${p.id})`) : ''}
                        ${canEdit && !p.order_id ? `<button class="action-btn" title="Перевести в заказ" onclick="ProposalsPage.convertToOrder(${p.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg></button>` : ''}
                        ${canDelete ? Table.actionBtn(Table.deleteIcon, 'Удалить', `ProposalsPage.deleteProposal(${p.id})`, 'btn-danger') : ''}
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${total > 30 ? `
          <div class="pagination">
            ${this.filters.page > 1 ? `<button class="btn btn-secondary btn-sm" onclick="ProposalsPage.filters.page--;ProposalsPage.loadProposals()">← Назад</button>` : ''}
            <span class="text-muted" style="padding:0 10px">Стр. ${this.filters.page} из ${Math.ceil(total / 30)}</span>
            ${this.filters.page < Math.ceil(total / 30) ? `<button class="btn btn-secondary btn-sm" onclick="ProposalsPage.filters.page++;ProposalsPage.loadProposals()">Далее →</button>` : ''}
          </div>
        ` : ''}
      `;
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-text">${err.message}</div></div>`;
    }
  },

  // === ПРОСМОТР КП ===
  /** Карточка КП — тот же каркас, что у заказа: главное в шапке,
   *  позиции карточками (на телефоне таблица уезжала за экран),
   *  реквизиты и состав чертежей — свёрнутыми блоками. */
  async viewProposal(id) {
    try {
      const p = await API.get(`/proposals/${id}`);
      const canEdit = API.can('proposals', 'edit');
      const items = p.items || [];
      const money = v => Table.formatMoney(v);

      const statusMap = {
        draft: 'Черновик', sent: 'Отправлено', accepted: 'Принято',
        rejected: 'Отклонено', converted: 'В заказе',
      };

      // Повторное открытие не должно схлопывать раскрытые блоки
      const overlay = document.getElementById('modal-overlay');
      const cardOpen = Boolean(overlay && overlay.style.display === 'flex');
      const same = cardOpen && String(this._viewProposalId) === String(id);
      if (!same || !this._openGroups) this._openGroups = new Set();

      const chevron = `<svg class="order-view__chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;

      // --- Шапка: номер, статус, срок действия, итог
      const validUntil = p.valid_until ? Table.formatDate(p.valid_until) : '';
      const headHtml = `
        <div class="order-view__head">
          <div class="order-view__head-main">
            <div class="order-view__number">${esc(p.proposal_number)}${copyButton(p.proposal_number, 'Номер КП')}</div>
            <div class="order-view__badges">
              <span class="badge badge-${p.status === 'draft' ? 'new' : p.status === 'accepted' || p.status === 'converted' ? 'completed' : p.status === 'rejected' ? 'cancelled' : 'in_progress'}">${statusMap[p.status] || p.status}</span>
              <span class="order-view__date">${Table.formatDate(p.created_at)}</span>
              ${validUntil ? `<span class="order-view__date">действ. до ${validUntil}</span>` : ''}
              ${p.order_id ? `<span class="order-view__paid">✓ переведено в заказ</span>` : ''}
            </div>
          </div>
          <div class="order-view__total">
            <span class="order-view__total-label">Итого</span>
            ${money(p.total)}
          </div>
        </div>
      `;

      // --- Клиент и принципал: телефон и почта сразу, без перехода в карточку.
      //     Название — короткое (ООО «СИС Плюс»): полное юрлицо на телефоне
      //     занимает три строки и вытесняет контакты.
      const clientName = p.client_name || p.client_full_name;
      const contactLine = [
        phoneLinks(p.client_phone),
        p.client_email ? `<a href="mailto:${esc(p.client_email)}" class="order-view__contact">✉️ ${esc(p.client_email)}</a>` : '',
      ].filter(Boolean).join('');
      const commissionPct = Number(p.agent_commission_pct) || 0;
      const peopleHtml = `
        <div class="order-view__people">
          <div class="order-view__person">
            <span class="order-view__person-label">Клиент</span>
            <a href="#" class="client-link order-view__person-name" onclick="event.preventDefault();Modal.close();App.navigateTo('client-profile',${p.client_id})">${esc(clientName) || '—'}</a>
            ${contactLine ? `<div class="order-view__contacts">${contactLine}</div>` : ''}
          </div>
          <div class="order-view__person">
            <span class="order-view__person-label">Принципал</span>
            <div class="order-view__person-name">${esc(p.principal_name) || '—'}</div>
            ${commissionPct ? `<div class="order-view__note">комиссия ${commissionPct}%</div>` : ''}
          </div>
        </div>
      `;

      // --- Деньги: те же строки, что в заказе
      const vatRate = Number(p.vat_rate) || 0;
      const totalsHtml = `
        <div class="order-view__money">
          <div class="order-view__money-row"><span>Сумма позиций</span><span>${money(p.subtotal)}</span></div>
          ${vatRate ? `<div class="order-view__money-row"><span>в т.ч. НДС ${vatRate}%</span><span>${money(p.vat_amount)}</span></div>` : ''}
          <div class="order-view__money-row order-view__money-row--sum"><span>Итого</span><span>${money(p.total)}</span></div>
        </div>
      `;

      // --- Реквизиты: свёрнуты, на телефоне занимают пол-экрана
      const hasRequisites = p.client_inn || p.client_kpp || p.client_legal_address
        || p.client_bank_account || p.client_bank_name || p.client_bik || p.client_corr_account;
      const reqOpen = this.isGroupOpen('proposal-requisites');
      const reqHtml = hasRequisites ? `
        <div class="order-view__group">
          <button type="button" class="order-view__disclosure" aria-expanded="${reqOpen ? 'true' : 'false'}" onclick="ProposalsPage.toggleGroup(this, 'proposal-requisites')">
            <span>Реквизиты клиента</span>${chevron}
          </button>
          <div class="order-view__group-body" id="proposal-requisites"${reqOpen ? '' : ' hidden'}>
            <div class="order-view__field-grid">
              ${p.client_inn ? `<div class="order-view__field"><span class="order-view__field-label">ИНН${p.client_kpp ? ' / КПП' : ''}</span><span class="order-view__field-value font-mono">${esc(p.client_inn)}${p.client_kpp ? ` / ${esc(p.client_kpp)}` : ''}</span></div>` : ''}
              ${p.client_legal_address ? `<div class="order-view__field"><span class="order-view__field-label">Юр. адрес</span><span class="order-view__field-value">${esc(p.client_legal_address)}</span></div>` : ''}
              ${p.client_bank_account ? `<div class="order-view__field"><span class="order-view__field-label">Р/с</span><span class="order-view__field-value font-mono">${esc(p.client_bank_account)}</span></div>` : ''}
              ${p.client_bank_name ? `<div class="order-view__field"><span class="order-view__field-label">Банк</span><span class="order-view__field-value">${esc(p.client_bank_name)}</span></div>` : ''}
              ${p.client_bik ? `<div class="order-view__field"><span class="order-view__field-label">БИК</span><span class="order-view__field-value font-mono">${esc(p.client_bik)}</span></div>` : ''}
              ${p.client_corr_account ? `<div class="order-view__field"><span class="order-view__field-label">К/с</span><span class="order-view__field-value font-mono">${esc(p.client_corr_account)}</span></div>` : ''}
            </div>
          </div>
        </div>` : '';

      const commentHtml = p.comment ? `<div class="order-view__comment">${esc(p.comment)}</div>` : '';

      // --- Позиции карточками: на телефоне таблица уезжала за экран.
      const itemsHtml = `
        <section class="order-items">
          <div class="order-items__title">Позиции <span class="order-items__count">${items.length}</span></div>
          <div class="order-items__list">
            ${items.map(item => {
              const qty = Number(item.quantity) || 0;
              const unit = Number(item.unit_price) || 0;
              return `
                <div class="order-item">
                  <div class="order-item__top">
                    <span class="order-item__article font-mono">${esc(item.article) || '—'}</span>
                    <span class="order-item__sum">${money(item.line_total)}</span>
                  </div>
                  <div class="order-item__name">${esc(item.product_name)}${item.is_drawing ? ' 📐' : ''}</div>
                  ${item.description ? `<div class="order-item__desc">${esc(item.description)}</div>` : ''}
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

      // --- Состав чертежей: свёрнутый блок
      const drawingMeta = Table.renderDrawingMetadata(items);
      const drawOpen = this.isGroupOpen('proposal-drawings');
      const drawingsHtml = drawingMeta ? `
        <div class="order-view__group">
          <button type="button" class="order-view__disclosure" aria-expanded="${drawOpen ? 'true' : 'false'}" onclick="ProposalsPage.toggleGroup(this, 'proposal-drawings')">
            <span>Состав чертежей</span>${chevron}
          </button>
          <div class="order-view__group-body" id="proposal-drawings"${drawOpen ? '' : ' hidden'}>${drawingMeta}</div>
        </div>` : '';

      Modal.open({
        title: p.proposal_number,
        titleAction: copyButton(p.proposal_number, 'Номер КП'),
        wide: true,
        className: 'modal-comp',
        autoFocus: false,
        body: `${headHtml}${peopleHtml}${totalsHtml}${reqHtml}${commentHtml}${itemsHtml}${drawingsHtml}`,
        footer: `
          <button class="btn btn-secondary" onclick="Modal.close()">Закрыть</button>
          <button class="btn btn-secondary" onclick="ProposalsPage.downloadPDF(${p.id})">📄 PDF</button>
          ${p.order_id
            ? `<button class="btn btn-primary" onclick="Modal.close();App.navigateTo('orders')">📋 Перейти к заказу</button>`
            : (canEdit ? `<button class="btn btn-primary" onclick="Modal.close();ProposalsPage.convertToOrder(${p.id})">✅ В заказ</button>` : '')}
        `,
      });

      this._viewProposalId = id;
    } catch (err) { Toast.error(err.message); }
  },

  /** Раскрытие/сворачивание блоков карточки КП. */
  isGroupOpen(name) {
    return Boolean(this._openGroups && this._openGroups.has(name));
  },

  toggleGroup(button, name) {
    if (!this._openGroups) this._openGroups = new Set();
    const body = document.getElementById(name);
    const open = !this.isGroupOpen(name);
    if (open) this._openGroups.add(name);
    else this._openGroups.delete(name);
    if (button) button.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (body) body.hidden = !open;
  },

  // === СОЗДАНИЕ / РЕДАКТИРОВАНИЕ ===
  openCreateModal() { this._openModal(null); },

  async openEditModal(id) {
    try {
      const proposal = await API.get(`/proposals/${id}`);
      this._openModal(proposal);
    } catch (err) { Toast.error(err.message); }
  },

  _openModal(proposal) {
    const isEdit = !!proposal;
    const items = isEdit ? (proposal.items || []) : [];
    // Уровень цен нужен уже при отрисовке строк: в поле «Цена» показываем итог
    const selectedClient = isEdit ? this.clients.find(c => String(c.id) === String(proposal.client_id)) : null;
    const initialLevelPct = parseFloat(selectedClient?.pricing_markup_pct) || 0;
    // Наценка отключена у всех позиций с ценой — значит, и общий тумблер снят
    const pricedItems = items.filter(item => !item.is_drawing);
    const allNoMarkup = pricedItems.length > 0 && pricedItems.every(item => item.no_level_markup === true);

    Modal.open({
      title: isEdit ? `Редактировать ${proposal.proposal_number}` : 'Новое КП',
      wide: true,
      body: `
        <form id="proposal-form">
          <div class="form-row">
            <div class="form-group">
              <label>Клиент *</label>
              <select class="form-control" id="prop-client">
                <option value="">Выберите клиента</option>
                ${this.clients.map(c => `<option value="${c.id}" data-markup="${c.pricing_markup_pct || 0}" data-level="${esc(c.pricing_level_name)}" ${isEdit && proposal.client_id == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
              </select>
              <div id="prop-client-level" style="margin-top:4px;font-size:0.78rem"></div>
              <label class="markup-switch" id="prop-markup-switch" title="Снять галочку — все позиции пойдут по базовой цене, без наценки уровня клиента">
                <input type="checkbox" id="prop-level-markup" ${allNoMarkup ? '' : 'checked'}
                       onchange="ProposalsPage.toggleLevelMarkup(this.checked)">
                <span id="prop-markup-switch-label">Наценка клиента</span>
              </label>
            </div>
            <div class="form-group">
              <label>Принципал</label>
              <select class="form-control" id="prop-principal">
                <option value="">Без принципала</option>
                ${this.principals.map((p, i) => `<option value="${p.id}" ${isEdit ? (proposal.principal_id == p.id ? 'selected' : '') : (i === 0 ? 'selected' : '')}>${esc(p.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Действительно до</label>
              <input type="date" class="form-control" id="prop-valid-until" value="${isEdit && proposal.valid_until ? proposal.valid_until.split('T')[0] : ''}">
            </div>
            <div class="form-group">
              <label>Статус</label>
              <select class="form-control" id="prop-status">
                <option value="draft" ${isEdit && proposal.status === 'draft' ? 'selected' : ''}>Черновик</option>
                <option value="sent" ${isEdit && proposal.status === 'sent' ? 'selected' : ''}>Отправлено</option>
                <option value="accepted" ${isEdit && proposal.status === 'accepted' ? 'selected' : ''}>Принято</option>
                <option value="rejected" ${isEdit && proposal.status === 'rejected' ? 'selected' : ''}>Отклонено</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Комментарий</label>
            <textarea class="form-control" id="prop-comment" rows="2">${isEdit ? esc(proposal.comment) : ''}</textarea>
          </div>

          <h4 class="mb-1 mt-2" style="color:var(--text-secondary)">Позиции</h4>
          <div id="prop-items-list">
            ${items.map((item, i) => this._renderItemCard(item, i, initialLevelPct)).join('')}
          </div>

          <div class="flex gap-1 mt-1" style="flex-wrap:wrap">
            <button type="button" class="btn btn-primary btn-sm" onclick="ProposalsPage.openComponentCatalog()">📦 Из каталога</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="ProposalsPage.addCustomItem()">✏️ Произвольная позиция</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="ProposalsPage.openDrawingPicker()">📐 Добавить чертёж</button>
          </div>

          <div class="mt-2" id="prop-totals" style="text-align:right; font-size:0.95rem;"></div>
        </form>
      `,
      footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">Отмена</button>
        <button class="btn btn-primary" onclick="ProposalsPage.saveProposal(${isEdit ? proposal.id : 'null'})">${isEdit ? 'Сохранить' : 'Создать'}</button>
      `,
    });
    document.getElementById('prop-client').addEventListener('change', () => this._refreshAllPrices());
    this.recalcTotals();
  },

  /** Уровень цен клиента, выбранного в форме. */
  _levelPct() {
    const select = document.getElementById('prop-client');
    const opt = select && select.selectedOptions ? select.selectedOptions[0] : null;
    return parseFloat(opt?.dataset?.markup) || 0;
  },

  /** Цена в строке — итоговая для клиента; базовая лежит в скрытом поле. */
  _renderItemCard(item, idx, levelPct) {
    const isDrawing = item.is_drawing || false;
    const displayName = item.product_name || (isDrawing ? 'Чертёж' : 'Позиция');
    const icon = isDrawing ? '📐' : '📦';
    const article = item.article || '';
    const level = isDrawing ? 0 : (levelPct !== undefined ? Number(levelPct) || 0 : this._levelPct());
    // Базовая цена без наценок; итог показываем менеджеру, базовую храним
    const basePrice = item.base_price !== null && item.base_price !== undefined
      ? Number(item.base_price)
      : (Number(item.unit_price) || 0);
    // Новая позиция наследует общий переключатель: если наценка на документ
    // выключена, добавленная строка тоже идёт по базовой цене.
    const docBox = document.getElementById('prop-level-markup');
    const docNoMarkup = Boolean(docBox && docBox.checked === false);
    const noLevel = item.no_level_markup === undefined || item.no_level_markup === null
      ? docNoMarkup
      : item.no_level_markup === true;
    const markupPct = item.markup_pct || 0;
    const price = isDrawing ? basePrice : MarkupMath.toFinal(basePrice, level, markupPct, noLevel);
    const qty = item.quantity || 1;
    const markupLabel = !level ? '0%' : (noLevel ? 'без' : `${level > 0 ? '+' : ''}${level}%`);
    const markupClass = isDrawing || !level ? 'is-disabled' : (noLevel ? 'is-off' : 'is-on');
    const markupTitle = isDrawing
      ? 'Для чертежей цена уже итоговая: наценки к ней не применяются'
      : !level
        ? 'У клиента не задан уровень цен — наценка не применяется'
        : noLevel
          ? `Наценка клиента ${level > 0 ? '+' : ''}${level}% отключена: позиция идёт по базовой цене. Нажмите, чтобы вернуть`
          : `Наценка клиента ${level > 0 ? '+' : ''}${level}% применяется. Нажмите, чтобы продать по базовой цене`;
    const sw = 'display:flex;align-items:stretch;border-radius:6px;border:1px solid var(--border);overflow:hidden;height:32px';
    const sb = 'width:26px;border:none;background:var(--bg-tertiary);color:var(--text-secondary);cursor:pointer;font-size:0.95rem;font-weight:700;display:flex;align-items:center;justify-content:center;transition:all 0.15s;flex-shrink:0';
    const hi = "this.style.background='var(--accent-teal)';this.style.color='#fff'";
    const ho = "this.style.background='var(--bg-tertiary)';this.style.color='var(--text-secondary)'";
    const si = 'flex:1;text-align:center;font-size:0.85rem;font-weight:600;border:none;border-left:1px solid var(--border);border-right:1px solid var(--border);border-radius:0;padding:0;-moz-appearance:textfield;min-width:0';
    return `
      <div data-prop-item="${idx}" style="margin-bottom:6px;padding:8px 12px;background:var(--bg-main);border-radius:10px;border:1px solid var(--border);transition:border-color 0.15s" onmouseenter="this.style.borderColor='var(--accent-teal)'" onmouseleave="this.style.borderColor='var(--border)'">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span style="font-size:1rem;flex-shrink:0">${icon}</span>
          <div style="flex:1;min-width:80px;overflow:hidden">
            <div style="display:flex;align-items:baseline;gap:6px">
              ${article ? `<span class="font-mono" style="font-weight:700;font-size:0.82rem;color:var(--accent-teal);white-space:nowrap">${esc(article)}</span>` : ''}
              <span style="font-size:0.78rem;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(displayName)}">${esc(displayName)}</span>
            </div>
          </div>
          <div style="flex-shrink:0;width:140px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Цена ₽</div>
            <div style="${sw}">
              <button type="button" onclick="var inp=this.nextElementSibling;inp.value=Math.max(0,(parseFloat(inp.value||0)-10)).toFixed(2);inp.dispatchEvent(new Event('input'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">−</button>
              <input type="number" step="0.01" class="form-control prop-item-price" value="${price}" placeholder="0" style="${si}" title="Итоговая цена для клиента. Базовая: ${basePrice} ₽" oninput="ProposalsPage._onPriceManualChange(this)">
              <button type="button" onclick="var inp=this.previousElementSibling;inp.value=(parseFloat(inp.value||0)+10).toFixed(2);inp.dispatchEvent(new Event('input'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">+</button>
            </div>
          </div>
          <div style="flex-shrink:0;width:78px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Наценка</div>
            <button type="button" class="markup-toggle ${markupClass}" style="width:100%;height:32px"
                    onclick="ProposalsPage.toggleRowMarkup(this)" title="${esc(markupTitle)}">${markupLabel}</button>
          </div>
          <div style="flex-shrink:0;width:95px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Нац. %</div>
            <div style="${sw}">
              <button type="button" onclick="var inp=this.nextElementSibling;inp.value=parseInt(inp.value||0)-1;inp.dispatchEvent(new Event('input'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">−</button>
              <input type="number" step="1" class="form-control prop-item-markup" value="${markupPct}" style="${si}" oninput="ProposalsPage._applyMarkup(this)">
              <button type="button" onclick="var inp=this.previousElementSibling;inp.value=parseInt(inp.value||0)+1;inp.dispatchEvent(new Event('input'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">+</button>
            </div>
          </div>
          <div style="flex-shrink:0;width:95px">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Кол-во</div>
            <div style="${sw}">
              <button type="button" onclick="var inp=this.nextElementSibling;inp.value=Math.max(1,parseInt(inp.value||1)-1);inp.dispatchEvent(new Event('input'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">−</button>
              <input type="number" class="form-control prop-item-qty" value="${qty}" min="1" style="${si};font-weight:700" oninput="ProposalsPage.recalcTotals()">
              <button type="button" onclick="var inp=this.previousElementSibling;inp.value=parseInt(inp.value||1)+1;inp.dispatchEvent(new Event('input'))" style="${sb}" onmouseenter="${hi}" onmouseleave="${ho}">+</button>
            </div>
          </div>
          <div style="flex-shrink:0;width:90px;text-align:right">
            <div style="font-size:0.6rem;color:var(--text-muted);margin-bottom:2px;font-weight:600;text-transform:uppercase;letter-spacing:0.3px">Сумма</div>
            <div class="prop-item-total" style="font-weight:700;font-size:0.95rem;color:var(--accent-teal);line-height:32px">${Table.formatMoneyRaw(price * qty)}</div>
          </div>
          <button type="button" onclick="this.closest('[data-prop-item]').remove();ProposalsPage.recalcTotals()" style="flex-shrink:0;width:28px;height:28px;border-radius:6px;border:1px solid var(--border);background:var(--bg-tertiary);color:var(--accent-red);cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:0.75rem;transition:all 0.15s;margin-top:10px" onmouseenter="this.style.background='var(--accent-red)';this.style.color='#fff';this.style.borderColor='var(--accent-red)'" onmouseleave="this.style.background='var(--bg-tertiary)';this.style.color='var(--accent-red)';this.style.borderColor='var(--border)'">✕</button>
        </div>
        <input type="hidden" class="prop-item-name" value="${item.product_name || ''}">
        <input type="hidden" class="prop-item-image" value="${item.image_path || ''}">
        <input type="hidden" class="prop-item-drawing-id" value="${item.drawing_id || ''}">
        <input type="hidden" class="prop-item-is-drawing" value="${isDrawing}">
        <input type="hidden" class="prop-item-product-id" value="${item.product_id || ''}">
        <input type="hidden" class="prop-item-base-price" value="${basePrice}">
        <input type="hidden" class="prop-item-no-level" value="${noLevel ? '1' : ''}">
      </div>
    `;
  },

  /** Перерисовать подпись тумблера наценки в строке. */
  _paintRowMarkup(row) {
    const btn = row.querySelector('.markup-toggle');
    if (!btn) return;
    const isDrawing = row.querySelector('.prop-item-is-drawing')?.value === 'true';
    const level = this._levelPct();
    const noLevel = row.querySelector('.prop-item-no-level')?.value === '1';
    btn.classList.toggle('is-on', !isDrawing && !!level && !noLevel);
    btn.classList.toggle('is-off', !isDrawing && !!level && noLevel);
    btn.classList.toggle('is-disabled', isDrawing || !level);
    btn.textContent = isDrawing || !level ? (isDrawing ? '—' : '0%') : (noLevel ? 'без' : `${level > 0 ? '+' : ''}${level}%`);
  },

  /** Наценка клиента на одну позицию: выключить или вернуть. */
  toggleRowMarkup(button) {
    const row = button.closest('[data-prop-item]');
    if (!row) return;
    if (row.querySelector('.prop-item-is-drawing')?.value === 'true') return;
    if (!this._levelPct()) return;
    const hidden = row.querySelector('.prop-item-no-level');
    if (!hidden) return;
    hidden.value = hidden.value === '1' ? '' : '1';
    this._paintRowMarkup(row);
    this._refreshRowPrice(row);
    this.recalcTotals();
  },

  /** Общий тумблер: включить или выключить наценку клиента на все позиции. */
  toggleLevelMarkup(checked) {
    document.querySelectorAll('[data-prop-item]').forEach(row => {
      if (row.querySelector('.prop-item-is-drawing')?.value === 'true') return;
      const hidden = row.querySelector('.prop-item-no-level');
      if (!hidden) return;
      hidden.value = checked ? '' : '1';
      this._paintRowMarkup(row);
      this._refreshRowPrice(row);
    });
    this.recalcTotals();
  },

  /** Согласовать общий тумблер со строками: смешанное состояние — «частично». */
  _syncDocMarkup(levelPct) {
    const box = document.getElementById('prop-level-markup');
    const label = document.getElementById('prop-markup-switch-label');
    const level = levelPct !== undefined ? levelPct : this._levelPct();
    if (label) label.textContent = level ? `Наценка клиента ${level > 0 ? '+' : ''}${level}%` : 'Наценка клиента не задана';
    if (!box) return;
    box.disabled = !level;
    const rows = [...document.querySelectorAll('[data-prop-item]')]
      .filter(row => row.querySelector('.prop-item-is-drawing')?.value !== 'true');
    const off = rows.filter(row => row.querySelector('.prop-item-no-level')?.value === '1').length;
    box.checked = rows.length > 0 && off === 0;
    box.indeterminate = rows.length > 0 && off > 0 && off < rows.length;
  },

  /** Показать в поле цены итог, посчитанный из базовой: после смены наценок. */
  _refreshRowPrice(row, levelPct) {
    const input = row.querySelector('.prop-item-price');
    if (!input) return;
    const base = parseFloat(row.querySelector('.prop-item-base-price')?.value) || 0;
    const manual = parseFloat(row.querySelector('.prop-item-markup')?.value) || 0;
    const isDrawing = row.querySelector('.prop-item-is-drawing')?.value === 'true';
    const noLevel = row.querySelector('.prop-item-no-level')?.value === '1';
    const level = levelPct !== undefined ? levelPct : this._levelPct();
    const final = isDrawing ? base : MarkupMath.toFinal(base, level, manual, noLevel);
    input.value = final.toFixed(2);
    input.title = `Итоговая цена для клиента. Базовая: ${base.toFixed(2)} ₽`;
  },

  _refreshAllPrices() {
    const level = this._levelPct();
    document.querySelectorAll('[data-prop-item]').forEach(row => {
      this._paintRowMarkup(row);
      this._refreshRowPrice(row, level);
    });
    this.recalcTotals();
  },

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
                  <tr style="cursor:pointer" onclick="ProposalsPage._addCatalogComponent(${c.id})">
                    <td>${c.image_path ? `<img src="${c.image_path}" style="width:32px;height:32px;object-fit:cover;border-radius:4px">` : '📦'}</td>
                    <td class="font-mono" style="color:var(--accent-teal)">${esc(c.article)}</td>
                    <td>${esc(c.name)}${modCount > 0 ? `<span style="margin-left:6px;padding:1px 6px;border-radius:8px;font-size:0.65rem;font-weight:600;background:var(--accent-teal);color:#fff">${modCount} мод.</span>` : ''}</td>
                    <td><span class="badge badge-in_progress" style="font-size:0.7rem">${esc(c.category_name) || '—'}</span></td>
                    <td class="text-right">${Table.formatMoney(c.price)}</td>
                    <td class="text-right"><button class="btn btn-primary btn-sm" onclick="event.stopPropagation();ProposalsPage._addCatalogComponent(${c.id})">+</button></td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      ` : Table.emptyState('Компоненты не найдены');
    };

    // Overlay поверх модальки КП
    const overlay = document.createElement('div');
    overlay.id = 'prop-catalog-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:10000;display:flex;align-items:center;justify-content:center';
    overlay.innerHTML = `
      <div style="background:var(--bg-card);border-radius:16px;padding:24px;width:700px;max-width:95vw;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.4)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
          <h3 style="margin:0;color:var(--text-primary)">Каталог компонентов</h3>
          <button onclick="document.getElementById('prop-catalog-overlay').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-muted);padding:4px 8px">✕</button>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:12px">
          <input type="text" class="form-control" id="prop-cat-search" placeholder="Поиск по артикулу или названию..." style="flex:1">
          <select class="form-control" id="prop-cat-filter" style="width:180px">
            <option value="">Все категории</option>
            ${categories.map(cat => `<option value="${esc(cat)}">${esc(cat)}</option>`).join('')}
          </select>
        </div>
        <div id="prop-cat-list" style="flex:1;overflow-y:auto">${renderList()}</div>
      </div>
    `;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);

    document.getElementById('prop-cat-search').addEventListener('input', (e) => {
      filterSearch = e.target.value;
      document.getElementById('prop-cat-list').innerHTML = renderList();
    });
    document.getElementById('prop-cat-filter').addEventListener('change', (e) => {
      filterCat = e.target.value;
      document.getElementById('prop-cat-list').innerHTML = renderList();
    });
  },

  async _addCatalogComponent(compId) {
    const comp = this.components.find(c => c.id === compId);
    if (!comp) return;

    // Если есть модификации — показать пикер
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

    this._insertComponentItem(comp, null);
  },

  _showModPicker(comp, mods) {
    const overlay = document.getElementById('prop-catalog-overlay');
    if (!overlay) return;
    const content = overlay.querySelector('div');

    const renderMods = () => {
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
          <h3 style="margin:0;color:var(--text-primary)">Модификации: ${esc(comp.article)}</h3>
          <button onclick="document.getElementById('prop-catalog-overlay').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-muted);padding:4px 8px">✕</button>
        </div>
        <div style="margin-bottom:12px;font-size:0.85rem;color:var(--text-muted)">Выберите модификацию или базовый компонент</div>
        <div style="display:flex;flex-direction:column;gap:8px;overflow-y:auto;max-height:60vh">
          <div style="background:var(--bg-main);border:1px solid var(--border);border-radius:10px;padding:10px 14px;cursor:pointer;transition:border-color 0.2s"
               onclick="ProposalsPage._insertComponentItem(ProposalsPage.components.find(c=>c.id===${comp.id}), null);ProposalsPage._backToCatalog()"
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
                   onclick="ProposalsPage._insertModItem(${comp.id}, ${m.id});ProposalsPage._backToCatalog()"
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
          <button class="btn btn-secondary btn-sm" onclick="ProposalsPage._backToCatalog()">← К каталогу</button>
        </div>
      `;
    };

    content.innerHTML = renderMods();
  },

  _backToCatalog() {
    const overlay = document.getElementById('prop-catalog-overlay');
    if (overlay) overlay.remove();
    this.openComponentCatalog();
  },

  _insertComponentItem(comp, modId) {
    const container = document.getElementById('prop-items-list');
    if (!container) return;
    const idx = container.querySelectorAll('[data-prop-item]').length;
    const item = {
      product_id: comp.id,
      product_name: comp.name,
      article: comp.article || '',
      unit_price: parseFloat(comp.price),
      quantity: 1,
      image_path: comp.image_path || '',
    };
    container.insertAdjacentHTML('beforeend', this._renderItemCard(item, idx));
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
      const container = document.getElementById('prop-items-list');
      if (!container) return;
      const idx = container.querySelectorAll('[data-prop-item]').length;
      container.insertAdjacentHTML('beforeend', this._renderItemCard({
        product_id: comp.id,
        product_name: name,
        article: modArticle,
        unit_price: price,
        quantity: 1,
        image_path: comp.image_path || '',
      }, idx));
      this.recalcTotals();
      Toast.success(`${name} добавлен`);
    }).catch(() => {});
  },

  async openDrawingPicker() {
    const clientId = document.getElementById('prop-client')?.value;
    try {
      let url = '/drawings?limit=500';
      if (clientId) url += `&client_id=${clientId}`;
      const res = await API.get(url);
      const drawings = res.data || [];
      if (drawings.length === 0) {
        Toast.info('Нет доступных чертежей' + (clientId ? ' для выбранного клиента' : ''));
        return;
      }
      this._loadedDrawings = drawings;

      const overlay = document.createElement('div');
      overlay.id = 'drawing-picker-overlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;padding:20px;';
      overlay.innerHTML = `
        <div style="background:var(--bg-card);border-radius:16px;padding:24px;width:500px;max-width:90vw;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.4)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
            <h3 style="margin:0;color:var(--text-primary)">Выберите чертёж</h3>
            <button onclick="document.getElementById('drawing-picker-overlay').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-muted);padding:4px 8px">✕</button>
          </div>
          <div style="overflow-y:auto;flex:1">
            ${drawings.map(d => `
              <div style="display:flex;align-items:center;gap:12px;padding:10px;border-bottom:1px solid var(--border);cursor:pointer;border-radius:8px"
                   onmouseover="this.style.background='var(--bg-main)'" onmouseout="this.style.background=''"
                   onclick="ProposalsPage.addDrawingItem(${d.id})">
                <div style="width:48px;height:48px;background:var(--bg-main);border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:1.2rem">📐</div>
                <div style="flex:1;min-width:0">
                  <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.title || d.name) || 'Чертёж #' + d.id}</div>
                  <div style="font-size:0.8rem;color:var(--text-muted)">${esc(d.client_name)} · <strong>${Table.formatMoneyRaw(d.total_cost || 0)}</strong></div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
      document.body.appendChild(overlay);
    } catch (err) {
      Toast.error(err.message);
    }
  },

  addDrawingItem(drawingId) {
    const drawing = (this._loadedDrawings || []).find(d => d.id === drawingId);
    if (!drawing) return;

    const overlay = document.getElementById('drawing-picker-overlay');
    if (overlay) overlay.remove();

    const container = document.getElementById('prop-items-list');
    if (!container) return;
    const idx = container.querySelectorAll('[data-prop-item]').length;
    const drawingName = drawing.title || drawing.name || `Чертёж #${drawingId}`;
    container.insertAdjacentHTML('beforeend', this._renderItemCard({
      product_name: `Чертёж: ${drawingName}`,
      unit_price: parseFloat(drawing.total_cost) || 0,
      quantity: 1,
      is_drawing: true,
      drawing_id: drawing.id,
      image_path: '',
    }, idx));
    this.recalcTotals();
    Toast.success(`Чертёж «${drawingName}» добавлен`);
  },

  addCustomItem() {
    const container = document.getElementById('prop-items-list');
    if (!container) return;
    const idx = container.querySelectorAll('[data-prop-item]').length;
    container.insertAdjacentHTML('beforeend', this._renderCustomItemCard(idx));
  },

  _renderCustomItemCard(idx) {
    // Произвольная позиция тоже слушается общего тумблера наценки
    const level = this._levelPct();
    const docBox = document.getElementById('prop-level-markup');
    const noLevel = level > 0 && Boolean(docBox && docBox.checked === false);
    const markupLabel = !level ? '0%' : (noLevel ? 'без' : `${level > 0 ? '+' : ''}${level}%`);
    const markupClass = !level ? 'is-disabled' : (noLevel ? 'is-off' : 'is-on');
    return `
      <div data-prop-item="${idx}" style="margin-bottom:8px;padding:10px 14px;background:var(--bg-main);border-radius:10px;border:1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <span style="font-size:1rem">✏️</span>
          <input type="text" class="form-control prop-item-name" value="" placeholder="Название позиции" style="flex:1;font-weight:600;font-size:0.88rem">
          <button type="button" class="btn btn-danger btn-sm" onclick="this.closest('[data-prop-item]').remove();ProposalsPage.recalcTotals()" style="padding:2px 8px;font-size:0.75rem">✕</button>
        </div>
        <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">
          <div style="flex-shrink:0">
            <label style="display:block;font-size:0.7rem;color:var(--text-muted);margin-bottom:3px">Цена, ₽</label>
            <input type="number" step="0.01" class="form-control prop-item-price" value="" placeholder="0.00" style="width:110px;text-align:right;font-size:0.85rem" oninput="ProposalsPage._onPriceManualChange(this)">
          </div>
          <div style="flex-shrink:0">
            <label style="display:block;font-size:0.7rem;color:var(--text-muted);margin-bottom:3px">Наценка, %</label>
            <input type="number" step="1" class="form-control prop-item-markup" value="0" style="width:65px;text-align:center;font-size:0.85rem" oninput="ProposalsPage._applyMarkup(this)">
          </div>
          <div style="flex-shrink:0">
            <label style="display:block;font-size:0.7rem;color:var(--text-muted);margin-bottom:3px">Наценка клиента</label>
            <button type="button" class="markup-toggle ${markupClass}" style="width:76px;height:32px"
                    onclick="ProposalsPage.toggleRowMarkup(this)" title="Наценка уровня клиента: нажмите, чтобы продать позицию по базовой цене">${markupLabel}</button>
          </div>
          <div style="flex-shrink:0">
            <label style="display:block;font-size:0.7rem;color:var(--text-muted);margin-bottom:3px">Кол-во</label>
            <input type="number" class="form-control prop-item-qty" value="1" min="1" style="width:60px;text-align:center;font-size:0.85rem" oninput="ProposalsPage.recalcTotals()">
          </div>
          <div style="flex-shrink:0;min-width:90px;text-align:right;padding-bottom:6px">
            <label style="display:block;font-size:0.7rem;color:var(--text-muted);margin-bottom:3px">Сумма</label>
            <div style="font-weight:600;font-size:0.85rem;color:var(--accent-teal)" class="prop-item-total">—</div>
          </div>
        </div>
        <input type="hidden" class="prop-item-image" value="">
        <input type="hidden" class="prop-item-drawing-id" value="">
        <input type="hidden" class="prop-item-is-drawing" value="false">
        <input type="hidden" class="prop-item-product-id" value="">
        <input type="hidden" class="prop-item-base-price" value="0">
        <input type="hidden" class="prop-item-no-level" value="${noLevel ? '1' : ''}">
      </div>
    `;
  },

  /** Ручная наценка %: базовая цена не меняется, итог пересчитывается. */
  _applyMarkup(input) {
    const row = input.closest('[data-prop-item]');
    if (row) this._refreshRowPrice(row);
    this.recalcTotals();
  },

  /** Правка поля «Цена»: менеджер задаёт итог — базовую цену считаем обратно. */
  _onPriceManualChange(input) {
    const row = input.closest('[data-prop-item]');
    if (row) {
      const final = parseFloat(input.value) || 0;
      const isDrawing = row.querySelector('.prop-item-is-drawing')?.value === 'true';
      const manual = parseFloat(row.querySelector('.prop-item-markup')?.value) || 0;
      const noLevel = row.querySelector('.prop-item-no-level')?.value === '1';
      const base = isDrawing ? final : MarkupMath.toBase(final, this._levelPct(), manual, noLevel);
      const hidden = row.querySelector('.prop-item-base-price');
      if (hidden) hidden.value = base.toFixed(2);
      input.title = `Итоговая цена для клиента. Базовая: ${base.toFixed(2)} ₽`;
    }
    this.recalcTotals();
  },

  recalcTotals() {
    const clientSelect = document.getElementById('prop-client');
    const clientOpt = clientSelect?.selectedOptions[0];
    const levelMarkupPct = parseFloat(clientOpt?.dataset?.markup) || 0;
    const levelName = clientOpt?.dataset?.level || '';

    // Обновить бейдж уровня
    const levelEl = document.getElementById('prop-client-level');
    if (levelEl && clientSelect?.value) {
      if (levelName) {
        const color = levelMarkupPct > 0 ? 'var(--accent-teal)' : levelMarkupPct < 0 ? 'var(--accent-blue)' : 'var(--text-muted)';
        levelEl.innerHTML = `<span style="padding:2px 10px;border-radius:12px;background:${color}15;color:${color};border:1px solid ${color}40;font-weight:600">💰 ${levelName} (${levelMarkupPct > 0 ? '+' : ''}${levelMarkupPct}%)</span>`;
      } else {
        levelEl.innerHTML = '<span style="color:var(--accent-red);font-weight:600">⚠️ Уровень цен не задан</span>';
      }
    } else if (levelEl) {
      levelEl.innerHTML = '';
    }

    const rows = document.querySelectorAll('[data-prop-item]');
    let totalBase = 0;
    let totalFinal = 0;
    let levelPartSum = 0;
    let withoutLevel = 0;
    let priced = 0;
    rows.forEach(row => {
      const base = parseFloat(row.querySelector('.prop-item-base-price')?.value) || 0;
      const qty = parseInt(row.querySelector('.prop-item-qty')?.value) || 1;
      const markupPct = parseFloat(row.querySelector('.prop-item-markup')?.value) || 0;
      const isDrawing = row.querySelector('.prop-item-is-drawing')?.value === 'true';
      const noLevel = row.querySelector('.prop-item-no-level')?.value === '1';
      const final = isDrawing ? base : MarkupMath.toFinal(base, levelMarkupPct, markupPct, noLevel);
      totalBase += base * qty;
      totalFinal += final * qty;
      if (!isDrawing) {
        priced += 1;
        if (noLevel) withoutLevel += 1;
        // Сколько в цене именно наценки уровня клиента (без ручной наценки)
        levelPartSum += (final - base * (1 + markupPct / 100)) * qty;
      }
      const totalEl = row.querySelector('.prop-item-total');
      if (totalEl) totalEl.textContent = Table.formatMoneyRaw(final * qty);
    });

    this._syncDocMarkup(levelMarkupPct);

    const levelHint = !levelMarkupPct || priced === 0
      ? ''
      : withoutLevel === priced
        ? `<div style="font-size:0.82rem;color:var(--text-muted);margin-top:4px">💰 Наценка клиента отключена — цены базовые</div>`
        : `<div style="font-size:0.82rem;color:var(--text-secondary);margin-top:4px">💰 Наценка уровня${levelName ? ` «${esc(levelName)}»` : ''} (${levelMarkupPct > 0 ? '+' : ''}${levelMarkupPct}%): <strong>${levelPartSum >= 0 ? '+' : ''}${Table.formatMoneyRaw(levelPartSum)}</strong>${withoutLevel > 0 ? ` · без наценки: ${withoutLevel} из ${priced}` : ''}</div>`;

    const el = document.getElementById('prop-totals');
    if (el) {
      el.innerHTML = `
        <div style="font-size:1.1rem">Итого: <strong style="color:var(--accent-teal)">${Table.formatMoney(totalFinal)}</strong></div>
        ${levelHint}
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px">Базовая сумма: ${Table.formatMoneyRaw(totalBase)}</div>
      `;
    }
  },

  async saveProposal(id) {
    const client_id = document.getElementById('prop-client').value;
    const principal_id = document.getElementById('prop-principal').value || null;
    const valid_until = document.getElementById('prop-valid-until').value || null;
    const status = document.getElementById('prop-status').value;
    const comment = document.getElementById('prop-comment').value;

    if (!client_id) { Toast.error('Выберите клиента'); return; }

    const rows = document.querySelectorAll('[data-prop-item]');
    const items = [];
    rows.forEach(row => {
      const nameInput = row.querySelector('.prop-item-name');
      const priceInput = row.querySelector('.prop-item-price');
      const qtyInput = row.querySelector('.prop-item-qty');
      const imgInput = row.querySelector('.prop-item-image');
      const drawingIdInput = row.querySelector('.prop-item-drawing-id');
      const isDrawingInput = row.querySelector('.prop-item-is-drawing');
      const productIdInput = row.querySelector('.prop-item-product-id');

      const isDrawing = isDrawingInput && (isDrawingInput.value === 'true' || isDrawingInput.value === true);
      const product_id = productIdInput ? productIdInput.value || null : null;
      const product_name = nameInput ? nameInput.value : '';

      // В поле «Цена» — итог для клиента, сервер считает его из базовой
      const price = parseFloat(priceInput.value) || 0;
      const basePrice = parseFloat(row.querySelector('.prop-item-base-price')?.value);
      const markupPct = parseFloat(row.querySelector('.prop-item-markup')?.value) || 0;
      const noLevelMarkup = row.querySelector('.prop-item-no-level')?.value === '1';
      if (product_name && (price > 0 || basePrice > 0)) {
        // Итоговую цену с наценкой уровня рассчитывает сервер
        items.push({
          product_id,
          product_name,
          description: '',
          base_price: Number.isFinite(basePrice) ? basePrice : price,
          markup_pct: markupPct,
          markup_rub: 0,
          no_level_markup: noLevelMarkup,
          quantity: parseInt(qtyInput.value) || 1,
          image_path: imgInput ? imgInput.value || null : null,
          drawing_id: drawingIdInput && drawingIdInput.value ? parseInt(drawingIdInput.value) : null,
          is_drawing: isDrawing,
        });
      }
    });

    if (items.length === 0) { Toast.error('Добавьте хотя бы одну позицию'); return; }

    try {
      if (id) {
        await API.put(`/proposals/${id}`, { client_id, principal_id, valid_until, status, comment, items });
        Toast.success('КП обновлено');
      } else {
        await API.post('/proposals', { client_id, principal_id, valid_until, status, comment, items });
        Toast.success('КП создано');
      }
      Modal.close();
      this.loadProposals();
    } catch (err) { Toast.error(err.message); }
  },

  // === PDF ===
  downloadPDF(id) {
    const vat = Table.getVATSettings();
    window.open(`/api/proposals/${id}/pdf?vat_rate=${vat.rate}`, '_blank');
  },

  // === ПЕРЕВОД В ЗАКАЗ ===
  async convertToOrder(id) {
    if (!await ConfirmDialog.delete('Перевести это КП в заказ? Будет создан новый заказ с позициями из КП.')) return;
    try {
      const result = await API.post(`/proposals/${id}/convert`);
      Toast.success(`Заказ ${result.order_number} создан из КП`);
      this.loadProposals();
    } catch (err) { Toast.error(err.message); }
  },

  // === УДАЛЕНИЕ ===
  async deleteProposal(id) {
    if (!await ConfirmDialog.delete('Удалить это КП?')) return;
    try {
      await API.del(`/proposals/${id}`);
      Toast.success('КП удалено');
      this.loadProposals();
    } catch (err) { Toast.error(err.message); }
  },
};
