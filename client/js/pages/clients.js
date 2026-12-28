/* Clients Page */
const ClientsPage = {
  searchTimeout: null,

  async render() {
    const content = document.getElementById('content-area');
    const canEdit = API.can('clients', 'edit');

    content.innerHTML = `
      <div class="toolbar">
        <div class="search-input">
          <input type="text" id="clients-search" placeholder="Поиск клиентов...">
        </div>
        ${canEdit ? '<button class="btn btn-primary" onclick="ClientsPage.openCreateModal()">+ Новый клиент</button><button class="btn btn-secondary" onclick="ClientsPage.openCreateModal(true)">Создать из карточки PDF/DOCX</button>' : ''}
      </div>
      <div id="clients-table-container">${Table.loading()}</div>
    `;

    document.getElementById('clients-search').addEventListener('input', (e) => {
      clearTimeout(this.searchTimeout);
      this.searchTimeout = setTimeout(() => this.loadClients(e.target.value), 300);
    });

    this.loadClients();
  },

  async loadClients(search = '') {
    const container = document.getElementById('clients-table-container');
    const canEdit = API.can('clients', 'edit');
    const canDelete = API.can('clients', 'delete');
    const hasActions = canEdit || canDelete;

    try {
      const params = search ? `?search=${encodeURIComponent(search)}` : '';
      const res = await API.get('/clients' + params);
      const clients = res.data;

      if (clients.length === 0) {
        container.innerHTML = Table.emptyState('Нет клиентов');
        return;
      }

      container.innerHTML = `
        <div class="table-wrapper">
          <table class="data-table">
            <thead>
              <tr>
                <th></th>
                <th>Название</th>
                <th>Статус</th>
                <th>Уровень цен</th>
                <th>Телефон</th>
                <th>Email</th>
                <th>Адрес</th>
                ${hasActions ? '<th class="text-right">Действия</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${clients.map(c => {
                const avatar = c.avatar_path 
                  ? `<img src="${c.avatar_path}" style="width:32px;height:32px;object-fit:cover;border-radius:50%">`
                  : `<div style="width:32px;height:32px;border-radius:50%;background:linear-gradient(135deg,#14b8a6,#3b82f6);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:0.8rem">${esc((c.name||'?').charAt(0).toUpperCase())}</div>`;
                const statusBadge = c.status_name 
                  ? `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:12px;background:${esc(c.status_color)}15;color:${esc(c.status_color)};font-size:0.75rem;font-weight:600;border:1px solid ${esc(c.status_color)}30;white-space:nowrap"><span style="width:6px;height:6px;border-radius:50%;background:${esc(c.status_color)}"></span>${esc(c.status_name)}</span>`
                  : '<span style="color:var(--text-muted);font-size:0.8rem">—</span>';
                return `
                <tr style="cursor:pointer" onclick="App.navigateTo('client-profile',${c.id})" title="Открыть карточку клиента">
                  <td>${avatar}</td>
                  <td>
                    <a href="#" onclick="event.stopPropagation();App.navigateTo('client-profile',${c.id});return false" class="client-link"><strong>${esc(c.name)}</strong></a>
                    ${c.full_name && c.full_name !== c.name ? `<div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(c.full_name)}">${esc(c.full_name)}</div>` : ''}
                  </td>
                  <td>${statusBadge}</td>
                  <td>${c.pricing_level_name
                    ? `<span style="padding:2px 8px;border-radius:12px;background:var(--accent-teal)15;color:var(--accent-teal);font-size:0.75rem;font-weight:600;border:1px solid var(--accent-teal)30;white-space:nowrap">${esc(c.pricing_level_name)}</span>`
                    : '<span style="color:var(--accent-red);font-size:0.75rem">⚠️</span>'}</td>
                  <td>${esc(c.phone) || '—'}</td>
                  <td>${esc(c.email) || '—'}</td>
                  <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${esc(c.address) || '—'}</td>
                  ${hasActions ? `
                    <td class="text-right" onclick="event.stopPropagation()">
                      <div class="table-actions" style="justify-content:flex-end">
                        ${Table.actionBtn('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>', 'Карточка', `App.navigateTo('client-profile',${c.id})`)}
                        ${canEdit ? Table.actionBtn(Table.editIcon, 'Редактировать', `ClientsPage.openEditModal(${c.id})`) : ''}
                        ${canDelete ? Table.actionBtn(Table.deleteIcon, 'Удалить', `ClientsPage.deleteClient(${c.id})`, 'btn-danger') : ''}
                      </div>
                    </td>
                  ` : ''}
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-text">${err.message}</div></div>`;
    }
  },

  async openCreateModal(fromCard = false) {
    await this._openModal(null);
    if (fromCard) document.getElementById('client-card-file')?.focus();
  },

  async openEditModal(id) {
    try {
      const client = await API.get(`/clients/${id}`);
      this._openModal(client);
    } catch (err) {
      Toast.error(err.message);
    }
  },

  async _openModal(client) {
    // Загрузить уровни цен
    try {
      const res = await API.get('/pricing-levels');
      this._pricingLevels = res.data || [];
    } catch { this._pricingLevels = []; }

    const isEdit = !!client;
    Modal.open({
      title: isEdit ? 'Редактировать клиента' : 'Новый клиент',
      body: `
        <form id="client-form">
          ${!isEdit ? `<div class="form-group" style="padding:12px;border:1px solid var(--border);border-radius:8px">
            <label for="client-card-file">Заполнить из карточки партнёра (PDF или DOCX)</label>
            <input type="file" id="client-card-file" class="form-control" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onchange="ClientsPage.importCard(this)">
            <small>Только текстовые PDF и DOCX, до 8 МБ. Сканированные документы и DOC пока не поддерживаются. Файл не сохраняется.</small>
            <div id="client-card-status" role="status"></div><div id="client-card-duplicate" role="status"></div>
          </div>` : ''}
          <div class="form-group">
            <label>Название *</label>
            <input type="text" class="form-control" id="client-name" value="${isEdit ? esc(client.name) : ''}" required>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Телефон</label>
              <input type="text" class="form-control" id="client-phone" value="${isEdit ? (esc(client.phone) || '') : ''}">
            </div>
            <div class="form-group">
              <label>Email</label>
              <input type="email" class="form-control" id="client-email" value="${isEdit ? (esc(client.email) || '') : ''}">
            </div>
          </div>
          <div class="form-group"><label>Сайт</label><input type="text" class="form-control" id="client-site" value="${isEdit ? (esc(client.site) || '') : ''}" placeholder="Сайт клиента"></div>
          <div class="form-group">
            <label>Фактический адрес</label>
            <input type="text" class="form-control" id="client-address" value="${isEdit ? (esc(client.address) || '') : ''}" placeholder="Совпадает с юридическим, если не указано иное">
          </div>
          <div class="form-group">
            <label>Примечание</label>
            <textarea class="form-control" id="client-notes" rows="2">${isEdit ? (esc(client.notes) || '') : ''}</textarea>
          </div>
          <div class="form-group"><label>Отсрочка оплаты, рабочих дней</label><input type="number" class="form-control" id="client-payment-delay" min="0" max="365" step="1" value="${isEdit ? Number(client.payment_delay_days || 0) : 0}"><small>Для новых заказов; 0 — без отсрочки.</small></div>
          <div class="form-group">
            <label>💰 Уровень цен *</label>
            <select class="form-control" id="client-pricing-level" required>
              <option value="">Выберите уровень</option>
              ${(this._pricingLevels || []).map(l => `<option value="${l.id}" ${isEdit && client.pricing_level_id == l.id ? 'selected' : ''}>${esc(l.name)} (${l.markup_pct > 0 ? '+' : ''}${l.markup_pct}%)</option>`).join('')}
            </select>
          </div>

          <div style="margin-top:12px;padding:14px;background:var(--bg-main);border-radius:10px;border:1px solid var(--border)">
            <div style="font-weight:600;font-size:0.9rem;margin-bottom:10px;color:var(--text-secondary)">📦 Данные доставки</div>
            <div class="form-group">
              <label>Адрес доставки / терминал ТК</label>
              <input type="text" class="form-control" id="client-delivery-address" value="${isEdit ? (esc(client.delivery_address) || '') : ''}" placeholder="Адрес доставки или терминал транспортной компании">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>ФИО контактного лица</label>
                <input type="text" class="form-control" id="client-delivery-name" value="${isEdit ? (esc(client.delivery_contact_name) || '') : ''}" placeholder="Иванов Иван Иванович">
              </div>
              <div class="form-group">
                <label>Контактный телефон</label>
                <input type="text" class="form-control" id="client-delivery-phone" value="${isEdit ? (esc(client.delivery_contact_phone) || '') : ''}" placeholder="+7 (999) 123-45-67">
              </div>
            </div>
          </div>

          <div style="margin-top:12px;padding:14px;background:var(--bg-main);border-radius:10px;border:1px solid var(--border)">
            <div style="font-weight:600;font-size:0.9rem;margin-bottom:10px;color:var(--text-secondary)">🏛️ Реквизиты</div>
            <div class="form-group">
              <label>Тип контрагента</label>
              <div style="display:flex;gap:8px">
                <button type="button" class="btn btn-sm ${(isEdit && client.client_type === 'ip') ? 'btn-secondary' : 'btn-primary'}" id="btn-type-ooo" onclick="document.getElementById('client-form').dataset.typeTouched='1'; ClientsPage._switchType('ooo')" style="flex:1">🏢 ООО</button>
                <button type="button" class="btn btn-sm ${(isEdit && client.client_type === 'ip') ? 'btn-primary' : 'btn-secondary'}" id="btn-type-ip" onclick="document.getElementById('client-form').dataset.typeTouched='1'; ClientsPage._switchType('ip')" style="flex:1">👤 ИП</button>
              </div>
              <input type="hidden" id="client-type" value="${isEdit ? (client.client_type || 'ooo') : 'ooo'}">
            </div>
            <div class="form-group">
              <label>Полное наименование</label>
              <input type="text" class="form-control" id="client-full-name" value="${isEdit ? (esc(client.full_name) || '') : ''}" placeholder="Общество с ограниченной ответственностью «…»">
            </div>
            <div class="form-row">
              <div class="form-group"><label>Полное наименование (англ.)</label><input type="text" class="form-control" id="client-full-name-en" value="${isEdit ? (esc(client.full_name_en) || '') : ''}" placeholder="… Limited Liability Company"></div>
              <div class="form-group"><label>Сокращённое (англ.)</label><input type="text" class="form-control" id="client-name-en" value="${isEdit ? (esc(client.name_en) || '') : ''}" placeholder="… LLC"></div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>ИНН</label><input type="text" class="form-control" id="client-inn" value="${isEdit ? (esc(client.inn) || '') : ''}" placeholder="ИНН"></div>
              <div class="form-group" id="cl-kpp-wrap"><label>КПП</label><input type="text" class="form-control" id="client-kpp" value="${isEdit ? (esc(client.kpp) || '') : ''}" placeholder="КПП"></div>
            </div>
            <div class="form-row">
              <div class="form-group" id="cl-ogrn-wrap"><label>ОГРН</label><input type="text" class="form-control" id="client-ogrn" value="${isEdit ? (esc(client.ogrn) || '') : ''}" placeholder="ОГРН (13 цифр)"></div>
              <div class="form-group" id="cl-ogrnip-wrap"><label>ОГРНИП</label><input type="text" class="form-control" id="client-ogrnip" value="${isEdit ? (esc(client.ogrnip) || '') : ''}" placeholder="ОГРНИП (15 цифр)"></div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>ОКПО</label><input type="text" class="form-control" id="client-okpo" value="${isEdit ? (esc(client.okpo) || '') : ''}" placeholder="ОКПО"></div>
              <div class="form-group"><label>ОКВЭД</label><input type="text" class="form-control" id="client-okved" value="${isEdit ? (esc(client.okved) || '') : ''}" placeholder="29.20"></div>
            </div>
            <div class="form-group"><label>Юридический адрес</label><input type="text" class="form-control" id="client-legal-address" value="${isEdit ? (esc(client.legal_address) || '') : ''}" placeholder="Юридический адрес"></div>
            <div class="form-group" id="cl-postal-wrap"><label>Почтовый адрес</label><input type="text" class="form-control" id="client-postal-address" value="${isEdit ? (esc(client.postal_address) || '') : ''}" placeholder="Почтовый адрес"></div>
            <div class="form-row">
              <div class="form-group"><label>Р/С (номер счёта)</label><input type="text" class="form-control" id="client-bank-account" value="${isEdit ? (esc(client.bank_account) || '') : ''}" placeholder="40702810..."></div>
              <div class="form-group"><label>К/С</label><input type="text" class="form-control" id="client-corr-account" value="${isEdit ? (esc(client.corr_account) || '') : ''}" placeholder="30101810..."></div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Банк</label><input type="text" class="form-control" id="client-bank-name" value="${isEdit ? (esc(client.bank_name) || '') : ''}" placeholder="Название банка"></div>
              <div class="form-group"><label>БИК</label><input type="text" class="form-control" id="client-bik" value="${isEdit ? (esc(client.bik) || '') : ''}" placeholder="БИК (9 цифр)"></div>
            </div>
            <div class="form-row" id="cl-director-wrap">
              <div class="form-group"><label>Руководитель</label><input type="text" class="form-control" id="client-director" value="${isEdit ? (esc(client.director) || '') : ''}" placeholder="Фамилия Имя Отчество"></div>
              <div class="form-group"><label>Должность</label><input type="text" class="form-control" id="client-director-position" value="${isEdit ? (esc(client.director_position) || '') : ''}" placeholder="Генеральный директор"></div>
            </div>
            <div class="form-group" id="cl-director-basis-wrap"><label>Действует на основании</label><input type="text" class="form-control" id="client-director-basis" value="${isEdit ? (esc(client.director_basis) || '') : ''}" placeholder="Устава"></div>
          </div>
        </form>
      `,
      footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">Отмена</button>
        <button class="btn btn-primary" onclick="ClientsPage.saveClient(${isEdit ? client.id : 'null'})">${isEdit ? 'Сохранить' : 'Создать'}</button>
      `,
    });
    this._switchType(isEdit ? (client.client_type || 'ooo') : 'ooo');
    document.getElementById('client-form').addEventListener('input', event => {
      if (event.target.id !== 'client-card-file') event.target.dataset.userEdited = '1';
    });
  },

  async importCard(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const form = document.getElementById('client-form');
    const status = document.getElementById('client-card-status');
    const duplicate = document.getElementById('client-card-duplicate');
    if (file.size > 8 * 1024 * 1024) { status.textContent = 'Файл больше 8 МБ'; input.value = ''; return; }
    form.dataset.cardUploading = '1';
    input.disabled = true;
    status.textContent = 'Читаем документ…'; duplicate.textContent = '';
    try {
      const data = new FormData(); data.append('file', file);
      const result = await API.upload('/clients/import-card', data);
      if (document.getElementById('client-form') !== form) return;
      const fields = result.fields || {};
      const mapping = { name: 'client-name', full_name: 'client-full-name', inn: 'client-inn', kpp: 'client-kpp', ogrn: 'client-ogrn', ogrnip: 'client-ogrnip', okpo: 'client-okpo', okved: 'client-okved', legal_address: 'client-legal-address', postal_address: 'client-postal-address', address: 'client-address', bank_account: 'client-bank-account', corr_account: 'client-corr-account', bank_name: 'client-bank-name', bik: 'client-bik', director: 'client-director', director_position: 'client-director-position', director_basis: 'client-director-basis', phone: 'client-phone', email: 'client-email', site: 'client-site' };
      let filled = 0;
      for (const [key, id] of Object.entries(mapping)) {
        const element = document.getElementById(id);
        if (element && !element.dataset.userEdited && !element.value.trim() && fields[key]) { element.value = fields[key]; filled++; }
      }
      if (fields.client_type === 'ip' && !form.dataset.typeTouched) this._switchType('ip');
      status.innerHTML = `<p>Заполнено полей: ${filled}. Выберите уровень цен и проверьте данные перед созданием. Уже введённые значения не заменялись.</p>${(result.warnings || []).map(w => `<p>${esc(w)}</p>`).join('')}`;
      const inn = document.getElementById('client-inn').value.trim();
      if (/^(?:\d{10}|\d{12})$/.test(inn)) {
        try {
          const found = await API.get(`/clients/check-inn?inn=${encodeURIComponent(inn)}`);
          if (document.getElementById('client-form') !== form) return;
          duplicate.innerHTML = found.matches.length ? `<strong>Внимание: ИНН уже есть у клиентов: ${found.matches.map(c => esc(c.name)).join(', ')}.</strong>` : '';
        } catch { duplicate.textContent = 'Не удалось проверить дубликат по ИНН. Проверка повторится при сохранении.'; }
      }
    } catch (err) {
      if (document.getElementById('client-form') === form) status.textContent = err.message;
    } finally { form.dataset.cardUploading = ''; if (document.getElementById('client-form') === form) { input.disabled = false; input.value = ''; } }
  },

  async saveClient(id) {
    const data = {
      name: document.getElementById('client-name').value.trim(),
      phone: document.getElementById('client-phone').value.trim(),
      email: document.getElementById('client-email').value.trim(),
      site: document.getElementById('client-site').value.trim(),
      payment_delay_days: document.getElementById('client-payment-delay').value,
      address: document.getElementById('client-address').value.trim(),
      notes: document.getElementById('client-notes').value.trim(),
      delivery_address: document.getElementById('client-delivery-address')?.value.trim() || '',
      delivery_contact_name: document.getElementById('client-delivery-name')?.value.trim() || '',
      delivery_contact_phone: document.getElementById('client-delivery-phone')?.value.trim() || '',
      inn: document.getElementById('client-inn')?.value.trim() || '',
      kpp: document.getElementById('client-kpp')?.value.trim() || '',
      ogrnip: document.getElementById('client-ogrnip')?.value.trim() || '',
      legal_address: document.getElementById('client-legal-address')?.value.trim() || '',
      client_type: document.getElementById('client-type')?.value || 'ooo',
      ogrn: document.getElementById('client-ogrn')?.value.trim() || '',
      postal_address: document.getElementById('client-postal-address')?.value.trim() || '',
      bank_account: document.getElementById('client-bank-account')?.value.trim() || '',
      bank_name: document.getElementById('client-bank-name')?.value.trim() || '',
      bik: document.getElementById('client-bik')?.value.trim() || '',
      corr_account: document.getElementById('client-corr-account')?.value.trim() || '',
      director: document.getElementById('client-director')?.value.trim() || '',
      director_position: document.getElementById('client-director-position')?.value.trim() || '',
      director_basis: document.getElementById('client-director-basis')?.value.trim() || '',
      full_name: document.getElementById('client-full-name')?.value.trim() || '',
      full_name_en: document.getElementById('client-full-name-en')?.value.trim() || '',
      name_en: document.getElementById('client-name-en')?.value.trim() || '',
      okpo: document.getElementById('client-okpo')?.value.trim() || '',
      okved: document.getElementById('client-okved')?.value.trim() || '',
      pricing_level_id: document.getElementById('client-pricing-level')?.value || null,
    };

    if (!/^\d+$/.test(data.payment_delay_days) || Number(data.payment_delay_days) > 365) { Toast.error('Отсрочка — целое число от 0 до 365 рабочих дней'); return; }
    if (!data.name) {
      Toast.error('Введите название клиента');
      return;
    }

    if (!id && !data.pricing_level_id) { Toast.error('Выберите уровень цен'); return; }
    if (!id && document.getElementById('client-form').dataset.cardUploading) { Toast.error('Дождитесь обработки карточки'); return; }
    try {
      if (!id && data.inn) {
        if (!/^(?:\d{10}|\d{12})$/.test(data.inn)) { Toast.error('ИНН должен содержать 10 или 12 цифр'); return; }
        const found = await API.get(`/clients/check-inn?inn=${encodeURIComponent(data.inn)}`);
        if (found.matches.length && !await ConfirmDialog.show(`Клиент с таким ИНН уже есть: ${found.matches.map(c => esc(c.name)).join(', ')}. Создать ещё одного?`, { title: 'Возможный дубликат', confirmText: 'Создать', cancelText: 'Вернуться' })) return;
      }
      if (id) {
        await API.put(`/clients/${id}`, data);
        Toast.success('Клиент обновлён');
      } else {
        await API.post('/clients', data);
        Toast.success('Клиент создан');
      }
      Modal.close();
      this.loadClients();
    } catch (err) {
      Toast.error(err.message);
    }
  },

  async deleteClient(id) {
    if (!await ConfirmDialog.delete('Удалить клиента?')) return;
    try {
      await API.del(`/clients/${id}`);
      Toast.success('Клиент удалён');
      this.loadClients();
    } catch (err) {
      Toast.error(err.message);
    }
  },

  _switchType(type) {
    document.getElementById('client-type').value = type;
    const isOOO = type === 'ooo';
    document.getElementById('btn-type-ooo').className = `btn btn-sm ${isOOO ? 'btn-primary' : 'btn-secondary'}`;
    document.getElementById('btn-type-ip').className = `btn btn-sm ${!isOOO ? 'btn-primary' : 'btn-secondary'}`;
    const show = (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; };
    show('cl-kpp-wrap', isOOO);
    show('cl-ogrn-wrap', isOOO);
    show('cl-ogrnip-wrap', !isOOO);
    show('cl-postal-wrap', isOOO);
    show('cl-director-wrap', isOOO);
    show('cl-director-basis-wrap', isOOO);
  },
};
