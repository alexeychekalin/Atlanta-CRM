/* Клиентский API: методы HTTP и удаление заявки.
 *
 * Поводом стал «API.delete is not a function» на кнопке «Удалить» в заявке:
 * в объекте API был только `del`, а страница вызывала `delete`. Тест держит
 * оба имени и проверяет, что удаление действительно уходит методом DELETE,
 * а не падает где-то между кнопкой и сервером.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '../..');
const apiSource = fs.readFileSync(path.join(root, 'client/js/api.js'), 'utf8');
const leadsSource = fs.readFileSync(path.join(root, 'client/js/pages/leads.js'), 'utf8');

/** Загрузить API в песочницу с подставным fetch и localStorage. */
function loadApi(handler) {
  const calls = [];
  const storage = new Map();
  const sandbox = {
    console,
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    fetch: async (url, config) => {
      calls.push({ url, method: config.method, body: config.body });
      return handler(url, config);
    },
    window: {},
    // в браузере это глобальный конструктор, в Node его нет
    FormData: class {},
    JSON,
  };
  sandbox.window.App = {};
  vm.createContext(sandbox);
  vm.runInContext(`${apiSource}\n;globalThis.__API = API;`, sandbox, { filename: 'api.js' });
  return { api: sandbox.__API, calls };
}

test('API: delete и del одинаково удаляют и шлют DELETE', async () => {
  for (const method of ['delete', 'del']) {
    const { api, calls } = loadApi(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    }));
    assert.equal(typeof api[method], 'function', `API.${method} — функция`);
    await api[method]('/leads/7');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'DELETE');
    assert.equal(calls[0].url, '/api/leads/7');
  }
});

test('API: ошибку удаления сервер отдаёт текстом, а клиент — исключением', async () => {
  const { api } = loadApi(async () => ({
    ok: false,
    status: 404,
    json: async () => ({ error: 'Заявка не найдена' }),
  }));
  await assert.rejects(() => api.delete('/leads/999'), /Заявка не найдена/);
});

test('заявки: кнопка «Удалить» вызывает существующий метод API', () => {
  // «Удалить» в карточке зовёт LeadsPage.remove, а тот — API.delete
  assert.match(leadsSource, /onclick="LeadsPage\.remove\(\$\{lead\.id\}\)"/,
    'в карточке есть кнопка удаления');
  assert.match(leadsSource, /async remove\(id\)[\s\S]*?API\.delete\(`\/leads\/\$\{id\}`\)/,
    'удаление идёт через API.delete');
});

/**
 * Ответ не-JSON. nginx отвечает своей HTML-страницей на слишком большой файл
 * (413) и на упавший Node.js (502/504), а по адресу сайта запрос вообще уходит
 * в статику. Раньше клиент падал с «Unexpected character at line 1 column 1» —
 * менеджер видел техническую ошибку вместо причины.
 */
function htmlResponse(status, body = '<html><body><h1>413 Request Entity Too Large</h1><hr><center>nginx</center></body></html>') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'text/html' : null) },
    text: async () => body,
  };
}

test('API: 413 от nginx объясняется как «файл слишком большой»', async () => {
  const { api } = loadApi(async () => htmlResponse(413));
  await assert.rejects(
    () => api.upload('/upload/client-file', {}),
    /Файл слишком большой/
  );
});

test('API: упавший сервер (502/504) — не «Unexpected character»', async () => {
  for (const status of [502, 504]) {
    const { api } = loadApi(async () => htmlResponse(status, '<html><body>502 Bad Gateway</body></html>'));
    await assert.rejects(
      () => api.upload('/upload/client-file', {}),
      /Сервер CRM не отвечает/
    );
  }
});

test('API: HTML вместо данных на код 200 — запрос ушёл не в API', async () => {
  const { api } = loadApi(async () => htmlResponse(200, '<!DOCTYPE html><html><body>CRM</body></html>'));
  await assert.rejects(() => api.get('/clients'), /ушёл не в API/);
});

test('API: обычный JSON-ответ по-прежнему разбирается', async () => {
  const { api } = loadApi(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json; charset=utf-8' },
    text: async () => JSON.stringify({ path: '/uploads/files/a.txt', size: 12 }),
  }));
  const data = await api.upload('/upload/client-file', {});
  assert.equal(data.path, '/uploads/files/a.txt');
});
