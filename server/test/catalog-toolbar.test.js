/* Шапка каталога компонентов.

   Регрессия с телефона: поиск, два селекта, две иконки вида и «+ Новый»
   стояли отдельными flex-элементами с inline-style и на 390px вставали
   в шесть рядов — весь первый экран занимали служебные кнопки, до товаров
   было не долистать. Счётчик найденного висел отдельной строкой.

   Здесь фиксируем результат: три зоны (поиск, ряд контролов, лента чипсов),
   счётчик внутри ряда, ни одного inline-style на раскладку.
*/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const page = fs.readFileSync(path.join(root, 'client/js/pages/components-catalog.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'client/css/styles.css'), 'utf8');

test('каталог: шапка собрана из трёх зон, а не из шести flex-элементов', () => {
  assert.match(page, /<div class="comp-toolbar">/);
  assert.match(page, /comp-toolbar__search/);
  assert.match(page, /comp-toolbar__row/);
  assert.match(page, /class="comp-chips"/);

  // старый широкий .toolbar с inline-раскладкой больше не используется
  assert.doesNotMatch(page, /<div class="toolbar" style="flex-wrap:wrap/);
});

test('каталог: счётчик и «Новый» внутри ряда контролов', () => {
  // срез по маркерам: внутри ряда есть вложенные div, поэтому «до </div>» не годится
  const start = page.indexOf('comp-toolbar__row');
  const end = page.indexOf('id="comp-category-chips"');
  assert.ok(start > 0 && end > start, 'ряд контролов не найден');
  const row = page.slice(start, end);
  assert.match(row, /id="comp-count"/);
  assert.match(row, /comp-toolbar__add/);
  assert.match(row, /id="comp-sort"/);
  assert.match(row, /id="comp-category-filter"/);
});

test('каталог: чипсы категорий — одна прокручиваемая строка', () => {
  const block = css.match(/\.comp-chips \{[\s\S]*?\}/);
  assert.ok(block, 'стили .comp-chips не найдены');
  assert.match(block[0], /display: flex/);
  assert.match(block[0], /overflow-x: auto/);
  // без переноса: 15 категорий внахлёст и есть та простыня с телефона
  assert.doesNotMatch(block[0], /flex-wrap/);

  assert.match(css, /\.comp-chips \.chip-filter \{[^}]*flex: none/);
});

test('каталог: на телефоне счётчик и кнопка делят одну строку', () => {
  const mobile = css.slice(css.indexOf('=== Каталог компонентов на телефоне ==='));
  const section = mobile.slice(0, mobile.indexOf('=== Плотные цифры'));
  assert.match(section, /\.comp-toolbar__count \{[^}]*order: 10/);
  assert.match(section, /\.comp-toolbar__add \{[^}]*order: 11/);
  assert.match(section, /\.comp-toolbar__add \{[^}]*flex: 0 0 auto/);
});

/* Регрессия: каталог шире окна, правые плитки доступны только при
   растягивании браузера. Причина — не сетка (она auto-fill и перестраивается
   сама), а automatic minimum size у flex-колонки: .main-content и .content-area
   не могли сжаться уже содержимого, а лента чипсов требовала всю свою ширину
   (в боевом каталоге 11 категорий ≈ 1200px). Измерено в браузере: при окне
   1024px страница была 1327px, 6 плиток из 12 уходили за край. */
test('каталог: колонка контента сжимается, а не распирает страницу', () => {
  const main = css.match(/\.main-content \{[\s\S]*?\}/)[0];
  assert.match(main, /min-width:\s*0/,
    '.main-content — flex-элемент: без min-width: 0 его ширина равна min-content содержимого');

  const area = css.match(/\.content-area \{[\s\S]*?\}/)[0];
  assert.match(area, /min-width:\s*0/,
    '.content-area без min-width: 0 раздувается по самому широкому ряду на странице');
});

test('каталог: лента чипсов не требует всю ширину чипсов', () => {
  const block = css.match(/\.comp-chips \{[\s\S]*?\}/)[0];
  assert.match(block, /overflow-x: auto/);
  // прокручиваемый контейнер всё равно имеет min-content по сумме детей,
  // если не разрешить ему сжиматься
  assert.match(block, /min-width:\s*0/,
    '.comp-chips должен уметь сжиматься: иначе 11 категорий задают ширину всей странице');
  assert.match(block, /max-width:\s*100%/);
});
