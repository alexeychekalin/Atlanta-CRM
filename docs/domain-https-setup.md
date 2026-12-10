# Домен и HTTPS для CRM «Атланта»

Система развёрнута и работает на `http://<IP>:8080`. Ниже — как перевести её
на `https://crm.домен.ru`.

**Что НЕ нужно менять:** код клиента. Он ходит в API относительными путями
(`baseUrl: '/api'` в `client/js/api.js`), поэтому за прокси работает на любом
домене. Правок в JS нет.

**Что меняется:** nginx (порт 8080 → 80/443 + `server_name`), два значения в
`.env`, DNS и сертификат.

---

## Шаг 1. DNS

У регистратора (или в панели хостера) создайте A-запись:

| Тип | Имя | Значение | TTL |
|---|---|---|---|
| A | `crm` | `IP_НОВОГО_СЕРВЕРА` | 300 |

Получится `crm.ваш-домен.ru`. Если нужен и корневой домен — отдельные записи:

| A | `@` | IP | 300 |
| A | `www` | IP | 300 |

**Приоритет — TTL 300 на время настройки.** Пока не убедитесь, что всё
работает, не ставьте час: иначе при ошибке ждать переключения будете час.

Проверка, что запись разошлась:

```bash
dig +short crm.ваш-домен.ru
# должен вернуть IP нового сервера

# то же снаружи, мимо кэша
dig +short @8.8.8.8 crm.ваш-домен.ru
```

⏳ **Не переходите к шагу 3, пока `dig` не покажет правильный IP.** Certbot
проверяет домен снаружи: если DNS ещё не разошёлся, сертификат не выдадут.

---

## Шаг 2. Открыть порты

```bash
ufw allow 80/tcp
ufw allow 443/tcp
ufw status
```

Порт 8080 пока **не закрывайте** — он понадобится как запасной вход, если
что-то пойдёт не так. Закроете в конце, в шаге 7.

Если firewall настраивается в панели хостера — откройте 80 и 443 там же.

---

## Шаг 3. Переключить nginx на домен

```bash
cd /opt/atlanta-crm
DOMAIN=ваш-домен.ru NO_SITE=1 ./scripts/setup-nginx.sh
```

Что сделает скрипт:

- сгенерирует `/etc/nginx/sites-available/atlanta-crm` с `listen 80` и
  `server_name crm.ваш-домен.ru`
- пропишет `proxy_pass http://127.0.0.1:3000`
- удалит `sites-enabled/default`
- проверит `nginx -t` и **только после успеха** перезагрузит nginx

`NO_SITE=1` — потому что сайта-витрины у вас нет. Без него скрипт создаст ещё
один `server`-блок на `:80` с `root /var/www/atlanta`, которого не существует,
и голый IP начнёт отдавать 404 вместо CRM.

⚠️ **Порт 8080 после этого перестанет работать** — CRM теперь слушает 80.
Если нужен и он, добавьте вручную (шаг 3.1).

### 3.1 Оставить 8080 как запасной вход (по желанию)

```bash
nano /etc/nginx/sites-available/atlanta-crm
```

В блоке `server` добавьте две строки:

```nginx
listen 80;
listen 8080;          # ← добавить
listen [::]:80;
```

Затем:

```bash
nginx -t && systemctl reload nginx
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/health   # 200
```

### 3.2 Проверить

```bash
nginx -t
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: crm.ваш-домен.ru' http://127.0.0.1/api/health
# ждём 200

curl -s -I http://crm.ваш-домен.ru | head -3
# ждём HTTP/1.1 200 или 302
```

Если `curl` по домену не отвечает, а с `Host:` — отвечает, значит DNS ещё не
разошёлся. Подождите.

---

## Шаг 4. HTTPS

```bash
apt install -y certbot python3-certbot-nginx
certbot --nginx -d crm.ваш-домен.ru
```

Certbot спросит:

1. **Email** — для уведомлений об истечении сертификата.
2. **Согласие с условиями** — `A`.
3. **Редирект HTTP → HTTPS?** — **выберите редирект (2)**. Тогда `http://`
   будет перенаправляться на `https://` автоматически.

Сертификат продлевается сам: certbot ставит таймер systemd. Проверить:

```bash
systemctl list-timers | grep certbot
certbot certificates          # срок действия
```

Тестовая проверка продления (ничего не ломает):

```bash
certbot renew --dry-run
```

### Если домен не один

```bash
certbot --nginx -d crm.ваш-домен.ru -d ваш-домен.ru -d www.ваш-домен.ru
```

Все домены должны уже указывать на этот сервер.

### Если сертификат не выдали

| Ошибка | Причина | Что делать |
|---|---|---|
| `DNS problem: NXDOMAIN` | записи нет | проверить A-запись у регистратора |
| `Timeout during connect` | порт 80 закрыт | `ufw allow 80/tcp`, проверить firewall хостера |
| `unauthorized` | домен указывает не сюда | `dig +short домен` — должен быть этот IP |
| `too many failed` | лимит Let's Encrypt | подождать час |

Подробности: `/var/log/letsencrypt/letsencrypt.log`

---

## Шаг 5. Обновить `.env` — критичный шаг

```bash
nano /opt/atlanta-crm/server/.env
```

Добавьте или измените три строки:

```ini
# cookie сессии только по HTTPS
COOKIE_SECURE=true

# ссылка «Открыть заявку в CRM» в Telegram-уведомлениях
CRM_PUBLIC_URL=https://crm.ваш-домен.ru

# если сайт-витрина на другом домене и шлёт заявки сюда:
CORS_ORIGINS=https://ваш-домен.ru,https://www.ваш-домен.ru
```

Затем:

```bash
systemctl restart atlanta-crm
sleep 2
systemctl is-active atlanta-crm
```

### Что делает каждая

**`COOKIE_SECURE=true`** — сессионная cookie (`atlanta_token`) уходит только
по HTTPS. Без этого браузер отправит её и по `http://`, где её может перехватить
кто угодно в той же сети. `app.set('trust proxy', 1)` уже включён
(`TRUST_PROXY=true`), поэтому приложение корректно видит, что запрос пришёл по
HTTPS.

⚠️ **Ставится только после работающего HTTPS.** Если выставить раньше,
cookie помечается `Secure`, браузер её не сохранит по `http://`, и вход будет
молча не работать: форма отправляется, а сессии нет.

**`CRM_PUBLIC_URL`** — подставляется в Telegram-уведомление о заявке как
ссылка на карточку в CRM (`services/lead-notify.js`). Без него в сообщении
будет просто «Раздел «Заявки» в CRM» без ссылки.

**`CORS_ORIGINS`** — нужно, только если форма заявки живёт на другом домене
(сайт-витрина). Приложение разрешает запросы с того же хоста автоматически
(`server/src/index.js:56-70`), так что для одной только CRM эта строка не нужна.

---

## Шаг 6. Проверить всё

### 6.1 Редирект

```bash
curl -sI http://crm.ваш-домен.ru | head -3
# HTTP/1.1 301 Moved Permanently
# Location: https://crm.ваш-домен.ru/
```

### 6.2 HTTPS

```bash
curl -sI https://crm.ваш-домен.ru | head -3
curl -s https://crm.ваш-домен.ru/api/health      # {"ok":true}
```

Проверьте сертификат в браузере: замочек, издатель Let's Encrypt, срок.

### 6.3 Вход и сессия

Откройте `https://crm.ваш-домен.ru` в браузере и войдите.

- [ ] Вход проходит
- [ ] После F5 сессия сохраняется (значит cookie с `Secure` работает)
- [ ] В DevTools → Application → Cookies: `atlanta_token`, флаг **Secure**,
      **HttpOnly** стоит

Если браузер не сохраняет cookie — почти всегда `COOKIE_SECURE=true` при
незакрытом HTTPS. Проверьте, что `https://` реально открывается.

### 6.4 Загрузка файлов

Загрузите фото в карточку клиента или компонента. Работает — `client_max_body_size`
в порядке (в шаблоне 50 МБ).

### 6.5 Telegram

```bash
cd /opt/atlanta-crm/server
sudo -u www-data npm run telegram:check -- --send
```

В сообщении должна быть ссылка `https://crm.ваш-домен.ru/#leads/...`, а не
просто текст. Не появилась — `CRM_PUBLIC_URL` не подхватился, проверьте `.env`
и перезапуск.

### 6.6 Заявка с сайта (если есть форма на витрине)

```bash
curl -X POST https://crm.ваш-домен.ru/api/public/leads \
  -H 'Content-Type: application/json' \
  -d '{"name":"Проверка домена","phone":"+7 900 000-00-00","message":"тест"}'
# {"ok":true,"id":N}
```

Если форма на другом домене и падает с CORS — добавьте домен в `CORS_ORIGINS`.

---

## Шаг 7. Убрать старые входы

Убедившись, что домен работает стабильно (день-два):

```bash
# закрыть 8080
ufw delete allow 8080/tcp

# если оставляли listen 8080 — убрать из конфига
nano /etc/nginx/sites-available/atlanta-crm
# удалить строку: listen 8080;
nginx -t && systemctl reload nginx
```

По IP сервер теперь отдаст CRM только по домену. Это правильно: один вход,
одна точка правды.

Если нужен редирект со старого адреса на новый — добавьте отдельный блок:

```bash
cat > /etc/nginx/sites-available/crm-redirect <<'EOF'
server {
    listen 8080;
    return 301 https://crm.ваш-домен.ru$request_uri;
}
EOF
ln -sf /etc/nginx/sites-available/crm-redirect /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

---

## Пути: что где лежит после переезда на домен

Вопрос «правильные пути» — уточню, что именно меняется, а что нет.

### Не меняется ничего

| Что | Значение | Почему |
|---|---|---|
| `ROOT` приложения | `/opt/atlanta-crm` | домен на это не влияет |
| `.env` | `/opt/atlanta-crm/server/.env` | тот же |
| `uploads` | `/opt/atlanta-crm/server/uploads` | тот же |
| Ссылки на файлы в БД | `/uploads/images/...` | **относительные**, работают на любом домене |
| Код клиента | `baseUrl: '/api'` | относительный, менять не надо |

Ссылки на файлы в базе хранятся как `/uploads/drawings/abc.pdf` — без домена
и порта. Поэтому после переезда на `https://crm.домен.ru` все старые фото,
чертежи и УПД открываются как есть, без миграции данных.

### Меняется

| Что | Было | Стало |
|---|---|---|
| Точка входа | `http://IP:8080` | `https://crm.домен.ru` |
| Конфиг nginx | `sites-available/atlanta-crm` с `listen 8080` | тот же файл, `listen 80` + `server_name` |
| Путь сайта | — | `/var/www/atlanta` (только если есть витрина) |
| Сайт-витрина в nginx | — | `sites-available/atlanta-site`, `root /var/www/atlanta` |

### Если есть сайт-витрина

Тогда домены распределяются так:

| Домен | Куда | Конфиг |
|---|---|---|
| `ваш-домен.ru` | `/var/www/atlanta` (статика) | `atlanta-site` |
| `crm.ваш-домен.ru` | `127.0.0.1:3000` (CRM) | `atlanta-crm` |

Пересобрать и выложить сайт:

```bash
cd /opt/atlanta-crm
python3 site/build.py --domain https://ваш-домен.ru --publish /var/www/atlanta
```

И запускать `setup-nginx.sh` **без** `NO_SITE=1`:

```bash
DOMAIN=ваш-домен.ru ./scripts/setup-nginx.sh
```

---

## Порядок целиком

```
1. A-запись crm → IP нового сервера, TTL 300
2. Подождать, пока dig покажет новый IP
3. ufw allow 80, 443
4. DOMAIN=ваш-домен.ru NO_SITE=1 ./scripts/setup-nginx.sh
5. certbot --nginx -d crm.ваш-домен.ru   (с редиректом HTTP→HTTPS)
6. .env: COOKIE_SECURE=true, CRM_PUBLIC_URL=https://crm.ваш-домен.ru
7. systemctl restart atlanta-crm
8. Проверить: вход, F5, загрузка файла, Telegram
9. Через день-два: закрыть 8080
```

---

## Частые ошибки

**`COOKIE_SECURE=true` до HTTPS.** Вход «не работает»: форма отправляется,
ответ 200, а сессии нет. Верните `false`, настройте HTTPS, поставьте `true`.

**Забыть `NO_SITE=1`, когда витрины нет.** Скрипт создаст `server`-блок на
`:80` с `root /var/www/atlanta`, которого не существует. Голый IP начнёт
отдавать 404 вместо CRM.

**Certbot до того, как DNS разошёлся.** `Timeout during connect` или
`unauthorized`. Всегда проверяйте `dig +short` перед запуском.

**Порт 80 закрыт файрволом хостера.** Certbot не пройдёт проверку. `ufw` мало —
посмотрите панель хостера.

**Ждать час из-за TTL 3600.** Всегда ставьте 300 на время настройки.

**Менять ссылки на файлы в базе.** Не нужно: они относительные. Если кто-то
уже прописал абсолютные URL с IP — вот тогда нужна миграция, и это отдельная
задача (и в текущей схеме таких полей нет, кроме `gisp_url` и `site`, которые
ведут наружу и трогать их нельзя).

**Забыть про сайт-витрину в `CORS_ORIGINS`.** Форма заявки на `ваш-домен.ru`
не сможет отправить POST в `crm.ваш-домен.ru`. Добавьте домен в список.

---

## Что проверить через неделю

```bash
certbot renew --dry-run                            # продление работает
systemctl list-timers | grep certbot               # таймер жив
curl -sI https://crm.ваш-домен.ru | head -1        # 200
```

Сертификат Let's Encrypt живёт 90 дней и продлевается автоматически за 30 до
истечения. Если таймер не сработает — сайт отвалится по HTTPS, но по HTTP
останется доступен. Поэтому `certbot renew --dry-run` стоит прогнать заранее,
а не в день истечения.
