/* Service Worker — CRM «Атланта» PWA */
// Меняйте версию при правках клиентского JS: activate удалит старый кэш,
// и браузер не будет отдавать пользователю устаревшие файлы.
const CACHE_NAME = 'atlanta-crm-v53';
const STATIC_ASSETS = [
  '/',
  '/css/styles.css',
  '/fonts/inter-cyrillic-wght-normal.woff2',
  '/fonts/inter-cyrillic-ext-wght-normal.woff2',
  '/fonts/inter-latin-wght-normal.woff2',
  '/fonts/inter-latin-ext-wght-normal.woff2',
  '/js/api.js',
  '/js/components/escape.js',
  '/js/app.js',
  '/js/components/toast.js',
  '/js/components/modal.js',
  '/js/components/lightbox.js',
  '/js/components/table.js',
  '/js/components/charts.js',
  '/js/components/period.js',
  '/js/components/summary-tiles.js',
  '/js/components/confirm-dialog.js',
  '/js/components/search-clear.js',
  '/js/components/clipboard.js',
  '/js/components/download.js',
  '/js/components/article.js',
  '/js/components/markup.js',
  '/js/pages/login.js',
  '/js/pages/dashboard.js?v=10',
  '/js/pages/orders.js?v=11',
  '/js/pages/leads.js',
  '/js/pages/proposals.js',
  '/js/pages/clients.js?v=3',
  '/js/pages/client-profile.js?v=6',
  '/js/pages/component-price-comparison.js?v=1',
  '/js/pages/components-catalog.js?v=8',
  '/js/pages/calculator.js',
  '/js/pages/equipment.js',
  '/js/pages/reports.js',
  '/js/pages/documents.js',
  '/js/pages/settings.js',
  '/icons/icon.svg',
  '/offline.html',
];

// Install — кэшируем статику.
// addAll() атомарен: один недоступный файл отменяет весь кэш и SW не
// встаёт. Поэтому кладём по одному и молча пропускаем неудачные —
// остальное догрузится при первом обращении (стратегия ниже).
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        STATIC_ASSETS.map((url) =>
          fetch(new Request(url, { cache: 'reload' }))
            .then((response) => (response.ok ? cache.put(url, response) : null))
            .catch(() => null)
        )
      )
    ).then(() => self.skipWaiting())
  );
});

// Activate — удаляем старые кэши
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch — стратегия
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Чужие домены (шрифты, внешние картинки) не трогаем. Иначе на ошибке
  // fetch() обработчик отдаёт undefined, и браузер ругается «non-Response».
  if (new URL(request.url).origin !== self.location.origin) return;

  // Не-GET (POST заявки, загрузка файлов) через кэш не пускаем вообще:
  // в кэш попадают только GET, а ответ на POST обязан пройти насквозь.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // API — только сеть. Ответы с персональными данными не кэшируем,
  // чтобы на общем компьютере они не были доступны после выхода.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(() => new Response(
        JSON.stringify({ error: 'Нет соединения с сервером' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      ))
    );
    return;
  }

  // Загруженные файлы (/uploads) тоже не кэшируем: доступ к ним проверяется на сервере
  if (url.pathname.startsWith('/uploads/')) {
    return;
  }

  // Страницы (HTML) — сначала сеть: пользователь должен видеть свежий index.html
  // с актуальными ?v= у скриптов. Иначе после обновления он получит старую
  // страницу, где скрипты ссылаются на уже переписанные файлы.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/offline.html').then(
        (page) => page || new Response(
          '<!doctype html><meta charset="utf-8"><title>Нет соединения</title>' +
          '<p>Нет соединения с сервером. Проверьте интернет и обновите страницу.</p>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        )
      ))
    );
    return;
  }

  // Статика — cache first, fallback to network.
  // Запрос ищется вместе с ?v=N: именно версия в адресе заставляет брать
  // свежий файл после обновления. ignoreSearch здесь ломает обновления.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        // Обновляем кэш в фоне
        fetch(request).then((response) => {
          if (response.ok) {
            caches.open(CACHE_NAME).then((cache) => cache.put(request, response));
          }
        }).catch(() => {});
        return cached;
      }

      return fetch(request).then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      }).catch(() => {
        // Сеть недоступна, в кэше файла нет. Вернуть undefined нельзя —
        // respondWith() с не-Response роняет запрос с ошибкой браузера.
        return new Response('', { status: 504, statusText: 'Offline' });
      });
    })
  );
});
