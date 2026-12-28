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
  echo -n "$h  A: "; dig +short @8.8.8.8 A "$h"
  echo -n "$h AAAA: "; dig +short @8.8.8.8 AAAA "$h"
done
```

Нужен один и тот же `IP_СЕРВЕРА` во всех трёх строках A.

⚠️ **Про AAAA (IPv6).** Если в ответе на AAAA **что-то есть**, а IPv6 на
сервере не настроен — certbot упадёт с `reader size limit exceeded`
(подробно в 5.6.1). Так бывает, когда у регистратора или хостера включён
«IPv6 по умолчанию» и в зону автоматически добавилась AAAA-запись на чужой
адрес. В этом случае AAAA-записи надо удалить:

| Имя | AAAA |
|---|---|
| `@` | удалить, если IPv6 не используется |
| `www` | удалить |
| `crm` | удалить |
| `*` | удалить |

Если IPv6 на сервере есть и работает — AAAA оставляйте, но откройте порт 80
по IPv6 и убедитесь, что `ip -6 addr show scope global` показывает адрес
сервера, а не чужой.

TTL 300 на время настройки — вернёте час позже.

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

⚠️ **Этот скрипт запускается один раз.** Шаблоны в нём без SSL — повторный
запуск после certbot сотрёт сертификат из конфига (подробно в 5.0).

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

Форма на сайте шлёт заявки в CRM. Адрес прописан в `site/content.json` и
**уже исправлен в репозитории** (коммит с правкой `domain` и `form_endpoint`):

```bash
grep -E '"(domain|form_endpoint)"' site/content.json
# "domain": "https://xn--48-6kcaa8dp1bd.xn--p1ai",
# "form_endpoint": "https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/public/leads",
```

Если у вас эти строки всё ещё указывают на `atlanta.ru` — репозиторий не
обновлён: `git pull`, затем пересборка. Проверять надо **в git**, а не в
собранном HTML на сервере: правка, сделанная только на сервере, исчезнет
при следующем `update.sh` (он собирает сайт из репозитория).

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

⚠️ **Сначала прочитайте 5.0.** Есть две ловушки, из-за которых HTTPS
отваливается через день-два после настройки.

### 5.0 Две ловушки

**Ловушка 1. `setup-nginx.sh` сотрёт сертификат.**

`certbot --nginx` правит файлы `/etc/nginx/sites-available/atlanta-*`
**на месте**: добавляет `listen 443 ssl`, строки `ssl_certificate` и блок
редиректа с 80 на 443.

А `scripts/setup-nginx.sh` **перегенерирует эти файлы из шаблонов**
`deploy/nginx/*.conf`, в которых SSL нет вообще (`crm.conf:11` — только
`listen __LISTEN__`). Запустили скрипт снова — сертификат из конфига пропал,
HTTPS перестал работать, хотя файлы сертификатов на диске остались.

Поэтому: **`setup-nginx.sh` запускается ДО certbot и больше не запускается.**
Нужно поправить конфиг после certbot — правьте файлы руками (см. 5.4).
Если всё же запустили скрипт повторно — просто прогоните certbot заново,
он найдёт существующий сертификат и вернёт настройки.

**Ловушка 2. Продление ломается молча.**

`certbot renew` идёт по списку доменов из файла сертификата. Если при
продлении какой-то домен перестал указывать на этот сервер (забыли A-запись,
сменили хостера), продление **всего** сертификата упадёт, и вы узнаете об
этом за день до истечения. Проверка заранее — в 5.5.

### 5.1 Установить certbot

```bash
apt install -y certbot python3-certbot-nginx
certbot --version
```

### 5.2 Сначала dry-run

Проверяет всё, что может упасть, **не расходуя лимит** Let's Encrypt
(5 неудачных попыток на домен = час ожидания):

```bash
certbot certonly --nginx --dry-run \
  -d xn--48-6kcaa8dp1bd.xn--p1ai \
  -d www.xn--48-6kcaa8dp1bd.xn--p1ai \
  -d crm.xn--48-6kcaa8dp1bd.xn--p1ai
```

`The dry run was successful` — можно продолжать. Ошибка — смотрите таблицу в 5.6.

### 5.3 Получить сертификат

```bash
certbot --nginx \
  -d xn--48-6kcaa8dp1bd.xn--p1ai \
  -d www.xn--48-6kcaa8dp1bd.xn--p1ai \
  -d crm.xn--48-6kcaa8dp1bd.xn--p1ai
```

Certbot спросит:

1. **Email** — для уведомлений об истечении. Указывайте рабочий.
2. **Согласие с условиями** — `A`.
3. **Редирект HTTP → HTTPS?** — **выберите редирект (вариант 2)**.
   Тогда весь `http://` автоматически уедет на `https://`. Это и есть
   «перенаправлять всё через HTTPS», отдельно ничего настраивать не нужно.

Сертификат будет **один на три имени** — так продление атомарное: либо все
домены защищены, либо ни один, промежуточных состояний нет.

**Кириллицу в `-d` не добавляйте.** Let's Encrypt работает только с punycode,
на кириллицу ответит `Invalid identifier`. Браузер сам покажет `атланта48.рф`
в адресной строке — это IDN-преобразование на стороне браузера, сертификату
оно не нужно.

### 5.4 Что certbot сделает с конфигами

Посмотрите результат — полезно понимать, что именно появилось:

```bash
grep -n 'listen\|ssl_certificate\|return 301' /etc/nginx/sites-available/atlanta-crm
```

Ожидаемо:

```nginx
listen 443 ssl;                                    # добавлено
ssl_certificate /etc/letsencrypt/live/.../fullchain.pem;
ssl_certificate_key /etc/letsencrypt/live/.../privkey.pem;
include /etc/letsencrypt/options-ssl-nginx.conf;
ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
...
server {
    listen 80;
    server_name ...;
    return 301 https://$host$request_uri;           # добавлено
}
```

**Если хотите поправить что-то после certbot** — правьте
`/etc/nginx/sites-available/atlanta-crm` и `atlanta-site` вручную, затем
`nginx -t && systemctl reload nginx`. **Не** через `setup-nginx.sh`.

Если всё же хотите перегенерировать из шаблона (например, меняете домен) —
порядок такой:

```bash
DOMAIN=... ./scripts/setup-nginx.sh    # конфиг заново, без SSL
certbot --nginx -d ... -d ... -d ...   # сертификат обратно в конфиг
```

### 5.5 Проверить

```bash
# сертификат и срок
certbot certificates

# продление пройдёт?
certbot renew --dry-run

# редирект работает
curl -sI http://crm.xn--48-6kcaa8dp1bd.xn--p1ai | head -3
# HTTP/1.1 301 Moved Permanently
# Location: https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/

# HTTPS отвечает
curl -sI https://crm.xn--48-6kcaa8dp1bd.xn--p1ai | head -1     # 200
curl -s  https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/health   # {"ok":true}

curl -sI https://xn--48-6kcaa8dp1bd.xn--p1ai | head -1        # 200 (сайт)
```

`certbot renew --dry-run` должен завершиться
`Congratulations, all simulated renewals succeeded`. Если нет — смотрите 5.6,
не откладывая: настоящий renew упадёт так же.

### 5.6 Если не выдаёт

| Ошибка | Причина | Что делать |
|---|---|---|
| `DNS problem: NXDOMAIN` | нет A-записи (чаще всего для `crm`) | добавить запись, подождать TTL |
| `Timeout during connect` | порт 80 закрыт | `ufw allow 80`, панель хостера |
| `unauthorized` | домен указывает не сюда | `dig +short` — должен быть IP сервера |
| `Invalid identifier` | кириллица в `-d` | использовать punycode |
| `too many failed authorizations` | исчерпан лимит | ждать час, в это время — 5.2 dry-run |
| `reader size limit exceeded` | отвечает **не ваш сервер** (см. 5.6.1) | убрать лишнюю AAAA-запись |
| `Detail: 2a03:…` / другой IPv6 | Let's Encrypt пошёл по IPv6 | то же |

Лог с подробностями: `/var/log/letsencrypt/letsencrypt.log`

#### 5.6.1 `reader size limit exceeded` — отвечает чужой сервер

```
Type: unauthorized
Detail: 2a03:6f00:1::5c35:60f5: Error reading HTTP response body: reader size limit exceeded
```

`2a03:6f00:1::5c35:60f5` — это **IPv6-адрес**, и он не принадлежит вашему
серверу. Let's Encrypt сначала пробует IPv6 (RFC 6555, «happy eyeballs»), а на
том адресе сидит чужой сервер — прокси, панель хостера или пустой VPS. Он
отвечает на `/.well-known/acme-challenge/…` не токеном (несколько десятков
байт), а полноценной HTML-страницей. Let's Encrypt видит размер больше
ожидаемого и обрывает проверку с этой ошибкой.

**Сначала подтвердите диагноз:**

```bash
# что отдаёт DNS
dig +short A    xn--48-6kcaa8dp1bd.xn--p1ai
dig +short AAAA xn--48-6kcaa8dp1bd.xn--p1ai

# кто реально отвечает по IPv6
curl -6 -sv http://xn--48-6kcaa8dp1bd.xn--p1ai/ 2>&1 | grep -E 'Trying|Connected|HTTP/'

# кто отвечает по IPv4
curl -4 -sI http://xn--48-6kcaa8dp1bd.xn--p1ai | head -3
```

Если `AAAA` показывает чужой адрес — причина найдена.

**Вариант A (рекомендуется). Убрать лишнюю AAAA-запись** в DNS у регистратора.
Если IPv6 на сервере не настроен (а в этом случае он точно не настроен) — запись
не нужна вообще. Дождитесь истечения TTL и проверьте:

```bash
dig +short AAAA xn--48-6kcaa8dp1bd.xn--p1ai    # пусто — правильно
```

**Вариант B. Если AAAA-запись управляется хостингом и не удаляется** —
получить сертификат через другой способ проверки (DNS-01, без обращения к
серверу): см. 5.6.2.

**Вариант C. Если IPv6 у сервера есть**, но не открыт порт 80:

```bash
ip -6 addr show scope global        # есть ли IPv6 на сервере
ufw allow 80/tcp                    # ufw по умолчанию открывает и v6, если включён IPV6=yes
```

И проверьте, что nginx слушает IPv6 (это есть в шаблонах: `listen [::]:80`).

**Важно про частичный успех:** certbot пишет `some domains` — значит часть
доменов **прошла проверку**. Обычно `crm` и `www` проходят (у них нет
AAAA-записи), а падает только корневой домен. Поэтому после исправления
повторный запуск почти наверняка пройдёт целиком.

#### 5.6.2 Если AAAA убрать нельзя — проверка через DNS

Этот способ не обращается к серверу вообще: Let's Encrypt читает TXT-запись,
которую вы создаёте в DNS. Нужен доступ к DNS-зоне у регистратора.

```bash
apt install -y python3-certbot-dns-cloudflare   # или плагин вашего DNS-провайдера

certbot certonly \
  --authenticator manual \
  --preferred-challenges dns \
  -d xn--48-6kcaa8dp1bd.xn--p1ai \
  -d www.xn--48-6kcaa8dp1bd.xn--p1ai \
  -d crm.xn--48-6kcaa8dp1bd.xn--p1ai
```

Certbot попросит создать TXT-записи `_acme-challenge.<домен>` — создаёте их
в панели регистратора, ждёте `dig TXT`, нажимаете Enter. Минус способа:
**продление автоматическим не будет**, придётся повторять руками или
настраивать API-токен провайдера (плагины `certbot-dns-*`).

Поэтому: если IPv6 не используется — проще убрать AAAA и жить спокойно.

**После любой ручной правки nginx** (в том числе когда certbot дописал
конфиг) — проверьте, что он не сломан:

```bash
nginx -t && systemctl reload nginx
```

### 5.7 Продление

Certbot ставит таймер systemd, он продлевает за 30 дней до истечения
(сертификат живёт 90 дней). Ничего настраивать не нужно, но проверить:

```bash
systemctl list-timers | grep certbot
systemctl status certbot.timer --no-pager | head -3
```

Хук перезагрузки nginx обычно ставится сам (`/etc/letsencrypt/renewal-hooks/deploy/`).
Если нет — создайте:

```bash
cat > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh <<'EOF'
#!/bin/sh
systemctl reload nginx
EOF
chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
```

Без хука сертификат обновится на диске, но nginx продолжит отдавать старый —
и через 90 дней браузер начнёт ругаться на истёкший.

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

## Две типовые ошибки после переезда

### «Запрос из постороннего источника заблокирован … crm.atlanta.ru»

```
Политика одного источника запрещает чтение удалённого ресурса
на https://crm.atlanta.ru/api/public/leads. (Причина: не удалось выполнить
запрос CORS). Код состояния: (null).
```

Две вещи в одном сообщении, и обе надо понять.

**1. Адрес `crm.atlanta.ru` — это старый домен из репозитория.** Сайт
собирается с адресом приёмника заявок из `site/content.json`:

```json
"form_endpoint": "https://crm.atlanta.ru/api/public/leads"
```

Пока это не поправлено, форма стучится в чужой (или уже несуществующий)
домен. Домен `crm.atlanta.ru` вам не принадлежит, поэтому запрос уходит в
интернет и умирает там — отсюда `Код состояния: (null)`: ответа не было
вообще, это не отказ сервера, а сетевая ошибка/отсутствие DNS.

**2. CORS тут вторичен.** Браузер пишет «CORS», потому что при сетевой
ошибке он не показывает детали и валит всё на политику источников. Настоящая
последовательность: сначала почините `form_endpoint`, потом (если ошибка
останется) — `CORS_ORIGINS`.

**Исправление:**

```bash
cd /opt/atlanta-crm
nano site/content.json
#   "form_endpoint": "https://crm.xn--48-6kcaa8dp1bd.xn--p1ai/api/public/leads",

python3 site/build.py --domain https://xn--48-6kcaa8dp1bd.xn--p1ai \
  --publish /var/www/atlanta --prune

# проверить, что в собранном HTML новый адрес
grep -o 'data-endpoint="[^"]*"' /var/www/atlanta/index.html | head -2
```

Только после этого, если форма всё ещё падает **с реальным** ответом сервера
(код 200/4xx, а не `null`), — добавляйте домен сайта в `CORS_ORIGINS`
(шаг 6), в punycode.

**Как отличить одну проблему от другой:**

| Что видно | Что это |
|---|---|
| `Код состояния: (null)` | запрос не дошёл до сервера — неверный `form_endpoint` |
| `blocked by CORS policy`, код 200/403 | дошёл, но origin не разрешён — `CORS_ORIGINS` |
| `502 Bad Gateway` | nginx есть, приложение лежит |

### Telegram: «Токен не принят Telegram: fetch failed»

```
❌ Токен не принят Telegram: fetch failed
```

`fetch failed` — это **не** ответ Telegram. Это сетевая ошибка Node.js: запрос
до `api.telegram.org` не дошёл. Если бы токен был неверным, скрипт написал бы
`401 Unauthorized` или «неверный TELEGRAM_BOT_TOKEN» — это отдельная ветка
в `explainError()` (`services/telegram.js:137`).

**Проверьте по порядку:**

```bash
# 1. Есть ли вообще сеть и DNS
curl -sS -m 10 -o /dev/null -w '%{http_code}\n' https://api.telegram.org/
curl -sS -m 10 -o /dev/null -w '%{http_code}\n' https://ya.ru/

# 2. Резолвится ли домен Telegram
dig +short api.telegram.org

# 3. Тот же тест через IPv4
curl -4 -sS -m 10 -o /dev/null -w '%{http_code}\n' https://api.telegram.org/
```

| Результат | Диагноз |
|---|---|
| `ya.ru` → 200, `api.telegram.org` → 000 | Telegram недоступен с этого сервера |
| `SSL_ERROR_SYSCALL` / `Connection reset` | TLS-соединение рвётся (блокировка или DPI) |
| оба 000 | нет выхода в интернет / DNS |
| `dig` пусто | проблема DNS |

**Самое частое:** у нового сервера (особенно у иностранного хостера или,
наоборот, у российского) нет маршрута до `api.telegram.org`. На старом
сервере работало, на новом нет — это не токен и не код.

### Сервер в РФ: Telegram недоступен

Диагноз подтверждён: `api.telegram.org` с сервера не открывается. Токен и
`.`env` тут ни при чём — **не перевыпускайте токен**, это ничего не даст.
Заявки при этом не теряются, но уведомления не приходят. Варианты ниже, от
самого быстрого к самому правильному.

#### Вариант 1. Почта вместо Telegram (работает сразу, без прокси)

Уведомления о заявках идут **двумя независимыми каналами**: Telegram и почта
(`services/lead-notify.js:104-118`). Если Telegram недоступен, почта
продолжает работать — они не связаны.

Добавьте в `/opt/atlanta-crm/server/.env`:

```ini
SMTP_HOST=smtp.yandex.ru
SMTP_PORT=465
SMTP_USER=sales@ваш-домен.рф
SMTP_PASSWORD=пароль_приложения
MAIL_FROM="Атланта <sales@ваш-домен.рф>"
LEAD_EMAIL_TO=manager@ваш-домен.рф
```

```bash
systemctl restart atlanta-crm
journalctl -u atlanta-crm -n 20 | grep -i 'почта\|mail'
```

В логе должно появиться `Почта: включена` вместо `Почта: выключена (нет SMTP_HOST)`.

Про пароль: у Яндекса и Mail.ru это **пароль приложения**, а не пароль от
почты — включается в настройках аккаунта («Пароли приложений»). Обычный
пароль SMTP не примет.

Проверка без ожидания новой заявки: отправьте форму с сайта — письмо должно
прийти на `LEAD_EMAIL_TO`. Заявка при этом сохранится в CRM в любом случае.

#### Вариант 2. Прокси для Telegram

Приложение поддерживает переменную `TELEGRAM_API_BASE`
(`services/telegram.js:20`) — адрес, по которому оно стучится вместо
`https://api.telegram.org`. Достаточно поднять на сервере обратный прокси,
который имеет доступ к Telegram, и указать его:

```ini
TELEGRAM_API_BASE=http://127.0.0.1:8081
```

Как это сделать — два пути:

**2.1. Прокси на зарубежном сервере (если есть второй VPS за границей).**
На нём — nginx, который проксирует только Telegram API:

```nginx
server {
    listen 443 ssl;
    server_name tg.ваш-домен.рф;

    ssl_certificate     /etc/letsencrypt/live/tg.ваш-домен.рф/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/tg.ваш-домен.рф/privkey.pem;

    location / {
        proxy_pass https://api.telegram.org;
        proxy_set_header Host api.telegram.org;
        proxy_ssl_server_name on;
    }
}
```

На основном сервере:

```ini
TELEGRAM_API_BASE=https://tg.ваш-домен.рф
```

**2.2. SOCKS/HTTP-прокси на самом сервере.** Поднимаете, например,
`3proxy`/`dante` или WireGuard-туннель до зарубежного хоста. Node.js `fetch`
не умеет SOCKS из коробки, поэтому проще HTTP-прокси + локальный nginx,
слушающий `127.0.0.1:8081` и проксирующий через него. Итог тот же:
`TELEGRAM_API_BASE=http://127.0.0.1:8081`.

**Важно про TLS:** если прокси отдаёт HTTPS с сертификатом на свой домен —
укажите его в `TELEGRAM_API_BASE` со схемой `https://`. Если HTTP на
`127.0.0.1` — `http://`, трафик не покидает сервер.

Проверка:

```bash
# прокси отвечает?
curl -sS -m 10 https://tg.ваш-домен.рф/bot<ТОКЕН>/getMe | head -c 200

# приложение видит бота?
cd /opt/atlanta-crm/server
sudo -u www-data npm run telegram:check -- --send
```

Ждём имя бота, список чатов и «Сообщение отправлено».

⚠️ После смены `TELEGRAM_API_BASE` **перезапустите сервис** — переменная
читается при старте.

#### Вариант 3. Оставить как есть

Заявки **не теряются**: они сохраняются в CRM, в карточке будет
«✗ Не отправлено» с причиной, кнопка «📨 Уведомить» (`POST /api/leads/:id/notify`)
отправит повторно, когда связь появится (`DEPLOY.md:465`).

Плюс работает Вариант 1 (почта) — и тогда уведомления приходят, просто не в
Telegram.

#### Чего делать НЕ надо

- **Перевыпускать токен у BotFather.** Он в порядке: 46 символов, формат
  `цифры:буквы`. `fetch failed` — сетевая ошибка, а не отказ API. Если бы
  токен был неверным, скрипт написал бы `неверный TELEGRAM_BOT_TOKEN`.
- **Менять `TELEGRAM_CHAT_IDS`.** `-5455906091` — валидный id группы.
- **Ждать, что «само заработает».** Маршрут до `api.telegram.org` из РФ
  закрыт стабильно; без прокси или почты уведомлений не будет.

#### Как проверить, что дело именно в сети, а не в токене

С ноутбука (не с сервера), где Telegram открывается:

```bash
curl "https://api.telegram.org/bot<ТОКЕН>/getMe"
# {"ok":true,"result":{"id":...,"first_name":"...","username":"..."}}
```

`ok: true` — токен живой, проблема ровно в сети сервера. Так оно и есть.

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
9. certbot certonly --nginx --dry-run -d <3 punycode-имени>
10. certbot --nginx -d <3 punycode-имени>   (с редиректом HTTP→HTTPS)
11. .env: COOKIE_SECURE=true, CRM_PUBLIC_URL, CORS_ORIGINS (всё punycode)
12. restart atlanta-crm
13. Проверить: вход, F5, сайт, форма → CRM → Telegram, загрузка файла
14. certbot renew --dry-run + хук reload nginx
15. Через день-два: закрыть 8080, редирект
```

---

## Частые ошибки

**Пропустить A-запись для `crm`.** Самая частая. `crm.атланта48.рф` не
откроется, certbot не выдаст сертификат. Проверьте `dig +short crm.…` первым делом.

**Кириллица в `CORS_ORIGINS`.** Браузер шлёт `Origin` в punycode, сравнение
строковое — кириллический вариант не совпадёт. Форма будет падать с CORS.

**Кириллица в `-d` у certbot.** Let's Encrypt принимает только ASCII. Ошибка
`Invalid identifier`.

**Забыть `form_endpoint`.** В репозитории он исправлен, но если правку
сделать **только на сервере** — при следующем `update.sh` сайт пересоберётся
из git, и форма снова начнёт стучаться в `crm.atlanta.ru`. Править надо
`site/content.json` в репозитории, а не собранный HTML.

**`COOKIE_SECURE=true` до HTTPS.** Вход «не работает», ответы 200, сессии нет.

**`--domain` в build.py с кириллицей.** Уйдёт в `sitemap.xml` и `canonical`.
Работает, но поисковики предпочитают ASCII — используйте punycode.

**Забыть пересобрать сайт после правки `content.json`.** Сборка полностью
перезаписывает `site/dist`; без пересборки на сайте останется старый endpoint.

**Открыть сайт по `http://` после certbot и удивиться редиректу.** Это норма:
certbot по умолчанию ставит редирект HTTP → HTTPS на все домены сертификата.

**Запустить `setup-nginx.sh` после certbot.** Скрипт перегенерирует конфиг из
шаблона, где нет `listen 443 ssl` и `ssl_certificate`. HTTPS отвалится, файлы
сертификата останутся на диске. Лечение: `certbot --nginx -d … -d … -d …`
заново (он найдёт существующий сертификат и вернёт строки в конфиг).

**Не проверить `certbot renew --dry-run`.** Продление может падать из-за
одного домена из трёх (например, `www` перестал указывать на сервер). Вы
узнаете об этом за день до истечения, когда браузеры начнут ругаться.
Прогоняйте dry-run сразу после настройки и раз в пару месяцев.

**Забыть хук reload nginx.** Сертификат обновится на диске, но nginx будет
отдавать старый до ручного `systemctl reload`. Проверьте
`/etc/letsencrypt/renewal-hooks/deploy/`.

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
