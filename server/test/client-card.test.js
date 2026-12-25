const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCard } = require('../src/services/client-card-parser');
const { extract } = require('../src/services/client-card-worker');
const { extractCard } = require('../src/services/client-card-extract');
const { Document, Packer, Paragraph, TextRun } = require('docx');
const PDFDocument = require('pdfkit');

function pdf(pages = 1, withText = true) {
  return new Promise(resolve => {
    const doc = new PDFDocument(); const chunks = [];
    doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
    for (let i = 0; i < pages; i++) { if (i) doc.addPage(); if (withText) doc.text('A text document containing enough content to extract fields. INN 1234567890'); }
    doc.end();
  });
}

test('parser extracts unique values and warns about conflicting identifiers', () => {
  const { fields, warnings } = parseCard('ООО «Пример»\nИНН 1234567890\nИНН/КПП 1234567890/123456789\nКПП 987654321\nБИК 123456789\nр/с 40702810000000000001');
  assert.equal(fields.inn, '1234567890'); assert.equal(fields.name, 'ООО «Пример»');
  assert.equal(fields.bank_account, '40702810000000000001');
  assert.equal(fields.kpp, undefined); assert.ok(warnings.some(w => w.startsWith('КПП:')));
});

test('docx is processed without persistence, including via isolated process', async () => {
  const document = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun('ООО «Пример» ИНН 1234567890') ] }), new Paragraph('БИК 123456789') ] }] });
  const buffer = await Packer.toBuffer(document);
  const result = await extractCard('docx', buffer);
  assert.equal(result.fields.inn, '1234567890'); assert.equal(result.fields.bik, '123456789');
});

test('PDF extraction and limits', async () => {
  const result = await extract('pdf', await pdf()); assert.ok(result.fields);
  await assert.rejects(extract('pdf', await pdf(11)), /too many pages/);
  assert.match((await extract('pdf', await pdf(1, false))).error, /скан/);
  await assert.rejects(extract('pdf', Buffer.from('bad')), /invalid/);
  await assert.rejects(extract('docx', Buffer.from('PKbad')));
});

test('import and duplicate endpoints enforce edit rights, validate files and return only matching client identity', async () => {
  const express = require('express');
  const db = require('../src/db');
  const originalQuery = db.query;
  const calls = [];
  db.query = async (sql, params) => { calls.push({ sql, params }); return { rows: [{ id: 7, name: 'ООО «Пример»' }] }; };
  const app = express();
  app.use((req, res, next) => {
    if (req.headers['x-test-role']) req.user = { role: 'manager', permissions: { clients: { view: true, edit: req.headers['x-test-role'] === 'edit' } } };
    next();
  });
  app.use('/api/clients', require('../src/routes/clients'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const root = `http://127.0.0.1:${server.address().port}/api/clients`;
  try {
    assert.equal((await fetch(root + '/check-inn?inn=1234567890')).status, 401);
    assert.equal((await fetch(root + '/check-inn?inn=1234567890', { headers: { 'x-test-role': 'view' } })).status, 403);
    assert.equal((await fetch(root + '/check-inn?inn=123', { headers: { 'x-test-role': 'edit' } })).status, 400);
    const found = await fetch(root + '/check-inn?inn=1234567890', { headers: { 'x-test-role': 'edit' } });
    assert.deepEqual((await found.json()).matches, [{ id: 7, name: 'ООО «Пример»' }]);
    assert.deepEqual(calls[0].params, ['1234567890']);
    const form = new globalThis.FormData(); form.append('file', new globalThis.Blob(['not a doc']), 'card.doc');
    assert.equal((await fetch(root + '/import-card', { method: 'POST', headers: { 'x-test-role': 'view' }, body: form })).status, 403);
    assert.equal((await fetch(root + '/import-card', { method: 'POST', headers: { 'x-test-role': 'edit' }, body: form })).status, 400);
    const bad = new globalThis.FormData(); bad.append('file', new globalThis.Blob(['bad']), 'card.pdf');
    assert.equal((await fetch(root + '/import-card', { method: 'POST', headers: { 'x-test-role': 'edit' }, body: bad })).status, 422);
    const large = new globalThis.FormData(); large.append('file', new globalThis.Blob([Buffer.alloc(8 * 1024 * 1024 + 1)]), 'card.pdf');
    assert.equal((await fetch(root + '/import-card', { method: 'POST', headers: { 'x-test-role': 'edit' }, body: large })).status, 413);
    const document = new Document({ sections: [{ children: [new Paragraph('ООО «Пример» ИНН 1234567890 БИК 123456789')] }] });
    const valid = new globalThis.FormData(); valid.append('file', new globalThis.Blob([await Packer.toBuffer(document)]), 'card.docx');
    const response = await fetch(root + '/import-card', { method: 'POST', headers: { 'x-test-role': 'edit' }, body: valid });
    assert.equal(response.status, 200); assert.equal((await response.json()).fields.inn, '1234567890');
    assert.equal(calls.length, 1, 'import never writes to the database');
  } finally { db.query = originalQuery; await new Promise(resolve => server.close(resolve)); }
});

test('UI import keeps manual values and does not create the client', async () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const source = fs.readFileSync(path.join(__dirname, '../../client/js/pages/clients.js'), 'utf8');
  const form = { dataset: {} };
  const elements = {
    'client-form': form,
    'client-card-status': { textContent: '', innerHTML: '' },
    'client-card-duplicate': { textContent: '', innerHTML: '' },
    'client-name': { value: 'Ручное название', dataset: {} },
    'client-inn': { value: '', dataset: {} },
    'client-bik': { value: '', dataset: { userEdited: '1' } },
  };
  let saved = false;
  const context = {
    document: { getElementById: id => elements[id] || null },
    API: {
      upload: async () => ({ fields: { name: 'Другое название', inn: '1234567890', bik: '123456789' }, warnings: [] }),
      get: async () => ({ matches: [{ name: 'Найденный клиент' }] }),
      post: async () => { saved = true; },
    },
    FormData: class { append() {} }, esc: s => s,
  };
  vm.createContext(context); vm.runInContext(source + '\n;globalThis.page = ClientsPage;', context);
  const input = { files: [{ size: 30 }], disabled: false, value: 'file' };
  await context.page.importCard(input);
  assert.equal(elements['client-name'].value, 'Ручное название');
  assert.equal(elements['client-inn'].value, '1234567890');
  assert.equal(elements['client-bik'].value, '');
  assert.match(elements['client-card-duplicate'].innerHTML, /Найденный клиент/);
  assert.equal(saved, false);
});
