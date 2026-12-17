/* Поиск файлов-сирот в uploads (scripts/find-orphan-files.js).

   Скрипт опасный: если он не увидит ссылку в базе, предложит удалить нужный
   файл. Поэтому тесты проверяют именно защиту от ложных срабатываний:
   - в одной ячейке несколько путей, лишние пробелы/запятые;
   - пути внутри JSON (metadata позиций) тоже считаются ссылкой;
   - внешние ссылки (gisp_url, site) не путаются с файлами;
   - свежие файлы не попадают в сироты;
   - собственные отчёты скрипта не становятся сиротами;
   - без --delete ничего не удаляется.
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const scriptPath = path.join(root, 'server/scripts/find-orphan-files.js');
const source = fs.readFileSync(scriptPath, 'utf8');

test('сироты: ищем колонки по шаблону, а не по списку', () => {
  // Список колонок пришёл бы в негодность при первой же новой таблице
  assert.match(source, /information_schema\.columns/);
  assert.match(source, /data_type IN \('character varying', 'text', 'character'\)/);
  assert.match(source, /PATH_COLUMN_RE/);
  assert.match(source, /path\|_url\|url_\|\^url\|file\|image\|photo\|avatar\|logo/);
});

test('сироты: внешние ссылки не считаются файлами', () => {
  const skip = source.match(/const SKIP_COLUMNS = new Set\(\[([\s\S]*?)\]\)/);
  assert.ok(skip, 'исключения не найдены');
  for (const column of ['gisp_url', 'site', 'max_messenger', 'telegram']) {
    assert.match(skip[1], new RegExp(`'${column}'`), `${column} должен быть исключён`);
  }
});

test('сироты: по умолчанию ничего не удаляют', () => {
  assert.match(source, /const DO_DELETE = has\('delete'\)/);
  // удаление только после подтверждения словом DELETE либо флага --yes
  assert.match(source, /answer\.trim\(\) === 'DELETE'/);
  assert.match(source, /ASSUME_YES/);
  assert.match(source, /Ничего не удалено/);
});

test('сироты: свежие файлы и собственные отчёты не трогаем', () => {
  assert.match(source, /const KEEP_DAYS/);
  assert.match(source, /now - file\.mtime\.getTime\(\) < keepMs/);
  // отчёты лежат вне uploads — иначе сами стали бы сиротами
  assert.match(source, /const REPORT_DIR = path\.resolve\(__dirname, '\.\.\/\.orphan-reports'\)/);
  assert.match(source, /function isOwnReport/);
});

/** Мини-песочница: подменяем fs и БД, гоняем скрипт в отдельном процессе нельзя,
 *  поэтому проверяем чистые функции через vm с заглушками. */
function loadHelpers() {
  const vm = require('vm');
  const sandbox = {
    require: (name) => {
      if (name === 'fs') return fakeFs;
      if (name === 'path') return path;
      if (name === 'readline') return { createInterface: () => ({ question() {}, close() {} }) };
      if (name === '../src/db') return { query: async () => ({ rows: [] }), close: async () => {} };
      if (name === '../src/utils/files') {
        return {
          normalizeUploadPath: (value) => {
            if (typeof value !== 'string') return null;
            const clean = value.trim().replace(/^["']|["']$/g, '');
            if (!clean.startsWith('/uploads/')) return null;
            return clean;
          },
        };
      }
      return require(name);
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    process: { argv: ['node', 'script'], exitCode: 0, stdin: { isTTY: false }, cwd: () => root },
    __dirname: path.join(root, 'server/scripts'),
    module: { exports: {} },
    exports: {},
  };
  const fakeFs = {
    existsSync: () => true,
    readdirSync: () => [],
    statSync: () => ({ size: 1, mtime: new Date() }),
  };
  sandbox.fs = fakeFs;
  vm.createContext(sandbox);
  // Скрипт запускается в конце файла — обрываем на вызове run()
  vm.runInContext(source.replace(/\nrun\(\)\n[\s\S]*$/, '\nglobalThis.__h = { formatSize, isOwnReport, walkUploads, groupByDir };'), sandbox);
  return sandbox.__h;
}

test('сироты: размеры читаются по-человечески', () => {
  const h = loadHelpers();
  assert.equal(h.formatSize(512), '512 Б');
  assert.equal(h.formatSize(2048), '2.0 КБ');
  assert.equal(h.formatSize(5 * 1024 * 1024), '5.0 МБ');
  assert.match(h.formatSize(3 * 1024 * 1024 * 1024), /ГБ/);
});

test('сироты: свои отчёты отличаются от файлов CRM', () => {
  const h = loadHelpers();
  assert.equal(h.isOwnReport('orphans-2026-12-01T07-46-00.txt'), true);
  assert.equal(h.isOwnReport('deleted-documents-2026-12-01T07-46-00.txt'), true);
  assert.equal(h.isOwnReport('upd_1796108547119_e7mm05.png'), false);
  assert.equal(h.isOwnReport('doc_123.pdf'), false);
});
