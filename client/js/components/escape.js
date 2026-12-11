/* Экранирование пользовательских данных перед вставкой в innerHTML.
 * Использование: esc(value) — для текста и значений атрибутов.
 * Всегда экранируйте строки, пришедшие от пользователя (названия, ФИО,
 * комментарии, адреса, имена файлов), иначе возможен stored XSS. */
(function () {
  const MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
    '`': '&#96;',
  };

  function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"'`]/g, (ch) => MAP[ch]);
  }

  // Безопасный URL для href/src: только http(s)/относительные пути /uploads.
  function safeUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^(javascript|data|vbscript):/i.test(raw)) return '';
    if (/^https?:\/\//i.test(raw)) return esc(raw);
    if (raw.startsWith('/')) return esc(raw);
    return '';
  }

  // Иконка копирования: маленькая и не мешает читать артикулы глазами.
  const COPY_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" ' +
    'stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/>' +
    '<path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';

  /** Кнопка «скопировать» рядом с текстом (артикул, номер заказа, трек).
   *  Копирование висит на отдельной кнопке, а не на самом тексте: иначе
   *  подсветка мешает вычитывать список, а на телефоне легко промахнуться. */
  function copyButton(text, label = 'Артикул') {
    const value = String(text === null || text === undefined ? '' : text).trim();
    if (!value) return '';
    const title = `Скопировать ${String(label).toLowerCase()}`;
    return `<button type="button" class="copy-btn" data-copy="${esc(value)}" ` +
      `data-copy-label="${esc(label)}" title="${esc(title)}" ` +
      `aria-label="${esc(title)} ${esc(value)}">${COPY_ICON}</button>`;
  }

  /** Телефоны клиента одной string: «+7 (985) 964-11-23, +7 (919) 201-47-97».
   *  Ссылка tel: должна быть на каждый номер отдельно — иначе получается
   *  один склеенный номер, по которому не дозвониться. */
  function phoneLinks(raw, className = 'order-view__contact') {
    const text = String(raw || '').trim();
    if (!text) return '';
    return text.split(/[,;\/]+/).map(part => part.trim()).filter(Boolean).map(part => {
      const digits = part.replace(/[^\d+]/g, '');
      if (digits.replace(/\D/g, '').length < 5) return '';
      return `<a href="tel:${esc(digits)}" class="${className}">📞 ${esc(part)}</a>`;
    }).filter(Boolean).join('');
  }

  /** Раскрытие/сворачивание блоков карточки. Состояние живёт в самой
   *  странице (в Set), чтобы перерисовка карточки не схлопывала блоки.
   *  page — объект страницы (OrdersPage, ProposalsPage, …). */
  function toggleCardGroup(page, button, name) {
    if (!page._openGroups) page._openGroups = new Set();
    const body = document.getElementById(name);
    const open = !page._openGroups.has(name);
    if (open) page._openGroups.add(name);
    else page._openGroups.delete(name);
    if (button) button.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (body) body.hidden = !open;
    return open;
  }

  function isCardGroupOpen(page, name) {
    return Boolean(page._openGroups && page._openGroups.has(name));
  }

  window.esc = esc;
  window.phoneLinks = phoneLinks;
  window.toggleCardGroup = toggleCardGroup;
  window.isCardGroupOpen = isCardGroupOpen;
  window.safeUrl = safeUrl;
  window.COPY_ICON = COPY_ICON;
  window.copyButton = copyButton;
})();
