# Домен и HTTPS: атланта48.рф + crm.атланта48.рф

Система развёрнута и работает на `http://<IP>:8080`. Переводим:

| Что | Адрес |
|---|---|
| Сайт-витрина | `https://атланта48.рф` |
| CRM | `https://crm.атланта48.рф` |

Домен кириллический (IDN), поэтому в конфигах и командах нужен **punycode**:

| Читается | Punycode (для nginx/DNS/команд) |
|---|---|
| `атланта48.рф` | `xn--48-6kcaa8dp1bd.xn--p1ai` |
| `www.атланта48.рф` | `www.xn--48-6kcaa8dp1bd.xn--p1ai` |
| `crm.атланта48.рф` | `crm.xn--48-6kcaa8dp1bd.xn--p1ai` |

Проверено двумя способами (`node domainToASCII` и `python3 encode('idna')`) —
совпадает. Если сомневаетесь, пересчитайте:

```bash
node -e "console.log(require('url').domainToASCII('crm.атланта48.рф'))"
```

**Код клиента менять не нужно:** он ходит в API относительными путями
(`baseUrl: '/api'`), за прокси работает на любом домене. **Ссылки на файлы в
базе менять не нужно:** они относительные (`/uploads/...`).

---

## Шаг 1. DNS

У регистратора создайте **четыре** A-записи на IP нового сервера:

| Тип | Имя | Значение | TTL |
|---|---|---|---|
| A | `@` | `IP_СЕРВЕРА` | 300 |
| A | `www` | `IP_СЕРВЕРА` | 300 |
| A | `crm` | `IP_СЕРВЕРА` | 300 |
| A | `*` | `IP_СЕРВЕРА` | 300 |

Зачем `*` (wildcard): кириллические домены часто приходят и в punycode-виде
(`xn--48-6kcaa8dp1bd.xn--p1ai`), и как транслит. Wildcard ловит все варианты
и снимает половину проблем с IDN.

⚠️ **Не пропустите `crm`** — это самый частый промах. Без него `crm.атланта48.рф`
не откроется вообще, а certbot не выдаст на него сертификат.

Проверка (дождитесь правильного ответа, прежде чем идти дальше):

```bash
for h in xn--48-6kcaa8dp1bd.xn--p1ai www.xn--48-6kcaa8dp1bd.xn--p1ai crm.xn--48-6kcaa8dp1bd.xn--p1ai; do
  echo -n "$h -> "; dig +short @8.8.8.8 "$h"
done
```

Нужен один и тот же `IP_СЕРВЕРА` во всех трёх строках. TTL 300 на время
настройки — вернёте час позже.

---

## Шаг 2. Ports

```bash
ufw allow 80/tcp
ufw allow 443/tcp
ufw status
```

Если firewall настраивается в панели хостера — откройте 80 и 443 там.
**Certbot без открытого 80 не пройдёт проверку домена.**

Порт 8080 пока не закрывайте: понадобится как запасной вход.

---

## Шаг 3. Nginx: два домена, два блока

```bash
cd /opt/atlanta-crm
DOMAIN=xn--48-6kcaa8dp1bd.xn--p1ai ./scripts/setup-nginx.sh
```

Скрипт создаст два `server`-блока:

| Файл | `server_name` | Куда |
|---|---|---|
| `sites-available/atlanta-site` | `xn--48-6kcaa8dp1bd.xn--p1ai www.…` | `root /var/www/atlanta` |
| `sites-available/atlanta-crm` | `crm.xn--48-6kcaa8dp1bd.xn--p1ai` | `proxy_pass 127.0.0.1:3000` |

Порт CRM при этом меняется: было `listen 8080`, станет `listen 80`.

### 3.1 Прописать punycode вручную в оба конфига

Скрипт подставляет `DOMAIN` как есть. Для IDN надёжнее вписать оба варианта —
и punycode, и кириллицу — `nginx` поддерживает перечисление через пробел:

```bash
nano /etc/nginx/sites-available/atlanta-crm
```

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name crm.xn--48-6kcaa8dp1bd.xn--p1ai crm.атланта48.рф;

    client_max_body_size 50m;
    ...
}
```

То же для сайта:

```nginx
server_name xn--48-6kcaa8dp1bd.xn--p1ai www.xn--48-6kcaa8dp1bd.xn--p1ai
            атланта48.рф www.атланта48.рф;
```

`nginx -t` понимает UTF-8 в `server_name`, но punycode надёжнее: браузер
всегда присылает `Host` в punycode, а кириллица — лишь дополнительная любезность
для читаемости.

### 3.2 Проверить

```bash
nginx -t
curl -s -o /dev/null -w 'CRM: %{http_code}\n' -H 'Host: crm.xn--48-6kcaa8dp1bd.xn--p1ai' http://127.0.0.1/api/health
```

Если `301`, проверьте, не осталось ли в конфиге старого блока на 8080.

---

## Шаг 4. Сайт-витрина

Сайт живёт в этом же репозитории (`site/`), собирается из каталога CRM.

```bash
cd /opt/atlanta-crm
python3 site/build.py --domain https://xn--48-6kcaa8dp1bd.xn--p1ai \
  --publish /var/www/atlanta --prune
```

⚠️ **`--domain` — только punycode.** Это значение уходит в `canonical`,
`og:url` и `sitemap.xml`. Кириллица внутри XML-файла допустима, но некоторые
валидаторы и поисковые роботы ожидают ASCII. Punycode безопаснее.

### 4.1 Обязательно: правка приёмника заявок

Форма на сайте шлёт заявки в CRM. Адрес прописан в `site/content.json`:

```bash
grep form_endpoint site/content.json
# "form_endpoint": "https://crm.atlanta.ru/api/public/leads"   ← старый домен!
```

**Пока не поправите — форма не заработает**: она будет стучаться в
несуществующий `crm.atlanta.ru`.

```bash
nano site/content.json
```

```json
"form_endpoint": "https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/public/leads",
```

Затем пересоберите сайт (повторите шаг 4).

Проверка, что в собранном HTML подставился новый адрес:

```bash
grep -o 'data-endpoint="[^"]*"' /var/www/atlanta/index.html | head -2
```

Должно быть `https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/public/leads`.

### 4.2 Фото и картинки

Если каталог компонентов с фото ещё не залит в CRM, витрина соберётся без
картинок. Это отдельная задача:

```bash
cd /opt/atlanta-crm/server
npm run db:catalog          # каталог компонентов
npm run db:catalog-photos   # фото
```

---

## Шаг 5. HTTPS на оба домена

Одной командой на все четыре имени:

```bash
apt install -y certbot python3-certbot-nginx

certbot --nginx \
  -d xn--48-6kcaa8dp1bd.xn--p1ai \
  -d www.xn--48-6kcaa8dp1bd.xn--p1ai \
  -d crm.xn--48-6kcaa8dp1bd.xn--p1ai
```

Certbot спросит email, согласие и **редирект HTTP → HTTPS** — выберите
редирект (вариант 2).

Сертификат будет один на все три имени. Кириллицу в `-d` **не добавляйте**:
Let's Encrypt работает только с punycode. Браузер сам покажет кириллический
адрес — это делает IDN-преобразование в браузере, а не сертификат.

### 5.1 Проверить

```bash
certbot certificates
# Certificate Name: xn--48-6kcaa8dp1bd.xn--p1ai
#   Domains: xn--48-6kcaa8dp1bd.xn--p1ai www.… crm.…
#   Expiry Date: ... (VALID: 89 days)

curl -sI https://crm.xn--48-6kcaa8dp1bd.xn--p1ai | head -3
curl -s https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/health   # {"ok":true}

certbot renew --dry-run     # продление работает
```

### Если не выдаёт

| Ошибка | Причина | Что делать |
|---|---|---|
| `DNS problem: NXDOMAIN` | нет A-записи для `crm` | добавить запись, подождать TTL |
| `Timeout during connect` | 80 закрыт | `ufw allow 80`, панель хостера |
| `unauthorized` | домен указывает не сюда | `dig +short` — должен быть IP сервера |
| `Invalid identifier` | передали кириллицу в `-d` | использовать punycode |

---

## Шаг 6. `.env` — три строки

```bash
nano /opt/atlanta-crm/server/.env
```

```ini
# cookie только по HTTPS — ставить ТОЛЬКО после работающего сертификата
COOKIE_SECURE=true

# ссылка «Открыть заявку в CRM» в Telegram-уведомлениях
CRM_PUBLIC_URL=https://crm.xn--48-6kcaa8dp1bd.xn--p1ai

# сайт и CRM на разных доменах — форма заявки шлёт POST с сайта
CORS_ORIGINS=https://xn--48-6kcaa8dp1bd.xn--p1ai,https://www.xn--48-6kcaa8dp1bd.xn--p1ai
```

```bash
systemctl restart atlanta-crm
sleep 2 && systemctl is-active atlanta-crm
```

### Почему `CORS_ORIGINS` здесь обязателен

Приложение разрешает запросы с того же хоста автоматически
(`server/src/index.js:56-70`):

```js
let sameHost = false;
try { sameHost = new URL(origin).host === req.headers.host; } catch {}
if (sameHost || extraOrigins.includes(origin)) { ... allow ... }
```

Сайт (`атланта48.рф`) и CRM (`crm.атланта48.рф`) — **разные хосты**. Без
`CORS_ORIGINS` браузер отрежет ответ формы, и заявка «не отправится» без
внятной ошибки.

⚠️ **В `CORS_ORIGINS` пишите punycode, а не кириллицу.** Браузер в заголовке
`Origin` присылает ASCII-форму: `https://xn--48-6kcaa8dp1bd.xn--p1ai`.
Сравнение идёт строками, поэтому кириллица в списке не совпадёт.

### Почему `COOKIE_SECURE` только после HTTPS

Если выставить раньше, cookie помечается `Secure`, браузер её не сохранит
по `http://`, и вход будет молча не работать: форма уходит, ответ 200, сессии нет.

---

## Шаг 7. Проверка целиком

### 7.1 Сайт

```bash
curl -sI https://xn--48-6kcaa8dp1bd.xn--p1ai | head -3
curl -s https://xn--48-6kcaa8dp1bd.xn--p1ai | grep -o '<title>[^<]*</title>'
```

Откройте в браузере `https://атланта48.рф` — сайт открывается, замочек есть.

### 7.2 CRM

Откройте `https://crm.атланта48.рф`:

- [ ] Вход проходит
- [ ] После F5 сессия сохраняется (значит `Secure`-cookie работает)
- [ ] DevTools → Application → Cookies: `atlanta_token`, флаги **Secure** и **HttpOnly**
- [ ] Дашборд, заказы, клиенты, компоненты — данные на месте
- [ ] Фото и УПД открываются (ссылки относительные, домен не влияет)

### 7.3 Форма заявки — главная проверка интеграции

Откройте сайт, заполните форму заявки (имя + телефон) и отправьте.

- [ ] На сайте: «Заявка отправлена»
- [ ] В CRM → «Заявки» появилась новая запись
- [ ] В Telegram пришло уведомление **со ссылкой на карточку**

Если в браузере ошибка CORS — проверьте `CORS_ORIGINS` (пункт 6).
Если «Заявка отправлена», но в CRM пусто — смотрите `journalctl -u atlanta-crm -n 30`.

Проверка без браузера:

```bash
curl -X POST https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/public/leads \
  -H 'Content-Type: application/json' \
  -d '{"name":"Проверка домена","phone":"+7 900 000-00-00","message":"тест"}'
# {"ok":true,"id":N}
```

### 7.4 Telegram

```bash
cd /opt/atlanta-crm/server
sudo -u www-data npm run telegram:check -- --send
```

В сообщении должна быть ссылка `https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/#leads/…`.

### 7.5 Загрузка файла

Загрузите фото в карточку клиента. Работает — `client_max_body_size` (50 МБ)
в порядке.

---

## Шаг 8. Убрать старые входы (через день-два)

```bash
ufw delete allow 8080/tcp

# редирект со старого IP:8080 на новый домен
cat > /etc/nginx/sites-available/crm-redirect <<'EOF'
server {
    listen 8080;
    server_name _;
    return 301 https://crm.xn--48-6kcaa8dp1bd.xn--p1ai$request_uri;
}
EOF
ln -sf /etc/nginx/sites-available/crm-redirect /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

---

## Пути: что меняется, а что нет

### Не меняется

| Что | Значение |
|---|---|
| Код приложения | `/opt/atlanta-crm` |
| `.env` | `/opt/atlanta-crm/server/.env` |
| `uploads` | `/opt/atlanta-crm/server/uploads` |
| Ссылки на файлы в БД | `/uploads/images/...` — относительные |
| Клиентский код | `baseUrl: '/api'` — относительный |

Фото, чертежи и УПД откроются на новом домене без миграции данных: в базе
нет ни домена, ни порта. Исключения — `gisp_url` и `site` у клиентов: они ведут
во внешний интернет и трогать их нельзя.

### Меняется

| Что | Было | Стало |
|---|---|---|
| Вход в CRM | `http://IP:8080` | `https://crm.атланта48.рф` |
| Сайт | — | `https://атланта48.рф`, файлы в `/var/www/atlanta` |
| nginx CRM | `listen 8080` | `listen 80` + `server_name crm.…` |
| nginx сайт | — | `listen 80` + `server_name атланта48.рф` |
| `form_endpoint` | `crm.atlanta.ru` | `crm.xn--48-6kcaa8dp1bd.xn--p1ai` |
| `site.domain` | `https://atlanta.ru` | `https://xn--48-6kcaa8dp1bd.xn--p1ai` |
| `.env` | — | `COOKIE_SECURE`, `CRM_PUBLIC_URL`, `CORS_ORIGINS` |

---

## Порядок целиком

```
1. DNS: @ / www / crm / * → IP, TTL 300
2. Ждать, пока dig покажет IP (мимо кэша, через 8.8.8.8)
3. ufw allow 80, 443
4. DOMAIN=xn--48-6kcaa8dp1bd.xn--p1ai ./scripts/setup-nginx.sh
5. Вписать punycode + кириллицу в server_name обоих конфигов
6. Сайт: build.py --domain https://xn--48-6kcaa8dp1bd.xn--p1ai --publish /var/www/atlanta --prune
7. content.json: form_endpoint → https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/public/leads
8. Пересобрать сайт
9. certbot --nginx -d <3 punycode-имени>
10. .env: COOKIE_SECURE=true, CRM_PUBLIC_URL, CORS_ORIGINS (всё punycode)
11. restart atlanta-crm
12. Проверить: вход, F5, сайт, форма → CRM → Telegram, загрузка файла
13. Через день-два: закрыть 8080, редирект
```

---

## Частые ошибки

**Пропустить A-запись для `crm`.** Самая частая. `crm.атланта48.рф` не
откроется, certbot не выдаст сертификат. Проверьте `dig +short crm.…` первым делом.

**Кириллица в `CORS_ORIGINS`.** Браузер шлёт `Origin` в punycode, сравнение
строковое — кириллический вариант не совпадёт. Форма будет падать с CORS.

**Кириллица в `-d` у certbot.** Let's Encrypt принимает только ASCII. Ошибка
`Invalid identifier`.

**Забыть `form_endpoint`.** В `content.json` до сих пор `crm.atlanta.ru`.
Форма шлёт заявки в никуда, на сайте при этом может быть «Заявка отправлена»
(зависит от сборки) — потерянные заявки.

**`COOKIE_SECURE=true` до HTTPS.** Вход «не работает», ответы 200, сессии нет.

**`--domain` в build.py с кириллицей.** Уйдёт в `sitemap.xml` и `canonical`.
Работает, но поисковики предпочитают ASCII — используйте punycode.

**Забыть пересобрать сайт после правки `content.json`.** Сборка полностью
перезаписывает `site/dist`; без пересборки на сайте останется старый endpoint.

**Открыть сайт по `http://` после certbot и удивиться редиректу.** Это норма:
certbot по умолчанию ставит редирект HTTP → HTTPS на все домены сертификата.

---

## Через неделю

```bash
certbot renew --dry-run
systemctl list-timers | grep certbot
curl -sI https://crm.xn--48-6kcaa8dp1bd.xn--p1ai | head -1     # 200
curl -sI https://xn--48-6kcaa8dp1bd.xn--p1ai | head -1         # 200
grep -o 'data-endpoint="[^"]*"' /var/www/atlanta/index.html    # новый endpoint
```

Сертификат живёт 90 дней и продлевается за 30 до истечения таймером systemd.
Прогоните `--dry-run` заранее, а не в день истечения.
