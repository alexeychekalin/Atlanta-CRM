const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyCategoryCovers } = require('../scripts/catalog/export_images');

test('обложки разделов переносятся, сбрасываются и не теряются при отсутствии файла', () => {
  const categories = [
    { key: 'rear', name: 'Фонари', site_cover: 'old.jpg' },
    { key: 'marker', name: 'Огни', site_cover: 'keep.jpg' },
    { key: 'fog', name: 'ПТФ', site_cover: 'old2.jpg' },
  ];
  const rows = [
    { name: 'ФОНАРИ', site_cover_path: '/uploads/images/new.jpg' },
    { name: 'Огни', site_cover_path: '/uploads/images/missing.jpg' },
    { name: 'ПТФ', site_cover_path: null },
  ];
  const changes = applyCategoryCovers(categories, rows, url => url.endsWith('new.jpg') ? 'new.jpg' : null);
  assert.equal(changes, 2);
  assert.equal(categories[0].site_cover, 'new.jpg');
  assert.equal(categories[1].site_cover, 'keep.jpg');
  assert.equal(categories[2].site_cover, undefined);
});

test('неоднозначные категории не изменяют обложки', () => {
  const categories = [{ key: 'rear', name: 'Фонари', site_cover: 'old.jpg' }];
  const rows = [{ name: 'Фонари', site_cover_path: null }, { name: 'фонари', site_cover_path: null }];
  assert.equal(applyCategoryCovers(categories, rows, () => null), 0);
  assert.equal(categories[0].site_cover, 'old.jpg');
});
