#!/usr/bin/env node
/* Поиск «сирот» — файлов в uploads, на которые не ссылается база.
 *
 *   cd server
 *   npm run files:orphans                    # посмотреть список (ничего не трогает)
 *   npm run files:orphans -- --json=out.json  # то же в JSON — для разбора
 *   npm run files:orphans -- --dir=library    # только одна папка
 *   npm run files:orphans -- --keep=7          # «свежие» считать иначе (дней)
 *   npm run files:orphans -- --delete          # удалить найденное
 *
 * Что считается сиротой: файл лежит в server/uploads, но его полного URL-пути
 * («/uploads/documents/upd_123.pdf») нет ни в одной колонке базы, которая
 * похожа на путь к файлу, и он не упоминается в JSON-полях (metadata позиций
 * заказа, настройки сайта).
 *
 * Колонки не захардкожены: скрипт спрашивает information_schema и берёт все
 * текстовые колонки с «path», «url», «file», «image», «photo», «avatar»,
 * «logo» в имени. Есть и явные исключения: gisp_url и site-поля ведут во
 * внешний интернет, их трогать нельзя. Новая колонка в схеме автоматически
 * попадёт в проверку — иначе скрипт тихо перестал бы видеть часть ссылок
 * и предлагал удалить нужные файлы.
 *
 * Безопасность важнее полноты:
 *  - по умолчанию ничего не удаляет: только печатает список и размер;
 *  - файлы моложе --keep дней (по умолчанию 1) не считаются сиротами:
 *    запись в базу могла не дойти, а человек уже загрузил документ;
 *  - `--delete` требует ввести слово DELETE, если только не передан --yes
 *    (для запуска из скрипта/крона);
 *  - перед удалением каждая папка получает список orphans-*.txt — если
 *    удалили лишнее, видно, что именно.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const db = require('../src/db');
const { normalizeUploadPath } = require('../src/utils/files');

const UPLOADS_DIR = path.resolve(__dirname, '../uploads');
const UPLOADS_URL_PREFIX = '/uploads/';

const args = process.argv.slice(2);
const has = name => args.includes(`--${name}`);
const valueOf = name => {
  const entry = args.find(item => item.startsWith(`--${name}=`));
  return entry ? entry.slice(name.length + 3) : null;
};

const DO_DELETE = has('delete');
const ASSUME_YES = has('yes');
const ONLY_DIR = valueOf('dir');
const JSON_OUT = valueOf('json');
// Сутки по умолчанию: файл могли загрузить минуту назад, а ссылка ещё не
// сохранилась (закрыли форму, не нажав «Сохранить»).
const KEEP_DAYS = (() => {
  const raw = valueOf('keep');
  const n = raw === null ? 1 : Number.parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : 1;
})();

/** Колонки, которые похожи на путь, но ведут наружу — их не учитываем. */
const SKIP_COLUMNS = new Set([
  'gisp_url',      // ссылка на ГИСП в интернете
  'site',          // сайт клиента
  'max_messenger', // ссылка на MAX
  'telegram',
]);

const PATH_COLUMN_RE = /(path|_url|url_|^url|file|image|photo|avatar|logo)/i;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} ГБ`;
}

/** Все текстовые колонки, в которых может лежать путь к файлу. */
async function findPathColumns() {
  const result = await db.query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type IN ('character varying', 'text', 'character')
    ORDER BY table_name, column_name
  `);

  const columns = [];
  for (const row of result.rows) {
    if (SKIP_COLUMNS.has(row.column_name)) continue;
    if (!PATH_COLUMN_RE.test(row.column_name)) continue;
    // Таблица могла быть удалена миграцией, но остаться в information_schema
    // только у другой роли — лишний SELECT просто вернёт ошибку, её ловим.
    columns.push({ table: row.table_name, column: row.column_name });
  }
  return columns;
}

/** Все JSON/JSONB-колонки: в metadata позиций тоже бывают пути. */
async function findJsonColumns() {
  const result = await db.query(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type IN ('json', 'jsonb')
    ORDER BY table_name, column_name
  `);
  return result.rows.map(r => ({ table: r.table_name, column: r.column_name }));
}

/**
 * Собирает множество путей, на которые ссылается база.
 * Возвращает Set из нормализованных URL-путей («/uploads/images/x.jpg»).
 */
async function collectReferenced(columns, jsonColumns) {
  const referenced = new Set();
  const sources = [];

  for (const { table, column } of columns) {
    let result;
    try {
      result = await db.query(
        `SELECT DISTINCT "${column}" AS value FROM "${table}" WHERE "${column}" IS NOT NULL`
      );
    } catch (err) {
      console.warn(`⚠️  ${table}.${column} пропущена: ${err.message}`);
      continue;
    }
    let count = 0;
    for (const row of result.rows) {
      const value = row.value;
      if (typeof value !== 'string') continue;
      // В одной ячейке может быть несколько путей («a.jpg, b.jpg»)
      for (const piece of value.split(/[,\s;]+/)) {
        const normalized = normalizeUploadPath(piece.trim());
        if (normalized) {
          referenced.add(normalized);
          count += 1;
        }
      }
    }
    if (count > 0) sources.push({ table, column, count });
  }

  for (const { table, column } of jsonColumns) {
    let result;
    try {
      result = await db.query(
        `SELECT "${column}" AS value FROM "${table}" WHERE "${column}" IS NOT NULL`
      );
    } catch (err) {
      console.warn(`⚠️  ${table}.${column} (JSON) пропущена: ${err.message}`);
      continue;
    }
    let count = 0;
    for (const row of result.rows) {
      // Ищем подстроки /uploads/... в сериализованном JSON: структуру не
      // разбираем — нам нужен только факт «файл где-то упомянут».
      const text = typeof row.value === 'string' ? row.value : JSON.stringify(row.value);
      const matches = text.match(/\/uploads\/[A-Za-z0-9_./-]+/g) || [];
      for (const match of matches) {
        const normalized = normalizeUploadPath(match);
        if (normalized) {
          referenced.add(normalized);
          count += 1;
        }
      }
    }
    if (count > 0) sources.push({ table, column, count, json: true });
  }

  return { referenced, sources };
}

/** Свои же отчёты не считаем файлами CRM — иначе они станут сиротами. */
const REPORT_RE = /^(orphans|deleted)(-[A-Za-z0-9_]+)?-\d{4}-\d{2}-\d{2}T[\d-]+\.txt$/;

function isOwnReport(name) {
  return REPORT_RE.test(name);
}

/** Обходит uploads и возвращает файлы: путь в URL-виде, размер, mtime. */
function walkUploads(dir = UPLOADS_DIR, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkUploads(absolute, out);
      continue;
    }
    if (isOwnReport(entry.name)) continue;
    const relative = path.relative(UPLOADS_DIR, absolute).split(path.sep).join('/');
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch {
      continue; // файл исчез между readdir и stat — не наша забота
    }
    out.push({
      path: UPLOADS_URL_PREFIX + relative,
      absolute,
      dir: relative.split('/')[0],
      size: stat.size,
      mtime: stat.mtime,
    });
  }
  return out;
}

function groupByDir(files) {
  const map = new Map();
  for (const file of files) {
    if (!map.has(file.dir)) map.set(file.dir, []);
    map.get(file.dir).push(file);
  }
  return map;
}

async function confirmDelete() {
  if (ASSUME_YES) return true;
  if (!process.stdin.isTTY) {
    console.error('❌ Для удаления без подтверждения нужен флаг --yes');
    return false;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise(resolve => rl.question(
    'Удалить перечисленные файлы? Введите DELETE для подтверждения: ',
    resolve
  ));
  rl.close();
  return answer.trim() === 'DELETE';
}

/**
 * Список найденных/удалённых файлов — чтобы было что сверить с бэкапом.
 * Кладём в server/.orphan-reports, а НЕ в uploads: там он сам стал бы
 * сиротой при следующем запуске.
 */
const REPORT_DIR = path.resolve(__dirname, '../.orphan-reports');

function writeReport(files, { deleted }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const reports = [];
  try {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    for (const [dir, list] of groupByDir(files)) {
      const fileName = `${deleted ? 'deleted' : 'orphans'}-${dir}-${stamp}.txt`;
      const target = path.join(REPORT_DIR, fileName);
      fs.writeFileSync(
        target,
        list.map(f => `${f.path}\t${formatSize(f.size)}\t${f.mtime.toISOString()}`).join('\n') + '\n'
      );
      reports.push(target);
    }
  } catch (err) {
    console.warn(`⚠️  Не удалось записать отчёт: ${err.message}`);
  }
  return reports;
}

async function run() {
  if (!fs.existsSync(UPLOADS_DIR)) {
    console.error(`❌ Папка uploads не найдена: ${UPLOADS_DIR}`);
    process.exitCode = 1;
    return;
  }

  console.log(`🔍 Ищу файлы в uploads без ссылок в базе\n   ${UPLOADS_DIR}\n`);

  const columns = await findPathColumns();
  const jsonColumns = await findJsonColumns();
  const { referenced, sources } = await collectReferenced(columns, jsonColumns);

  console.log(`📚 Колонки с путями: ${columns.length}, JSON-колонок: ${jsonColumns.length}`);
  console.log(`🔗 Уникальных путей в базе: ${referenced.size}`);
  const top = sources.sort((a, b) => b.count - a.count).slice(0, 8);
  for (const source of top) {
    console.log(`   ${source.table}.${source.column}${source.json ? ' (JSON)' : ''}: ${source.count}`);
  }
  if (sources.length > top.length) {
    console.log(`   … и ещё ${sources.length - top.length}`);
  }
  console.log('');

  let files = walkUploads();
  if (ONLY_DIR) files = files.filter(f => f.dir === ONLY_DIR || f.path.startsWith(`${UPLOADS_URL_PREFIX}${ONLY_DIR}/`));

  const keepMs = KEEP_DAYS * 24 * 60 * 60 * 1000;
  const now = Date.now();

  const orphans = [];
  const fresh = [];
  for (const file of files) {
    if (referenced.has(file.path)) continue;
    if (now - file.mtime.getTime() < keepMs) {
      fresh.push(file);
      continue;
    }
    orphans.push(file);
  }

  const totalSize = orphans.reduce((sum, f) => sum + f.size, 0);
  const totalFiles = files.length;

  if (orphans.length === 0) {
    console.log(`✅ Сирот не найдено. Всего файлов: ${totalFiles}`);
    if (fresh.length > 0) {
      console.log(`   Пропущено свежих (моложе ${KEEP_DAYS} дн.): ${fresh.length}`);
    }
    return;
  }

  console.log(`🗑️  Сирот: ${orphans.length} из ${totalFiles} файлов, ${formatSize(totalSize)}\n`);
  for (const [dir, list] of [...groupByDir(orphans)].sort((a, b) => b[1].length - a[1].length)) {
    const size = list.reduce((sum, f) => sum + f.size, 0);
    console.log(`  ${dir}/ — ${list.length} файл(ов), ${formatSize(size)}`);
    for (const file of list.slice(0, 5)) {
      console.log(`     ${file.path.slice(UPLOADS_URL_PREFIX.length)}  ${formatSize(file.size)}  ${file.mtime.toISOString().slice(0, 10)}`);
    }
    if (list.length > 5) console.log(`     … и ещё ${list.length - 5}`);
  }
  if (fresh.length > 0) {
    console.log(`\n⏳ Пропущено свежих (моложе ${KEEP_DAYS} дн.): ${fresh.length}`);
  }

  const reports = writeReport(orphans, { deleted: false });
  if (reports.length > 0) {
    console.log(`\n📄 Списки сохранены: ${reports.map(r => path.relative(process.cwd(), r)).join(', ')}`);
  }

  if (JSON_OUT) {
    const target = path.resolve(process.cwd(), JSON_OUT);
    fs.writeFileSync(target, JSON.stringify({
      generated_at: new Date().toISOString(),
      uploads_dir: UPLOADS_DIR,
      total_files: totalFiles,
      orphan_count: orphans.length,
      orphan_size: totalSize,
      keep_days: KEEP_DAYS,
      orphans: orphans.map(f => ({
        path: f.path,
        size: f.size,
        mtime: f.mtime.toISOString(),
      })),
      fresh_skipped: fresh.length,
      sources,
    }, null, 2));
    console.log(`📄 JSON: ${target}`);
  }

  if (!DO_DELETE) {
    console.log('\nℹ️  Ничего не удалено. Для удаления: npm run files:orphans -- --delete');
    return;
  }

  if (!await confirmDelete()) {
    console.log('\n⏹️  Удаление отменено');
    return;
  }

  let removed = 0;
  let freed = 0;
  const failed = [];
  for (const file of orphans) {
    try {
      fs.unlinkSync(file.absolute);
      removed += 1;
      freed += file.size;
    } catch (err) {
      failed.push({ path: file.path, error: err.message });
    }
  }

  console.log(`\n✅ Удалено: ${removed}, освобождено ${formatSize(freed)}`);
  if (failed.length > 0) {
    console.log(`⚠️  Не удалось удалить: ${failed.length}`);
    for (const item of failed.slice(0, 10)) console.log(`   ${item.path}: ${item.error}`);
  }
}

run()
  .catch(err => {
    console.error('❌ Ошибка:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (typeof db.close === 'function') await db.close();
  });
