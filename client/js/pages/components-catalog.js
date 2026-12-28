/* Components Catalog Page — Каталог компонентов */
const ComponentsCatalogPage = {
  /** Иконка и кнопка копирования — общие (components/escape.js), чтобы
   *  карточки других разделов не зависели от порядка загрузки страниц. */
  COPY_ICON: window.COPY_ICON,

  _copyButton(text, label = 'Артикул') {
    return window.copyButton(text, label);
  },

  activeTab: 'components',
  viewMode: 'grid', // 'grid' | 'table'
  categories: [],
  searchTimeout: null,
  allComponents: [],

  async render() {
    const content = document.getElementById('content-area');
    const isAdmin = API.isAdmin();

    content.innerHTML = `
      <div class="tabs-header">
        <button class="tab-btn active" data-tab="components" onclick="ComponentsCatalogPage.switchTab('components')">Компоненты</button>
        <button class="tab-btn" data-tab="categories" onclick="ComponentsCatalogPage.switchTab('categories')">Категории</button>
      </div>
      <div id="tab-components" class="tab-content active">
        <!-- Шапка каталога: на телефоне три ряда (поиск / сортировка с видом
             и «Новый» / категории), а не шесть, как раньше. Раньше поиск,
             два селекта, две иконки вида, кнопка, чипсы и счётчик съедали
             весь первый экран — до товаров было не долистать. -->
        <div class="comp-toolbar">
          <div class="search-input comp-toolbar__search">
            <input type="text" id="comp-search" placeholder="Артикул, название..." title="Ищет по артикулу и названию изделия, а также по коду, названию и полному артикулу модификации">
          </div>
          <div class="comp-toolbar__row">
            <select class="filter-select comp-toolbar__sort" id="comp-sort">
              <option value="name">По названию</option>
              <option value="price_asc">Цена ↑</option>
              <option value="price_desc">Цена ↓</option>
              <option value="article">По артикулу</option>
            </select>
            <select class="filter-select comp-toolbar__cats" id="comp-category-filter" title="Категория">
              <option value="">Все категории</option>
            </select>
            <div class="comp-viewmode">
              <button class="btn btn-icon ${this.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" onclick="ComponentsCatalogPage.setViewMode('grid')" title="Витрина" aria-label="Витрина">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
              </button>
              <button class="btn btn-icon ${this.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" onclick="ComponentsCatalogPage.setViewMode('table')" title="Таблица" aria-label="Таблица">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
              </button>
            </div>
            <span class="comp-toolbar__count" id="comp-count"></span>
            ${API.can('components', 'edit') ? '<button class="btn btn-primary comp-toolbar__add" onclick="ComponentsCatalogPage.openComponentModal()">+ Новый</button>' : ''}
          </div>
          <!-- Чипсы категорий: одна строка с горизонтальной прокруткой -->
          <div id="comp-category-chips" class="comp-chips"></div>
        </div>
        <div id="components-table">${Table.loading()}</div>
      </div>
      <div id="tab-categories" class="tab-content" style="display:none">
        <div class="toolbar">
          ${API.can('components', 'edit') ? '<button class="btn btn-primary" onclick="ComponentsCatalogPage.openCategoryModal()">+ Новая категория</button>' : ''}
        </div>
        <div id="categories-table">${Table.loading()}</div>
      </div>

      <style>
        .comp-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(220px,1fr)); gap:16px; }
        .comp-card {
          background:var(--bg-card);
          border:1px solid var(--border);
          border-radius:14px;
          overflow:hidden;
          transition:transform 0.2s, box-shadow 0.2s, border-color 0.2s;
          cursor:default;
          position:relative;
        }
        .comp-card:hover {
          transform:translateY(-3px);
          box-shadow:0 8px 25px rgba(0,0,0,0.25);
          border-color:var(--accent-teal);
        }
        /* Фото изделия — белая «студийная» подложка: прозрачный фон и
           снимки не на белом не проваливаются в тёмную карточку */
        .comp-card-img {
          width:100%;
          height:160px;
          background:#fff;
          display:flex;
          align-items:center;
          justify-content:center;
          position:relative;
          overflow:hidden;
        }
        /* contain, а не cover: фото изделия не обрезается по краям,
           а поля нормализованы на сервере — сетка выглядит ровно */
        .comp-card-img img {
          width:100%;
          height:100%;
          object-fit:contain;
          padding:6px;
          transition:transform 0.3s;
        }
        .comp-card:hover .comp-card-img img { transform:scale(1.04); }
        .comp-card-img .comp-placeholder {
          font-size:3rem;
          color:var(--text-muted);
          opacity:0.3;
        }
        .comp-card-body { padding:14px; }
        /* артикул — первым и крупнее: по нему менеджеры ищут изделие */
        .comp-card-article {
          display:flex;
          align-items:center;
          gap:2px;
          font-family:'JetBrains Mono',monospace;
          font-size:0.9rem;
          font-weight:700;
          color:var(--accent-teal);
          letter-spacing:0.3px;
          margin-bottom:3px;
        }
        .comp-card-art {
          min-width:0;
          overflow:hidden;
          text-overflow:ellipsis;
          white-space:nowrap;
        }
        .comp-card-name {
          font-weight:500;
          font-size:0.82rem;
          line-height:1.35;
          color:var(--text-secondary);
          margin-bottom:6px;
          display:-webkit-box;
          -webkit-line-clamp:2;
          -webkit-box-orient:vertical;
          overflow:hidden;
        }
        .comp-card-desc {
          font-size:0.78rem;
          color:var(--text-muted);
          line-height:1.4;
          margin-bottom:8px;
          display:-webkit-box;
          -webkit-line-clamp:2;
          -webkit-box-orient:vertical;
          overflow:hidden;
        }
        .comp-mod-hit {
          margin-top:6px;
          padding:3px 8px;
          border-radius:8px;
          background:rgba(20,184,166,0.12);
          border:1px solid rgba(20,184,166,0.4);
          color:var(--accent-teal);
          font-size:0.72rem;
          font-weight:600;
          line-height:1.35;
        }
        .mod-row--hit { box-shadow:inset 3px 0 0 var(--accent-teal); }
        .comp-card-footer {
          display:flex;
          align-items:center;
          justify-content:space-between;
          padding:10px 14px;
          border-top:1px solid var(--border);
          background:rgba(0,0,0,0.1);
        }
        .comp-card-price {
          font-weight:700;
          font-size:1rem;
          color:var(--text-primary);
        }
        .comp-card-category {
          position:absolute;
          top:8px;
          left:8px;
          background:rgba(0,0,0,0.65);
          backdrop-filter:blur(6px);
          color:#fff;
          font-size:0.7rem;
          padding:3px 8px;
          border-radius:6px;
          font-weight:500;
        }
        .comp-card-status {
          position:absolute;
          top:8px;
          right:8px;
          width:10px;
          height:10px;
          border-radius:50%;
          border:2px solid #fff;
          box-shadow:0 0 0 1px rgba(0,0,0,0.15);
        }
        .comp-card-actions {
          display:flex;
          gap:4px;
        }
        .chip-filter {
          padding:5px 14px;
          border-radius:20px;
          border:1px solid var(--border);
          background:var(--bg-card);
          color:var(--text-secondary);
          font-size:0.8rem;
          cursor:pointer;
          transition:all 0.2s;
          white-space:nowrap;
        }
        .chip-filter:hover { border-color:var(--accent-teal);color:var(--text-primary); }
        .chip-filter.active {
          background:var(--accent-teal);
          color:#fff;
          border-color:var(--accent-teal);
        }
        @media(max-width:600px) {
          .comp-grid { grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:10px; }
          .comp-card-img { height:120px; }
        }
      </style>
    `;

    document.getElementById('comp-search').addEventListener('input', () => {
      clearTimeout(this.searchTimeout);
      this.searchTimeout = setTimeout(() => this.filterAndRender(), 300);
    });
    document.getElementById('comp-category-filter').addEventListener('change', () => {
      this._syncChipWithSelect();
      this.filterAndRender();
    });
    document.getElementById('comp-sort').addEventListener('change', () => this.filterAndRender());

    await this.loadCategories();
    await this.loadAllComponents();
    this.renderCategoryChips();
    this.filterAndRender();
  },

  setViewMode(mode) {
    this.viewMode = mode;
    // Кнопки вида живут в .comp-viewmode: раньше селектор был `.toolbar`,
    // и после переделки шапки переключение вида молча перестало работать.
    const btns = document.querySelectorAll('.comp-viewmode .btn-icon');
    btns.forEach(b => b.classList.remove('btn-primary', 'btn-secondary'));
    if (btns[0]) btns[0].classList.add(mode === 'grid' ? 'btn-primary' : 'btn-secondary');
    if (btns[1]) btns[1].classList.add(mode === 'table' ? 'btn-primary' : 'btn-secondary');
    this.filterAndRender();
  },

  renderCategoryChips() {
    const container = document.getElementById('comp-category-chips');
    if (!container) return;
    const activeId = document.getElementById('comp-category-filter')?.value || '';
    const counts = this._categoryCounts instanceof Map ? this._categoryCounts : null;
    const countOf = (id) => (counts ? (counts.get(id) || 0) : null);
    const total = counts ? this._categoryTotal : null;

    // количество считаем по текущему поиску: видно, куда ведёт каждый фильтр
    container.innerHTML = `
      <button class="chip-filter ${!activeId ? 'active' : ''}" onclick="ComponentsCatalogPage.filterByChip('')">Все${total === null ? '' : ` (${total})`}</button>
      ${this.categories.map(c => `
        <button class="chip-filter ${activeId == c.id ? 'active' : ''}${counts && !countOf(c.id) ? ' chip-filter--empty' : ''}" onclick="ComponentsCatalogPage.filterByChip('${c.id}')">${esc(c.name)}${counts ? ` (${countOf(c.id)})` : ''}</button>
      `).join('')}
    `;
  },

  filterByChip(catId) {
    const select = document.getElementById('comp-category-filter');
    if (select) select.value = catId;
    this.renderCategoryChips();
    this.filterAndRender();
  },

  _syncChipWithSelect() {
    this.renderCategoryChips();
  },

  async loadAllComponents() {
    try {
      const res = await API.get('/components?limit=1000');
      this.allComponents = res.data;
    } catch (err) {
      this.allComponents = [];
    }
  },

  /** Латинские двойники кириллицы: артикул «А.3776.001» набирают и латинской A,
   *  а на клавиатуре «БК-101» легко превращается в «BK-101». */
  _foldLookalikes(value) {
    const pairs = {
      a: 'а', b: 'б', c: 'с', e: 'е', h: 'н', k: 'к',
      m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у',
    };
    return value.replace(/[abcehkmoptxy]/g, ch => pairs[ch] || ch);
  },

  /** Без пробелов: «А. 3724 .106» и «А.3724.106». */
  _withoutSpaces(value) {
    return value.replace(/\s+/g, '');
  },

  /** Без разделителей артикула — точек, дефисов, слэшей: «бк101» вместо «БК-101». */
  _withoutSeparators(value) {
    return value.replace(/[\s.\-_/]+/g, '');
  },

  /** Стоит ли сравнивать «без разделителей»: запрос с буквами — с двух символов,
   *  чисто числовой — с четырёх (иначе «15» цепляет полкаталога). */
  _bareSearchable(bare) {
    return bare.length >= 4 || (bare.length >= 2 && /[^\d]/.test(bare));
  },

  /** Приводит строку к виду, по которому сравниваем: регистр, «ё», двойники, пробелы. */
  _normalizeSearch(value) {
    const text = String(value === null || value === undefined ? '' : value)
      .toLowerCase()
      .replace(/ё/g, 'е');
    return this._foldLookalikes(text)
      .replace(/\s+/g, ' ')
      .trim();
  },

  /** Запрос поиска: обычный, «слипшийся» (без пробелов) и совсем без разделителей. */
  _buildSearchQuery(raw) {
    const needle = this._normalizeSearch(raw);
    if (!needle) return null;
    return { needle, compact: this._withoutSpaces(needle), bare: this._withoutSeparators(needle) };
  },

  _searchMatch(text, query) {
    const value = this._normalizeSearch(text);
    if (!value) return false;
    if (value.includes(query.needle)) return true;
    if (query.compact !== query.needle && this._withoutSpaces(value).includes(query.compact)) return true;
    // разделители не важны: «а37» находит «А.3724.106», «0201» — «02.01»;
    // короткие числовые запросы так не ищем — «15» слишком часто встречается в артикулах
    return this._bareSearchable(query.bare) && this._withoutSeparators(value).includes(query.bare);
  },

  /** Модификации, совпавшие по коду, названию или полному артикулу (А.3776.001-02.02). */
  _matchedModifications(comp, query) {
    return (comp.modifications || []).filter(m =>
      this._searchMatch(m.code, query) ||
      this._searchMatch(m.name, query) ||
      this._searchMatch(fullArticle(comp.article, m.code, m.full_article), query)
    );
  },

  /** Совпадение компонента с запросом. direct — по артикулу/названию/описанию,
   *  mods — модификации, по которым нашлось (их показываем подсказкой в списке). */
  _searchHit(comp, query) {
    const direct = this._searchMatch(comp.article, query) ||
      this._searchMatch(comp.name, query) ||
      this._searchMatch(comp.description, query);
    const mods = this._matchedModifications(comp, query);
    if (!direct && mods.length === 0) return null;
    // если изделие и так найдено по своему артикулу, все его модификации — шум
    return { direct, mods: direct ? [] : mods };
  },

  /** Плашка «нашлось по модификации» в витрине и таблице. */
  _modHitHtml(hit) {
    if (!hit || !hit.mods || hit.mods.length === 0) return '';
    const codes = hit.mods.slice(0, 2).map(m => esc(m.code)).join(', ');
    const more = hit.mods.length > 2 ? ` +${hit.mods.length - 2}` : '';
    const name = hit.mods.length === 1 && hit.mods[0].name
      ? ` — ${esc(String(hit.mods[0].name).slice(0, 48))}`
      : '';
    return `<div class="comp-mod-hit" title="Совпадение по модификации">🔧 мод. ${codes}${more}${name}</div>`;
  },

  filterAndRender() {
    const query = this._buildSearchQuery(document.getElementById('comp-search')?.value || '');
    const categoryId = document.getElementById('comp-category-filter')?.value || '';
    const sort = document.getElementById('comp-sort')?.value || 'name';

    let filtered = this.allComponents;
    const hits = new Map();
    if (query) {
      filtered = filtered.filter(c => {
        const hit = this._searchHit(c, query);
        if (!hit) return false;
        hits.set(c.id, hit);
        return true;
      });
    }
    this._searchQuery = query;
    this._searchHits = hits;

    // сколько позиций в каждой категории при текущем поиске (для чипсов)
    const counts = new Map();
    filtered.forEach(c => counts.set(c.category_id, (counts.get(c.category_id) || 0) + 1));
    this._categoryCounts = counts;
    this._categoryTotal = filtered.length;
    this.renderCategoryChips();

    if (categoryId) {
      filtered = filtered.filter(c => c.category_id == categoryId);
    }

    // Сортировка: сначала совпадения по артикулу/названию, потом найденные по модификациям
    filtered = [...filtered].sort((a, b) => {
      if (query) {
        const byArticle = (hits.get(a.id)?.direct ? 0 : 1) - (hits.get(b.id)?.direct ? 0 : 1);
        if (byArticle !== 0) return byArticle;
      }
      switch (sort) {
        case 'price_asc': return (parseFloat(a.price) || 0) - (parseFloat(b.price) || 0);
        case 'price_desc': return (parseFloat(b.price) || 0) - (parseFloat(a.price) || 0);
        case 'article': return a.article.localeCompare(b.article);
        default: return a.name.localeCompare(b.name);
      }
    });

    const modOnly = query ? filtered.filter(c => !hits.get(c.id).direct).length : 0;
    document.getElementById('comp-count').textContent = modOnly
      ? `Найдено: ${filtered.length} компонент(ов), в том числе по модификациям: ${modOnly}`
      : `Найдено: ${filtered.length} компонент(ов)`;

    const container = document.getElementById('components-table');
    if (filtered.length === 0) {
      container.innerHTML = Table.emptyState('Компоненты не найдены');
      return;
    }

    if (this.viewMode === 'grid') {
      this._renderGrid(container, filtered);
    } else {
      this._renderTable(container, filtered);
    }
  },

  _renderGrid(container, comps) {
    const canEdit = API.can('components', 'edit');
    container.innerHTML = `
      <div class="comp-grid">
        ${comps.map(c => `
          <div class="comp-card" onclick="ComponentsCatalogPage.viewComponent(${c.id})">
            <div class="comp-card-img">
              ${c.image_path
                ? `<img src="${esc(c.image_path)}" alt="${esc(c.name)}" loading="lazy">`
                : '<div class="comp-placeholder">📦</div>'}
              ${c.category_name ? `<div class="comp-card-category">${esc(c.category_name)}</div>` : ''}
              <div class="comp-card-status" style="background:${c.is_active !== false ? '#22c55e' : '#ef4444'}"></div>
            </div>
            <div class="comp-card-body">
              <div class="comp-card-article">
                <span class="comp-card-art">${esc(c.article)}</span>${this._copyButton(c.article)}
              </div>
              <div class="comp-card-name">${esc(c.name)}</div>
              ${c.description ? `<div class="comp-card-desc">${esc(c.description)}</div>` : ''}
              ${this._modHitHtml(this._searchHits && this._searchHits.get(c.id))}
              ${parseInt(c.modifications_count) > 0 ? `<div style="margin-top:4px"><span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:0.7rem;font-weight:600;background:var(--accent-teal);color:#fff">${c.modifications_count} мод.</span></div>` : ''}
            </div>
            <div class="comp-card-footer">
              <div class="comp-card-price">${Table.formatMoney(c.price)}</div>
              ${canEdit ? `
                <div class="comp-card-actions" onclick="event.stopPropagation()">
                  <button class="btn btn-icon btn-sm" onclick="ComponentsCatalogPage.openComponentModal(${c.id})" title="Редактировать">
                    ${Table.editIcon}
                  </button>
                </div>
              ` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  },

  _renderTable(container, comps) {
    const canEdit = API.can('components', 'edit');
    const canDelete = API.can('components', 'delete');
    const hasActions = canEdit || canDelete;
    container.innerHTML = `
      <div class="table-wrapper">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width:50px"></th>
              <th>Артикул</th>
              <th>Название</th>
              <th>Категория</th>
              <th class="text-right">Цена</th>
              <th>Статус</th>
              ${hasActions ? '<th class="text-right">Действия</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${comps.map(c => `
              <tr style="cursor:pointer" onclick="ComponentsCatalogPage.viewComponent(${c.id})">
                <td>
                  ${c.image_path
                    ? `<img src="${esc(c.image_path)}" alt="" style="width:40px;height:40px;object-fit:contain;background:#fff;border-radius:6px;border:1px solid var(--border)">`
                    : '<div style="width:40px;height:40px;border-radius:6px;background:var(--bg-secondary);display:flex;align-items:center;justify-content:center;font-size:16px">📦</div>'}
                </td>
                <td class="font-mono" style="color:var(--accent-teal)"><span class="comp-art">${esc(c.article)}</span>${this._copyButton(c.article)}</td>
                <td><strong>${esc(c.name)}</strong>${c.description ? `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px">${esc(c.description.substring(0, 60))}</div>` : ''}${parseInt(c.modifications_count) > 0 ? `<span style="display:inline-block;margin-top:2px;padding:1px 7px;border-radius:8px;font-size:0.7rem;font-weight:600;background:var(--accent-teal);color:#fff">${c.modifications_count} мод.</span>` : ''}${this._modHitHtml(this._searchHits && this._searchHits.get(c.id))}</td>
                <td><span class="badge badge-in_progress">${esc(c.category_name) || '—'}</span></td>
                <td class="text-right" style="font-weight:600">${Table.formatMoney(c.price)}</td>
                <td>${c.is_active !== false ? '<span class="badge badge-completed">Активен</span>' : '<span class="badge badge-cancelled">Неактивен</span>'}</td>
                ${hasActions ? `<td class="text-right" onclick="event.stopPropagation()">
                  <div class="table-actions" style="justify-content:flex-end">
                    ${canEdit ? Table.actionBtn(Table.editIcon, 'Редактировать', `ComponentsCatalogPage.openComponentModal(${c.id})`) : ''}
                    ${canDelete ? Table.actionBtn(Table.deleteIcon, 'Удалить', `ComponentsCatalogPage.deleteComponent(${c.id})`, 'btn-danger') : ''}
                  </div>
                </td>` : ''}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  },

  // === Просмотр карточки компонента ===
  /** Сколько строк модификаций видно до кнопки «Показать ещё». */
  MOD_PAGE_SIZE: 6,

  /** Состояние списка модификаций в открытой карточке: поиск, фильтр, лимит. */
  _modView: { query: '', filter: 'all', limit: 6 },

  /** Раскрытые строки модификаций — переживают перерисовку карточки (загрузка фото). */
  _openMods: null,

  /** Раскрытые блоки карточки (фотографии изделия, документы). Тоже переживают
   *  перерисовку: иначе после каждого удалённого фото список сворачивался и его
   *  приходилось раскрывать заново. */
  _openGroups: null,

  /** Какая карточка открыта: по нему понимаем, что это повторная отрисовка той же. */
  _viewCompId: null,

  async viewComponent(id) {
    try {
      const comp = await API.get(`/components/${id}`);
      const canEdit = API.can('components', 'edit');
      const mods = comp.modifications || [];

      // Повторная отрисовка той же карточки (после загрузки или удаления фото)
      // не должна сворачивать раскрытые строки и прыгать в начало списка.
      const overlay = document.getElementById('modal-overlay');
      const cardOpen = Boolean(overlay && overlay.style.display === 'flex');
      const sameComp = cardOpen && String(this._viewCompId) === String(id);
      if (!sameComp || !this._openMods) this._openMods = new Set();
      if (!sameComp || !this._openGroups) this._openGroups = new Set();
      if (!sameComp) this._modView = { query: '', filter: 'all', limit: this.MOD_PAGE_SIZE };

      const bodyBefore = document.getElementById('modal-body');
      const prevScroll = sameComp && bodyBefore ? bodyBefore.scrollTop : 0;

      // Фото карточки для просмотра: обложка первой, дальше галерея без повторов.
      // Список живёт до следующего открытия карточки — его листает Lightbox.
      const photos = [];
      if (comp.image_path) photos.push(comp.image_path);
      (comp.images || []).forEach(img => {
        if (img.image_path && !photos.includes(img.image_path)) photos.push(img.image_path);
      });
      this._photos = photos;
      this._photoTitle = comp.name;
      this._photoComponentId = comp.id;
      this._photoCanEdit = canEdit;

      // Фото модификаций: у каждой свой набор для листания
      const modPhotos = {};
      const modCodes = {};
      mods.forEach(m => {
        modPhotos[m.id] = (m.images || []).map(img => img.image_path).filter(Boolean);
        modCodes[m.id] = m.code;
      });
      this._modPhotos = modPhotos;
      this._modCodes = modCodes;

      // если карточку открыли из поиска по модификации — подсветим найденные строки
      const searchHit = this._searchQuery ? this._searchHit(comp, this._searchQuery) : null;
      const hitModIds = new Set(((searchHit && searchHit.mods) || []).map(m => m.id));

      const chevron = `<svg class="comp-view__chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;

      // --- Шапка: фото, артикул, бейджи, цена. Название уже стоит заголовком окна.
      const photoCount = photos.length;
      const headHtml = `
        <div class="comp-view__head">
          ${photoCount > 0 ? `
            <button type="button" class="comp-view__photo" onclick="ComponentsCatalogPage.viewComponentImage(0)" title="Открыть фото (${photoCount})">
              <img src="${esc(comp.image_path || photos[0])}" alt="${esc(comp.name)}" onerror="ComponentsCatalogPage.imageFallback(this)">
              ${photoCount > 1 ? `<span class="comp-view__photo-count">${photoCount}</span>` : ''}
            </button>
          ` : (canEdit ? `
            <button type="button" class="comp-view__photo comp-view__photo--empty" onclick="ComponentsCatalogPage.uploadComponentImage(${comp.id})" title="Добавить фото">+</button>
          ` : '')}
          <div class="comp-view__meta">
            <div class="comp-view__name">${esc(comp.name)}</div>
            <div class="comp-view__badges">
              ${comp.category_name ? `<span class="badge badge-in_progress">${esc(comp.category_name)}</span>` : ''}
              <span class="badge ${comp.is_active !== false ? 'badge-completed' : 'badge-cancelled'}">${comp.is_active !== false ? 'Активен' : 'Неактивен'}</span>
              ${comp.gisp_url ? `<a class="comp-view__gisp" href="${safeUrl(comp.gisp_url)}" target="_blank" rel="noopener">ГИСП ↗</a>` : ''}
            </div>
            <div class="comp-view__price">
              <span class="comp-view__price-label">Базовая цена</span>
              ${Number(comp.price) > 0 ? Table.formatMoney(comp.price) : '<span class="comp-view__price-empty">не задана</span>'}
            </div>
          </div>
        </div>
      `;

      // --- Описание без повторения названия: три строки, дальше «ещё».
      const description = this._descriptionWithoutName(comp);
      const descHtml = description ? `
        <div class="comp-view__desc">
          <p class="comp-view__desc-text${description.length > 200 ? ' is-clamped' : ''}" id="comp-view-desc">${esc(description)}</p>
          ${description.length > 200 ? `<button type="button" class="comp-view__link" id="comp-view-desc-btn" onclick="ComponentsCatalogPage.toggleDescription()">ещё</button>` : ''}
        </div>` : '';
      const priceComparisonHtml = `<div style="margin:12px 0"><button type="button" class="btn btn-sm btn-secondary" onclick="ComponentPriceComparison.open(${comp.id})">Сравнить цены изделия</button></div>`;
      const commentHtml = comp.comment ? `
        <div class="comp-view__comment" title="${esc(comp.comment)}">${esc(comp.comment)}</div>` : '';

      // --- Фотографии изделия: по умолчанию свёрнуты, чтобы не занимать экран,
      //     но раскрытое состояние переживает удаление/загрузку фото.
      const gallery = (comp.images || []).filter(img => img.image_path);
      const photosOpen = this.isGroupOpen('comp-photos');
      // Убранные фото: импорт каталога их не возвращает, поэтому рядом —
      // ссылка на список, чтобы случайно удалённое можно было вернуть.
      const removedCount = Number(comp.images_removed) || 0;
      const photosHtml = (photos.length > 0 || removedCount > 0) ? `
        <div class="comp-view__group">
          <button type="button" class="comp-view__disclosure" aria-expanded="${photosOpen ? 'true' : 'false'}" onclick="ComponentsCatalogPage.toggleGroup(this, 'comp-photos')">
            <span>Фотографии изделия (${gallery.length})</span>${chevron}
          </button>
          <div class="comp-view__group-body" id="comp-photos"${photosOpen ? '' : ' hidden'}>
            <div class="comp-photos">
              ${gallery.length === 0 ? '<div class="comp-photos__empty">Все фото убраны — их можно вернуть</div>' : ''}
              ${gallery.map(img => `
                <div class="comp-photo" onclick="ComponentsCatalogPage.viewComponentImage(${photos.indexOf(img.image_path)})">
                  <img src="${img.image_path}" alt="" onerror="ComponentsCatalogPage.imageFallback(this)">
                  ${canEdit ? `<button type="button" class="comp-photo__del" title="Убрать фото" onclick="event.stopPropagation();ComponentsCatalogPage.deleteComponentImage(${comp.id}, ${img.id})">×</button>` : ''}
                  ${canEdit && img.image_path !== comp.image_path ? `<button type="button" class="comp-photo__cover" title="Сделать обложкой" onclick="event.stopPropagation();ComponentsCatalogPage.setCoverImage(${comp.id}, ${img.id})">обложка</button>` : ''}
                </div>
              `).join('')}
              ${canEdit ? `<button type="button" class="comp-photo comp-photo--add" title="Добавить фото" onclick="ComponentsCatalogPage.uploadComponentImage(${comp.id})">+</button>` : ''}
            </div>
            ${removedCount > 0 ? `
              <button type="button" class="comp-photos__removed" onclick="ComponentsCatalogPage.viewRemovedImages(${comp.id})">
                Убранные фото (${removedCount}) — вернуть
              </button>` : ''}
          </div>
        </div>` : '';

      // --- Модификации: плотные строки с поиском и «Показать ещё».
      const modsHtml = mods.length > 0 ? `
        <section class="comp-mods" id="comp-mods">
          <div class="comp-mods__head">
            <div class="comp-mods__title">Модификации (${mods.length})</div>
            ${canEdit ? `<button class="btn btn-sm btn-primary" onclick="ComponentsCatalogPage.openModificationModal(${id})">+ Добавить</button>` : ''}
          </div>
          ${mods.length > this.MOD_PAGE_SIZE ? `
            <div class="comp-mods__tools">
              <input type="search" id="comp-mod-search" class="comp-mods__search" value="${esc(this._modView.query)}"
                     placeholder="Артикул, длина, потребитель…" oninput="ComponentsCatalogPage.filterMods()">
              <button type="button" class="mod-chip${this._modView.filter === 'all' ? ' is-active' : ''}" data-mod-filter="all" onclick="ComponentsCatalogPage.setModFilter('all')">Все</button>
              <button type="button" class="mod-chip${this._modView.filter === 'photo' ? ' is-active' : ''}" data-mod-filter="photo" onclick="ComponentsCatalogPage.setModFilter('photo')">С фото</button>
            </div>
          ` : ''}
          <div class="comp-mods__list" id="mods-list">
            ${mods.map((m, index) => this._modRowHtml(comp, m, canEdit, index, hitModIds.has(m.id))).join('')}
          </div>
          <div class="comp-mods__empty" id="mods-empty" hidden>
            Ничего не найдено
            <button type="button" class="btn btn-sm btn-secondary" onclick="ComponentsCatalogPage.resetModFilter()">Сбросить</button>
          </div>
          <button type="button" class="comp-mods__more" id="mods-more" onclick="ComponentsCatalogPage.showAllMods()"></button>
        </section>
      ` : (canEdit ? `
        <section class="comp-mods">
          <div class="comp-mods__head">
            <div class="comp-mods__title">Модификации</div>
            <button class="btn btn-sm btn-primary" onclick="ComponentsCatalogPage.openModificationModal(${id})">+ Добавить</button>
          </div>
          <div class="comp-mods__empty">Нет модификаций</div>
        </section>
      ` : '');

      // --- Документы: свёрнутый блок, количество подставляется после загрузки.
      const docsOpen = this.isGroupOpen('comp-docs');
      const docsHtml = `
        <div class="comp-view__group">
          <button type="button" class="comp-view__disclosure" aria-expanded="${docsOpen ? 'true' : 'false'}" onclick="ComponentsCatalogPage.toggleGroup(this, 'comp-docs')">
            <span>Документы <span class="comp-view__count" id="comp-docs-count"></span></span>${chevron}
          </button>
          <div class="comp-view__group-body" id="comp-docs"${docsOpen ? '' : ' hidden'}>
            <div class="comp-view__docs-bar" id="comp-docs-bar" hidden>
              <button type="button" class="btn btn-sm btn-secondary" onclick="window.open('/api/components/${comp.id}/documents/download-all','_blank')" title="Скачать все документы ZIP">📦 Скачать ZIP</button>
            </div>
            <div id="view-comp-docs" class="comp-docs"><div class="text-muted">Загрузка...</div></div>
          </div>
        </div>`;

      Modal.open({
        // артикул — первым: менеджеры ищут изделие по нему, название — ниже
        title: comp.article,
        titleAction: this._copyButton(comp.article),
        wide: true,
        className: 'modal-comp',
        autoFocus: false,
        body: `${headHtml}${descHtml}${commentHtml}${priceComparisonHtml}${photosHtml}${modsHtml}${docsHtml}`,
        footer: `
          <button class="btn btn-secondary" onclick="Modal.close()">Закрыть</button>
          ${canEdit ? `<button class="btn btn-primary" onclick="Modal.close();ComponentsCatalogPage.openComponentModal(${comp.id})">✏️ Редактировать</button>` : ''}
        `,
      });

      this._viewCompId = id;

      // строки сверх лимита уже скрыты в разметке — кнопка «Показать ещё» считается здесь
      this._applyModFilter();
      if (prevScroll) {
        const body = document.getElementById('modal-body');
        if (body) body.scrollTop = prevScroll;
      }

      // найденная модификация может быть далеко в длинном списке — показываем сразу
      if (hitModIds.size > 0 && typeof document.querySelector === 'function' && typeof setTimeout === 'function') {
        setTimeout(() => {
          const row = document.querySelector('.mod-row--hit');
          if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
        }, 60);
      }

      // Загрузить документы для просмотра
      this._loadViewDocs(comp.id);
    } catch (err) { Toast.error(err.message); }
  },

  /** Битая картинка: вместо значка поломки — спокойная заглушка. */
  imageFallback(img) {
    if (!img || img.dataset.broken) return;
    img.dataset.broken = '1';
    img.removeAttribute('src');
    img.classList.add('is-broken');
    const holder = img.parentElement;
    if (holder && holder.classList) holder.classList.add('is-broken');
  },

  /** Описание без повторения названия: в заголовке карточки оно уже есть. */
  _descriptionWithoutName(comp) {
    const name = String(comp.name || '').trim();
    let text = String(comp.description || '').trim();
    if (name && text.toLowerCase().startsWith(name.toLowerCase())) {
      text = text.slice(name.length).replace(/^[\s.,;:—–-]+/, '');
    }
    return text;
  },

  /** Одна строка модификации: артикул, две строки названия, кнопки.
   *  Фото и полное описание — в раскрывающемся блоке, поэтому список не пухнет. */
  _modRowHtml(comp, m, canEdit, index, isHit) {
    const modArticle = fullArticle(comp.article, m.code, m.full_article);
    const images = m.images || [];
    const hasPrice = m.price_override !== null && m.price_override !== undefined;
    const isOpen = Boolean(this._openMods && this._openMods.has(m.id));
    const matchesFilter = this._modView.filter !== 'photo' || images.length > 0;
    const overLimit = index >= this._modView.limit && !isHit && !isOpen;
    const hidden = !matchesFilter || overLimit;
    const searchable = [modArticle, m.code, m.name].filter(Boolean).join(' ');

    return `
      <div class="mod-row${isHit ? ' mod-row--hit' : ''}${isOpen ? ' is-open' : ''}${hidden ? ' mod-row--hidden' : ''}"
           data-mod-id="${m.id}" data-has-photo="${images.length > 0 ? '1' : '0'}"
           data-search="${esc(searchable)}">
        <div class="mod-row__main" onclick="ComponentsCatalogPage.toggleMod(${m.id})">
          <div class="mod-row__line">
            <span class="mod-row__art">${esc(modArticle)}</span>${this._copyButton(modArticle)}
            ${images.length > 0 ? `<span class="mod-row__flag" title="Есть фото: ${images.length}">${images.length} фото</span>` : ''}
            ${isHit ? '<span class="mod-row__flag mod-row__flag--hit">совпадение</span>' : ''}
            ${m.is_active === false ? '<span class="mod-row__flag mod-row__flag--off">неактивна</span>' : ''}
            ${hasPrice ? `<span class="mod-row__price">${Table.formatMoneyRaw(m.price_override)}</span>` : ''}
            <svg class="mod-row__chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
          </div>
          <div class="mod-row__name">${m.name ? esc(m.name) : '<span class="text-muted">без описания</span>'}</div>
        </div>
        <div class="mod-row__detail"${isOpen ? '' : ' hidden'}>
          <button type="button" class="btn btn-sm btn-secondary" onclick="ComponentPriceComparison.open(${comp.id}, ${m.id})">Сравнить цены исполнения</button>
          ${hasPrice ? `<div class="mod-row__detail-price">Цена исполнения: <b>${Table.formatMoney(m.price_override)}</b></div>` : ''}
          ${images.length > 0 ? `
            <div class="comp-photos">
              ${images.map((img, imgIndex) => `
                <div class="comp-photo" onclick="ComponentsCatalogPage.viewModImage(${m.id}, ${imgIndex})">
                  <img src="${img.image_path}" alt="" onerror="ComponentsCatalogPage.imageFallback(this)">
                  ${canEdit ? `<button type="button" class="comp-photo__del" title="Убрать фото" onclick="event.stopPropagation();ComponentsCatalogPage.deleteModImage(${comp.id}, ${m.id}, ${img.id})">×</button>` : ''}
                </div>
              `).join('')}
              ${canEdit ? `<button type="button" class="comp-photo comp-photo--add" title="Добавить фото" onclick="ComponentsCatalogPage.uploadModImage(${comp.id}, ${m.id})">+</button>` : ''}
            </div>
          ` : (canEdit ? `
            <button type="button" class="btn btn-sm btn-secondary" onclick="ComponentsCatalogPage.uploadModImage(${comp.id}, ${m.id})">Добавить фото</button>
          ` : '')}
          ${canEdit ? `
            <div class="mod-row__detail-acts">
              <button type="button" class="btn btn-sm btn-secondary" onclick="ComponentsCatalogPage.openModificationModal(${comp.id}, ${m.id})">${Table.editIcon} Редактировать</button>
              <button type="button" class="btn btn-sm btn-danger" onclick="ComponentsCatalogPage.deleteModification(${comp.id}, ${m.id})">${Table.deleteIcon} Удалить</button>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  },

  /** Раскрыть/свернуть строку модификации: фото и полное описание. */
  toggleMod(modId) {
    if (typeof document.querySelector !== 'function') return;
    const row = document.querySelector(`.mod-row[data-mod-id="${modId}"]`);
    if (!row) return;
    const open = row.classList.toggle('is-open');
    const detail = row.querySelector('.mod-row__detail');
    if (detail) detail.hidden = !open;
    if (!this._openMods) this._openMods = new Set();
    if (open) this._openMods.add(modId);
    else this._openMods.delete(modId);
  },

  /** Раскрыт ли блок карточки (фотографии, документы). */
  isGroupOpen(id) {
    return Boolean(this._openGroups && this._openGroups.has(id));
  },

  /** Раскрыть/свернуть блок карточки (фотографии, документы). */
  toggleGroup(button, id) {
    const body = document.getElementById(id);
    if (!body) return;
    const open = body.hidden;
    body.hidden = !open;
    if (!this._openGroups) this._openGroups = new Set();
    if (open) this._openGroups.add(id);
    else this._openGroups.delete(id);
    if (button && button.setAttribute) button.setAttribute('aria-expanded', open ? 'true' : 'false');
  },

  /** Описание карточки: три строки или целиком. */
  toggleDescription() {
    const text = document.getElementById('comp-view-desc');
    const button = document.getElementById('comp-view-desc-btn');
    if (!text) return;
    const clamped = text.classList.toggle('is-clamped');
    if (button) button.textContent = clamped ? 'ещё' : 'свернуть';
  },

  /** Поиск по модификациям внутри открытой карточки. */
  filterMods() {
    const input = document.getElementById('comp-mod-search');
    this._modView.query = input ? input.value : '';
    this._applyModFilter();
  },

  /** Фильтр «Все» / «С фото». */
  setModFilter(filter) {
    this._modView.filter = filter === 'photo' ? 'photo' : 'all';
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.mod-chip').forEach(chip => {
        chip.classList.toggle('is-active', chip.dataset.modFilter === this._modView.filter);
      });
    }
    this._applyModFilter();
  },

  resetModFilter() {
    const input = document.getElementById('comp-mod-search');
    if (input) input.value = '';
    this._modView.query = '';
    this.setModFilter('all');
  },

  showAllMods() {
    this._modView.limit = Number.POSITIVE_INFINITY;
    this._applyModFilter();
  },

  /** Пересчитывает видимые строки модификаций: поиск, «с фото», лимит показа. */
  _applyModFilter() {
    if (typeof document.querySelectorAll !== 'function') return;
    const state = this._modView;
    const query = state.query ? this._buildSearchQuery(state.query) : null;
    const rows = Array.from(document.querySelectorAll('.mod-row'));
    let matched = 0;
    let shown = 0;

    rows.forEach(row => {
      const text = row.dataset.search || '';
      const matchesQuery = !query || this._searchMatch(text, query);
      const matchesPhoto = state.filter !== 'photo' || row.dataset.hasPhoto === '1';
      if (!matchesQuery || !matchesPhoto) {
        row.classList.add('mod-row--hidden');
        return;
      }
      matched += 1;
      // подсвеченное совпадение и раскрытую строку не прячем за лимитом;
      // при активном поиске или фильтре лимит не действует — нужны все совпадения
      const filtering = Boolean(query) || state.filter !== 'all';
      const alwaysVisible = filtering || row.classList.contains('mod-row--hit') || row.classList.contains('is-open');
      const visible = alwaysVisible || shown < state.limit;
      if (visible) shown += 1;
      row.classList.toggle('mod-row--hidden', !visible);
    });

    const more = document.getElementById('mods-more');
    if (more) {
      const left = matched - shown;
      more.textContent = `Показать ещё ${left}`;
      more.classList.toggle('is-visible', left > 0);
    }

    const empty = document.getElementById('mods-empty');
    if (empty) empty.hidden = matched > 0;
  },

  async _loadViewDocs(componentId) {
    const container = document.getElementById('view-comp-docs');
    if (!container) return;
    try {
      const res = await API.get(`/components/${componentId}/documents`);
      const docs = res.data || [];
      // количество в свёрнутой строке — чтобы было видно, есть ли что раскрывать
      const counter = document.getElementById('comp-docs-count');
      if (counter) counter.textContent = `(${docs.length})`;
      // ZIP предлагаем, только когда есть что скачивать
      const bar = document.getElementById('comp-docs-bar');
      if (bar) bar.hidden = docs.length === 0;
      if (docs.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);font-size:0.82rem">Нет документов</div>';
        return;
      }
      const certs = docs.filter(d => d.doc_type === 'certificate');
      const infos = docs.filter(d => d.doc_type === 'info');
      // чертежи — отдельная группа: их ищут, чтобы скачать DWG/DXF или PDF
      const drawings = docs.filter(d => d.doc_type === 'drawing');
      const renderGroup = (title, icon, items, color) => {
        if (items.length === 0) return '';
        return `<div>
          <div style="font-size:0.85rem;font-weight:600;color:${color};margin-bottom:6px">${icon} ${title} (${items.length})</div>
          ${items.map(doc => {
            const fi = this._docIcon(doc);
            return `<div style="display:flex;align-items:center;gap:6px;padding:5px 8px;background:var(--bg-tertiary);border-radius:6px;margin-bottom:3px;border:1px solid var(--border)">
              <span>${fi}</span>
              <span style="flex:1;font-size:0.8rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${doc.original_name}">${doc.original_name}</span>
              <a href="${this._docHref(componentId, doc)}?download=1" download="${doc.original_name}" style="color:var(--accent-teal);font-size:0.75rem;text-decoration:none" title="Скачать">⬇️</a>
            </div>`;
          }).join('')}
        </div>`;
      };
      container.innerHTML = renderGroup('Сертификаты', '📜', certs, 'var(--accent-teal)') +
                             renderGroup('Чертежи', '📐', drawings, 'var(--accent-violet)') +
                             renderGroup('Инфо. сообщения', '📋', infos, 'var(--accent-blue)');
    } catch (err) {
      container.innerHTML = '<div style="color:var(--accent-red);font-size:0.8rem;grid-column:1/-1">Ошибка загрузки документов</div>';
    }
  },

  switchTab(tab) {
    this.activeTab = tab;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-content').forEach(c => c.style.display = 'none');
    document.getElementById(`tab-${tab}`).style.display = '';

    if (tab === 'categories') this.loadCategoriesTable();
  },

  // === КАТЕГОРИИ ===
  async loadCategories() {
    try {
      const res = await API.get('/component-categories');
      this.categories = res.data;
      const select = document.getElementById('comp-category-filter');
      if (select) {
        const val = select.value;
        select.innerHTML = '<option value="">Все категории</option>' +
          this.categories.map(c => `<option value="${c.id}" ${val == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
      }
    } catch (err) {
      console.error(err);
    }
  },

  async loadCategoriesTable() {
    const container = document.getElementById('categories-table');
    const canEdit = API.can('components', 'edit');
    const canDelete = API.can('components', 'delete');
    const hasActions = canEdit || canDelete;
    try {
      const res = await API.get('/component-categories');
      this.categories = res.data;
      if (this.categories.length === 0) {
        container.innerHTML = Table.emptyState('Нет категорий');
        return;
      }
      container.innerHTML = `
        <div class="table-wrapper">
          <table class="data-table">
            <thead><tr><th>Название</th><th class="text-right">Порядок</th>${hasActions ? '<th class="text-right">Действия</th>' : ''}</tr></thead>
            <tbody>
              ${this.categories.map(c => `
                <tr ${canEdit ? `style="cursor:pointer" onclick="ComponentsCatalogPage.openCategoryModal(${c.id})" title="Редактировать категорию"` : ''}>
                  <td><strong>${esc(c.name)}</strong></td>
                  <td class="text-right">${c.sort_order}</td>
                  ${hasActions ? `<td class="text-right" onclick="event.stopPropagation()">
                    <div class="table-actions" style="justify-content:flex-end">
                      ${canEdit ? Table.actionBtn(Table.editIcon, 'Редактировать', `ComponentsCatalogPage.openCategoryModal(${c.id})`) : ''}
                      ${canDelete ? Table.actionBtn(Table.deleteIcon, 'Удалить', `ComponentsCatalogPage.deleteCategory(${c.id})`, 'btn-danger') : ''}
                    </div>
                  </td>` : ''}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-text">${err.message}</div></div>`;
    }
  },

  async openCategoryModal(id = null) {
    let cat = null;
    if (id) {
      cat = this.categories.find(c => c.id === id);
    }
    const isEdit = !!cat;
    Modal.open({
      title: isEdit ? 'Редактировать категорию' : 'Новая категория',
      body: `
        <div class="form-group"><label>Название *</label>
          <input type="text" class="form-control" id="cat-name" value="${isEdit ? cat.name : ''}" required></div>
        ${isEdit ? `<div class="form-group"><label>Обложка раздела на сайте</label>
          <div id="cat-cover-preview">${cat.site_cover_path ? `<img src="${esc(cat.site_cover_path)}" alt="Текущая обложка" style="max-height:100px;max-width:100%;border-radius:8px">` : 'Автоматически из товаров'}</div>
          <input type="hidden" id="cat-cover-path" value="${esc(cat.site_cover_path || '')}">
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onchange="ComponentsCatalogPage.uploadCategoryCover(this)">
          <button type="button" class="btn btn-secondary" onclick="document.getElementById('cat-cover-path').value='';document.getElementById('cat-cover-preview').textContent='Автоматически из товаров'">Сбросить</button>
          <small>Изменения появятся после выгрузки фотографий и публикации сайта.</small></div>` : ''}
        <div class="form-group"><label>Порядок сортировки</label>
          <input type="number" class="form-control" id="cat-sort" value="${isEdit ? cat.sort_order : 0}" min="0"></div>
      `,
      footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">Отмена</button>
        <button class="btn btn-primary" onclick="ComponentsCatalogPage.saveCategory(${isEdit ? cat.id : 'null'})">${isEdit ? 'Сохранить' : 'Создать'}</button>
      `,
    });
  },

  async uploadCategoryCover(input) {
    if (!input.files[0]) return;
    try {
      const data = new FormData(); data.append('file', input.files[0]);
      const result = await API.upload('/upload/image', data);
      document.getElementById('cat-cover-path').value = result.path;
      document.getElementById('cat-cover-preview').innerHTML = `<img src="${esc(result.path)}" alt="Новая обложка" style="max-height:100px;max-width:100%;border-radius:8px">`;
      Toast.success('Фото загружено. Сохраните категорию.');
    } catch (err) { Toast.error(err.message); }
  },

  async saveCategory(id) {
    const data = {
      name: document.getElementById('cat-name').value.trim(),
      sort_order: parseInt(document.getElementById('cat-sort').value) || 0,
    };
    if (!data.name) { Toast.error('Введите название'); return; }
    if (id) data.site_cover_path = document.getElementById('cat-cover-path').value || null;
    try {
      if (id) { await API.put(`/component-categories/${id}`, data); Toast.success('Категория обновлена'); }
      else { await API.post('/component-categories', data); Toast.success('Категория создана'); }
      Modal.close();
      await this.loadCategories();
      this.renderCategoryChips();
      this.loadCategoriesTable();
    } catch (err) { Toast.error(err.message); }
  },

  async deleteCategory(id) {
    if (!await ConfirmDialog.delete('Удалить категорию?')) return;
    try {
      await API.del(`/component-categories/${id}`);
      Toast.success('Категория удалена');
      await this.loadCategories();
      this.renderCategoryChips();
      this.loadCategoriesTable();
    } catch (err) { Toast.error(err.message); }
  },

  // === КОМПОНЕНТЫ CRUD ===
  async openComponentModal(id = null) {
    let comp = null;
    if (id) {
      try { comp = await API.get(`/components/${id}`); } catch (e) { Toast.error(e.message); return; }
    }
    const isEdit = !!comp;

    Modal.open({
      title: isEdit ? 'Редактировать компонент' : 'Новый компонент',
      wide: true,
      body: `
        <form id="comp-form">
          <div class="form-row">
            <div class="form-group">
              <label>Категория</label>
              <select class="form-control" id="comp-category">
                <option value="">Без категории</option>
                ${this.categories.map(c => `<option value="${c.id}" ${isEdit && comp.category_id == c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Артикул *</label>
              <input type="text" class="form-control" id="comp-article" value="${isEdit ? comp.article : ''}" required>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Название *</label>
              <input type="text" class="form-control" id="comp-name" value="${isEdit ? comp.name : ''}" required>
            </div>
            <div class="form-group">
              <label>Цена (₽)</label>
              <input type="number" class="form-control" id="comp-price" value="${isEdit ? comp.price : 0}" min="0" step="0.01">
            </div>
          </div>
          <div class="form-group">
            <label>Изображение</label>
            <div class="upload-zone" id="comp-upload-zone">
              <div id="comp-image-preview">
                ${isEdit && comp.image_path
                  ? `<img src="${comp.image_path}" style="max-height:120px;border-radius:8px">`
                  : '<div style="padding:24px;text-align:center;color:var(--text-muted)">📷 Перетащите изображение или нажмите для выбора<div style="font-size:0.75rem;margin-top:6px">JPG, PNG, WebP, GIF · HEIC с iPhone конвертируется сам</div></div>'}
              </div>
              <input type="file" id="comp-image-input" accept="image/*" style="display:none">
            </div>
            <input type="hidden" id="comp-image-path" value="${isEdit && comp.image_path ? comp.image_path : ''}">
          </div>
          <div class="form-group">
            <label>Описание</label>
            <textarea class="form-control" id="comp-description" rows="2">${isEdit ? (comp.description || '') : ''}</textarea>
          </div>
          <div class="form-group">
            <label>Комментарий</label>
            <textarea class="form-control" id="comp-comment" rows="2">${isEdit ? (comp.comment || '') : ''}</textarea>
          </div>
          <div class="form-group">
            <label>🏢 Ссылка на ГИСП</label>
            <input type="url" class="form-control" id="comp-gisp" value="${isEdit ? (comp.gisp_url || '') : ''}" placeholder="https://gisp.gov.ru/...">
          </div>
          <div class="form-group">
            <label><input type="checkbox" id="comp-active" ${!isEdit || comp.is_active ? 'checked' : ''}> Активен</label>
          </div>
          ${isEdit ? `
          <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:16px">
            <div style="font-size:1rem;font-weight:700;margin-bottom:12px">📎 Документы</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px">
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
                  <div style="font-size:0.85rem;font-weight:600;color:var(--accent-teal)">📜 Сертификаты</div>
                  <button type="button" class="btn btn-sm btn-secondary" onclick="ComponentsCatalogPage.uploadDoc(${comp.id}, 'certificate')">+ Добавить</button>
                </div>
                <div id="comp-docs-certificate" style="min-height:40px"><div style="color:var(--text-muted);font-size:0.82rem;padding:8px 0">Загрузка...</div></div>
              </div>
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
                  <div style="font-size:0.85rem;font-weight:600;color:var(--accent-blue)">📋 Инфо. сообщения</div>
                  <button type="button" class="btn btn-sm btn-secondary" onclick="ComponentsCatalogPage.uploadDoc(${comp.id}, 'info')">+ Добавить</button>
                </div>
                <div id="comp-docs-info" style="min-height:40px"><div style="color:var(--text-muted);font-size:0.82rem;padding:8px 0">Загрузка...</div></div>
              </div>
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
                  <div style="font-size:0.85rem;font-weight:600;color:var(--accent-violet)">📐 Чертежи</div>
                  <button type="button" class="btn btn-sm btn-secondary" onclick="ComponentsCatalogPage.uploadDoc(${comp.id}, 'drawing')">+ Добавить</button>
                </div>
                <div id="comp-docs-drawing" style="min-height:40px"><div style="color:var(--text-muted);font-size:0.82rem;padding:8px 0">Загрузка...</div></div>
              </div>
            </div>
          </div>
          ` : '<div style="margin-top:8px;font-size:0.8rem;color:var(--text-muted)">💡 Документы можно добавить после создания компонента</div>'}
        </form>
      `,
      footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">Отмена</button>
        <button class="btn btn-primary" onclick="ComponentsCatalogPage.saveComponent(${isEdit ? comp.id : 'null'})">${isEdit ? 'Сохранить' : 'Создать'}</button>
      `,
    });

    // Upload zone events
    const zone = document.getElementById('comp-upload-zone');
    const input = document.getElementById('comp-image-input');
    zone.addEventListener('click', () => input.click());
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('drag-over'); if (e.dataTransfer.files[0]) this.uploadImage(e.dataTransfer.files[0]); });
    input.addEventListener('change', (e) => { if (e.target.files[0]) this.uploadImage(e.target.files[0]); });

    // Загрузить документы если редактирование
    if (isEdit) this.loadComponentDocs(comp.id);
  },

  async uploadImage(file) {
    const preview = document.getElementById('comp-image-preview');
    preview.innerHTML = '<div style="padding:24px;text-align:center">Загрузка...</div>';
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await API.upload('/upload/image', formData);
      document.getElementById('comp-image-path').value = res.path;
      preview.innerHTML = `<img src="${res.path}" style="max-height:120px;border-radius:8px">`;
      Toast.success('Изображение загружено');
    } catch (err) {
      preview.innerHTML = '<div style="padding:24px;text-align:center;color:var(--error)">Ошибка загрузки</div>';
      Toast.error(err.message);
    }
  },

  async saveComponent(id) {
    const data = {
      category_id: document.getElementById('comp-category').value || null,
      article: document.getElementById('comp-article').value.trim(),
      name: document.getElementById('comp-name').value.trim(),
      price: parseFloat(document.getElementById('comp-price').value) || 0,
      image_path: document.getElementById('comp-image-path').value || null,
      description: document.getElementById('comp-description').value.trim(),
      comment: document.getElementById('comp-comment').value.trim(),
      is_active: document.getElementById('comp-active').checked,
      gisp_url: document.getElementById('comp-gisp').value.trim(),
    };
    if (!data.article || !data.name) { Toast.error('Заполните артикул и название'); return; }
    try {
      if (id) { await API.put(`/components/${id}`, data); Toast.success('Компонент обновлён'); }
      else { await API.post('/components', data); Toast.success('Компонент создан'); }
      Modal.close();
      await this.loadAllComponents();
      this.filterAndRender();
    } catch (err) { Toast.error(err.message); }
  },

  async deleteComponent(id) {
    if (!await ConfirmDialog.delete('Удалить компонент?')) return;
    try {
      await API.del(`/components/${id}`);
      Toast.success('Компонент удалён');
      await this.loadAllComponents();
      this.filterAndRender();
    } catch (err) { Toast.error(err.message); }
  },

  // === МОДИФИКАЦИИ CRUD ===
  async openModificationModal(componentId, modId = null) {
    let mod = null;
    if (modId) {
      try {
        const res = await API.get(`/components/${componentId}/modifications`);
        mod = res.data.find(m => m.id === modId);
        if (!mod) { Toast.error('Модификация не найдена'); return; }
      } catch (e) { Toast.error(e.message); return; }
    }
    const isEdit = !!mod;

    Modal.open({
      title: isEdit ? 'Редактировать модификацию' : 'Новая модификация',
      body: `
        <form id="mod-form">
          <div class="form-row">
            <div class="form-group">
              <label>Код модификации *</label>
              <input type="text" class="form-control" id="mod-code" value="${isEdit ? mod.code : ''}" placeholder="01.09" required>
              <div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px">Будет добавлен к артикулу компонента</div>
            </div>
            <div class="form-group">
              <label>Цена модификации (₽)</label>
              <input type="number" class="form-control" id="mod-price" value="${isEdit && mod.price_override !== null ? mod.price_override : ''}" min="0" step="0.01" placeholder="Если не указана — базовая цена">
            </div>
          </div>
          <div class="form-group">
            <label>Описание</label>
            <textarea class="form-control" id="mod-name" rows="3" placeholder="Описание модификации">${isEdit ? (mod.name || '') : ''}</textarea>
          </div>
          <div class="form-group">
            <label>Полный артикул</label>
            <input type="text" class="form-control" id="mod-full-article" value="${isEdit ? esc(mod.full_article || '') : ''}"
                   placeholder="Пусто — артикул изделия и код через дефис">
            <div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px">Заполняйте, только если печатный артикул отличается: А.3731.023.1-01.00-150</div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Порядок сортировки</label>
              <input type="number" class="form-control" id="mod-sort" value="${isEdit ? (mod.sort_order || 0) : 0}" min="0">
            </div>
            <div class="form-group" style="display:flex;align-items:flex-end;padding-bottom:8px">
              <label><input type="checkbox" id="mod-active" ${!isEdit || mod.is_active !== false ? 'checked' : ''}> Активна</label>
            </div>
          </div>
        </form>
      `,
      footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">Отмена</button>
        <button class="btn btn-primary" onclick="ComponentsCatalogPage.saveModification(${componentId}, ${isEdit ? mod.id : 'null'})">
          ${isEdit ? 'Сохранить' : 'Создать'}
        </button>
      `,
    });
  },

  async saveModification(componentId, modId) {
    const priceVal = document.getElementById('mod-price').value;
    const data = {
      code: document.getElementById('mod-code').value.trim(),
      name: document.getElementById('mod-name').value.trim(),
      full_article: document.getElementById('mod-full-article').value.trim(),
      price_override: priceVal !== '' ? parseFloat(priceVal) : null,
      sort_order: parseInt(document.getElementById('mod-sort').value) || 0,
      is_active: document.getElementById('mod-active').checked,
    };
    if (!data.code) { Toast.error('Укажите код модификации'); return; }
    try {
      if (modId) {
        await API.put(`/components/${componentId}/modifications/${modId}`, data);
        Toast.success('Модификация обновлена');
      } else {
        await API.post(`/components/${componentId}/modifications`, data);
        Toast.success('Модификация создана');
      }
      Modal.close();
      await this.loadAllComponents();
      this.filterAndRender();
      // Переоткрыть карточку компонента
      this.viewComponent(componentId);
    } catch (err) { Toast.error(err.message); }
  },

  async deleteModification(componentId, modId) {
    if (!await ConfirmDialog.delete('Удалить модификацию?')) return;
    try {
      await API.del(`/components/${componentId}/modifications/${modId}`);
      Toast.success('Модификация удалена');
      await this.loadAllComponents();
      this.filterAndRender();
      this.viewComponent(componentId);
    } catch (err) { Toast.error(err.message); }
  },

  // === ФОТО МОДИФИКАЦИЙ ===
  uploadModImage(componentId, modId) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', async (e) => {
      const files = e.target.files;
      if (!files.length) return;
      for (const file of files) {
        try {
          const formData = new FormData();
          formData.append('file', file);
          const res = await API.upload('/upload/image', formData);
          await API.post(`/components/${componentId}/modifications/${modId}/images`, {
            image_path: res.path,
          });
        } catch (err) {
          Toast.error(`Ошибка загрузки ${file.name}: ${err.message}`);
        }
      }
      Toast.success('Фото добавлены');
      this.viewComponent(componentId);
    });
    input.click();
  },

  async deleteModImage(componentId, modId, imgId) {
    if (!await ConfirmDialog.delete('Удалить фото?')) return;
    try {
      await API.del(`/components/${componentId}/modifications/${modId}/images/${imgId}`);
      Toast.success('Фото удалено');
      this.viewComponent(componentId);
    } catch (err) { Toast.error(err.message); }
  },

  /** Просмотр фото модификации: листаются все фото этой модификации. */
  viewModImage(modId, index = 0) {
    const images = (this._modPhotos && this._modPhotos[modId]) || [];
    if (!images.length) return;
    const code = this._modCodes && this._modCodes[modId];
    const canEdit = API.can('components', 'edit');
    Lightbox.open({
      images,
      index,
      title: code ? `Фото модификации ${code}` : 'Фото модификации',
      onRotate: canEdit
        ? (src, delta) => this.rotatePhoto(src, delta, this._viewCompId)
        : null,
    });
  },

  // === ГАЛЕРЕЯ ПОЗИЦИИ ===
  uploadComponentImage(componentId) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', async (e) => {
      const files = e.target.files;
      if (!files.length) return;
      for (const file of files) {
        try {
          const formData = new FormData();
          formData.append('file', file);
          const res = await API.upload('/upload/image', formData);
          await API.post(`/components/${componentId}/images`, { image_path: res.path });
        } catch (err) {
          Toast.error(`Ошибка загрузки ${file.name}: ${err.message}`);
        }
      }
      Toast.success('Фото добавлены');
      this.viewComponent(componentId);
      this.loadAllComponents().then(() => this.filterAndRender());
    });
    input.click();
  },

  /** Просмотр фото изделия: листаются все фото карточки, карточка не закрывается. */
  viewComponentImage(index = 0) {
    const images = this._photos || [];
    if (!images.length) return;
    Lightbox.open({
      images,
      index,
      title: this._photoTitle || 'Фото изделия',
      onRotate: this._photoCanEdit
        ? (src, delta) => this.rotatePhoto(src, delta, this._photoComponentId)
        : null,
    });
  },

  /**
   * Поворот фото на сервере. Файл перезаписывается на месте, поэтому после
   * ответа перерисовываем карточку (обложка и миниатюры смотрят на тот же
   * адрес) и возвращаем новый src с ?v=, чтобы просмотр не показал старый кэш.
   */
  async rotatePhoto(src, delta, componentId) {
    const base = String(src).split('?')[0];
    const res = await API.post('/upload/rotate', { path: base, degrees: delta });
    Toast.success('Положение сохранено');
    if (componentId) {
      this.viewComponent(componentId);
      this.loadAllComponents().then(() => this.filterAndRender()).catch(() => {});
    }
    return `${res.path}?v=${Date.now()}`;
  },

  async setCoverImage(componentId, imageId) {
    try {
      await API.put(`/components/${componentId}/images/${imageId}/cover`, {});
      Toast.success('Обложка обновлена');
      this.viewComponent(componentId);
      this.loadAllComponents().then(() => this.filterAndRender());
    } catch (err) { Toast.error(err.message); }
  },

  async deleteComponentImage(componentId, imageId) {
    if (!await ConfirmDialog.delete('Убрать фото из галереи? Импорт каталога его больше не вернёт.')) return;
    try {
      await API.del(`/components/${componentId}/images/${imageId}`);
      Toast.success('Фото убрано');
      this.viewComponent(componentId);
      this.loadAllComponents().then(() => this.filterAndRender());
    } catch (err) { Toast.error(err.message); }
  },

  /** Убранные фото позиции: импорт их не возвращает, вернуть можно отсюда. */
  async viewRemovedImages(componentId) {
    let removed = [];
    try {
      const res = await API.get(`/components/${componentId}/images/removed`);
      removed = res.data || [];
    } catch (err) { Toast.error(err.message); return; }

    const body = removed.length === 0
      ? '<div class="empty-state"><div class="empty-state-text">Убранных фото нет</div></div>'
      : `<div class="comp-photos">
          ${removed.map(img => `
            <div class="comp-photo comp-photo--removed">
              <img src="${safeUrl(img.image_path)}" alt="" onerror="ComponentsCatalogPage.imageFallback(this)">
              <button type="button" class="comp-photo__restore" title="Вернуть фото"
                      onclick="ComponentsCatalogPage.restoreComponentImage(${componentId}, ${img.id})">вернуть</button>
            </div>`).join('')}
        </div>
        <div class="form-hint" style="margin-top:8px">
          Эти снимки убраны в карточке. Загрузка обновлений их не возвращает — только кнопка «вернуть».
        </div>`;

    Modal.open({
      title: `Убранные фото (${removed.length})`,
      body,
      footer: '<button class="btn btn-secondary" onclick="Modal.close()">Закрыть</button>',
    });
  },

  async restoreComponentImage(componentId, imageId) {
    try {
      await API.post(`/components/${componentId}/images/${imageId}/restore`, {});
      Toast.success('Фото возвращено');
      Modal.close();
      this.viewComponent(componentId);
      this.loadAllComponents().then(() => this.filterAndRender());
    } catch (err) { Toast.error(err.message); }
  },

  // === ДОКУМЕНТЫ КОМПОНЕНТОВ ===
  /** Иконка по типу файла: чертежи CAD — линейка, PDF, картинки, документы, архивы. */
  _docIcon(doc) {
    const type = String(doc.file_type || '').toLowerCase();
    if (type === 'dwg' || type === 'dxf') return '📐';
    if (type === 'pdf') return '📄';
    if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'tif', 'tiff', 'heic', 'heif'].includes(type)) return '🖼️';
    if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md'].includes(type)) return '📝';
    if (['xls', 'xlsx', 'ods', 'csv'].includes(type)) return '📊';
    if (['ppt', 'pptx'].includes(type)) return '📽️';
    if (['zip', 'rar', '7z'].includes(type)) return '🗜️';
    return '📄';
  },

  /** Ссылка на файл: через API, иначе у DWG имя с кириллицей теряется. */
  _docHref(componentId, doc) {
    return `/api/components/${componentId}/documents/${doc.id}/file`;
  },

  async loadComponentDocs(componentId) {
    try {
      const res = await API.get(`/components/${componentId}/documents`);
      const docs = res.data || [];
      const certs = docs.filter(d => d.doc_type === 'certificate');
      const infos = docs.filter(d => d.doc_type === 'info');
      const drawings = docs.filter(d => d.doc_type === 'drawing');
      this._renderDocList('comp-docs-certificate', certs, componentId);
      this._renderDocList('comp-docs-info', infos, componentId);
      this._renderDocList('comp-docs-drawing', drawings, componentId);
    } catch (err) {
      ['comp-docs-certificate', 'comp-docs-info', 'comp-docs-drawing'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '<div style="color:var(--accent-red);font-size:0.8rem">Ошибка загрузки</div>';
      });
    }
  },

  _renderDocList(containerId, docs, componentId) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (docs.length === 0) {
      el.innerHTML = '<div style="color:var(--text-muted);font-size:0.82rem;padding:8px 0">Нет документов</div>';
      return;
    }
    el.innerHTML = docs.map(doc => {
      const icon = this._docIcon(doc);
      const sizeKb = doc.file_size ? `${(doc.file_size / 1024).toFixed(0)} КБ` : '';
      return `
        <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--bg-tertiary);border-radius:8px;margin-bottom:4px;border:1px solid var(--border)">
          <span style="font-size:1rem">${icon}</span>
          <div style="flex:1;min-width:0;overflow:hidden">
            <div style="font-size:0.82rem;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${doc.original_name}">${doc.original_name}</div>
            ${sizeKb ? `<div style="font-size:0.7rem;color:var(--text-muted)">${sizeKb}</div>` : ''}
          </div>
          <a href="${this._docHref(componentId, doc)}?download=1" download="${doc.original_name}" style="color:var(--accent-teal);font-size:0.8rem;text-decoration:none;white-space:nowrap" title="Скачать">⬇️</a>
          <button type="button" onclick="ComponentsCatalogPage.deleteDoc(${componentId}, ${doc.id})" style="background:none;border:none;color:var(--accent-red);cursor:pointer;font-size:0.8rem;padding:2px" title="Удалить">✕</button>
        </div>`;
    }).join('');
  },

  uploadDoc(componentId, docType) {
    const input = document.createElement('input');
    input.type = 'file';
    // чертежи — широкий набор: сканы, PDF и заводские CAD-файлы
    const isDrawing = docType === 'drawing';
    input.accept = isDrawing
      ? '.pdf,.jpg,.jpeg,.png,.webp,.gif,.tif,.tiff,.heic,.heif,.dwg,.dxf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.zip,.rar,.7z,.txt,.csv,.md'
      : '.pdf,.jpg,.jpeg,.png,.heic,.heif';
    input.multiple = true;
    input.addEventListener('change', async () => {
      let failed = 0;
      for (const file of input.files) {
        try {
          const formData = new FormData();
          formData.append('file', file);
          const res = await API.upload(isDrawing ? '/upload/component-drawing' : '/upload/component-doc', formData);
          await API.post(`/components/${componentId}/documents`, {
            doc_type: docType,
            file_path: res.path,
            original_name: res.originalname,
            file_type: res.file_type,
            file_size: res.size,
          });
        } catch (err) {
          failed += 1;
          Toast.error(`Ошибка загрузки ${file.name}: ${err.message}`);
        }
      }
      if (failed === 0) Toast.success(isDrawing ? 'Чертёж(и) загружен(ы)' : 'Документ(ы) загружен(ы)');
      this.loadComponentDocs(componentId);
    });
    input.click();
  },

  async deleteDoc(componentId, docId) {
    if (!await ConfirmDialog.delete('Удалить документ?')) return;
    try {
      await API.del(`/components/${componentId}/documents/${docId}`);
      Toast.success('Документ удалён');
      this.loadComponentDocs(componentId);
    } catch (err) { Toast.error(err.message); }
  },
};
