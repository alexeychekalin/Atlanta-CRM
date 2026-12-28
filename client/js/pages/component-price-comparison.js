/* Предложения вводятся вручную; этот экран никогда не меняет цены каталога. */
const ComponentPriceComparison = {
  state: null,
  types: { retail: 'Розница', small_wholesale: 'Мелкий опт', wholesale: 'Опт', other: 'Другое', unknown: 'Не указан' },

  async open(componentId, modificationId = null) {
    try {
      const comp = await API.get(`/components/${componentId}`);
      const mod = modificationId ? (comp.modifications || []).find(m => Number(m.id) === Number(modificationId)) : null;
      if (modificationId && !mod) throw new Error('Исполнение не найдено');
      const article = mod ? fullArticle(comp.article, mod.code, mod.full_article) : comp.article;
      const state = { componentId: Number(componentId), modificationId: mod ? Number(mod.id) : null, article, name: mod && mod.name ? mod.name : comp.name, offers: [], editing: null, busy: false };
      this.state = state;
      const result = await API.get(this.url(state));
      if (this.state !== state) return;
      state.offers = result.data;
      this.render();
    } catch (err) { Toast.error(err.message); }
  },
  url(state) {
    return `/components/${state.componentId}/price-offers${state.modificationId ? `?modification_id=${state.modificationId}` : ''}`;
  },
  itemUrl(state, offerId) {
    return `/components/${state.componentId}/price-offers/${offerId}${state.modificationId ? `?modification_id=${state.modificationId}` : ''}`;
  },
  today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  searchUrl(query) { return `https://yandex.ru/search/?text=${encodeURIComponent(query)}`; },
  render() {
    const s = this.state;
    const canEdit = API.can('components', 'edit');
    const canDelete = API.can('components', 'delete');
    const rows = s.offers.map(o => `<tr>
      <td>${esc(o.seller)}</td><td style="white-space:nowrap">${esc(Number(o.price).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))} ₽</td>
      <td>${esc(this.types[o.price_type] || 'Не указан')}</td><td>${esc(o.offered_article || '—')}</td>
      <td style="white-space:nowrap">${esc(String(o.checked_on).slice(0, 10).split('-').reverse().join('.'))}</td>
      <td><a href="${safeUrl(o.url)}" target="_blank" rel="noopener noreferrer">Открыть ↗</a></td>
      <td style="white-space:pre-wrap;min-width:120px">${esc(o.notes || '—')}</td>
      ${(canEdit || canDelete) ? `<td style="white-space:nowrap">${canEdit ? `<button type="button" class="btn btn-sm btn-secondary" onclick="ComponentPriceComparison.edit(${Number(o.id)})">Изменить</button>` : ''} ${canDelete ? `<button type="button" class="btn btn-sm btn-danger" onclick="ComponentPriceComparison.remove(${Number(o.id)})">Удалить</button>` : ''}</td>` : ''}
    </tr>`).join('');
    const current = s.editing ? s.offers.find(o => Number(o.id) === s.editing) : null;
    Modal.open({ title: `Сравнение цен: ${s.article}`, wide: true, autoFocus: false, body: `
      <p>${esc(s.name)}${s.modificationId ? ' · исполнение' : ' · изделие'}</p>
      <p>Откройте поиск, проверьте исполнение и условия продавца, затем добавьте предложения вручную. Цены каталога не изменяются.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0">
        <a class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer" href="${esc(this.searchUrl(`"${s.article}" цена купить`))}">Искать по артикулу ↗</a>
        <a class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer" href="${esc(this.searchUrl(`${s.name} цена`))}">Искать по названию ↗</a>
      </div>
      <div class="table-wrapper" id="price-offer-view"><table class="data-table"><thead><tr><th>Продавец</th><th>Цена</th><th>Тип цены</th><th>Исполнение продавца</th><th>Проверено</th><th>Источник</th><th>Условия и примечание</th>${(canEdit || canDelete) ? '<th>Действия</th>' : ''}</tr></thead>
      <tbody>${rows || `<tr><td colspan="${(canEdit || canDelete) ? '8' : '7'}">Предложений пока нет</td></tr>`}</tbody></table></div>
      ${canEdit ? `<div style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
        <strong>${current ? 'Изменить предложение' : 'Добавить предложение'}</strong>
        <div class="form-row"><div class="form-group"><label for="price-offer-seller">Продавец *</label><input id="price-offer-seller" class="form-control" maxlength="200" value="${esc(current?.seller || '')}"></div>
        <div class="form-group"><label for="price-offer-price">Цена, ₽ *</label><input id="price-offer-price" class="form-control" inputmode="decimal" placeholder="Например, 1500.00" value="${esc(current?.price || '')}"></div></div>
        <div class="form-group"><label for="price-offer-url">Ссылка на предложение *</label><input id="price-offer-url" class="form-control" type="url" maxlength="2000" value="${esc(current?.url || '')}" placeholder="https://..."></div>
        <div class="form-row"><div class="form-group"><label for="price-offer-type">Тип цены</label><select id="price-offer-type" class="form-control">${Object.entries(this.types).map(([value, title]) => `<option value="${value}" ${(current?.price_type || 'unknown') === value ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select></div>
        <div class="form-group"><label for="price-offer-date">Дата проверки *</label><input id="price-offer-date" class="form-control" type="date" value="${esc(current ? String(current.checked_on).slice(0, 10) : this.today())}"></div></div>
        <div class="form-group"><label for="price-offer-article">Исполнение у продавца</label><input id="price-offer-article" class="form-control" maxlength="200" value="${esc(current?.offered_article || '')}" placeholder="Если отличается или указано отдельно"></div>
        <div class="form-group"><label for="price-offer-notes">Условия и примечание</label><textarea id="price-offer-notes" class="form-control" maxlength="2000" rows="2" placeholder="НДС, количество, наличие и другие условия">${esc(current?.notes || '')}</textarea></div>
        <button type="button" class="btn btn-primary" id="price-offer-save" onclick="ComponentPriceComparison.save()">${current ? 'Сохранить изменения' : 'Добавить предложение'}</button>
        ${current ? '<button type="button" class="btn btn-secondary" onclick="ComponentPriceComparison.cancelEdit()">Отменить редактирование</button>' : ''}
      </div>` : ''}
    `, footer: `<button type="button" class="btn btn-secondary" onclick="ComponentPriceComparison.back()">К изделию</button><button type="button" class="btn btn-secondary" onclick="Modal.close()">Закрыть</button>` });
  },
  edit(offerId) { this.state.editing = offerId; this.render(); },
  cancelEdit() { this.state.editing = null; this.render(); },
  back() { const id = this.state.componentId; this.state = null; ComponentsCatalogPage.viewComponent(id); },
  async save() {
    const s = this.state;
    if (!s || s.busy) return;
    const data = { seller: document.getElementById('price-offer-seller').value.trim(), price: document.getElementById('price-offer-price').value.trim(), url: document.getElementById('price-offer-url').value.trim(), price_type: document.getElementById('price-offer-type').value, checked_on: document.getElementById('price-offer-date').value, offered_article: document.getElementById('price-offer-article').value.trim(), notes: document.getElementById('price-offer-notes').value.trim() };
    if (!data.seller || !data.price || !data.url || !data.checked_on) { Toast.error('Заполните продавца, цену, ссылку и дату проверки'); return; }
    const button = document.getElementById('price-offer-save');
    s.busy = true; button.disabled = true;
    try {
      if (s.editing) {
        const updated = await API.put(this.itemUrl(s, s.editing), data);
        s.offers = s.offers.map(o => Number(o.id) === Number(updated.id) ? updated : o);
      } else s.offers.unshift(await API.post(this.url(s), data));
      s.editing = null;
      if (this.state === s && document.getElementById('price-offer-save') === button && document.getElementById('modal-overlay')?.style.display === 'flex') this.render();
      Toast.success('Предложение сохранено');
    } catch (err) { Toast.error(err.message); }
    finally { s.busy = false; button.disabled = false; }
  },
  async remove(offerId) {
    const s = this.state;
    if (!s || s.busy || !await ConfirmDialog.delete('Удалить предложение цены?')) return;
    if (this.state !== s) return;
    s.busy = true;
    try {
      await API.del(this.itemUrl(s, offerId));
      s.offers = s.offers.filter(o => Number(o.id) !== Number(offerId));
      if (s.editing === offerId) s.editing = null;
      if (this.state === s && document.getElementById('price-offer-view') && document.getElementById('modal-overlay')?.style.display === 'flex') this.render();
      Toast.success('Предложение удалено');
    } catch (err) { Toast.error(err.message); }
    finally { s.busy = false; }
  },
};
