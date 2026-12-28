# Перенос CRM «Атланта» на новый сервер — инструкция к выполнению

Работа остановлена, система готова к переезду. Выполняйте блоки по порядку.
После каждого блока — проверка. Не переходите дальше, пока проверка не прошла.

**Ситуация:** Ubuntu, CRM без домена (`http://<IP>:8080`), `/dev/sda3` 8.8 ГБ,
свободно 903 МБ, дамп базы ~113 МБ, `uploads` ~129 МБ.

**Условные обозначения:** `СТАРЫЙ` — текущий боевой сервер, `НОВЫЙ` — новый,
`НОВЫЙ_IP` — IP нового.

---

# БЛОК 0. Собрать данные со старого сервера

## 0.1 Зафиксировать состояние

```bash
# на СТАРОМ
cd /opt/atlanta-crm
git log --oneline -1
git branch --show-current
node -v
psql --version
timedatectl | grep -E 'Time zone|Local time'
```

Запишите:

| Что | Значение |
|---|---|
| Коммит | ______________ |
| Ветка | ______________ |
| Версия PostgreSQL | ______________ |
| Часовой пояс | ______________ |

**Зачем:** PostgreSQL на новом должен быть **не старше** (дамп из новой базы
в старую не заливается). Часовой пояс — **тот же**, иначе даты заказов съедут:
`order_date` берётся из `CURRENT_DATE`, а он зависит от пояса базы.

## 0.2 Сохранить `.env`

```bash
# на СТАРОМ
sudo cat /opt/atlanta-crm/server/.env
```

Скопируйте к себе. Там пароль базы, `JWT_SECRET`, `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_CHAT_IDS`, возможно `SMTP_*`.

**`JWT_SECRET` менять нельзя** — иначе все пользователи вылетят из системы.

## 0.3 Каталог компонентов включён?

```bash
# на СТАРОМ
ls /opt/atlanta-crm/server/.catalog-enabled 2>/dev/null \
  && echo "КАТАЛОГ ВКЛЮЧЁН" || echo "каталог не включён"
```

## 0.4 Эталонные счётчики

```bash
# на СТАРОМ
cd /opt/atlanta-crm/server
sudo -u www-data node -e "
const db = require('./src/db');
(async () => {
  for (const t of ['clients','orders','order_items','components',
                   'component_modifications','component_images','drawings',
                   'leads','users','client_documents','document_files'])
    console.log(t.padEnd(26), (await db.query('SELECT count(*)::int c FROM ' + t)).rows[0].c);
  await db.close();
})();"
```

**Перепишите вывод.** Это эталон для сверки после восстановления.

## 0.5 Размер `uploads`

```bash
du -sh /opt/atlanta-crm/server/uploads
find /opt/atlanta-crm/server/uploads -type f | wc -l
```

## ✅ Блок 0

- [ ] Коммит, ветка, версия PostgreSQL, часовой пояс выписаны
- [ ] `.env` сохранён
- [ ] Знаете, включён ли каталог
- [ ] Эталонные счётчики 11 таблиц
- [ ] Размер и число файлов `uploads`

---

# БЛОК 1. Остановить запись

```bash
# на СТАРОМ
sudo systemctl stop atlanta-crm
sudo systemctl is-active atlanta-crm     # inactive
```

**Базу не гасите** — из неё будем делать дамп.

## ✅ Блок 1

```bash
sudo systemctl is-active atlanta-crm    # inactive
sudo systemctl is-active postgresql     # active
pg_lsclusters                           # online
```

---

# БЛОК 2. Подготовить новый сервер

Всё здесь — **на НОВОМ**, от `root`.

## 2.1 Проверить сервер

```bash
df -h / ; free -m ; cat /etc/os-release
```

Нужно: **≥20 ГБ диска**, 2 ГБ RAM, Ubuntu 22.04/24.04.

## 2.2 Обновление и swap

```bash
apt-get update && apt-get upgrade -y

fallocate -l 2G /swapfile && chmod 600 /swapfile
mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
free -m | grep Swap
```

Swap нужен: `npm ci` и PostgreSQL на 2 ГБ RAM легко ловят OOM.

## 2.3 Node.js 20

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
node -v      # v20.x
```

## 2.4 PostgreSQL — той же версии, что на старом

Подставьте версию из шага 0.1. Пример для 17:

```bash
sh -c 'echo "deb http://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
  > /etc/apt/sources.list.d/pgdg.list'
curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
  | gpg --dearmor -o /etc/apt/trusted.gpg.d/postgresql.gpg
apt-get update
apt-get install -y postgresql-17 postgresql-client-17
pg_lsclusters        # online
```

Если кластер `down`: `systemctl start postgresql@17-main`

## 2.5 Часовой пояс

```bash
timedatectl set-timezone Europe/Moscow    # ← пояс из шага 0.1
timedatectl | grep 'Time zone'
```

## 2.6 Пустая база

```bash
sudo -u postgres psql <<'EOF'
CREATE USER atlanta_user WITH PASSWORD 'НОВЫЙ_ПАРОЛЬ_БАЗЫ';
CREATE DATABASE atlanta_crm OWNER atlanta_user;
GRANT ALL PRIVILEGES ON DATABASE atlanta_crm TO atlanta_user;
EOF
```

Пароль запишите — он пойдёт в `.env`.

## 2.7 nginx и git

```bash
apt-get install -y nginx git
systemctl enable nginx
```

## 2.8 Код

```bash
git clone https://github.com/alexeychekalin/Atlanta-CRM.git /opt/atlanta-crm
cd /opt/atlanta-crm
git checkout arena/65030bab-atlanta-crm    # ← ветка из шага 0.1
git log --oneline -1                       # сверьте с эталоном
```

Если на старом `git status --short` показывает незакоммиченные правки —
перенесите их вручную (см. блок 8).

## 2.9 Зависимости

```bash
cd /opt/atlanta-crm/server
npm ci --omit=dev
cd /opt/atlanta-crm
```

`node_modules` не копируем: нативные модули привязаны к платформе.

## 2.10 `.env`

```bash
tee /opt/atlanta-crm/server/.env > /dev/null <<'EOF'
DATABASE_URL=postgresql://atlanta_user:НОВЫЙ_ПАРОЛЬ_БАЗЫ@localhost:5432/atlanta_crm
JWT_SECRET=СЮДА_JWT_SECRET_СО_СТАРОГО
PORT=3000
NODE_ENV=production
TRUST_PROXY=true
COOKIE_SECURE=false
TELEGRAM_BOT_TOKEN=СЮДА_СО_СТАРОГО
TELEGRAM_CHAT_IDS=СЮДА_СО_СТАРОГО
EOF

chmod 600 /opt/atlanta-crm/server/.env
```

Если были `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_PORT`,
`LEAD_EMAIL_TO`, `MAIL_FROM` — добавьте отдельными строками, иначе письма
о заявках перестанут уходить.

## 2.11 Права

```bash
chown -R www-data:www-data /opt/atlanta-crm
```

## ❌ Не запускайте `deploy.sh`

Он создаст схему и засеет справочники — поверх них `pg_restore` даст дубли
(такая проблема уже была, см. `docs/ANALYSIS.md`). Всё, что делает `deploy.sh`,
в этой инструкции разложено на блоки 3–8.

## ✅ Блок 2

```bash
node -v                                       # v20.x
pg_lsclusters                                 # online
timedatectl | grep 'Time zone'                # как на старом
cd /opt/atlanta-crm && git log --oneline -1   # как на старом
ls -la server/.env                            # -rw-------
ls server/node_modules | wc -l                # > 0
df -h /                                       # свободно > 10 ГБ
```

---

# БЛОК 3. Доступ со старого на новый

## 3.1 Ключ на старом

```bash
# на СТАРОМ
[ -f /root/.ssh/id_ed25519 ] || ssh-keygen -t ed25519 -N '' -f /root/.ssh/id_ed25519
cat /root/.ssh/id_ed25519.pub
```

## 3.2 Положить на новый

```bash
# на НОВОМ
mkdir -p /root/.ssh && chmod 700 /root/.ssh
echo 'СЮДА_ПУБЛИЧНЫЙ_КЛЮЧ' >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

## 3.3 Проверить

```bash
# на СТАРОМ
ssh -o BatchMode=yes root@НОВЫЙ_IP 'echo СВЯЗЬ_ЕСТЬ'
```

Если не работает: откройте 22 на новом (`ufw allow 22/tcp`), проверьте IP,
запустите с `-v`.

---

# БЛОК 4. Перенести базу

## 4.1 Пароль базы

```bash
# на СТАРОМ
sudo grep '^DATABASE_URL' /opt/atlanta-crm/server/.env
```

## 4.2 Дамп потоком

```bash
# на СТАРОМ
PGPASSWORD='СТАРЫЙ_ПАРОЛЬ_БАЗЫ' pg_dump -h localhost -U atlanta_user \
  -Fc atlanta_crm \
  | ssh root@НОВЫЙ_IP 'cat > /root/atlanta_crm.dump'
```

1–3 минуты, прогресса не видно — это нормально. На старом диске не оседает
ни байта.

## 4.3 Проверить дамп

```bash
# на НОВОМ
ls -lh /root/atlanta_crm.dump
pg_restore --list /root/atlanta_crm.dump | grep -c 'TABLE DATA'
pg_restore --list /root/atlanta_crm.dump | grep 'TABLE DATA' | head -20
```

Норма: 80–130 МБ, 35+ таблиц, в списке есть `clients`, `orders`,
`components`, `leads`, `drawings`.

`could not read` — файл оборвался, повторите 4.2.

## ✅ Блок 4

- [ ] Дамп 80–130 МБ
- [ ] `pg_restore --list` читается
- [ ] 35+ таблиц с данными

---

# БЛОК 5. Перенести файлы

## 5.1 Упаковать и отправить

```bash
# на СТАРОМ
cd /opt/atlanta-crm
tar czf - server/uploads | ssh root@НОВЫЙ_IP 'cat > /root/uploads.tar.gz'
```

⚠️ Именно так: **без ведущего слэша**, из `/opt/atlanta-crm`. Внутри архива
пути будут `server/uploads/...`.

## 5.2 Проверить и распаковать

```bash
# на НОВОМ
ls -lh /root/uploads.tar.gz
tar tzf /root/uploads.tar.gz > /dev/null && echo "АРХИВ ЦЕЛ"
tar tzf /root/uploads.tar.gz | grep -v '/$' | wc -l    # сверьте с шагом 0.5

tar xzf /root/uploads.tar.gz -C /opt/atlanta-crm
chown -R www-data:www-data /opt/atlanta-crm/server/uploads
```

## 5.3 Структура

```bash
cd /opt/atlanta-crm/server/uploads
ls -la ; du -sh .
```

Папки: `images`, `drawings`, `documents`, `avatars`, `files`, `library`,
`leads`. Отсутствие какой-то — норма, если на старом она была пустой.

## ✅ Блок 5

- [ ] Архив читается
- [ ] Число файлов совпало с эталоном
- [ ] Размер совпал
- [ ] Владелец `www-data`

---

# БЛОК 6. Восстановить базу

## 6.1 Убедиться, что база пустая

```bash
# на НОВОМ
PGPASSWORD='НОВЫЙ_ПАРОЛЬ_БАЗЫ' psql -h localhost -U atlanta_user -d atlanta_crm \
  -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"
```

Ожидаем `0`. Если не `0` — пересоздайте базу:

```bash
sudo -u postgres psql -c "DROP DATABASE IF EXISTS atlanta_crm;"
sudo -u postgres psql -c "CREATE DATABASE atlanta_crm OWNER atlanta_user;"
```

## 6.2 Залить дамп

```bash
# на НОВОМ
PGPASSWORD='НОВЫЙ_ПАРОЛЬ_БАЗЫ' pg_restore -h localhost -U atlanta_user \
  -d atlanta_crm \
  --clean --if-exists --no-owner --no-privileges \
  --single-transaction /root/atlanta_crm.dump
```

**Почему все пять флагов:**

| Флаг | Зачем |
|---|---|
| `--clean --if-exists` | заменяет таблицы, а не дополняет их |
| `--single-transaction` | «всё или ничего»: при обрыве база останется пустой |
| `--no-owner` | не восстанавливать владельцев объектов |
| `--no-privileges` | не восстанавливать `GRANT`/`ALTER DEFAULT PRIVILEGES` |

**Про `--no-owner --no-privileges`.** В дампе есть строки вида
`ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public ...` — их оставил
`deploy.sh` при первой установке. Восстанавливая под `atlanta_user`, эти строки
дают ошибку:

```
pg_restore: error: could not execute query: ERROR: permission denied to change default privileges
```

`atlanta_user` не может менять права роли `postgres`. Эти два флага убирают
подобные строки, а всё нужное создаётся от `atlanta_user` и ему же принадлежит.
Права выдаются отдельно в 6.3 — они и есть настоящие.

Займёт 1–3 минуты. Ошибок про `TABLE DATA` быть не должно.

`ERROR: role "postgres" does not exist` — норма, если в дампе упоминается
эта роль; главное, чтобы не падало на данных.

`--clean --if-exists` на пустой базе выдаёт `NOTICE: ... does not exist,
skipping` — это не ошибка.

## 6.3 Выдать права

```bash
# на НОВОМ
sudo -u postgres psql -d atlanta_crm <<'EOF'
GRANT ALL ON ALL TABLES IN SCHEMA public TO atlanta_user;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO atlanta_user;
GRANT USAGE ON SCHEMA public TO atlanta_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO atlanta_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO atlanta_user;
EOF
```

## 6.4 Сверить счётчики

```bash
# на НОВОМ
cd /opt/atlanta-crm/server
sudo -u www-data node -e "
const db = require('./src/db');
(async () => {
  for (const t of ['clients','orders','order_items','components',
                   'component_modifications','component_images','drawings',
                   'leads','users','client_documents','document_files'])
    console.log(t.padEnd(26), (await db.query('SELECT count(*)::int c FROM ' + t)).rows[0].c);
  await db.close();
})();"
```

**Все 11 цифр должны совпасть с шагом 0.4.** Не совпали — остановитесь.

## 6.5 Миграции (страховка)

```bash
# на НОВОМ
cd /opt/atlanta-crm/server
sudo -u www-data node src/db/migrate.js
sudo -u www-data node src/db/migrate_roles.js
```

Идемпотентны: повторный запуск ничего не дублирует.

## 6.6 Маркер каталога

Если в шаге 0.3 было «КАТАЛОГ ВКЛЮЧЁН»:

```bash
touch /opt/atlanta-crm/server/.catalog-enabled
chown www-data:www-data /opt/atlanta-crm/server/.catalog-enabled
```

## ✅ Блок 6

- [ ] `pg_restore` прошёл без ошибок про `TABLE DATA`
- [ ] 11 счётчиков совпали с эталоном
- [ ] Миграции отработали
- [ ] Маркер каталога на месте (если был)

---

# БЛОК 7. Запустить приложение

## 7.1 systemd

```bash
# на НОВОМ
tee /etc/systemd/system/atlanta-crm.service > /dev/null <<'EOF'
[Unit]
Description=CRM Atlanta
After=network.target postgresql.service

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/atlanta-crm
ExecStart=/usr/bin/node server/src/index.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable atlanta-crm
systemctl start atlanta-crm
sleep 3
systemctl status atlanta-crm --no-pager | head -6
```

Ждём `active (running)`.

## 7.2 Проверить приложение

```bash
curl -s http://127.0.0.1:3000/api/health      # {"ok":true}
```

- `503` — приложение живо, базы не видит: пароль в `DATABASE_URL`,
  `pg_lsclusters` → `online`
- `000` — не стартовало: `journalctl -u atlanta-crm -n 50 --no-pager`

## 7.3 Лог старта

```bash
journalctl -u atlanta-crm -n 20 --no-pager
```

Ожидаем:

```
🚀 CRM «Атланта» запущена на http://localhost:3000
   Режим: production
   Telegram: уведомления включены, получателей N
```

«Telegram: выключены» — не попали `TELEGRAM_*` в `.env`, вернитесь в 2.10.

## ✅ Блок 7

- [ ] `active (running)`
- [ ] `/api/health` → `{"ok":true}`
- [ ] В логе Telegram включён

---

# БЛОК 8. nginx

CRM в режиме **без домена, порт 8080**.

## 8.1 Применить конфиг

```bash
# на НОВОМ
cd /opt/atlanta-crm
NO_SITE=1 ./scripts/setup-nginx.sh
```

Скрипт сгенерирует `/etc/nginx/sites-available/atlanta-crm`
(`:8080` → `127.0.0.1:3000`), удалит `default`, проверит `nginx -t` и только
после успеха перезагрузит nginx.

Если есть сайт-витрина (`/var/www/atlanta`) — сначала перенесите его, потом
запускайте без `NO_SITE=1`:

```bash
python3 site/build.py --domain https://ваш-домен.ru --publish /var/www/atlanta
```

## 8.2 Проверить

```bash
nginx -t
systemctl status nginx --no-pager | head -3
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/health   # 200
```

nginx не стартует — `journalctl -u nginx -n 30`. Частая причина: пропал
`/var/log/nginx`:

```bash
mkdir -p /var/log/nginx && chown www-data:adm /var/log/nginx
nginx -t && systemctl restart nginx
```

## 8.3 Порт

```bash
ufw allow 22/tcp
ufw allow 8080/tcp
ufw --force enable
ufw status
```

Если firewall у хостера — откройте 8080 в панели.

## ✅ Блок 8

- [ ] `nginx -t` успешно
- [ ] `:8080/api/health` → 200
- [ ] Порт открыт снаружи

---

# БЛОК 9. Полная проверка до переключения

⚠️ Люди по-прежнему ходят на старый IP. Пока всё не сойдётся — не переключаем.

## 9.1 Доступ снаружи

Откройте с **своего компьютера**: `http://НОВЫЙ_IP:8080`

## 9.2 Пройти по экранам

- [ ] Вход работает (значит `JWT_SECRET` верный)
- [ ] Дашборд: суммы совпадают со старым
- [ ] Заказы: список и те же заказы
- [ ] Открыть заказ: позиции, суммы, номер «1809 от 20.11.2026»
- [ ] УПД открывается по ссылке
- [ ] Клиенты: карточка, документы, фото
- [ ] Компоненты: каталог, фото, чертежи
- [ ] Заявки (лиды) на месте
- [ ] Загрузка файла проходит (проверяет `client_max_body_size`)
- [ ] Telegram приходит

```bash
# на НОВОМ
cd /opt/atlanta-crm/server
sudo -u www-data npm run telegram:check
```

## 9.3 Файлы

```bash
cd /opt/atlanta-crm/server
sudo -u www-data npm run files:orphans      # ничего не удаляет
```

Десятки сирот — норма (мусор от неудачных загрузок). **Тысячи** — `uploads`
не доехал, вернитесь в блок 5.

## 9.4 Даты

Откройте заказ, проверьте дату. Съехала на день — разный часовой пояс:

```bash
timedatectl | grep 'Time zone'
sudo -u postgres psql -tAc "SHOW timezone"
```

## ✅ Блок 9

Все пункты отмечены. Есть сомнения — **не переключайте**.

---

# БЛОК 10. Переключение

## 10.1 Работали по IP (ваш случай)

```bash
# на СТАРОМ — заглушка вместо CRM
systemctl start nginx
cat > /etc/nginx/sites-enabled/crm-moved <<'EOF'
server {
    listen 8080;
    return 302 http://НОВЫЙ_IP:8080;
}
EOF
nginx -t && systemctl reload nginx
```

Старый адрес перенаправляет на новый — люди увидят переход, а не ошибку.

## 10.2 Если был домен

Смените A-запись на `НОВЫЙ_IP`, проверьте `dig +short crm.ваш-домен.ru`.

## ✅ Блок 10

- [ ] Старый редиректит на новый (или DNS переключён)
- [ ] Новый работает снаружи
- [ ] Люди знают новый адрес

---

# БЛОК 11. Бэкапы на новом

На старом сервере бэкапы в cron не стояли, дампы запускались руками и дали
790 МБ. Здесь настраиваем сразу.

## 11.1 Первый бэкап

```bash
mkdir -p /var/backups/atlanta
cd /opt/atlanta-crm
./scripts/backup-db.sh --dir /var/backups/atlanta --keep 3
```

Скрипт проверит место, сделает `pg_dump -Fc`, **проверит читаемость дампа**
(`pg_restore --list`) и наличие таблиц `components`, `clients`, `drawings`,
`leads`, упакует `uploads`, положит `.sha256`.

## 11.2 cron

```bash
echo '0 3 * * * cd /opt/atlanta-crm && ./scripts/backup-db.sh --dir /var/backups/atlanta --keep 7 >> /var/log/atlanta-backup.log 2>&1' | crontab -
crontab -l
df -h /var
```

Одна копия ~250 МБ (база + `uploads`), 7 копий ~1.75 ГБ. Мало места —
`--keep 3` или `--dir /mnt/backups`.

## ✅ Блок 11

- [ ] Бэкап создан и проверен
- [ ] cron виден в `crontab -l`
- [ ] Места под копии хватает

---

# БЛОК 12. Откат

Безопасен, **пока никто не работал на новом сервере**.

```bash
# на СТАРОМ
rm -f /etc/nginx/sites-enabled/crm-moved
nginx -t && systemctl reload nginx
systemctl start atlanta-crm
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/health
```

Домен — вернуть A-запись на старый IP.

Если на новом уже успели поработать — сначала снимите с него дамп и залейте на
старый (блоки 4 и 6 в обратную сторону), иначе правки потеряются.

---

# БЛОК 13. Завершение (через 3–7 дней)

```bash
# на НОВОМ
journalctl -u atlanta-crm --since '7 days ago' | grep -ic 'error'
df -h /
tail -30 /var/log/atlanta-backup.log
```

Чисто — гасите старый:

```bash
# на СТАРОМ
cd /opt/atlanta-crm
./scripts/backup-db.sh --dir /root/final-backup --keep 1
cp server/.env /root/final-backup/env.txt
# заберите к себе: scp root@СТАРЫЙ_IP:/root/final-backup/* ./
systemctl stop postgresql nginx
```

Только после того, как файлы у вас, — удаляйте VPS.

---

# ЕСЛИ ЧТО-ТО ПОШЛО НЕ ТАК

| Симптом | Причина | Что делать |
|---|---|---|
| `permission denied to change default privileges` | в дампе `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` | добавить `--no-owner --no-privileges`, блок 6.2 |
| `must be member of role "postgres"` | то же | то же |
| `pg_restore: could not read` | дамп оборвался | повторить блок 4 |
| `ERROR: role "postgres" does not exist` | роль из дампа | норма, если нет ошибок про `TABLE DATA` |
| `NOTICE: ... does not exist, skipping` | `--clean --if-exists` на пустой базе | не ошибка |
| `/api/health` → 503 | приложение не видит БД | пароль в `.env`, `pg_lsclusters` → online |
| `/api/health` → 000 | приложение не стартовало | `journalctl -u atlanta-crm -n 50` |
| `relation does not exist` | база не залилась | вернуться в блок 6 |
| nginx не стартует | пропал `/var/log/nginx` | `mkdir -p /var/log/nginx && chown www-data:adm` |
| Фото не открываются | `uploads` не доехал | блок 5, сверить число файлов |
| Даты съехали на день | другой часовой пояс | `timedatectl set-timezone ...` |
| Все вылетели из системы | другой `JWT_SECRET` | вернуть старый из 0.2 |
| Telegram молчит | нет `TELEGRAM_*` в `.env` | 2.10, `npm run telegram:check` |
| Счётчики не совпали | не та база / частичный restore | не идти дальше, разобраться |
| Мало места при restore | сервер < 20 ГБ | расширить диск у хостера |

---

# ЧТО НЕ ПЕРЕНОСИМ

| Что | Почему |
|---|---|
| `node_modules` (154 МБ) | пересобирается `npm ci`, нативные модули под платформу |
| `site/dist` (39 МБ) | пересобирается `python3 site/build.py` |
| `backups/` (790 МБ) | старые дампы, нужен максимум последний |
| `server/.photo-backup/` | оригиналы для `--restore`, нужны только для отката нормализации |
| `server/.orphan-reports/` | генерируются заново |
| `.git` | приходит с `git clone` |

# ЧТО ПЕРЕНОСИМ ОБЯЗАТЕЛЬНО

| Что | Как |
|---|---|
| База `atlanta_crm` | `pg_dump -Fc` потоком → `pg_restore` |
| `server/uploads` | `tar czf -` потоком |
| `server/.env` | вручную, значения из 0.2 |
| `server/.catalog-enabled` | `touch`, если был |
| Локальные правки кода | `git status` на старом |
