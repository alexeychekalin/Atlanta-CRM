const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '../..');
const updateScript = path.join(root, 'update.sh');
const deployDoc = path.join(root, 'DEPLOY.md');

test('update.sh: синтаксис корректен', (t) => {
  const check = spawnSync('bash', ['-n', updateScript], { encoding: 'utf8' });
  if (check.error && check.error.code === 'ENOENT') {
    t.skip('bash не найден');
    return;
  }
  assert.equal(check.status, 0, check.stderr);
});

test('update.sh: до остановки сервиса печатает ветку и коммит', () => {
  // Ошибка «git pull пишет Already up to date» стоила простоя: сервер стоял
  // на main после reset --hard с рабочей ветки. Скрипт должен показывать это
  // сам, до всех изменений в базе.
  const script = fs.readFileSync(updateScript, 'utf8');

  const version = script.indexOf('Версия кода');
  const stop = script.indexOf('Остановка сервиса');
  assert.ok(version > 0, 'в update.sh нет шага «Версия кода»');
  assert.ok(stop > version, 'шаг «Версия кода» должен идти до остановки сервиса');

  assert.match(script, /git rev-parse --abbrev-ref HEAD/, 'ветка не определяется');
  assert.match(script, /git rev-list --count "HEAD\.\.\$\{UPSTREAM\}"/, 'нет проверки отставания от origin');
  assert.match(script, /git status --porcelain/, 'нет предупреждения о незакоммиченных правках');
});

test('update.sh: после обновления показывает состояние Telegram', () => {
  const script = fs.readFileSync(updateScript, 'utf8');
  assert.match(script, /describeConfig\(\)/, 'нет проверки настроек Telegram в конце');
  assert.match(script, /npm run telegram:check/, 'не подсказывает команду проверки');
  const notify = script.indexOf('Уведомления о заявках');
  const done = script.indexOf('Обновление завершено');
  assert.ok(notify > 0 && done > notify, 'проверка идёт до финального «готово»');
});

test('DEPLOY.md: описано, что делать с «Already up to date»', () => {
  const doc = fs.readFileSync(deployDoc, 'utf8');

  assert.match(doc, /Already up to date/, 'нет раздела про «Already up to date»');
  assert.match(doc, /git checkout -B arena\/65030bab-atlanta-crm origin\/arena\/65030bab-atlanta-crm/,
    'нет команды переключения на рабочую ветку');
  assert.match(doc, /git branch -f main origin\/main/, 'main не возвращается к состоянию GitHub');
  assert.match(doc, /db:export-site/, 'не сказано, как вернуть выгруженные фото после reset --hard');
});

test('update.sh: после старта проверяет, что API действительно отвечает', () => {
  // «Сервис active» не значит «сервер отвечает»: Node.js мог подняться и упасть
  // на подключении к БД. Тогда nginx отдаёт 502 своей HTML-страницей, и в
  // браузере любая загрузка падает с «Unexpected character at line 1 column 1».
  const script = fs.readFileSync(updateScript, 'utf8');

  assert.match(script, /\/api\/health/, 'нет проверки ответа API после старта');
  const start = script.indexOf('systemctl start atlanta-crm');
  const check = script.indexOf('/api/health');
  assert.ok(start > 0 && check > start, 'проверка должна идти после запуска сервиса');
});

test('update.sh: предупреждает, если в nginx не задан лимит размера файла', () => {
  // По умолчанию nginx принимает 1 МБ, а на 413 отдаёт HTML вместо JSON.
  const script = fs.readFileSync(updateScript, 'utf8');
  assert.match(script, /client_max_body_size/, 'нет проверки лимита в nginx');
  assert.match(script, /nginx -T/, 'смотрит файл репозитория, а не действующий конфиг');
});

test('update.sh: catalog.json возвращается к версии репозитория, чтобы pull не падал', () => {
  // Выгрузка фото переписывает отслеживаемый catalog.json, и следующий
  // `git pull` падал с «Your local changes would be overwritten by merge».
  // Файл — рабочий артефакт сайта: после сборки его надо вернуть к версии git.
  const script = fs.readFileSync(updateScript, 'utf8');

  assert.match(script, /server\/src\/db\/catalog\/catalog\.json/, 'нет пути к каталогу сайта');
  assert.match(script, /git -C "\$APP_DIR" checkout -- "\$CATALOG_JSON_REL"/, 'файл не возвращается');
  assert.match(script, /KEEP_SERVER_CATALOG/, 'нет способа оставить правки, если это нужно');

  // возврат — строго после сборки сайта: иначе сборка получит старый каталог
  const build = script.indexOf('site/build.py');
  const restore = script.indexOf('checkout -- "$CATALOG_JSON_REL"');
  assert.ok(build > 0 && restore > build, 'возврат должен идти после сборки сайта');
});

test('update.sh: отличает правку каталога от прочих незакоммиченных изменений', () => {
  const script = fs.readFileSync(updateScript, 'utf8');
  // совет про git reset --hard не должен пугать из-за файла, который
  // переписывает сам update.sh
  assert.match(script, /catalog\.json изменён выгрузкой фото/, 'нет пояснения про «грязный» каталог');
});

test('update.sh: при сбое после остановки CRM поднимает сервис обратно', () => {
  // Скрипт гасит CRM в шаге 1 и запускает в шаге 4. Ошибка миграции
  // («database system is in recovery mode») оставляла сервис выключенным:
  // сайт работал, а CRM отдавала 502.
  const script = fs.readFileSync(updateScript, 'utf8');

  assert.match(script, /trap restore_service_on_failure EXIT/, 'нет подъёма сервиса при сбое');
  assert.match(script, /SERVICE_STOPPED=1[\s\S]*SERVICE_STARTED=1/, 'нет отметок остановки и запуска');

  // trap должен срабатывать только если сервис остановили и не запустили
  assert.match(script, /SERVICE_STOPPED" = "1"[\s\S]*SERVICE_STARTED" != "1"/,
    'trap поднимает сервис и в успешном прогоне');
});

test('update.sh: проверяет базу ДО остановки сервиса', () => {
  // Пока Postgres в recovery, гасить работающую CRM бессмысленно.
  const script = fs.readFileSync(updateScript, 'utf8');

  const check = script.indexOf('Проверка базы');
  const stop = script.indexOf('Остановка сервиса');
  assert.ok(check > 0, 'нет шага проверки базы');
  assert.ok(stop > check, 'проверка базы должна идти до остановки сервиса');

  assert.match(script, /SELECT 1/, 'нет реального запроса к базе');
  assert.match(script, /recovery/, 'не распознаётся сообщение о восстановлении');
  assert.match(script, /CRM не тронута/, 'не сказано, что сервис не тронут');
});

test('update.sh: распознаёт «not yet accepting connections» как состояние базы', () => {
  // Postgres отвечает так, когда стоит в archive recovery (standby.signal):
  // «waiting for WAL» — это не мимолётное состояние, само не пройдёт.
  const script = fs.readFileSync(updateScript, 'utf8');
  assert.match(script, /not yet accepting/, 'не распознаётся сообщение archive recovery');
  assert.match(script, /pg_lsclusters/, 'не подсказывается, как проверить кластер');
  assert.match(script, /archive recovery|pg_controldata/, 'не сказано про застрявшее восстановление');
});

test('update.sh: проверяет место на диске раньше базы и сервиса', () => {
  // Забитый диск — корневая причина: Postgres не может писать WAL, уходит
  // в recovery и не выходит из него. Проверка должна идти первой.
  const script = fs.readFileSync(updateScript, 'utf8');

  const disk = script.indexOf('0.0 • Проверка диска');
  const db = script.indexOf('0.1 • Проверка базы');
  const stop = script.indexOf('Остановка сервиса');
  assert.ok(disk > 0, 'нет шага проверки диска');
  assert.ok(disk < db, 'проверка диска должна идти до проверки базы');
  assert.ok(disk < stop, 'проверка диска должна идти до остановки сервиса');

  assert.match(script, /df -Pm/, 'нет реального замера свободного места');
  assert.match(script, /512/, 'нет порога свободного места');
  assert.match(script, /journalctl --vacuum-size/, 'не подсказывается, как освободить место');
});

test('update.sh: различает «кластер не запущен» и «идёт восстановление»', () => {
  const script = fs.readFileSync(updateScript, 'utf8');
  assert.match(script, /pg_lsclusters/, 'не проверяется состояние кластера');
  assert.match(script, /Кластер Postgres не запущен/, 'не различается упавший кластер');
  assert.match(script, /archive recovery/, 'не различается archive recovery');
});
