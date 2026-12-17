#!/usr/bin/env python3
"""Сборка сайта завода «Атланта» из каталога CRM.

Источник данных — один: server/src/db/catalog/catalog.json и папка с фото.
Поэтому сайт не расходится с CRM: обновили каталог — пересобрали сайт.

    python3 site/build.py                 # собрать в site/dist
    python3 site/build.py --skip-images   # без пережатия фото (быстро)
    python3 site/build.py --out /tmp/site # в другую папку

Выкладка — сразу после сборки (подробности в site/publish.py):

    python3 site/build.py --publish                      # в $SITE_ROOT или /var/www/atlanta
    python3 site/build.py --publish /var/www/atlanta     # в папку, только изменившееся
    python3 site/build.py --publish ftp://user@host/www  # FTP, пароль из SITE_FTP_PASSWORD
    python3 site/build.py --publish root@host:/var/www --prune

Структура:
    site/content.json         тексты (правятся руками)
    site/static/              css, js, логотип
    site/build.py             этот файл
    site/dist/                результат (в git не коммитится)
"""
import argparse
import hashlib
import html
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / 'site'
STATIC = SITE / 'static'
CATALOG_DIR = ROOT / 'server' / 'src' / 'db' / 'catalog'
CATALOG_JSON = CATALOG_DIR / 'catalog.json'
FILES_DIR = CATALOG_DIR / 'files'

# ключ категории в каталоге → адрес раздела на сайте
CATEGORY_SLUGS = {
    'marker': 'gabaritnye-fonari',
    'rear': 'zadnie-fonari',
    'turn': 'ukazateli-povorota',
    'plate': 'fonz',
    'reverse': 'fzh',
    'fog': 'ptf',
    'brake': 'dst',
    'interior': 'plafony',
    'harness': 'zhguty',
    'connector': 'razemy',
    'accessory': 'prochee',
}
CATEGORY_ORDER = ['rear', 'marker', 'turn', 'plate', 'reverse', 'fog', 'brake',
                  'interior', 'harness', 'connector', 'accessory']

TRANSLIT = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
    'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
    'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
    'ф': 'f', 'х': 'h', 'ц': 'c', 'ч': 'ch', 'ш': 'sh', 'щ': 'sch', 'ъ': '',
    'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
}

# ---------------------------------------------------------------- утилиты


def esc(text):
    return html.escape(str(text or ''), quote=True)


def slugify(text):
    text = (text or '').lower().replace('ё', 'e')
    out = []
    for char in text:
        if char in TRANSLIT:
            out.append(TRANSLIT[char])
        elif char.isalnum():
            out.append(char)
        else:
            out.append('-')
    slug = re.sub(r'-{2,}', '-', ''.join(out)).strip('-')
    return re.sub(r'-+$', '', slug)


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def icon(name, size=16):
    """Простые иконки, чтобы не тянуть библиотеку."""
    paths = {
        'arrow': '<path d="M4 12h15M13 6l6 6-6 6"/>',
        'phone': '<path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3A2 2 0 0 1 18.5 20 16 16 0 0 1 4 5.5 2 2 0 0 1 6.5 3.5Z"/>',
        'mail': '<path d="M3 6h18v12H3z"/><path d="m3 7 9 6 9-6"/>',
        'search': '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
        'pin': '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
    }
    return (f'<svg class="arrow" width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" '
            f'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" '
            f'stroke-linejoin="round" aria-hidden="true">{paths.get(name, "")}</svg>')


# ---------------------------------------------------------------- тексты каталога

INTERNAL = [
    re.compile(r'\s*На странице каталога несколько вариантов исполнения[^.]*\.', re.I),
    re.compile(r'\s*Вариантов подключения:\s*\d+\.?', re.I),
    re.compile(r'\s*Потребител[ия][^\n]*', re.I),
]
PARAM_RE = re.compile(r'^(?P<key>[А-ЯЁA-Z][^:.]{2,44}?)\s*:\s*(?P<value>.+)$')

# ключи, которые в описаниях идут в одну строку: «… Основные: X. Дополнительные: Y. Длина: Z.»
INLINE_KEYS = ('Основные', 'Дополнительные', 'Длина', 'Питание', 'Мощность', 'Источник света',
               'Климатическое исполнение', 'Степень защиты', 'Напряжение питания', 'Габариты',
               'Материал', 'Цвет', 'Масса', 'Комплектация', 'Назначение')
INLINE_RE = re.compile(r'(?<=[.;])\s+(?=(?:' + '|'.join(INLINE_KEYS) + r')\s*:)')

# человеческие подписи для служебных ключей каталога
LABELS = {
    'основные': 'Разъём и контакты',
    'дополнительные': 'Кабель и комплектующие',
}
SENTENCE_SPLIT = re.compile(r'(?<=[.!?])\s+')


def split_top_level(text, seps=',;'):
    """Разделить перечисление, не заглядывая внутрь скобок.

    «2-х функциональный (габарит, светоотражатель), свет передний габаритный»
    — это два пункта, а не три: запятая внутри скобок относится к первому.
    """
    parts, buf, depth = [], [], 0
    for char in text or '':
        if char == '(':
            depth += 1
        elif char == ')':
            depth = max(0, depth - 1)
        if char in seps and depth == 0:
            parts.append(''.join(buf))
            buf = []
        else:
            buf.append(char)
    parts.append(''.join(buf))
    return [part.strip() for part in parts if part.strip()]


def clean_public(text):
    """Убрать из текста служебные пометки CRM, которые не для клиента."""
    text = text or ''
    for pattern in INTERNAL:
        text = pattern.sub('', text)
    return re.sub(r'\s{2,}', ' ', text).strip()


def clean_name(name):
    """Название позиции: типографика и расшифровка обрезанных слов из каталога."""
    name = ' '.join((name or '').split())
    name = re.sub(r'\.{2,}', '.', name)
    name = re.sub(r'\bроз\b', 'розеткой', name, flags=re.I)
    name = re.sub(r'(\d+)[- ]конт\.?$', r'\1-конт.', name)
    return name.strip()


def clean_mod_name(name):
    """Название исполнения без служебного «потребитель …» и прежнего артикула."""
    name = name or ''
    name = re.sub(r'^\s*арт\.?\s*[А-ЯA-Z]?\.?\d[\w./-]*\s*:\s*', '', name, flags=re.I)
    name = re.sub(r'[\s;,.]*потребител[ья].*$', '', name, flags=re.I | re.S)
    name = re.sub(r'\s{2,}', ' ', name).strip(' ;,.')
    if name and name[0].islower():
        name = name[0].upper() + name[1:]
    return name.rstrip('.')


def full_article(article, code, printed=None):
    """Полный артикул исполнения: «А.3776.001» + «02.02» → «А.3776.001-02.02».

    Если в каталоге записан печатный артикул (исполнения, где цвет входит в
    обозначение через точку — А.3731.023.1-01.00-150), он и берётся.
    """
    explicit = ' '.join((printed or '').split())
    if explicit:
        return explicit
    base = ' '.join((article or '').split())
    suffix = ' '.join((code or '').split())
    if not base:
        return suffix
    return f'{base}-{suffix}' if suffix else base


def parse_description(text):
    """Описание из каталога → блоки страницы товара."""
    blocks = {'lead': [], 'functions': [], 'features': [], 'params': [], 'notes': []}
    normalized = INLINE_RE.sub('\n', clean_public(text))
    for raw in normalized.split('\n'):
        line = raw.strip()
        if not line:
            continue
        if line.lower().startswith('функции:'):
            value = line.split(':', 1)[1]
            parts = [item.strip(' .') for item in split_top_level(value) if item.strip(' .')]
            # «освещение салонов автобусов, фургонов, специальной техники» —
            # это одна фраза с продолжением перечисления, а не три функции:
            # короткие куски («фургонов», «кабин», «багажников») склеиваем назад
            long_parts = sum(1 for part in parts if len(part.split()) >= 3)
            if len(parts) > 2 and long_parts / len(parts) < 0.6:
                blocks['functions'].append(' '.join(value.split()).strip(' .'))
            else:
                blocks['functions'] += parts
            continue
        if line.lower().startswith('особенности:'):
            blocks['features'] += [item.strip(' .') for item in
                                   split_top_level(line.split(':', 1)[1], ';') if item.strip(' .')]
            continue
        match = PARAM_RE.match(line)
        if match:
            key = match.group('key').strip()
            blocks['params'].append([LABELS.get(key.lower(), key), match.group('value').strip()])
            continue
        blocks['notes'].append(line)
    return blocks


def spec_rows(component):
    """Пары «параметр — значение» для таблицы характеристик."""
    specs = component.get('specs') or {}
    parsed = parse_description(component.get('description') or '')
    rows, seen, seen_values = [], set(), set()

    def add(label, value):
        if not value:
            return
        value = ' '.join(str(value).split()).strip(' .')
        key = label.lower()
        normalized = re.sub(r'[^0-9a-zа-яё]', '', value.lower())
        if key in seen or not value:
            return
        if normalized in seen_values:
            return
        # «длина 20 000–34 000 мм» и «20 000–34 000 мм» — одно и то же
        if any(len(normalized) > 5 and len(item) > 5 and normalized in item for item in seen_values):
            return
        seen.add(key)
        seen_values.add(normalized)
        rows.append((label, value))

    params = {key.lower(): (key, value) for key, value in parsed['params']}
    priority = [
        ('источник света', 'Источник света'),
        ('напряжение питания', 'Напряжение питания'),
        ('потребляемая мощность', 'Мощность'),
        ('мощность', 'Мощность'),
        ('степень защиты', 'Степень защиты'),
        ('диапазон рабочих температур', 'Диапазон рабочих температур'),
        ('климатическое исполнение', 'Климатическое исполнение'),
        ('цветовая температура', 'Цветовая температура'),
        ('световой поток', 'Световой поток'),
        ('диаметр', 'Диаметр'),
        ('габариты', 'Габариты'),
        ('масса', 'Масса'),
        ('комплектация', 'Комплектация'),
    ]
    for key, label in priority:
        if key in params:
            add(label, params[key][1])

    if not any(label == 'Напряжение питания' for label, _ in rows):
        add('Напряжение питания', specs.get('voltage'))
    if not any(label == 'Степень защиты' for label, _ in rows):
        add('Степень защиты', specs.get('protection'))
    if not any(label == 'Диапазон рабочих температур' for label, _ in rows):
        add('Диапазон рабочих температур', specs.get('temperature'))
    if not any(label == 'Мощность' for label, _ in rows):
        power = specs.get('power') or []
        add('Мощность', '; '.join(power) if isinstance(power, list) else power)
    add('Цветовая температура', specs.get('color_temperature'))
    add('Световой поток', specs.get('luminous_flux'))
    if not any(key.lower() == 'длина' for key, _ in parsed['params']):
        add('Габариты', specs.get('dimensions'))

    for key, value in parsed['params']:
        if key.lower() in {item[0].lower() for item in priority}:
            continue
        add(key, value)

    return rows


def plural(count, forms):
    """Русская форма слова для числа: plural(3, ('позиция', 'позиции', 'позиций'))."""
    rest100 = count % 100
    rest10 = count % 10
    if 11 <= rest100 <= 14:
        return forms[2]
    if rest10 == 1:
        return forms[0]
    if 2 <= rest10 <= 4:
        return forms[1]
    return forms[2]


def counts(component_count, modification_count):
    """«187 позиций, 964 исполнения» — формы слов по числам."""
    return (f'{component_count} {plural(component_count, ("позиция", "позиции", "позиций"))}, '
            f'{modification_count} '
            f'{plural(modification_count, ("исполнение", "исполнения", "исполнений"))}')


def localize_counts(value, component_count, modification_count):
    """Числа каталога в текстах content.json: «214 позиций» → «191 позиция».

    Работает с любым числом в исходнике, поэтому тексты не устаревают при
    изменении каталога; плитки со счётчиками берут число из catalog.json.
    """
    positions = f'{component_count} ' + plural(component_count, ('позиция', 'позиции', 'позиций'))
    modifications = (f'{modification_count} ' +
                     plural(modification_count, ('исполнение', 'исполнения', 'исполнений')))
    if isinstance(value, dict):
        result = {key: localize_counts(item, component_count, modification_count)
                  for key, item in value.items()}
        label = str(result.get('label') or '')
        if 'позиц' in label:
            result['value'] = str(component_count)
        elif 'исполнен' in label:
            result['value'] = str(modification_count)
        return result
    if isinstance(value, list):
        return [localize_counts(item, component_count, modification_count) for item in value]
    if isinstance(value, str):
        value = re.sub(r'\b\d+\s+позици[яий]\b', positions, value)
        value = re.sub(r'\b\d+\s+исполнени[яей]\b', modifications, value)
        return value
    return value


def clip(text, limit):
    """Обрезать по границе слова, чтобы заголовок влезал в выдачу."""
    text = ' '.join((text or '').split())
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(' ', 1)[0].rstrip(' ,;:.—-(')
    return cut + '…'


def lead_text(component):
    """Короткий лид карточки: описание без повтора названия и служебных строк."""
    parsed = parse_description(component.get('description') or '')
    name = (component.get('name') or '').strip()
    parts = [line for line in parsed['notes']
             if line.lower().rstrip('.') != name.lower().rstrip('.')
             and not line.lower().startswith('питание ')]
    text = clean_name(' '.join(parts).strip())
    if text.lower().startswith(name.lower()):
        text = text[len(name):].lstrip(' .—–,;-')
    if text.lower().rstrip('.') == name.lower().rstrip('.'):
        text = ''
    return text


# ---------------------------------------------------------------- фото

IMAGE_SIZES = (640, 1280)


def build_images(components, out_dir, skip=False, categories=None):
    """Пережать фото в два размера: карточки и галерея."""
    img_dir = out_dir / 'img'
    img_dir.mkdir(parents=True, exist_ok=True)
    # Отпечатки исходников — вне папки сборки: в веб-корень они не нужны.
    cache_dir = Path(__file__).resolve().parent / '.image-cache'
    cache_dir.mkdir(parents=True, exist_ok=True)
    names = set()
    for component in components:
        names.update(component.get('images') or [])
        for mod in component.get('modifications') or []:
            names.update(mod.get('images') or [])

    names.update(c['site_cover'] for c in (categories or []) if c.get('site_cover'))
    made = 0
    dims = {}
    if skip:
        # без пережатия: оригиналы под именами, которые ждёт разметка, — страницу
        # можно собрать и посмотреть, даже если Pillow не установлен
        for name in sorted(names):
            source = FILES_DIR / name
            if not source.exists():
                continue
            for width in IMAGE_SIZES:
                shutil.copy2(source, img_dir / f'{Path(name).stem}-{width}.jpg')
            made += 1
        return made, names, dims

    from PIL import Image, ImageOps

    for name in sorted(names):
        source = FILES_DIR / name
        if not source.exists():
            continue
        # Отпечаток исходника: сравнение по mtime обманывает, когда файл
        # приезжает с сервера (git checkout, rsync, распаковка) со старым
        # временем — тогда пережатие пропускается и на сайте остаётся
        # прежняя картинка под тем же именем.
        source_stamp = f'{source.stat().st_size}-{int(source.stat().st_mtime)}'
        for width in IMAGE_SIZES:
            target = img_dir / f'{Path(name).stem}-{width}.jpg'
            stamp = cache_dir / f'{Path(name).stem}-{width}.src'
            if (target.exists() and target.stat().st_mtime >= source.stat().st_mtime
                    and stamp.exists() and stamp.read_text(encoding='utf-8') == source_stamp):
                continue
            try:
                with Image.open(source) as image:
                    image = ImageOps.exif_transpose(image).convert('RGB')
                    ratio = width / image.width
                    if ratio < 1:
                        image = image.resize((width, max(1, round(image.height * ratio))),
                                             Image.LANCZOS)
                    elif width == IMAGE_SIZES[0] and image.width < width:
                        pass
                    image.save(target, 'JPEG', quality=82, optimize=True, progressive=True)
                    dims[target.name] = image.size
                # отпечаток пишем после успешного сохранения: следующий сбор
                # увидит, что пережимать нечего
                stamp.write_text(source_stamp, encoding='utf-8')
                made += 1
            except Exception as error:                    # noqa: BLE001 — фото не критично
                print(f'  ! {name} ({width}): {error}')
    return made, names, dims


def cover(component):
    """Обложка позиции: первое фото галереи, иначе поле image (так заводит CRM)."""
    images = component.get('images') or []
    return images[0] if images else component.get('image')


def has_gisp(component):
    """Изделие внесено в реестр ГИСП — на сайте получает отметку «Сделано в России».

    Поле заполняется в карточке позиции в CRM (ссылка на запись в реестре) и
    переносится в catalog.json скриптом scripts/catalog/export_gisp.js.
    """
    return bool(str(component.get('gisp_url') or '').strip())


def gallery_images(component, files_dir=None):
    """Фото карточки: галерея изделия + снимки исполнений (комплектов) без повторов.

    Повторы ловим и по имени, и по содержимому: у вариантов одного исполнения
    поставщик кладёт один и тот же снимок под разными именами.
    """
    images, names, digests = [], set(), set()

    def add(name):
        if not name or name in names:
            return
        names.add(name)
        if files_dir:
            path = files_dir / name
            try:
                digest = hashlib.md5(path.read_bytes()).hexdigest()
            except OSError:
                digest = None
            if digest:
                if digest in digests:
                    return
                digests.add(digest)
        images.append(name)

    # обложка: у части позиций фото заведено только в поле image (так его
    # показывает CRM), а массив images пуст — без этого карточка была «без фото»
    add(component.get('image'))
    for name in component.get('images') or []:
        add(name)
    for mod in component.get('modifications') or []:
        for name in mod.get('images') or []:
            add(name)
    return images


def thumbs_title(component, mod):
    """Подпись миниатюры: обычное фото изделия или снимок исполнения."""
    if not mod:
        return component['name']
    article = full_article(component['article'], mod.get('code'), mod.get('full_article'))
    return f'Фото исполнения {article}'


def mod_photo_map(component, images, files_dir):
    """Снимки исполнений → фото галереи изделия.

    Часть снимков исполнений побайтно совпадает с фото изделия — в галерее
    остаётся один экземпляр, а из таблицы исполнений надо вести к нему же.
    """
    alias = {name: name for name in images}
    digests = {}
    for name in images:
        try:
            digests.setdefault(hashlib.md5((files_dir / name).read_bytes()).hexdigest(), name)
        except OSError:
            continue
    for mod in component.get('modifications') or []:
        for name in mod.get('images') or []:
            if name in alias:
                continue
            try:
                digest = hashlib.md5((files_dir / name).read_bytes()).hexdigest()
            except OSError:
                continue
            if digest in digests:
                alias[name] = digests[digest]
    return alias


def mod_photo_list(mod, mod_article, image_index, alias):
    """Снимки исполнения, которые есть в галерее изделия: [(файл, подпись)]."""
    photos, seen = [], set()
    for name in mod.get('images') or []:
        target = alias.get(name)
        if target and target in image_index and target not in seen:
            seen.add(target)
            photos.append((target, mod_article))
    return photos


def mod_photo_buttons(mod, mod_article, image_index, alias, limit=3):
    """Миниатюры в строке исполнения: клик открывает галерею его снимков.

    Снимков бывает больше, чем помещается в строке. Лишние остаются в
    разметке скрытыми (--extra), чтобы галерея знала о них и листала все.
    """
    photos = mod_photo_list(mod, mod_article, image_index, alias)
    if not photos:
        return '<span class="mods__nophoto" aria-hidden="true">—</span>'
    buttons = ''.join(
        f'<button type="button" class="mods__photo'
        f'{" mods__photo--extra" if index >= limit else ""}" '
        f'data-photo-src="{image_src(name, 1280)}" data-photo-alt="{esc(alt)}" '
        f'data-photo-index="{index}" '
        f'aria-label="Фото {index + 1} исполнения {esc(alt)}">'
        f'<img src="{image_src(name, 640)}" alt="" loading="lazy"></button>'
        for index, (name, alt) in enumerate(photos))
    more = (f'<span class="mods__more">+{len(photos) - limit}</span>'
            if len(photos) > limit else '')
    return f'<span class="mods__photos">{buttons}{more}</span>'


def image_src(name, width=640):
    return f'/img/{Path(name).stem}-{width}.jpg'


def size_attrs(dims, name, width):
    """width/height из реального файла — чтобы страница не дёргалась при загрузке."""
    dims_for_file = dims.get(f'{Path(name).stem}-{width}.jpg')
    return f' width="{dims_for_file[0]}" height="{dims_for_file[1]}"' if dims_for_file else ''


# ---------------------------------------------------------------- каркас

def asset_version(rel_path):
    """Короткий хэш файла для ссылки: ?v=xxxxxxxx.

    Статика отдаётся без версии в имени, поэтому браузер держит старый CSS
    и после выкладки показывает страницу с прежними стилями. Смена хэша
    меняет адрес — посетитель сразу получает новую вёрстку.
    """
    path = STATIC / rel_path
    if not path.exists():
        return ''
    return hashlib.sha1(path.read_bytes()).hexdigest()[:8]


class Site:
    def __init__(self, content, catalog, out_dir, dims=None):
        self.content = content
        self.dims = dims or {}
        self.catalog = catalog
        self.out = out_dir
        self.files_dir = FILES_DIR
        self.site = content['site']
        self.components = catalog['components']
        self.categories = {item['key']: item for item in catalog['categories']}
        self.by_slug = {}
        for component in self.components:
            component['name'] = clean_name(component.get('name'))
            component['_slug'] = slugify(component['article'])
            component['_cat_slug'] = CATEGORY_SLUGS.get(component['category'], 'prochee')
            component['_url'] = f"/catalog/{component['_cat_slug']}/{component['_slug']}/"
            self.by_slug[component['_slug']] = component
        # семейство, разделённое по стороне: обзорная страница на прежнем
        # адресе изделия и ссылки на стороны из карточек
        self.family_pages = []
        self.families_by_article = {}
        self.siblings = {}
        for family in catalog.get('families') or []:
            children = [item for item in self.components if item.get('split_from') == family['article']]
            if not children:
                continue
            order = {'front': 0, 'rear': 1, 'side': 2}
            children.sort(key=lambda item: order.get(item.get('side'), 9))
            record = dict(family)
            record['_children'] = children
            record['_cat_slug'] = CATEGORY_SLUGS.get(family['category'], 'prochee')
            record['_slug'] = slugify(family['article'])
            record['_url'] = f"/catalog/{record['_cat_slug']}/{record['_slug']}/"
            self.family_pages.append(record)
            self.families_by_article[family['article']] = record
            for child in children:
                self.siblings[child['article']] = [item for item in children if item is not child]

        self.gisp_components = [item for item in self.components if has_gisp(item)]
        self.counts_text = counts(len(self.components),
                                  sum(len(item.get('modifications') or []) for item in self.components))
        self.category_counts = {}
        for component in self.components:
            key = component['category']
            self.category_counts[key] = self.category_counts.get(key, 0) + 1

    # ------------------------------------------------------------ общий каркас
    def metrika(self):
        """Код Яндекс.Метрики. Пустой `metrika_id` в content.json — счётчика нет.

        Настройки подобраны под статический сайт-витрину:
          • ssr не включаем — страницы отдаются готовым HTML, серверного
            рендеринга нет, и Метрика может потерять первый хит;
          • ecommerce не включаем — на сайте нет dataLayer и корзины заказов,
            только заявки (для них цель lead_sent в site.js);
          • webvisor включён, но поля формы размечены ym-hide-content —
            видно, что человек заполняет, но не что именно;
          • trackHash и clickmap — карта кликов и переходы по #якорям.
        """
        counter = str(self.site.get('metrika_id') or '').strip()
        if not counter:
            return ''
        return f'''<!-- Yandex.Metrika counter -->
<script>(function(m,e,t,r,i,k,a){{m[i]=m[i]||function(){{(m[i].a=m[i].a||[]).push(arguments)}};
m[i].l=1*new Date();for(var j=0;j<document.scripts.length;j++){{if(document.scripts[j].src===r){{return;}}}}
k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)}})
(window,document,'script','https://mc.yandex.ru/metrika/tag.js','ym');
window.__metrikaId={counter};
ym({counter},'init',{{webvisor:true,trackHash:true,clickmap:true,
referrer:document.referrer,url:location.href,
accurateTrackBounce:true,trackLinks:true}});</script>
<noscript><div><img src="https://mc.yandex.ru/watch/{counter}"
style="position:absolute;left:-9999px" alt=""></div></noscript>
<!-- /Yandex.Metrika counter -->'''

    def head(self, title, description, canonical, og_image='', extra=''):
        full_title = title if 'АТЛАНТА' in title else f'{title} — АТЛАНТА'
        image = og_image or '/static/img/logo.png'
        robots = '<meta name="robots" content="noindex">' if canonical == '/404.html' else ''
        return f'''<!doctype html>
<html lang="ru" class="no-js">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(full_title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(self.site['domain'] + canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="АТЛАНТА">
<meta property="og:title" content="{esc(full_title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:url" content="{esc(self.site['domain'] + canonical)}">
<meta property="og:image" content="{esc(self.site['domain'] + image)}">
<meta name="theme-color" content="#2161a0">
{robots}
<link rel="icon" href="/static/img/favicon-64.png" type="image/png" sizes="64x64">
<link rel="apple-touch-icon" href="/static/img/favicon-180.png" sizes="180x180">
<link rel="stylesheet" href="/static/css/site.css?v={asset_version('css/site.css')}">
<script>document.documentElement.className = "js";</script>
{extra}
{self.metrika()}
</head>
<body>
<a class="skip" href="#main">Перейти к содержанию</a>
'''

    def logo(self, href='/'):
        return f'''<a class="logo" href="{href}" aria-label="АТЛАНТА — на главную">
  <img class="logo__mark" src="/static/img/logo-mark.png" alt="" width="34" height="38">
  <span class="logo__text">
    <span class="logo__name">АТЛАНТА</span>
    <span class="logo__sub">светотехника и жгуты</span>
  </span>
</a>'''

    @staticmethod
    def active(key, current):
        return ' aria-current="true"' if key == current else ''

    def header(self, current=''):
        nav_items = [
            ('/catalog/', 'Каталог', 'catalog'),
            ('/about/', 'О компании', 'about'),
            ('/made-in-russia/', 'Сделано в России', 'russia'),
            ('/certificates/', 'Сертификаты', 'certificates'),
            ('/delivery/', 'Условия работы', 'delivery'),
            ('/contacts/', 'Контакты', 'contacts'),
        ]
        links = ''.join(
            f'<a href="{href}"{self.active(key, current)}>{label}</a>'
            for href, label, key in nav_items)
        contacts = self.content['contacts']
        return f'''<header class="site-header">
  <div class="wrap site-header__inner">
    {self.logo()}
    <nav class="nav" data-open="false" aria-label="Основная навигация">{links}</nav>
    <div class="header-actions">
      <a class="header-phone" href="tel:{esc(contacts['phone_href'])}">{esc(contacts['phone'])}
        <span>Пн–Пт 9–18</span></a>
      <a class="request-pill" href="/#request" data-basket-pill hidden>
        Заявка<span data-basket-count>0</span>
      </a>
      <a class="btn btn--primary btn--sm" href="/#request">Запросить цену</a>
      <button class="burger" type="button" aria-label="Меню" aria-expanded="false"><span></span></button>
    </div>
  </div>
</header>
'''

    def cookie_note(self):
        """Плашка про cookie и аналитику.

        Показывается один раз: выбор хранится в localStorage. В HTML плашка
        не скрыта — иначе при выключенном JS её не увидеть вовсе. Скрипт
        сразу убирает её, если посетитель уже нажал «Понятно»; он же стоит
        после разметки, поэтому мигания нет.
        """
        return '''<div class="cookie-note" id="cookie-note">
  <div class="cookie-note__text">
    Сайт использует cookie для работы интерфейса и Яндекс.Метрику для
    статистики. Продолжая смотреть сайт, вы соглашаетесь с
    <a href="/privacy/">политикой обработки данных</a>.
  </div>
  <button type="button" class="cookie-note__ok" data-cookie-ok>Понятно</button>
</div>
<script>
(function(){
  // Плашка живёт без site.js: он с defer и может не успеть к первой отрисовке
  var box = document.getElementById('cookie-note');
  if (!box) return;
  var accepted = false;
  try { accepted = localStorage.getItem('cookie-ok') === '1'; }
  catch (e) { /* приватный режим: localStorage недоступен — покажем */ }
  if (accepted) { box.remove(); return; }
  box.addEventListener('click', function (event) {
    if (!event.target.closest('[data-cookie-ok]')) return;
    box.remove();
    try { localStorage.setItem('cookie-ok', '1'); } catch (e) {}
  });
})();
</script>'''

    def footer(self):
        contacts = self.content['contacts']
        emails = ''.join(
            f'<a href="mailto:{esc(item)}">{esc(item)}</a>'
            for item in contacts['emails'])
        catalog_links = ''.join(
            f'<a href="/catalog/{CATEGORY_SLUGS[key]}/">{esc(self.categories[key]["name"])}</a>'
            for key in CATEGORY_ORDER if key in self.categories)
        requisites = ''
        if self.site.get('requisites'):
            requisites = f'<div>{esc(self.site["requisites"])}</div>'
        return f'''<footer class="site-footer">
  <div class="wrap">
    <div class="footer__grid">
      <div class="footer__brand">
        {self.logo()}
        <p class="footer__about">Российский производитель автомобильной светотехники,
          электрожгутовой продукции и разъёмов. С {esc(self.site['founded'])} года.
          Производство — Липецкая область.</p>
      </div>
      <div>
        <div class="footer__title">Каталог</div>
        <div class="footer__list">{catalog_links}</div>
      </div>
      <div>
        <div class="footer__title">Контакты</div>
        <div class="footer__list">
          <a href="tel:{esc(contacts['phone_href'])}">{esc(contacts['phone'])}</a>
          {emails}
        </div>
      </div>
      <div>
        <div class="footer__title">Производство</div>
        <div class="footer__list">
          <span>{esc(contacts['production']['address'])}</span>
          <a href="{esc(contacts['telegram'])}" rel="noopener">Telegram</a>
          <a href="{esc(contacts['whatsapp'])}" rel="noopener">WhatsApp</a>
          <a href="{esc(contacts['max'])}" rel="noopener">MAX</a>
        </div>
      </div>
    </div>
    <div class="footer__bottom">
      <div>© {esc(self.site['legal_name'])}. Все права защищены.</div>
      {requisites}
      <div><a href="/privacy/">Политика обработки персональных данных</a></div>
    </div>
  </div>
</footer>
{self.cookie_note()}
<script src="/static/js/site.js?v={asset_version('js/site.js')}" defer></script>
</body>
</html>
'''

    def redirect_page(self, component, old_article):
        """Заглушка на прежний артикул: он стал исполнением изделия.

        Старые ссылки (каталоги дилеров, распечатки) ведут сюда; страница
        ведёт на карточку изделия и не попадает в sitemap.
        """
        target = component['_url']
        title = f'{old_article} — теперь {component["article"]}'
        body = f"""<section class="section">
  <div class="container">
    <h1>{esc(old_article)}</h1>
    <p class="lead">Артикул стал исполнением изделия
       <a href="{target}"><strong>{esc(component['article'])}</strong> — {esc(component['name'])}</a>.</p>
    <p><a class="btn" href="{target}">Перейти к изделию и списку исполнений</a></p>
  </div>
</section>"""
        html = self.page(title, f'{old_article} — исполнение изделия {component["article"]}.',
                         target, body, current='catalog')
        meta = f'<meta http-equiv="refresh" content="0; url={target}">'
        return html.replace('</head>', f'  {meta}\n</head>', 1)

    def page(self, title, description, canonical, body, current='', schemas=None,
             og_image=''):
        """Страница целиком."""
        extra = ''.join(self.ld(item) for item in (schemas or []))
        return (self.head(title, description, canonical, og_image=og_image, extra=extra) + self.header(current) +
                f'<main id="main">{body}</main>\n' + self.footer())

    # ------------------------------------------------------------ микроразметка
    @staticmethod
    def ld(data):
        payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
        return f'<script type="application/ld+json">{payload}</script>'

    def schema_breadcrumbs(self, items):
        return {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            'itemListElement': [
                {'@type': 'ListItem', 'position': index + 1, 'name': label,
                 'item': self.site['domain'] + (href or '')}
                for index, (label, href) in enumerate(items)],
        }

    def schema_organization(self):
        contacts = self.content['contacts']
        production = contacts['production']['address']
        return {
            '@context': 'https://schema.org',
            '@type': 'Organization',
            'name': self.site['legal_name'],
            'alternateName': self.site['name'],
            'url': self.site['domain'],
            'logo': self.site['domain'] + '/static/img/logo.png',
            'foundingDate': str(self.site['founded']),
            'description': self.content['about']['paragraphs'][0],
            'address': {'@type': 'PostalAddress', 'addressCountry': 'RU',
                        'addressRegion': 'Липецкая область', 'addressLocality': 'с. Московка',
                        'streetAddress': 'ул. Центральная, 53'},
            'contactPoint': [
                {'@type': 'ContactPoint', 'contactType': 'sales',
                 'telephone': contacts['phone'], 'email': contacts['email'],
                 'areaServed': 'RU', 'availableLanguage': 'ru'}],
            'sameAs': [item for item in (contacts['telegram'], contacts['whatsapp'],
                                         contacts['max']) if item],
        }

    def schema_product(self, component):
        images = gallery_images(component, self.files_dir)
        category = self.categories.get(component['category'], {})
        data = {
            '@context': 'https://schema.org',
            '@type': 'Product',
            'name': component['name'],
            'sku': component['article'],
            'mpn': component['article'],
            'url': self.site['domain'] + component['_url'],
            'brand': {'@type': 'Brand', 'name': self.site['name']},
            'manufacturer': {'@type': 'Organization', 'name': self.site['legal_name']},
        }
        if has_gisp(component):
            data['countryOfOrigin'] = {'@type': 'Country', 'name': 'Россия'}
        description = ' '.join(lead_text(component).split())[:300]
        if description:
            data['description'] = description
        if category:
            data['category'] = category['name']
        if images:
            data['image'] = [self.site['domain'] + image_src(name, 1280) for name in images[:6]]
        return data

    def schema_faq(self):
        return {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            'mainEntity': [{'@type': 'Question', 'name': item['q'],
                            'acceptedAnswer': {'@type': 'Answer', 'text': item['a']}}
                           for item in self.content['faq']],
        }

    def write(self, path, html_text):
        target = self.out / path.lstrip('/')
        if path.endswith('/'):
            target = target / 'index.html'
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(html_text, encoding='utf-8')

    # ------------------------------------------------------------ общие блоки
    def request_block(self, article=''):
        data = self.content['request']
        contacts = self.content['contacts']
        fields = data['fields']
        input_html = []
        for field in fields:
            if field['type'] == 'textarea':
                input_html.append(
                    f'<div class="field"><label for="f-{field["name"]}">{esc(field["label"])}</label>'
                    f'<textarea class="ym-hide-content" id="f-{field["name"]}" name="{field["name"]}" '
                    f'placeholder="Например: нужен фонарь под прицеп, 5-контактный разъём"></textarea></div>')
            else:
                required = ' required' if field.get('required') else ''
                input_html.append(
                    f'<div class="field"><label for="f-{field["name"]}">{esc(field["label"])}</label>'
                    f'<input class="ym-hide-content" id="f-{field["name"]}" name="{field["name"]}" '
                    f'type="{field["type"]}"{required}></div>')
        fields_html = input_html[0] if input_html else ''
        rest = ''.join(input_html[1:])
        return f'''<section class="section" id="request">
  <div class="wrap">
    <div class="request">
      <div>
        <h2>{esc(data['title'])}</h2>
        <p>{esc(data['text'])}</p>
        <div class="request__contacts">
          <div><span>Телефон</span><a href="tel:{esc(contacts['phone_href'])}">{esc(contacts['phone'])}</a></div>
          <div class="request__mail"><span>Почта</span>
            {''.join(f'<a href="mailto:{esc(item)}">{esc(item)}</a>' for item in contacts['emails'])}
          </div>
          <div><span>Telegram</span><a href="{esc(contacts['telegram'])}" rel="noopener">@edchek</a></div>
          <div><span>MAX</span><a href="{esc(contacts['max'])}" rel="noopener">Написать в MAX</a></div>
        </div>
      </div>
      <form class="form" data-request-form data-endpoint="{esc(self.site.get('form_endpoint') or '')}"
            data-mailto="{esc(contacts['email'])}" data-article="{esc(article)}" novalidate>
        <div class="form__row">{fields_html}</div>
        {rest}
        <div class="form__basket" data-basket-slots hidden></div>
        <div class="form__files">
          <label class="form__files-label" for="f-files">📎 Фото детали или схема <span>до 5 файлов, 10 МБ каждый</span></label>
          <input id="f-files" name="files" type="file" multiple
                 accept=".jpg,.jpeg,.png,.webp,.heic,.heif,.pdf">
          <div class="form__files-list" data-files-list></div>
        </div>
        <div class="honeypot"><label>Компания<input name="company" tabindex="-1" autocomplete="off"></label></div>
        <input type="hidden" name="items" data-basket-input value="">
        <button class="btn btn--accent" type="submit">{esc(data['button'])} {icon('arrow')}</button>
        <div class="form__note" data-form-note></div>
        <p class="form__consent">{esc(data['consent']).replace('политикой обработки персональных данных', '<a href="/privacy/">политикой обработки персональных данных</a>')}</p>
      </form>
    </div>
  </div>
</section>
'''

    def featured_components(self, limit=8):
        """Позиции для слайдера на главной: по одной из разных разделов.

        Раньше брались просто первые по числу фотографий — почти весь ряд
        оказывался из задних фонарей одного семейства. Теперь обходим разделы
        по кругу: сначала лучшая позиция каждого раздела, затем вторая и так
        далее, пока не наберём limit.
        """
        pools = {}
        for item in self.components:
            if not (item.get('images') or item.get('image')):
                continue
            if item['category'] == 'accessory':
                continue  # чехлы и крепёж — не витрина
            pools.setdefault(item['category'], []).append(item)
        for items in pools.values():
            items.sort(key=lambda item: (-len(item.get('images') or []),
                                         -len(item.get('modifications') or [])))
        picked = []
        depth = 0
        while len(picked) < limit and any(len(items) > depth for items in pools.values()):
            for key in CATEGORY_ORDER:
                items = pools.get(key) or []
                if len(items) > depth and len(picked) < limit:
                    picked.append(items[depth])
            depth += 1
        return picked

    def product_card(self, component, lazy=True):
        images = component.get('images') or []
        if not images and component.get('image'):
            images = [component['image']]
        if images:
            media = (f'<img src="{image_src(images[0], 640)}" alt="{esc(component["name"])}" '
                     f'loading="{"lazy" if lazy else "eager"}"'
                     f'{size_attrs(self.dims, images[0], 640)}>')
        else:
            media = '<span class="product-card__noimg">Фото по запросу</span>'
        chips = []
        specs = component.get('specs') or {}
        if specs.get('protection'):
            chips.append(f'<span class="chip chip--accent">{esc(specs["protection"].split()[0])}</span>')
        if specs.get('voltage'):
            chips.append(f'<span class="chip">{esc(specs["voltage"])}</span>')
        mods = len(component.get('modifications') or [])
        if mods:
            chips.append(f'<span class="chip">{mods} исполн.</span>')
        # поиск по карточке: артикул и название изделия + коды и названия исполнений,
        # иначе «А.3776.001-02.02» с прайса на сайте не находится
        mods_text = []
        for mod in component.get('modifications') or []:
            mods_text.append(full_article(component['article'], mod.get('code'), mod.get('full_article')))
            # длинные описания в поисковом атрибуте не нужны — только начало
            mods_text.append(clean_mod_name(mod.get('name'))[:80])
        search_text = re.sub(r'\s+', ' ', ' '.join([
            component['article'], component['name'], clean_public(component.get('description')),
            ' '.join(text for text in mods_text if text)]))
        russia = ('<span class="russia-badge" title="Изделие внесено в реестр ГИСП">'
                  'Сделано в России</span>' if has_gisp(component) else '')
        return f'''<a class="product-card" href="{component['_url']}"
   data-search-text="{esc(search_text)}">
  <div class="product-card__media">{media}{russia}</div>
  <div class="product-card__body">
    <div class="product-card__article">{esc(component['article'])}</div>
    <div class="product-card__name">{esc(component['name'])}</div>
    <div class="product-card__meta">{''.join(chips)}</div>
  </div>
</a>'''

    def category_card(self, key):
        category = self.categories.get(key)
        if not category:
            return ''
        slug = CATEGORY_SLUGS.get(key, 'prochee')
        count = self.category_counts.get(key, 0)
        photo = category.get('site_cover') or next((cover(item) for item in self.components
                      if item['category'] == key and cover(item)), None)
        media = (f'<img src="{image_src(photo, 640)}" alt="" loading="lazy"'
                 f'{size_attrs(self.dims, photo, 640)}>'
                 if photo else '')
        empty = '' if photo else ' cat-card__media--empty'
        ending = plural(count, ('позиция', 'позиции', 'позиций'))
        return f'''<a class="cat-card" href="/catalog/{slug}/">
  <div class="cat-card__media{empty}">{media}</div>
  <div class="cat-card__body">
    <div>
      <div class="cat-card__title">{esc(category['name'])}</div>
      <div class="cat-card__count">{count} {ending}</div>
    </div>
    <span class="cat-card__arrow">{icon('arrow', 15)}</span>
  </div>
</a>'''

    def crumbs(self, items):
        parts = []
        for index, (label, href) in enumerate(items):
            if href and index < len(items) - 1:
                parts.append(f'<a href="{href}">{esc(label)}</a>')
            else:
                parts.append(f'<span aria-current="page">{esc(label)}</span>')
        return f'<nav class="crumbs wrap" aria-label="Хлебные крошки">{"<span>/</span>".join(parts)}</nav>'

    def toolbar(self, categories, current, total):
        tabs = ''.join(
            f'<a href="/catalog/{CATEGORY_SLUGS[key]}/"{self.active(key, current)}>'
            f'{esc(self.categories[key]["name"])}</a>'
            for key in CATEGORY_ORDER if key in self.categories)
        return f'''<div class="catalog-toolbar">
  <div class="wrap catalog-toolbar__inner">
    <label class="search">{icon('search')}
      <span class="sr-only">Поиск по артикулу или названию</span>
      <input type="search" placeholder="Артикул или название — например, 3776.005" data-catalog-search>
    </label>
    <div class="cat-tabs">
      <a href="/catalog/"{self.active("", current or "")}>Все разделы</a>
      {tabs}
    </div>
    <div class="result-count" data-result-count>Всего: {total}</div>
  </div>
</div>'''

    # ------------------------------------------------------------ страницы
    def index(self):
        content = self.content
        hero = content['hero']

        captions = ['Производственный цех', 'Сборка фонарей', 'Готовые фонари',
                    'Изготовление жгутов', 'Кабельное производство',
                    'Производственная линия', 'Цех кабельной продукции']
        hero_html = ''.join(
            f'<img class="hero__slide{" is-active" if i == 0 else ""}" '
            f'src="/static/img/production/factory-{i + 1}.jpg" '
            f'alt="{esc(caption)}" width="1568" height="1176" '
            f'{"fetchpriority=high" if i == 0 else "loading=lazy"}>'
            for i, caption in enumerate(captions))
        hero_caption = 'Производство «Атланта»'

        stats = ''.join(f'<div class="stat"><div class="stat__value">{esc(item["value"])}</div>'
                        f'<div class="stat__label">{esc(item["label"])}</div></div>'
                        for item in content['stats'])

        badges = ''.join(
            f'<a class="badge badge--link" href="/made-in-russia/">{esc(item)} {icon("arrow", 12)}</a>'
            if item.strip().lower() == 'сделано в россии' else f'<span class="badge">{esc(item)}</span>'
            for item in hero['badges'])

        categories = ''.join(self.category_card(key) for key in CATEGORY_ORDER)

        advantages = ''.join(
            f'<div class="adv" data-reveal><div class="adv__num">0{index + 1}</div>'
            f'<h3>{esc(item["title"])}</h3><p>{esc(item["text"])}</p></div>'
            for index, item in enumerate(content['advantages']))

        apps = ''.join(f'<div class="app-card" data-reveal><h3>{esc(item["title"])}</h3>'
                       f'<p>{esc(item["text"])}</p></div>'
                       for item in content['applications'])

        featured = self.featured_components()
        featured_html = ''.join(self.product_card(item) for item in featured)

        about = content['about']
        about_paragraphs = ''.join(f'<p>{esc(text)}</p>' for text in about['paragraphs'])
        facts = ''.join(f'<div class="fact"><div class="fact__value">{esc(item["value"])}</div>'
                        f'<div class="fact__label">{esc(item["label"])}</div></div>'
                        for item in about['facts'])

        certs = ''.join(
            f'<div class="cert"><div class="cert__title">{esc(item["title"])}</div>'
            f'<div class="cert__number">{esc(item["number"])}</div>'
            f'<p class="cert__text">{esc(item["text"])}</p></div>'
            for item in content['certificates'])

        faq = ''.join(f'<details><summary>{esc(item["q"])}</summary><p>{esc(item["a"])}</p></details>'
                      for item in content['faq'])

        body = f'''
<section class="hero">
  <div class="wrap hero__grid">
    <div>
      <div class="eyebrow">{esc(hero['eyebrow'])}</div>
      <h1>{esc(hero['title'])}</h1>
      <p class="hero__lead">{esc(hero['lead'])}</p>
      <div class="hero__cta">
        <a class="btn btn--primary" href="{esc(hero['primary']['href'])}">{esc(hero['primary']['label'])} {icon('arrow')}</a>
        <a class="btn btn--ghost" href="{esc(hero['secondary']['href'])}">{esc(hero['secondary']['label'])}</a>
      </div>
      <div class="badges">{badges}</div>
    </div>
    <div class="hero__media">
      <div class="hero__visual" data-hero-gallery>
        {hero_html}
        <button class="hero__control hero__control--prev" type="button" aria-label="Предыдущее фото">‹</button>
        <button class="hero__control hero__control--next" type="button" aria-label="Следующее фото">›</button>
      </div>
      <div class="hero__caption"><b>{esc(hero_caption)}</b><span>Своё производство</span></div>
    </div>
  </div>
</section>

<section class="stat-band">
  <div class="wrap stat-band__grid">{stats}</div>
</section>

<section class="section">
  <div class="wrap">
    <div class="section__head">
      <div>
        <div class="eyebrow">Продукция</div>
        <h2>Широкий ассортимент: от габаритного огня до жгута</h2>
        <p>Светотехника, электрожгуты и разъёмы для грузовиков, автобусов, прицепов
           и спецтехники. Внутри каждого раздела — исполнения под разные разъёмы,
           длину кабеля и сторону установки.</p>
      </div>
      <a class="section__link" href="/catalog/">Весь каталог {icon('arrow', 14)}</a>
    </div>
    <div class="cat-grid">{categories}</div>
  </div>
</section>

<section class="section section--soft">
  <div class="wrap">
    <div class="section__head">
      <div>
        <div class="eyebrow">Почему нас выбирают</div>
        <h2>Своё производство, а не перепродажа</h2>
      </div>
    </div>
    <div class="adv-grid">{advantages}</div>
  </div>
</section>

<section class="section">
  <div class="wrap">
    <div class="section__head">
      <div>
        <div class="eyebrow">Популярное</div>
        <h2>Часто заказывают</h2>
        <p>Позиции из разных разделов каталога — всего {self.counts_text}.</p>
      </div>
      <a class="section__link" href="/catalog/">Смотреть все {icon('arrow', 14)}</a>
    </div>
    <div class="slider" data-slider>
      <div class="slider__viewport" data-slider-viewport tabindex="0"
           role="group" aria-roledescription="карусель" aria-label="Популярные позиции каталога">
        <div class="slider__track">{featured_html}</div>
      </div>
      <div class="slider__nav">
        <button class="slider__btn slider__btn--prev" type="button" data-slider-prev aria-label="Предыдущие позиции">{icon('arrow', 16)}</button>
        <div class="slider__dots" data-slider-dots role="group" aria-label="Страницы подборки"></div>
        <button class="slider__btn" type="button" data-slider-next aria-label="Следующие позиции">{icon('arrow', 16)}</button>
      </div>
    </div>
  </div>
</section>

<section class="section section--soft">
  <div class="wrap">
    <div class="section__head">
      <div>
        <div class="eyebrow">Применение</div>
        <h2>Где работает наша светотехника</h2>
      </div>
    </div>
    <div class="apps">{apps}</div>
  </div>
</section>

<section class="section">
  <div class="wrap about">
    <div class="about__text">
      <div class="eyebrow">О компании</div>
      <h2 style="margin-top:14px;font-size:clamp(26px,3.2vw,38px)">{esc(about['title'])}</h2>
      {about_paragraphs}
    </div>
    <div class="about__facts">{facts}</div>
  </div>
</section>

<section class="section section--soft">
  <div class="wrap">
    <div class="section__head">
      <div>
        <div class="eyebrow">Документы</div>
        <h2>Сертификаты и соответствие</h2>
      </div>
      <a class="section__link" href="/certificates/">Подробнее {icon('arrow', 14)}</a>
    </div>
    <div class="certs">{certs}</div>
  </div>
</section>

<section class="section">
  <div class="wrap">
    <div class="section__head">
      <div>
        <div class="eyebrow">Вопросы</div>
        <h2>Коротко о главном</h2>
      </div>
    </div>
    <div class="faq">{faq}</div>
  </div>
</section>
'''
        body += self.request_block()
        return self.page(
            self.site['tagline'],
            'Производство автомобильной светотехники, электрожгутов и разъёмов: '
            f'{self.counts_text}. Сертификаты ТР ТС 018/2011 и E28, защита до IP69.',
            '/', body,
            schemas=[self.schema_organization(), self.schema_faq()])

    def catalog_index(self):
        cards = ''.join(self.product_card(item) for item in self.components)
        body = f'''
<div class="page-head">
  <div class="wrap">
    <div class="eyebrow">Каталог</div>
    <h1 style="margin-top:14px">Вся продукция завода</h1>
    <p>{len(self.components)} {plural(len(self.components), ('позиция', 'позиции', 'позиций'))}: фонари, плафоны, жгуты, разъёмы и прочие изделия.
       Фильтруйте по названию или артикулу — поиск работает без перезагрузки страницы.
       Изделия с отметкой «Сделано в России» собраны
       <a href="/made-in-russia/" style="border-bottom:1px solid var(--line-strong)">в отдельном разделе</a>.</p>
  </div>
</div>
{self.toolbar(None, None, len(self.components))}
<section class="section section--tight">
  <div class="wrap">
    <div class="product-grid" data-catalog-grid>{cards}</div>
    <div class="empty" data-empty hidden>
      <h3>Ничего не нашлось</h3>
      <p>Уточните артикул или пришлите фото детали — подберём аналог.</p>
      <div style="margin-top:18px"><a class="btn btn--primary" href="/#request">Отправить фото</a></div>
    </div>
  </div>
</section>
'''
        body += self.request_block()
        return self.page('Каталог продукции', 
                         f'Каталог светотехники и электрожгутов: {self.counts_text}, '
                         'фото и характеристики каждой позиции.',
                         '/catalog/', body, current='catalog',
                         schemas=[self.schema_breadcrumbs([('Главная', '/'), ('Каталог', '/catalog/')])])

    def gisp_groups(self, items):
        """Раздел «Сделано в России» по разделам каталога.

        Позиции без фото показываем компактными строками: у жгутов фотографий
        почти нет, и стена серых заглушек читалась бы хуже, чем список реестра.
        """
        groups = []
        for key in CATEGORY_ORDER:
            group = [item for item in items if item['category'] == key]
            if not group:
                continue

            with_photo = [item for item in group if cover(item)]
            without = [item for item in group if not cover(item)]

            parts = ''
            if with_photo:
                cards = ''.join(self.product_card(item) for item in with_photo)
                parts += f'<div class="product-grid">{cards}</div>'
            if without:
                rows = ''.join(
                    f'<li><a class="russia-row" href="{item["_url"]}">'
                    f'<span class="russia-row__article">{esc(item["article"])}</span>'
                    f'<span class="russia-row__name">{esc(item["name"])}</span>'
                    f'<span class="russia-row__arrow" aria-hidden="true">{icon("arrow", 14)}</span>'
                    f'</a></li>'
                    for item in without)
                parts += f'<ul class="russia-list">{rows}</ul>'

            category = self.categories.get(key, {})
            groups.append(f'''
<section class="section section--tight russia-group">
  <div class="wrap">
    <div class="russia-group__head">
      <h2>{esc(category.get('name', 'Прочее'))}</h2>
      <a class="section__link" href="/catalog/{CATEGORY_SLUGS.get(key, 'prochee')}/">Раздел каталога {icon('arrow', 14)}</a>
      <span class="russia-group__count">{len(group)}</span>
    </div>
    {parts}
  </div>
</section>''')
        return ''.join(groups)

    def made_in_russia_page(self):
        """Раздел «Сделано в России»: изделия с заполненной ссылкой на реестр ГИСП."""
        items = self.gisp_components
        count = len(items)
        cards = ''.join(self.product_card(item) for item in items)

        if items:
            grid = self.gisp_groups(items)
            counter = (f'<div class="russia-counter">{count} '
                       f'{plural(count, ("изделие", "изделия", "изделий"))} '
                       f'с отметкой «Сделано в России»</div>')
        else:
            grid = f'''
<section class="section section--tight">
  <div class="wrap">
    <div class="empty">
      <h3>Список пополняется</h3>
      <p>Отметку «Сделано в России» получают изделия, внесённые в Государственный
         информационный реестр промышленной продукции. Как только изделие попадает
         в реестр, оно появляется в этом разделе.</p>
      <p style="margin-top:10px">Нужна запись по конкретному артикулу — напишите,
         пришлём номер и ссылку на реестр.</p>
      <div style="margin-top:18px"><a class="btn btn--primary" href="/#request">Запросить сведения</a></div>
    </div>
  </div>
</section>
'''
            counter = ''

        body = f'''
<div class="page-head page-head--russia">
  <div class="wrap">
    <div class="eyebrow">ГИСП · Минпромторг России</div>
    <h1 style="margin-top:14px">Сделано в России</h1>
    <p class="russia-lead">Изделия завода «Атланта», внесённые в Государственный информационный
       реестр промышленной продукции. Отметка подтверждает российское производство:
       у каждой позиции есть запись в реестре, ссылка на неё — в карточке изделия.</p>
    {counter}
  </div>
</div>

<section class="section">
  <div class="wrap">
    <div class="russia-grid">
      <div class="russia-card">
        <div class="russia-card__label">Что это</div>
        <p>Государственный информационный реестр промышленной продукции ведёт Минпромторг
           России. В него попадают изделия, выпущенные на российских производствах.</p>
      </div>
      <div class="russia-card">
        <div class="russia-card__label">Что подтверждает</div>
        <p>Изделие произведено в России и включено в реестр — с номером записи,
           который можно проверить по ссылке.</p>
      </div>
      <div class="russia-card">
        <div class="russia-card__label">Как проверить</div>
        <p>В карточке изделия с отметкой есть ссылка «Запись в реестре ГИСП».
           Она ведёт на страницу изделия в реестре.</p>
      </div>
    </div>
  </div>
</section>
{grid}
'''
        body += self.request_block()
        count_text = ((f'{count} {plural(count, ("изделие", "изделия", "изделий"))} '
                       'с отметкой «Сделано в России»: реестр ГИСП, российское производство.')
                      if count else
                      'Изделия с записью в реестре ГИСП: отметка «Сделано в России», '
                      'российское производство.')
        return self.page('Сделано в России',
                         'Изделия завода «Атланта» в Государственном информационном реестре '
                         f'промышленной продукции (ГИСП). {count_text}',
                         '/made-in-russia/', body, current='russia',
                         schemas=[self.schema_breadcrumbs(
                             [('Главная', '/'), ('Сделано в России', '/made-in-russia/')])])

    def category_page(self, key):
        category = self.categories[key]
        slug = CATEGORY_SLUGS.get(key, 'prochee')
        items = [item for item in self.components if item['category'] == key]
        items.sort(key=lambda item: (-len(item.get('images') or []), item['article']))
        cards = ''.join(self.product_card(item) for item in items)
        body = f'''
{self.crumbs([('Главная', '/'), ('Каталог', '/catalog/'), (category['name'], None)])}
<div class="page-head">
  <div class="wrap">
    <div class="eyebrow">Раздел каталога</div>
    <h1 style="margin-top:14px">{esc(category['name'])}</h1>
    <p>{len(items)} {plural(len(items), ('позиция', 'позиции', 'позиций'))} с характеристиками.
       Не нашли нужное исполнение — соберём под задачу.</p>
  </div>
</div>
{self.toolbar(None, key, len(items))}
<section class="section section--tight">
  <div class="wrap">
    <div class="product-grid">{cards}</div>
    <div class="empty" data-empty hidden>
      <h3>Ничего не нашлось</h3>
      <p>Пришлите артикул или фото — подберём аналог из каталога.</p>
    </div>
  </div>
</section>
'''
        body += self.request_block()
        return self.page(category['name'],
                         f"{category['name']}: {len(items)} "
                         f"{plural(len(items), ('позиция', 'позиции', 'позиций'))} с фото и характеристиками. "
                         f"Производство АТЛАНТА.",
                         f'/catalog/{slug}/', body, current='catalog',
                         schemas=[self.schema_breadcrumbs(
                             [('Главная', '/'), ('Каталог', '/catalog/'), (category['name'], f'/catalog/{slug}/')])])

    def siblings_nav(self, component):
        """Другие стороны того же изделия: перед / зад / бок."""
        siblings = self.siblings.get(component['article']) or []
        if not siblings:
            return ''
        labels = {'front': 'передняя', 'rear': 'задняя', 'side': 'боковая'}
        links = ''.join(
            f'<a href="{item["_url"]}">{esc(item["article"])} — '
            f'{labels.get(item.get("side"), "сторона")}</a>'
            for item in siblings)
        family = self.families_by_article.get(component.get('split_from'))
        back = (f'<a href="{family["_url"]}">{esc(family["article"])} — все стороны</a>'
                if family else '')
        return f'<div class="sides-nav"><span>Другие стороны:</span> {links}{back}</div>'

    def family_page(self, family):
        """Обзорная страница изделия, разделённого по стороне установки.

        Живёт на прежнем адресе изделия («а-3731-010»), поэтому старые ссылки
        из каталогов дилеров и распечаток ведут сюда, а не в 404. Внутри —
        карточки сторон и общие характеристики.
        """
        category = self.categories.get(family['category'], {'name': 'Каталог'})
        cat_slug = family['_cat_slug']
        children = family['_children']
        labels = {'front': 'переднее', 'rear': 'заднее', 'side': 'боковое'}
        sides = [labels.get(item.get('side'), 'исполнение') for item in children]
        articles = ', '.join(item['article'] for item in children)
        cards = ''.join(self.product_card(item) for item in children)

        rows = spec_rows(family)
        specs_html = ''
        if rows:
            body_rows = ''.join(f'<tr><th scope="row">{esc(key)}</th><td>{esc(value)}</td></tr>'
                                for key, value in rows)
            specs_html = (f'<div class="block"><h2>Общие характеристики</h2>'
                          f'<table class="specs">{body_rows}</table></div>')

        body = f'''
{self.crumbs([('Главная', '/'), ('Каталог', '/catalog/'), (category['name'], f'/catalog/{cat_slug}/'),
              (family['article'], None)])}
<div class="page-head">
  <div class="wrap">
    <div class="eyebrow">Изделие по стороне установки</div>
    <h1 style="margin-top:14px">{esc(family['name'])}</h1>
    <p>{esc(family['article'])} выпускается отдельными изделиями по стороне установки:
       {esc(', '.join(sides))}. Выберите сторону — в карточке все варианты подключения
       и длины кабеля.</p>
    <p class="sides-nav"><span>Артикулы сторон:</span> {esc(articles)}</p>
  </div>
</div>
<section class="section section--tight">
  <div class="wrap">
    <div class="product-grid">{cards}</div>
  </div>
</section>
<section class="section section--tight">
  <div class="wrap">
    {specs_html}
  </div>
</section>
'''
        body += self.request_block(family['article'])

        description = clip(
            f"{family['name']} {family['article']}: изделия по стороне установки — "
            f"{', '.join(sides)}. Характеристики, варианты подключения, цена по запросу.", 165)
        title = f"{clean_name(family['name'])} {family['article']}"
        return self.page(title, description, family['_url'], body,
                         current='catalog',
                         schemas=[self.schema_breadcrumbs(
                             [('Главная', '/'), ('Каталог', '/catalog/'),
                              (category['name'], f'/catalog/{cat_slug}/'),
                              (family['article'], family['_url'])])])

    def product_page(self, component):
        category = self.categories.get(component['category'], {'name': 'Каталог'})
        cat_slug = component['_cat_slug']
        images = gallery_images(component, self.files_dir)
        parsed = parse_description(component.get('description') or '')

        if images:
            main = (f'<img data-gallery-main src="{image_src(images[0], 1280)}" '
                    f'alt="{esc(component["name"])}"'
                    f'{size_attrs(self.dims, images[0], 1280)}>')
            badge = f'<span class="gallery__badge">{len(images)} фото</span>'
        else:
            main = '<span>Фото по запросу</span>'
            badge = ''

        # какие фото принадлежат исполнениям: подписываем их в миниатюрах и
        # даём переход из таблицы исполнений к нужному снимку
        image_index = {name: index for index, name in enumerate(images)}
        photo_alias = mod_photo_map(component, images, self.files_dir)
        mod_by_image = {}
        for mod in component.get('modifications') or []:
            for name in mod.get('images') or []:
                target = photo_alias.get(name)
                if target in image_index and target not in mod_by_image:
                    mod_by_image[target] = mod

        thumbs = ''
        if len(images) > 1:
            buttons = ''.join(
                f'<button type="button" data-gallery-thumb data-src="{image_src(name, 1280)}" '
                f'data-alt="{esc(component["name"])}" '
                f'title="{esc(thumbs_title(component, mod_by_image.get(name)))}" '
                f'aria-current="{"true" if index == 0 else "false"}">'
                f'<img src="{image_src(name, 640)}" alt="Фото {index + 1}" loading="lazy"></button>'
                for index, name in enumerate(images))
            thumbs = f'<div class="gallery__thumbs" role="group" aria-label="Фотографии">{buttons}</div>'

        functions_html = ''
        functions = parsed['functions'] or (component.get('specs') or {}).get('functions') or []
        if functions:
            items = ''.join(f'<li>{esc(item)}</li>' for item in functions)
            functions_html = f'<div class="block"><h2>Функции</h2><ul class="feature-list">{items}</ul></div>'

        features_html = ''
        if parsed['features']:
            items = ''.join(f'<li>{esc(item)}</li>' for item in parsed['features'])
            features_html = f'<div class="block"><h2>Особенности</h2><ul class="feature-list">{items}</ul></div>'

        rows = spec_rows(component)
        specs_html = ''
        if rows:
            body_rows = ''.join(f'<tr><th scope="row">{esc(key)}</th><td>{esc(value)}</td></tr>'
                                for key, value in rows)
            specs_html = f'<div class="block"><h2>Характеристики</h2><table class="specs">{body_rows}</table></div>'

        mods = component.get('modifications') or []
        mods_html = ''
        # если у всех исполнений в каталоге только служебная пометка — таблицу не показываем
        if mods and any(clean_mod_name(mod.get('name')) for mod in mods):
            with_photos = any(photo_alias.get(name) in image_index
                              for mod in mods for name in (mod.get('images') or []))
            rows = ''
            for mod in mods:
                mod_article = full_article(component['article'], mod.get('code'), mod.get('full_article'))
                photos = mod_photo_list(mod, mod_article, image_index, photo_alias)
                # у исполнения с фотографиями вся строка кликабельна и открывает
                # галерею его снимков; без фото — обычная строка таблицы
                attrs = (' class="mods__row mods__row--photo" data-mod-gallery'
                         f' title="Фото исполнения {esc(mod_article)}"') if photos else ''
                article_cell = (f'<button type="button" class="mods__article">{esc(mod_article)}</button>'
                                if photos else esc(mod_article))
                rows += f'<tr{attrs}>'
                if with_photos:
                    rows += (f'<td class="mods__photo-cell">'
                             f'{mod_photo_buttons(mod, mod_article, image_index, photo_alias)}</td>')
                rows += (f'<td>{article_cell}</td>'
                         f'<td>{esc(clean_mod_name(mod.get("name")) or "Стандартное исполнение")}</td></tr>')
            photo_head = '<th class="mods__photo-head">Фото</th>' if with_photos else ''
            hint = ('<p class="mods__hint">Нажмите на исполнение с фотографиями — '
                    'откроется его галерея.</p>') if with_photos else ''
            mods_html = f'''<div class="block"><h2>Исполнения ({len(mods)})</h2>
<div class="mods__scroll"><table class="mods">
<thead><tr>{photo_head}<th>Артикул</th><th>Описание</th></tr></thead>
<tbody>{rows}</tbody></table></div>{hint}</div>'''

        related = [item for item in self.components
                   if item['category'] == component['category'] and item is not component]
        # сначала родня по изделию: у «А.3776.005» — его комплекты «А.3776.005/А.3731.007»
        root = component['article'].split('/')[0]
        related.sort(key=lambda item: (item['article'].split('/')[0] != root,
                                       not item.get('images'), -len(item.get('images') or [])))
        related_html = ''.join(self.product_card(item) for item in related[:4])

        lead = lead_text(component)
        lead_html = f'<p class="product__lead">{esc(lead)}</p>' if lead else ''
        russia_html = ''
        if has_gisp(component):
            link = esc(component['gisp_url'])
            russia_html = (
                '<div class="product__russia">'
                '<span class="russia-badge russia-badge--lg">Сделано в России</span>'
                f'<a class="russia-link" href="{link}" target="_blank" rel="noopener">'
                'Запись в реестре ГИСП ↗</a>'
                '</div>')
        gisp_docs = ''
        if has_gisp(component):
            link = esc(component['gisp_url'])
            all_mods = bool(component.get('modifications'))
            gisp_docs = (
                '<p class="product__gisp">Изделие внесено в Государственный информационный реестр '
                'промышленной продукции (ГИСП) — отметка «Сделано в России».'
                + (' Все исполнения изделия входят в ту же запись реестра.' if all_mods else '') +
                f' <a href="{link}" target="_blank" rel="noopener">Запись в реестре ↗</a></p>')
        article = component['article']

        body = f'''
{self.crumbs([('Главная', '/'), ('Каталог', '/catalog/'), (category['name'], f'/catalog/{cat_slug}/'),
              (article, None)])}
<section class="wrap product">
  <div class="gallery" data-gallery>
    <div class="gallery__main{' gallery__main--empty' if not images else ''}">{main}{badge}</div>
    {thumbs}
  </div>
  <div>
    <div class="product__head">
      <div class="product__article">{esc(article)}</div>
      {russia_html}
      <h1>{esc(component['name'])}</h1>
      {lead_html}
      <div class="product__actions">
        <a class="btn btn--primary" href="#request">Запросить цену {icon('arrow')}</a>
        <button class="btn btn--ghost" type="button" data-add-to-request
                data-article="{esc(article)}" data-name="{esc(component['name'])}">
          + В заявку
        </button>
        <a class="btn btn--ghost" href="#docs">Документы</a>
      </div>
      <p class="product__note">Цены не публикуем: стоимость зависит от исполнения и объёма партии.</p>
      {self.siblings_nav(component)}
    </div>
    {specs_html}
    {functions_html}
    {features_html}
    {mods_html}
    <div class="block" id="docs">
      <h2>Документы</h2>
      <p style="color:var(--muted);font-size:14.5px">
        Сертификат соответствия ТР ТС 018/2011 и протоколы испытаний прикладываем к отгрузке.
        Копии — по запросу: <a href="#request" style="border-bottom:1px solid var(--line-strong)">оставить заявку</a>.
      </p>
      {gisp_docs}
    </div>
  </div>
</section>
'''
        if related_html:
            body += f'''
<section class="section section--soft section--tight">
  <div class="wrap">
    <div class="section__head"><div><div class="eyebrow">Из этого же раздела</div>
      <h2 style="font-size:26px">Похожие позиции</h2></div>
      <a class="section__link" href="/catalog/{cat_slug}/">Весь раздел {icon('arrow', 14)}</a>
    </div>
    <div class="product-grid">{related_html}</div>
  </div>
</section>
'''
        body += self.request_block(article)

        description = clip(f"{component['name']} ({article}). {lead}".strip(), 165)
        if len(description) < 110:
            description = clip(description.rstrip('. ') +
                               '. Светотехника и электрожгуты собственного производства, '
                               'цена по запросу, отгрузка по России.', 165)
        name_limit = max(24, 58 - len(article) - 1)
        parts = [part for part in article.split('/') if part]
        if len(parts) > 1 and all(part in component['name'] for part in parts):
            # артикул уже в названии (изделие-комплект: «Комплект: А.3776.005 + А.3731.007 «клюшка»»)
            title = clip(component['name'], 70)
        else:
            title = (f"{component['name']} {article}" if len(component['name']) + len(article) <= 58
                     else f"{clip(component['name'], name_limit)} {article}")
        og_image = image_src(images[0], 1280) if images else ''
        return self.page(title, description, component['_url'], body,
                         current='catalog', og_image=og_image,
                         schemas=[self.schema_product(component), self.schema_breadcrumbs(
                             [('Главная', '/'), ('Каталог', '/catalog/'),
                              (category['name'], f'/catalog/{cat_slug}/'), (article, component['_url'])])])

    def about_page(self):
        content = self.content['about']
        paragraphs = ''.join(f'<p>{esc(text)}</p>' for text in content['paragraphs'])
        facts = ''.join(f'<div class="fact"><div class="fact__value">{esc(item["value"])}</div>'
                        f'<div class="fact__label">{esc(item["label"])}</div></div>'
                        for item in content['facts'])
        production = self.content['contacts']['production']
        body = f'''
{self.crumbs([('Главная', '/'), ('О компании', None)])}
<div class="wrap prose">
  <h1>{esc(content['title'])}</h1>
  {paragraphs}
  <div class="about__facts" style="margin-top:32px">{facts}</div>

  <h2>Производство</h2>
  <p>{esc(production['address'])}. Полный цикл: конструкция и оснастка, сборка,
     герметизация, проверка на стенде, упаковка и отгрузка.</p>

  <h2>Что мы делаем</h2>
  <ul>
    <li>Автомобильная светотехника: габаритные и задние фонари, указатели поворота,
        фонари освещения номерного знака, заднего хода, противотуманные,
        сигнал торможения, плафоны.</li>
    <li>Электрожгутовая продукция: 124 семейства и 581 исполнение под конкретные
        модели техники и заказчиков.</li>
    <li>Соединители и разъёмы: байонетные вилки и розетки, AMP, комплектующие.</li>
    <li>Изделия под заказ: меняем длину кабеля, разъёмы, сторону установки и кронштейн.</li>
  </ul>

  <h2>Как мы работаем</h2>
  <ul>
    <li>Заявка: присылаете артикулы, фото детали или описание задачи.</li>
    <li>Подбор: предлагаем готовое исполнение из каталога или собираем новое.</li>
    <li>Производство: изготавливаем партию, проводим проверку.</li>
    <li>Отгрузка: документы, сертификаты, доставка транспортной компанией.</li>
  </ul>
</div>
'''
        body += self.request_block()
        return self.page('О компании', 'АТЛАНТА — российский производитель автомобильной светотехники, '
                         'электрожгутов и разъёмов с 2000 года. Производство в Липецкой области.',
                         '/about/', body, current='about',
                         schemas=[self.schema_breadcrumbs([('Главная', '/'), ('О компании', '/about/')])])

    def certificates_page(self):
        certs = ''.join(
            f'<div class="cert"><div class="cert__title">{esc(item["title"])}</div>'
            f'<div class="cert__number">{esc(item["number"])}</div>'
            f'<p class="cert__text">{esc(item["text"])}</p></div>'
            for item in self.content['certificates'])
        body = f'''
{self.crumbs([('Главная', '/'), ('Сертификаты', None)])}
<div class="wrap prose">
  <h1>Сертификаты и соответствие</h1>
  <p>Вся продукция проходит испытания и имеет документы соответствия. Копии
     прикладываем к отгрузке, по запросу присылаем сканы.</p>
</div>
<section class="section section--tight">
  <div class="wrap"><div class="certs">{certs}</div></div>
</section>
<div class="wrap prose" style="padding-top:0">
  <h2>Как проверить</h2>
  <p>Номер сертификата можно проверить в реестре Федеральной службы по аккредитации
     и в реестре технических регламентов ЕАЭС. Если нужен скан или протокол испытаний —
     напишите, пришлём.</p>
</div>
'''
        body += self.request_block()
        return self.page('Сертификаты', 'Сертификат ТР ТС 018/2011, E28, ГОСТ 14254 и ГОСТ 15150 — '
                         'документы на светотехнику и жгуты АТЛАНТА.',
                         '/certificates/', body, current='certificates',
                         schemas=[self.schema_breadcrumbs(
                             [('Главная', '/'), ('Сертификаты', '/certificates/')])])

    def delivery_page(self):
        terms = ''.join(f'<div class="term"><h3>{esc(item["title"])}</h3>'
                        f'<p>{esc(item["text"])}</p></div>'
                        for item in self.content['terms'])
        body = f'''
{self.crumbs([('Главная', '/'), ('Условия работы', None)])}
<div class="wrap prose">
  <h1>Условия работы</h1>
  <p>Работаем с конвейерами, автопарками, магазинами и небольшими мастерскими.
     Ниже — базовые условия, точные согласуем в договоре.</p>
</div>
<section class="section section--tight">
  <div class="wrap"><div class="terms">{terms}</div></div>
</section>
'''
        body += self.request_block()
        return self.page('Условия работы', 'Цена по запросу, отгрузка партиями и поштучно, '
                         'полный пакет документов, доставка по России.',
                         '/delivery/', body, current='delivery',
                         schemas=[self.schema_breadcrumbs(
                             [('Главная', '/'), ('Условия работы', '/delivery/')])])

    def contacts_page(self):
        contacts = self.content['contacts']
        map_data = contacts['map']
        emails = ''.join(
            f'<a class="contact-card__mail" href="mailto:{esc(item)}">{esc(item)}</a>'
            for item in contacts['emails'])
        cards = f'''
<div class="contact-card">
  <h3>Телефон</h3>
  <a href="tel:{esc(contacts['phone_href'])}">{esc(contacts['phone'])}</a>
  <p class="muted">{esc(contacts['hours'])}</p>
</div>
<div class="contact-card">
  <h3>Почта</h3>
  {emails}
  <p class="muted">Ответим в течение рабочего дня.</p>
</div>
<div class="contact-card">
  <h3>Мессенджеры</h3>
  <a href="{esc(contacts['telegram'])}" rel="noopener">Telegram</a>
  <a href="{esc(contacts['whatsapp'])}" rel="noopener">WhatsApp</a>
  <a href="{esc(contacts['max'])}" rel="noopener">MAX</a>
  <p class="muted">Пришлите фото детали — подберём аналог.</p>
</div>'''
        # Карта — конструктор Яндекса: подключение отдаёт iframe и само
        # ставит его в контейнер. Размеры в URL фиксированные, поэтому
        # карту растягиваем по ширине блока через CSS.
        map_src = ('https://api-maps.yandex.ru/services/constructor/1.0/js/'
                   f'?um=constructor%3A{map_data["constructor"]}'
                   '&width=100%25&height=420&lang=ru_RU&scroll=true')
        body = f'''
{self.crumbs([('Главная', '/'), ('Контакты', None)])}
<div class="wrap prose" style="padding-bottom:0">
  <h1>Контакты</h1>
  <p>Позвоните, напишите в Telegram или оставьте заявку — ответим в рабочее время.
     {esc(contacts['hours'])}</p>
</div>
<section class="section section--tight">
  <div class="wrap"><div class="contacts-grid">{cards}</div></div>
</section>
<section class="section section--tight">
  <div class="wrap">
    <h2>{esc(map_data['title'])}</h2>
    <p class="map__lead">{esc(contacts['production']['address'])}</p>
    <div class="map">
      <div class="map__frame" id="yandex-map" role="region"
           aria-label="Карта: {esc(contacts['production']['address'])}">
        <p class="map__fallback">Адрес производства: {esc(contacts['production']['address'])}<br>
          <span class="muted">Карта не загрузилась — позвоните, подскажем дорогу.</span></p>
        <script src="{esc(map_src)}" onerror="this.parentNode.classList.add('map--failed')"></script>
      </div>
    </div>
    <p class="muted">{esc(map_data['note'])}</p>
  </div>
</section>
'''
        body += self.request_block()
        return self.page('Контакты', 'Телефон, почта и карта проезда к производству АТЛАНТА '
                         'в Липецкой области.',
                         '/contacts/', body, current='contacts',
                         schemas=[self.schema_breadcrumbs([('Главная', '/'), ('Контакты', '/contacts/')])])

    def privacy_page(self):
        body = f'''
{self.crumbs([('Главная', '/'), ('Политика обработки персональных данных', None)])}
<div class="wrap prose">
  <h1>Политика обработки персональных данных</h1>
  <p>Настоящая политика определяет порядок обработки персональных данных посетителей
     сайта {esc(self.site['domain'])}.</p>

  <h2>Какие данные мы собираем</h2>
  <p>Только те, которые посетитель указывает сам в форме заявки: имя, телефон,
     адрес электронной почты и текст сообщения.</p>

  <h2>Зачем</h2>
  <p>Чтобы ответить на заявку, подготовить коммерческое предложение и согласовать
     условия поставки. Данные не передаются третьим лицам, кроме случаев,
     предусмотренных законом.</p>

  <h2>Согласие</h2>
  <p>Отправляя форму, посетитель соглашается на обработку указанных данных.
     Согласие можно отозвать письмом на почту из раздела «Контакты» — данные удалим
     в течение рабочего дня.</p>

  <h2>Хранение</h2>
  <p>Данные хранятся на серверах в России и не дольше, чем нужно для работы с заявкой
     и исполнения договора.</p>

  <h2>Cookie и аналитика</h2>
  <p>Сайт использует технические cookie для работы интерфейса: запоминание
     списка позиций в заявке и выбранной темы. Без них часть функций не работает.</p>
  <p>Для понимания того, как используется сайт, подключена Яндекс.Метрика
     (счётчик {{metrika}}). Она собирает обезличенные данные: адрес страницы,
     источник перехода, тип устройства, движения мыши и заполнение полей
     (Вебвизор), но не содержание переписки. Метрика работает на всех
     страницах сайта. Отключить её можно в настройках браузера (блокировка
     сторонних скриптов) или через расширения-блокировщики.</p>
  <p>Данные, которые посетитель сам вводит в форму заявки, в аналитику
     не передаются: поля формы размечены так, что Вебвизор их не записывает.
     При первом заходе на сайте показывается короткое уведомление об этом,
     после подтверждения оно больше не появляется.</p>
</div>
'''
        body = body.replace('{metrika}', str(self.site.get('metrika_id') or 'не используется'))
        return self.page('Политика обработки персональных данных',
                         'Как АТЛАНТА обрабатывает персональные данные посетителей сайта.',
                         '/privacy/', body,
                         schemas=[self.schema_breadcrumbs(
                             [('Главная', '/'),
                              ('Политика обработки персональных данных', '/privacy/')])])

    def not_found(self):
        body = f'''
<div class="wrap prose" style="text-align:center;padding-top:90px">
  <div class="eyebrow" style="justify-content:center">404</div>
  <h1 style="margin-top:16px">Страница не найдена</h1>
  <p style="margin-top:14px">Возможно, позиция переехала. Посмотрите каталог — там все {self.counts_text}.</p>
  <div style="margin-top:26px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
    <a class="btn btn--primary" href="/catalog/">В каталог</a>
    <a class="btn btn--ghost" href="/">На главную</a>
  </div>
</div>
'''
        return self.page('Страница не найдена', 'Страница не найдена — АТЛАНТА.', '/404.html', body)

    # ------------------------------------------------------------ сборка
    def build(self):
        pages = {
            '/': self.index(),
            '/catalog/': self.catalog_index(),
            '/about/': self.about_page(),
            '/made-in-russia/': self.made_in_russia_page(),
            '/certificates/': self.certificates_page(),
            '/delivery/': self.delivery_page(),
            '/contacts/': self.contacts_page(),
            '/privacy/': self.privacy_page(),
            '/404.html': self.not_found(),
        }

        for key in CATEGORY_ORDER:
            if key in self.categories:
                pages[f'/catalog/{CATEGORY_SLUGS[key]}/'] = self.category_page(key)

        for component in self.components:
            pages[component['_url']] = self.product_page(component)

        # обзорные страницы разделённых семейств — на прежнем адресе изделия
        for family in self.family_pages:
            pages[family['_url']] = self.family_page(family)

        # прежние артикулы слитых семейств: А.3731.027-01 → А.3731.027
        redirects = set()
        for component in self.components:
            for old_article in component.get('supersedes') or []:
                path = f"/catalog/{component['_cat_slug']}/{slugify(old_article)}/"
                if path in pages:
                    continue
                pages[path] = self.redirect_page(component, old_article)
                redirects.add(path)

        for path, html_text in pages.items():
            self.write(path, html_text)

        # служебные файлы
        def sitemap_entry(path):
            depth = path.strip('/').count('/')
            if path == '/':
                freq, priority = 'weekly', '1.0'
            elif path in ('/catalog/', '/made-in-russia/'):
                freq, priority = 'weekly', '0.9'
            elif path.startswith('/catalog/') and depth == 1:
                freq, priority = 'weekly', '0.8'
            elif path.startswith('/catalog/'):
                freq, priority = 'monthly', '0.6'
            else:
                freq, priority = 'monthly', '0.4'
            return (f'<url><loc>{esc(self.site["domain"] + path)}</loc>'
                    f'<changefreq>{freq}</changefreq><priority>{priority}</priority></url>')

        urls = ''.join(sitemap_entry(path) for path in pages
                       if path != '/404.html' and path not in redirects)
        (self.out / 'sitemap.xml').write_text(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            f'{urls}</urlset>\n', encoding='utf-8')
        (self.out / 'robots.txt').write_text(
            f'User-agent: *\nAllow: /\nSitemap: {self.site["domain"]}/sitemap.xml\n',
            encoding='utf-8')

        # поисковый индекс — на случай внешней интеграции и быстрых ссылок
        index = [{'article': item['article'], 'name': item['name'], 'url': item['_url'],
                  'category': self.categories.get(item['category'], {}).get('name', ''),
                  'modifications': [{'article': full_article(item['article'], mod.get('code'), mod.get('full_article')),
                                     'code': mod.get('code') or '',
                                     'name': clean_mod_name(mod.get('name'))}
                                    for mod in item.get('modifications') or []]}
                 for item in self.components]
        (self.out / 'search.json').write_text(
            json.dumps(index, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')

        return len(pages)


def main():
    parser = argparse.ArgumentParser(description='Сборка сайта АТЛАНТА')
    parser.add_argument('--out', default=str(SITE / 'dist'))
    parser.add_argument('--skip-images', action='store_true', help='не пережимать фото')
    parser.add_argument('--domain', default='', help='домен сайта, например https://atlanta.ru '
                                                    '(перебивает site.domain из content.json)')
    parser.add_argument('--publish', nargs='?', const='', default=None, metavar='КУДА',
                        help='после сборки выложить сайт: папка, ftp://user@host/путь '
                             'или user@host:/путь (без значения — $SITE_ROOT '
                             'или /var/www/atlanta)')
    parser.add_argument('--prune', action='store_true',
                        help='при выкладке удалить файлы, которых нет в сборке')
    parser.add_argument('--force', action='store_true', help='выложить все файлы, не сравнивая')
    parser.add_argument('--dry-run', action='store_true', help='показать выкладку, ничего не меняя')
    args = parser.parse_args()

    out_dir = Path(args.out)
    content = read_json(SITE / 'content.json')
    catalog = read_json(CATALOG_JSON)

    content = localize_counts(content,
                              len(catalog['components']),
                              sum(len(item.get('modifications') or [])
                                  for item in catalog['components']))

    if args.domain:
        domain = args.domain.strip().rstrip('/')
        if '://' not in domain:
            domain = 'https://' + domain
        content['site']['domain'] = domain

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)

    static_src = SITE / 'static'
    shutil.copytree(static_src, out_dir / 'static')

    print(f'фото: {sum(1 for _ in FILES_DIR.iterdir())} файлов в источнике')
    made, names, dims = build_images(catalog['components'], out_dir, skip=args.skip_images, categories=catalog.get('categories'))
    print(f'  подготовлено файлов: {made}')

    site = Site(content, catalog, out_dir, dims)
    pages = site.build()
    print(f'страниц: {pages}')
    print(f'готово → {out_dir}')

    if args.publish is not None:
        return publish_site(out_dir, args.publish, prune=args.prune,
                            dry_run=args.dry_run, force=args.force)

    print('\nВыложить:  python3 site/build.py --publish /var/www/atlanta')
    print('           python3 site/build.py --publish ftp://user@host/public_html')
    return 0


def publish_site(out_dir, target, prune=False, dry_run=False, force=False):
    """Копирование собранного сайта в приёмник. Возвращает код выхода."""
    if str(SITE) not in sys.path:
        sys.path.insert(0, str(SITE))
    import publish as publish_module

    print(f'\n━━━ Выкладка ━━━')
    try:
        report = publish_module.run(source=out_dir,
                                    target=target or publish_module.default_target(),
                                    prune=prune, dry_run=dry_run, force=force)
    except publish_module.PublishError as err:
        print(f'✗ {err}')
        return 1
    except KeyboardInterrupt:
        print('\n✗ выкладка прервана')
        return 130

    icon = '🔍' if report.dry_run else '✅'
    print(f'{icon} {report.target}: {report.summary()}')
    if report.failed:
        print(f'⚠️  не выложено файлов: {len(report.failed)}')
        for item in report.failed[:20]:
            print(f'   • {item}')
        if len(report.failed) > 20:
            print(f'   … и ещё {len(report.failed) - 20}')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
