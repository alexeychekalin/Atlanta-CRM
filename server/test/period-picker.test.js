/* Выбор месяца для отчётов и дашборда.

   Месяц задаётся строкой «2026-11» (тот же формат, что у <input type="month">).
   В диапазон он превращается включительно: с 1-го по последний день.
   Ошибка тут тихая — отчёт за «ноябрь» показал бы октябрьские заказы. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const clientDir = path.join(__dirname, '../../client/js');

function loadPeriodPicker() {
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(clientDir, 'components/period.js'), 'utf8'), sandbox);
  return sandbox.window.PeriodPicker;
}

test('период: месяц превращается в диапазон включительно', () => {
  const P = loadPeriodPicker();

  assert.deepEqual(P.monthRange('2026-11'), { from: '2026-11-01', to: '2026-11-30' });
  // Последний день короткого месяца и високосный февраль
  assert.deepEqual(P.monthRange('2026-02'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(P.monthRange('2024-02'), { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(P.monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(P.monthRange('2026-04'), { from: '2026-04-01', to: '2026-04-30' });
  assert.deepEqual(P.monthRange('2026-01'), { from: '2026-01-01', to: '2026-01-31' });
  assert.deepEqual(P.monthRange('2026-12'), { from: '2026-12-01', to: '2026-12-31' });
});

test('период: некорректный месяц не даёт угадать диапазон', () => {
  const P = loadPeriodPicker();
  for (const bad of ['', null, undefined, '2026', '2026-13', '2026-00', 'ноябрь', '2026-1']) {
    assert.equal(P.monthRange(bad), null, `для ${JSON.stringify(bad)} диапазона быть не должно`);
  }
});

test('период: сдвиг месяца переходит через год', () => {
  const P = loadPeriodPicker();
  assert.equal(P.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(P.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(P.shiftMonth('2026-11', -12), '2025-11');
  assert.equal(P.shiftMonth('2026-06', 7), '2027-01');
  // битый вход — отдаём текущий месяц, а не падаем
  assert.match(P.shiftMonth('мусор', -1), /^\d{4}-\d{2}$/);
});

test('период: подписи месяцев и список последних', () => {
  const P = loadPeriodPicker();
  assert.equal(P.monthLabel('2026-11'), 'Ноябрь 2026');
  assert.equal(P.monthLabel('2026-01'), 'Январь 2026');
  assert.equal(P.monthLabel('мусор'), '');

  const months = P.recentMonths(3, '2026-11');
  assert.deepEqual(months.map(m => m.month), ['2026-11', '2026-10', '2026-09']);
  assert.deepEqual(months.map(m => m.label), ['Ноябрь 2026', 'Октябрь 2026', 'Сентябрь 2026']);
});

test('период: месяц важнее вручную заданных дат', () => {
  const P = loadPeriodPicker();

  const byMonth = P.resolveRange({ month: '2026-11', from: '2020-01-01', to: '2020-02-01' });
  assert.equal(byMonth.mode, 'month');
  assert.equal(byMonth.from, '2026-11-01');
  assert.equal(byMonth.to, '2026-11-30');

  const byRange = P.resolveRange({ from: '2020-01-01', to: '2020-02-01' });
  assert.equal(byRange.mode, 'range');
  assert.equal(byRange.from, '2020-01-01');
  assert.equal(byRange.to, '2020-02-01');
});
