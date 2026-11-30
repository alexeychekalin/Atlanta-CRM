#!/bin/bash
# =============================================
# CRM «Атланта» — Обновление на сервере
# Запускать с sudo из директории проекта
# =============================================

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[✗]${NC} $1"; exit 1; }

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
DB_NAME="atlanta_crm"

# Скрипт останавливает CRM в шаге 1 и запускает в шаге 4. Любая ошибка между
# ними оставляла сервис выключенным: сайт держался на кэше, а в CRM было
# «502 Bad Gateway». Поэтому при аварийном выходе поднимаем сервис обратно —
# лучше старая рабочая версия, чем выключенная CRM.
SERVICE_STOPPED=0
SERVICE_STARTED=0
restore_service_on_failure() {
  local code=$?
  if [ "$code" -ne 0 ] && [ "$SERVICE_STOPPED" = "1" ] && [ "$SERVICE_STARTED" != "1" ]; then
    echo ""
    warn "Обновление прервано — поднимаю CRM обратно на прежней версии"
    if systemctl start atlanta-crm 2>/dev/null; then
      warn "Сервис снова запущен (код ${code}). Разберите причину и повторите ./update.sh"
    else
      warn "Сервис не запустился! journalctl -u atlanta-crm -n 50"
    fi
  fi
  return "$code"
}
trap restore_service_on_failure EXIT

echo ""
echo -e "${CYAN}╔══════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║    CRM «Атланта» — Обновление           ║${NC}"
echo -e "${CYAN}╚══════════════════════════════════════════╝${NC}"
echo ""

# 0. Версия кода в папке
# update.sh не делает git pull — это отдельный шаг. Но если репозиторий стоит
# не на той ветке, `git pull` пишет «Already up to date», и обновления молча
# не приезжают. Поэтому печатаем ветку, коммит и все ветки origin.
echo -e "${CYAN}━━━ 0/6 • Версия кода ━━━${NC}"
cd "$APP_DIR"
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '—')"
  COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo '—')"
  SUBJECT="$(git log -1 --pretty=%s 2>/dev/null | cut -c1-60)"
  echo "    ветка ${BRANCH} · коммит ${COMMIT} · ${SUBJECT}"

  git fetch --quiet origin 2>/dev/null || warn "git fetch не удался (сеть или доступ к origin)"

  echo "    ветки в origin:"
  git for-each-ref --format='%(refname:short) %(objectname:short) %(contents:subject)' refs/remotes/origin \
    | grep -v '^origin/HEAD ' | sed 's|origin/|      |' | cut -c1-100

  UPSTREAM="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)"
  if [ -z "$UPSTREAM" ]; then
    if git rev-parse --verify --quiet "origin/${BRANCH}" >/dev/null; then
      warn "Ветка ${BRANCH} не следит за origin/${BRANCH} — git pull ничего не притянет"
      warn "  git branch --set-upstream-to=origin/${BRANCH} ${BRANCH}"
    else
      warn "Ветка ${BRANCH} не следит за origin, и такой ветки в origin нет"
      warn "  git fetch origin && git branch -r   # на какой ветке должен стоять сервер"
    fi
  else
    BEHIND="$(git rev-list --count "HEAD..${UPSTREAM}" 2>/dev/null || echo 0)"
    AHEAD="$(git rev-list --count "${UPSTREAM}..HEAD" 2>/dev/null || echo 0)"
    if [ "$BEHIND" != "0" ]; then
      warn "Позади ${UPSTREAM} на ${BEHIND} коммит(ов) — сначала git pull, потом update.sh"
    else
      log "Код свежий: ${UPSTREAM} не впереди"
    fi
    if [ "$AHEAD" != "0" ]; then
      warn "В ${BRANCH} есть ${AHEAD} коммит(ов), которых нет в ${UPSTREAM}"
      warn "  так бывает после git reset --hard на другую ветку: git pull молчит, обновления не едут"
    fi
  fi

  # catalog.json переписывает сама выгрузка фото (шаг 3.1), поэтому он почти
  # всегда «грязный». Это не правка человека: файл вернётся к версии git в
  # конце обновления (шаг 5.1), а снимки из базы выгрузка вернёт заново.
  CAT_DIRTY=0
  if git status --porcelain 2>/dev/null | grep -q 'server/src/db/catalog/catalog.json'; then
    CAT_DIRTY=1
  fi
  DIRTY="$(git status --porcelain 2>/dev/null | grep -v 'server/src/db/catalog/catalog.json' | wc -l | tr -d ' ')"
  if [ "$CAT_DIRTY" = "1" ]; then
    warn "catalog.json изменён выгрузкой фото — update.sh вернёт его после сборки сайта"
    warn "  если git pull ругается на него прямо сейчас: git checkout -- server/src/db/catalog/catalog.json"
  fi
  [ "$DIRTY" != "0" ] && warn "Незакоммиченных изменений: ${DIRTY} — git reset --hard их сотрёт (update.sh — нет)"
fi

# 0.0 Свободное место. Забитый под ноль диск валит Postgres: он не может
# записать WAL, уходит в recovery и не выходит из него, — а на 100% занятом
# разделе не пишется даже лог Postgres, чтобы это увидеть. Проверяем первым.
echo -e "${CYAN}━━━ 0.0 • Проверка диска ━━━${NC}"
DISK_LOW=0
DISK_REPORT=""
for _p in "$APP_DIR" /var/lib/postgresql /var/log; do
  [ -d "$_p" ] || continue
  _avail="$(df -Pm "$_p" 2>/dev/null | awk 'NR==2 {print $4}')"
  case "$_avail" in
    ''|*[!0-9]*) continue ;;
  esac
  _use="$(df -P "$_p" 2>/dev/null | awk 'NR==2 {print $5}')"
  DISK_REPORT="${DISK_REPORT}    ${_p}: свободно ${_avail} МБ, занято ${_use}\n"
  [ "$_avail" -lt 512 ] && DISK_LOW=1
done
if [ "$DISK_LOW" = "1" ]; then
  warn "На диске почти нет места:"
  echo -e "$DISK_REPORT"
  warn "Postgres не может писать WAL и не поднимется, пока место не освободят."
  warn "Что занимает место:"
  warn "  sudo du -xh /var/lib/postgresql --max-depth=1 | sort -h   # WAL и данные"
  warn "  sudo du -xh ${APP_DIR}/backups | sort -h                  # старые бэкапы"
  warn "  sudo du -xh ${APP_DIR}/server/uploads | sort -h           # загруженные файлы"
  warn "  sudo journalctl --disk-usage ; sudo journalctl --vacuum-size=200M"
  warn "  sudo apt-get clean                                        # кэш пакетов"
  warn "Освободили — поднимите базу и повторите обновление:"
  warn "  pg_lsclusters ; sudo systemctl start postgresql@<версия>-main"
  exit 1
fi
log "Место на диске есть"

# 0.1 База отвечает? Проверяем ДО остановки сервиса.
# Пока база не готова, миграции запускать нельзя, а гасить работающую CRM
# бессмысленно: сайт и сотрудники останутся ни с чем.
echo -e "${CYAN}━━━ 0.1 • Проверка базы ━━━${NC}"
# psql принимает строку подключения целиком, вместе с паролем и host.
DB_URL="$(grep -E '^DATABASE_URL=' "$APP_DIR/server/.env" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'")"
DB_READY=0
DB_ERROR=""
if [ -z "$DB_URL" ]; then
  warn "В server/.env нет DATABASE_URL — проверка базы пропущена"
elif ! command -v psql >/dev/null 2>&1; then
  # psql ставится вместе с сервером, но на урезанных образах его может не быть.
  # Тогда проверяем тем же драйвером, что использует приложение.
  warn "psql не найден — проверяю подключение через Node.js"
  if ( cd "$APP_DIR/server" && node -e "require('dotenv').config();const{Client}=require('pg');const c=new Client({connectionString:process.env.DATABASE_URL});c.connect().then(()=>c.query('SELECT 1')).then(()=>{c.end();process.exit(0)}).catch(e=>{console.error(e.message);process.exit(1)})" ); then
    DB_READY=1
  else
    DB_ERROR="подключение через pg не удалось"
  fi
else
  for _ in $(seq 1 20); do
    DB_ERROR="$(psql "$DB_URL" -tAc 'SELECT 1' 2>&1)" && { DB_READY=1; break; }
    sleep 2
  done
fi

if [ "$DB_READY" != "1" ]; then
  warn "База не принимает запросы — обновление остановлено, CRM не тронута"

  # Кластер мог просто не запуститься: systemctl status postgresql этого не
  # показывает — это обёртка Debian, она всегда active (exited).
  CLUSTER_DOWN=""
  if command -v pg_lsclusters >/dev/null 2>&1; then
    CLUSTER_DOWN="$(pg_lsclusters --no-header 2>/dev/null | awk '$4 != "online" {print $1"-"$2" ("$4")"}')"
  fi

  if [ -n "$CLUSTER_DOWN" ]; then
    warn "Кластер Postgres не запущен: ${CLUSTER_DOWN}"
    warn "  sudo systemctl start postgresql@<версия>-main"
    warn "  sudo tail -60 /var/log/postgresql/postgresql-*-main.log"
    warn "Чаще всего причина — кончилось место на диске (df -h)."
  elif echo "$DB_ERROR" | grep -qiE 'not yet accepting'; then
    warn "Причина: база в archive recovery (standby.signal/recovery.signal)."
    warn "  Сама она не выйдет — ждать бесполезно. Смотрите:"
    warn "  pg_lsclusters ; sudo tail -60 /var/log/postgresql/postgresql-*-main.log"
    warn "  Разбор: DEPLOY.md, раздел про recovery mode."
  elif echo "$DB_ERROR" | grep -qi 'recovery'; then
    warn "Причина: Postgres восстанавливается после перезагрузки или падения."
    warn "  Подождите 1-2 минуты и повторите ./update.sh — выключать CRM не нужно."
    warn "  Не ожила — pg_lsclusters, df -h, лог /var/log/postgresql/"
  elif [ -z "$DB_URL" ]; then
    warn "В server/.env нет DATABASE_URL"
  else
    warn "  Ответ базы: $(echo "$DB_ERROR" | head -1)"
    warn "  pg_lsclusters ; sudo tail -60 /var/log/postgresql/postgresql-*-main.log"
  fi
  exit 1
fi
log "База отвечает"

# 1. Остановить сервис
echo -e "${CYAN}━━━ 1/6 • Остановка сервиса ━━━${NC}"
systemctl stop atlanta-crm 2>/dev/null || warn "Сервис не был запущен"
SERVICE_STOPPED=1
log "Сервис остановлен"

# 2. Установить зависимости (нужны для раннера миграций)
echo -e "${CYAN}━━━ 2/6 • Зависимости ━━━${NC}"
cd "$APP_DIR/server"
npm install --omit=dev 2>&1 | tail -3
cd "$APP_DIR"
log "Зависимости обновлены"

echo -e "${CYAN}━━━ 2.1 • Миграция БД ━━━${NC}"
cd "$APP_DIR/server"
if node src/db/migrate.js; then
  log "Миграции применены"
else
  err "Ошибка миграции БД"
fi

# Обновить роли (добавляет новые разделы, не сбрасывая настройки прав)
if [ -f "$APP_DIR/server/src/db/migrate_roles.js" ]; then
  node src/db/migrate_roles.js >/dev/null 2>&1 && log "Роли обновлены" || warn "Миграция ролей не выполнена"
fi

# Наполнение базы одним шагом (src/db/data.js): контрагенты из карточек
# предприятий + каталог АТЛАНТА-26. Оба импорта идемпотентны.
# Каталог обновляется, только если он был включён при установке
# (маркер server/.catalog-enabled) или передан WITH_CATALOG=1.
if [ -f "$APP_DIR/server/.catalog-enabled" ] || [ "${WITH_CATALOG:-0}" = "1" ]; then
  export WITH_CATALOG=1
  DATA_LABEL="контрагенты + каталог"
else
  export WITH_CATALOG=0
  DATA_LABEL="контрагенты"
fi
export SKIP_PRESEED="${SKIP_PRESEED:-0}"

echo -e "${CYAN}━━━ 3/6 • Данные ━━━${NC}"
if [ -f "$APP_DIR/server/src/db/data.js" ]; then
  if node src/db/data.js; then
    if [ "$WITH_CATALOG" = "1" ]; then
      touch "$APP_DIR/server/.catalog-enabled"
    fi
    log "Данные обновлены: ${DATA_LABEL}"
  else
    warn "Наполнение: часть данных не обновилась (см. сообщения выше)"
  fi
fi
# 3.1 Фото из карточек — в каталог сайта.
# Сайт собирается из catalog.json, поэтому удаления и замены снимков в CRM
# доезжают до него только через выгрузку. --prune обязателен: иначе снятое в
# карточке фото оставалось бы на сайте.
#
# Выгрузка не зависит от WITH_CATALOG: каталог (позиции и цены) обновляется
# импортом, а фото менеджер меняет в карточках каждый день, и сайт должен
# видеть эти правки, даже если импорт каталога при установке не включали.
# Шаг безопасен без каталога: он только копирует снимки из CRM в catalog.json.
cd "$APP_DIR/server"
if node scripts/catalog/export_images.js --prune; then
  log "Фото из карточек перенесены в каталог сайта"
else
  warn "Выгрузка фото не удалась — сайт останется с прежними снимками"
fi

# 4. Запустить сервис
echo -e "${CYAN}━━━ 4/6 • Запуск сервиса ━━━${NC}"
systemctl start atlanta-crm
SERVICE_STARTED=1
sleep 2

if systemctl is-active --quiet atlanta-crm; then
  log "Сервис atlanta-crm запущен ✓"
else
  err "Сервис не запустился! journalctl -u atlanta-crm -n 50"
fi

# 4.1 Сервис active — ещё не значит, что он отвечает: Node.js мог подняться
# и упасть на подключении к БД, и тогда nginx отдаёт 502 своей HTML-страницей.
# В браузере это выглядит как «Unexpected character at line 1 column 1» на
# любой загрузке файла, поэтому проверяем API по-настоящему.
API_PORT="$(grep -E '^PORT=' "$APP_DIR/server/.env" 2>/dev/null | tail -1 | cut -d= -f2 | tr -d '[:space:]')"
API_PORT="${API_PORT:-3000}"
API_CODE=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  API_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${API_PORT}/api/health" 2>/dev/null || true)"
  [ "$API_CODE" = "200" ] && break
  sleep 1
done
if [ "$API_CODE" = "200" ]; then
  log "API отвечает на порту ${API_PORT} ✓"
else
  warn "API не отвечает (код ${API_CODE:-нет ответа}) — загрузки файлов будут падать"
  warn "  journalctl -u atlanta-crm -n 50"
fi

# 4.2 nginx: лимит размера файла в конфиге CRM. При 413 nginx отдаёт HTML,
# и в браузере это снова «Unexpected character…». Проверяем действующую
# конфигурацию, а не файл в репозитории: правки в /etc/nginx живут отдельно.
if command -v nginx >/dev/null 2>&1; then
  NGINX_LIMIT="$(nginx -T 2>/dev/null | grep -E '^[[:space:]]*client_max_body_size' \
    | head -1 | sed -E 's/.*client_max_body_size[[:space:]]+([^;]+);.*/\1/' || true)"
  if [ -n "$NGINX_LIMIT" ]; then
    log "nginx: лимит загрузки ${NGINX_LIMIT}"
  else
    warn "nginx: client_max_body_size не задан — по умолчанию 1 МБ, крупные файлы не загрузятся"
    warn "  sudo DOMAIN=<домен> ./scripts/setup-nginx.sh"
  fi
fi

# Выдать права на новые таблицы
DB_USER=$(grep DATABASE_URL "$APP_DIR/server/.env" | sed 's|.*://||' | sed 's|:.*||')
if [ -n "$DB_USER" ]; then
  sudo -u postgres psql -d $DB_NAME -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO $DB_USER;" 2>/dev/null
  sudo -u postgres psql -d $DB_NAME -c "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO $DB_USER;" 2>/dev/null
  log "Права выданы для $DB_USER"
fi

# 5. Сайт завода: собрать и выложить в веб-корень.
# Включается сам, если в SITE_ROOT уже лежит наш сайт (index.html + search.json),
# или флагом WITH_SITE=1; выключается WITH_SITE=0. FTP не нужен: копирование
# идёт по локальным путям, а в приёмник уходит только изменившееся.
SITE_ROOT="${SITE_ROOT:-/var/www/atlanta}"
SITE_MODE="${WITH_SITE:-auto}"
SITE_AUTO=0
if [ -f "$SITE_ROOT/index.html" ] && [ -f "$SITE_ROOT/search.json" ]; then
  SITE_AUTO=1
fi
if [ -f "$APP_DIR/server/.site-enabled" ]; then
  SITE_AUTO=1
fi

if [ "$SITE_MODE" = "0" ]; then
  echo -e "${CYAN}━━━ 5/6 • Сайт завода ━━━${NC}"
  log "пропущен: WITH_SITE=0"
elif [ "$SITE_MODE" = "1" ] || [ "$SITE_AUTO" = "1" ]; then
  echo -e "${CYAN}━━━ 5/6 • Сайт завода ━━━${NC}"
  cd "$APP_DIR"
  if ! python3 -c "import PIL" >/dev/null 2>&1; then
    warn "нет Pillow — сайт не собран: pip3 install --break-system-packages pillow"
    warn "CRM обновлена, сайт остался прежним"
  elif python3 site/build.py ${SITE_DOMAIN:+--domain="$SITE_DOMAIN"} --publish "$SITE_ROOT" --prune; then
    touch "$APP_DIR/server/.site-enabled"
    log "Сайт собран и выложен в $SITE_ROOT"
  else
    warn "Сайт не выложен (см. сообщения выше) — CRM при этом работает"
  fi
else
  echo -e "${CYAN}━━━ 5/6 • Сайт завода ━━━${NC}"
  warn "сайта нет в $SITE_ROOT — выкладка пропущена"
  warn "  разово: WITH_SITE=1 ./update.sh   или   ./scripts/deploy-site.sh root@host"
fi

# 5.1 catalog.json — рабочий файл сайта, а не исходник.
# Выгрузка фото из карточек (шаг 3.1) и сборка сайта переписывают его прямо
# в рабочем дереве git. Файл отслеживается, поэтому после каждого обновления
# репозиторий оставался «грязным», и следующий `git pull` падал:
#   error: Your local changes to the following files would be overwritten
#           by merge: server/src/db/catalog/catalog.json
# Сайт к этому моменту уже собран, поэтому возвращаем файл к версии из
# репозитория: снимки из базы вернутся при следующем запуске (они не теряются —
# лежат в uploads и выгружаются заново), а git остаётся чистым для pull.
# Сборка сайта из этого файла уже прошла, так что веб-корень не страдает.
CATALOG_JSON_REL="server/src/db/catalog/catalog.json"
if [ "${KEEP_SERVER_CATALOG:-0}" = "1" ]; then
  warn "KEEP_SERVER_CATALOG=1: catalog.json оставлен с правками — перед git pull понадобится git checkout"
elif git -C "$APP_DIR" ls-files --error-unmatch "$CATALOG_JSON_REL" >/dev/null 2>&1; then
  if ! git -C "$APP_DIR" diff --quiet -- "$CATALOG_JSON_REL" 2>/dev/null; then
    if git -C "$APP_DIR" checkout -- "$CATALOG_JSON_REL" 2>/dev/null; then
      log "catalog.json возвращён к версии репозитория — git pull больше не упадёт"
    else
      warn "catalog.json остался изменённым: git pull потребует git checkout -- $CATALOG_JSON_REL"
    fi
  fi
fi

# 6. Уведомления о заявках: без токена и chat_id заявки с сайта молча
# копятся в CRM. Показываем состояние сразу после обновления.
echo -e "${CYAN}━━━ 6/6 • Уведомления о заявках ━━━${NC}"
cd "$APP_DIR/server"
if node -e "process.exit(require('./src/services/telegram').configProblems().length ? 1 : 0)" 2>/dev/null; then
  log "$(node -e "console.log(require('./src/services/telegram').describeConfig())")"
else
  warn "$(node -e "console.log(require('./src/services/telegram').describeConfig())" 2>/dev/null || echo 'Telegram: настройки не прочитаны')"
  warn "  проверка: cd $APP_DIR/server && npm run telegram:check"
fi
cd "$APP_DIR"

echo ""
echo -e "${GREEN}✅ Обновление завершено!${NC}"
echo ""
