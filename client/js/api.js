/* =============================================
   API Client — HTTP-обёртка с JWT
   ============================================= */

/**
 * Разбор ответа API с понятной ошибкой вместо технической.
 *
 * Сервер на любую ошибку отвечает JSON, но до Node.js запрос может и не дойти:
 * nginx отдаёт свою HTML-страницу на слишком большой файл (413), на упавший
 * или перезапускающийся сервис (502/504), а если CRM открыта по адресу сайта —
 * просто index.html с кодом 200. Тогда `response.json()` падал с «Unexpected
 * character at line 1 column 1», и менеджер видел техническую тарабарщину
 * вместо причины. Здесь такое тело распознаётся и объясняется по-человечески.
 */
async function readJson(response) {
  // В браузере есть text(), но тестовые подставные ответы дают json() —
  // поддерживаем оба вида, чтобы проверки не зависели от этой детали.
  let text;
  if (typeof response.text === 'function') {
    text = await response.text();
  } else if (typeof response.json === 'function') {
    try {
      return await response.json();
    } catch {
      return { error: 'Сервер вернул некорректный ответ' };
    }
  } else {
    return {};
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    const contentType = (response.headers && response.headers.get && response.headers.get('content-type')) || '';
    // 413 от nginx: файл больше client_max_body_size в конфиге CRM
    if (response.status === 413) {
      return { error: 'Файл слишком большой: сервер не принял его размер' };
    }
    // 502/504: Node.js не ответил — упал или перезапускается
    if (response.status === 502 || response.status === 504) {
      return { error: 'Сервер CRM не отвечает. Проверьте, запущен ли он: sudo systemctl status atlanta-crm' };
    }
    // HTML вместо JSON на успешный код — запрос ушёл не в API, а в статику
    if (contentType.includes('text/html') || /^\s*</.test(text)) {
      // На успешный код страница означает «запрос ушёл не туда»; на ошибку —
      // nginx или прокси подменили ответ своей страницей.
      return response.ok
        ? {
          __notJson: true,
          error: 'Запрос ушёл не в API: сервер вернул страницу вместо данных. '
            + 'Откройте CRM по адресу с портом или поддоменом CRM',
        }
        : {
          error: `Сервер вернул страницу вместо ответа API (код ${response.status}). `
            + 'Проверьте настройки nginx для CRM',
        };
    }
    return { error: text.slice(0, 200) || 'Пустой ответ сервера' };
  }
}

const API = {
  baseUrl: '/api',

  getToken() {
    return localStorage.getItem('atlanta_token');
  },

  setToken(token) {
    localStorage.setItem('atlanta_token', token);
  },

  removeToken() {
    localStorage.removeItem('atlanta_token');
    localStorage.removeItem('atlanta_user');
  },

  getUser() {
    const raw = localStorage.getItem('atlanta_user');
    return raw ? JSON.parse(raw) : null;
  },

  setUser(user) {
    localStorage.setItem('atlanta_user', JSON.stringify(user));
  },

  isAdmin() {
    const user = this.getUser();
    return user && user.role === 'admin';
  },

  isGuest() {
    const user = this.getUser();
    return user && user.role === 'guest';
  },

  can(section, action = 'view') {
    const user = this.getUser();
    if (!user) return false;
    if (user.role === 'admin') return true;

    // Гость — только view по разрешённым секциям
    if (user.role === 'guest') {
      if (action !== 'view') return false;
      const perms = user.permissions || {};
      const sp = perms[section];
      return sp && sp.view === true;
    }

    // Права приходят с сервера из БД; при их отсутствии доступ закрыт
    const permissions = user.permissions || {};
    const sectionPerms = permissions[section];
    if (!sectionPerms) return false;

    if (action === 'view') {
      return sectionPerms.view === true;
    }
    return sectionPerms[action] === true;
  },

  getRoleDisplayName() {
    const user = this.getUser();
    if (!user) return '';
    if (user.role === 'guest') return 'Гость';
    return user.role_display_name || (user.role === 'admin' ? 'Администратор' : user.role === 'manager' ? 'Менеджер' : user.role === 'technologist' ? 'Инженер-конструктор' : 'Наблюдатель');
  },

  // Загрузить гостевые права с сервера
  async loadGuestPermissions() {
    try {
      const res = await fetch(this.baseUrl + '/auth/guest-permissions');
      return await res.json();
    } catch (e) {
      return { enabled: false, permissions: {} };
    }
  },

  // Войти в гостевой режим
  enterGuestMode(permissions) {
    this.removeToken();
    this.setUser({
      id: 0,
      username: 'guest',
      full_name: 'Гость',
      role: 'guest',
      role_display_name: 'Гость',
      permissions: permissions,
    });
  },

  async request(method, path, body = null, isBlob = false) {
    const headers = {};
    const token = this.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }

    const config = {
      method,
      headers,
      credentials: 'same-origin',
    };

    if (body) {
      config.body = body instanceof FormData ? body : JSON.stringify(body);
    }

    const response = await fetch(this.baseUrl + path, config);

    if (response.status === 401 && !path.startsWith('/auth/login')) {
      // Гость — не перезагружаем, просто показываем ошибку
      if (this.isGuest()) {
        throw new Error('Требуется авторизация');
      }
      this.removeToken();
      // Сбрасываем httpOnly-cookie, иначе после перезагрузки снова придёт 401
      fetch(this.baseUrl + '/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
      // Показываем экран входа с пояснением; hash сохраняется, поэтому после
      // повторного входа пользователь вернётся на ту же страницу.
      try { sessionStorage.setItem('atlanta_session_expired', '1'); } catch (e) { /* private mode */ }
      if (window.App && typeof App.showLogin === 'function') {
        App.showLogin();
      } else {
        window.location.reload();
      }
      throw new Error('Сессия истекла');
    }

    if (isBlob) {
      if (!response.ok) {
        // Сервер отвечает JSON-ошибкой и на скачивание (пустой архив, нет прав) —
        // показываем её текст вместо общего «Ошибка экспорта».
        let message = 'Ошибка экспорта';
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch (e) {
          /* ответ не JSON — оставляем общий текст */
        }
        throw new Error(message);
      }
      return response.blob();
    }

    const data = await readJson(response);

    // Сервер вернул страницу вместо данных: код 200, а внутри HTML. Молча
    // отдать это вызывающему нельзя — он получит пустой объект без полей
    // и упадёт уже в другом месте, с непонятной ошибкой.
    if (response.ok && data && data.__notJson) {
      const error = new Error(data.error);
      error.status = response.status;
      throw error;
    }

    if (!response.ok) {
      const error = new Error(data.error || 'Произошла ошибка');
      // Статус и тело ответа нужны UI, например чтобы отличить 409 «дубликат файла»
      error.status = response.status;
      error.data = data;
      throw error;
    }

    return data;
  },

  get(path) { return this.request('GET', path); },
  post(path, body) { return this.request('POST', path, body); },
  put(path, body) { return this.request('PUT', path, body); },
  del(path) { return this.request('DELETE', path); },
  // `delete` — зарезервированное слово, но ключом объекта оно законно:
  // оставлено псевдонимом к `del`, чтобы вызовы API.delete(...) не падали
  // с «API.delete is not a function».
  delete(path) { return this.request('DELETE', path); },
  patch(path, body) { return this.request('PATCH', path, body); },
  getBlob(path) { return this.request('GET', path, null, true); },
  upload(path, formData) { return this.request('POST', path, formData); },

  // Auth
  async login(username, password) {
    const res = await fetch(this.baseUrl + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || 'Не удалось войти');
    this.setToken(data.token);
    this.setUser(data.user);
    return data;
  },

  logout() {
    this.removeToken();
    fetch(this.baseUrl + '/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  },
};
