/* Извлекаем только однозначные значения: неоднозначные оставляем на проверку. */
const LABELS = { inn: 'ИНН', kpp: 'КПП', ogrn: 'ОГРН', ogrnip: 'ОГРНИП', bik: 'БИК', okpo: 'ОКПО', bank_account: 'Расчётный счёт', corr_account: 'Корреспондентский счёт', name: 'Название', full_name: 'Полное название', legal_address: 'Юридический адрес', postal_address: 'Почтовый адрес', address: 'Фактический адрес', bank_name: 'Банк', director: 'Руководитель', email: 'Email', phone: 'Телефон', site: 'Сайт' };
const NEXT_LABEL = /^(?:инн|кпп|огрн|огрнип|окпо|оквэд|окато|окогу|окфс|окопф|бик|юридическ|юр\.\s*адрес|почтов|адрес для корреспонденции|фактическ|наименование банка|банковские реквизиты|расч[её]тн|корреспондентск|р\s*\/\s*с|к\s*\/\s*с|телефон|тел\.|электронн|e-?mail|веб-сайт|директор|генеральный директор|руководитель|главный бухгалтер|полное наименование|сокращ[её]нное наименование|обособленн)/i;
function parseCard(text) {
  text = String(text || '').replace(/\r/g, '\n').replace(/\u00a0/g, ' ').replace(/[\t ]+/g, ' ');
  const lines = text.split('\n').map(x => x.trim()).filter(Boolean);
  const fields = {}, warnings = [];
  function unique(field, values) {
    const list = [...new Set(values.map(v => String(v || '').trim()).filter(Boolean))];
    if (list.length === 1) fields[field] = list[0];
    else if (list.length > 1) { delete fields[field]; warnings.push(`${LABELS[field]}: найдено несколько значений, выберите вручную.`); }
  }
  function numeric(field, label, sizes) {
    const matches = [];
    const re = new RegExp(`(?:${label})[ \\t]*(?:№|No|N|#|:|\\.)?[ \\t]*(?:\\n[ \\t]*)?((?:\\d[ \\t-]*){${Math.min(...sizes)},${Math.max(...sizes)}})(?![\\d])`, 'gi');
    for (const m of text.matchAll(re)) {
      const digits = m[1].replace(/\D/g, '');
      if (sizes.includes(digits.length)) matches.push(digits);
    }
    unique(field, matches);
    return matches;
  }
  numeric('inn', 'ИНН(?:[ \\t]*\\/[ \\t]*КПП)?', [10, 12]);
  const kppValues = numeric('kpp', 'КПП', [9]);
  const combined = [...text.matchAll(/ИНН\s*\/\s*КПП\s*[:№]?\s*(\d{10}|\d{12})\s*\/\s*(\d{9})/gi)].map(x => x[2]);
  if (combined.length) { warnings.splice(0, warnings.length, ...warnings.filter(w => !w.startsWith('КПП:'))); unique('kpp', [...kppValues, ...combined]); }
  numeric('ogrnip', 'ОГРНИП', [15]);
  numeric('ogrn', 'ОГРН(?!ИП)', [13]);
  numeric('bik', 'БИК', [9]);
  numeric('okpo', 'ОКПО', [8, 10]);
  numeric('bank_account', '(?:р[ \\t]*\\/[ \\t]*с(?:ч[её]т)?|расч[её]тный[ \\t]+сч[её]т)', [20]);
  numeric('corr_account', '(?:к[ \\t]*\\/[ \\t]*с(?:ч[её]т)?|корреспондентский[ \\t]+сч[её]т)', [20]);
  const names = [];
  for (const m of text.matchAll(/(?:ООО|АО|ПАО|ЗАО)\s*[«"“]([^»"”\n]{2,100})[»"”]/g)) names.push(m[0].replace(/\s+/g, ' '));
  const company = names.filter(n => /^ООО/i.test(n));
  if (company.length) unique('name', company);
  const ip = /(?:Индивидуальный предприниматель|ИП)\s+([А-ЯЁ][а-яё-]+\s+[А-ЯЁ][а-яё-]+\s+[А-ЯЁ][а-яё-]+)/u.exec(text);
  if (ip && !fields.name && !company.length) { fields.name = `ИП ${ip[1]}`; fields.full_name = `Индивидуальный предприниматель ${ip[1]}`; fields.client_type = 'ip'; }
  else if (fields.name && /^ООО/.test(fields.name)) {
    fields.client_type = 'ooo';
    const full = [...text.matchAll(/Общество\s+с\s+ограниченной\s+ответственностью\s*[«"“]([^»"”\n]{2,100})[»"”]/giu)].map(m => `Общество с ограниченной ответственностью «${m[1].trim()}»`);
    unique('full_name', full);
  }
  function labelled(field, re, limit = 4) {
    const values = [];
    for (let i = 0; i < lines.length; i++) {
      const m = re.exec(lines[i]); if (!m) continue;
      let val = lines[i].slice(m[0].length).replace(/^[\s:№.-]+/, '').trim();
      let j = i + 1;
      if (!val && j < lines.length && !NEXT_LABEL.test(lines[j])) val = lines[j++];
      while (val && limit > 1 && j < lines.length && j <= i + limit && !NEXT_LABEL.test(lines[j])) {
        if (/^\d{6}\b/.test(lines[j]) || /^www\./i.test(lines[j])) break;
        val += ' ' + lines[j++];
      }
      if (val && val.length <= 500) values.push(val.replace(/\s+/g, ' '));
    }
    unique(field, values);
  }
  labelled('legal_address', /^(?:юридический адрес|юр\.\s*адрес)/i);
  labelled('postal_address', /^(?:почтовый адрес|почт\.\s*адрес|адрес для корреспонденции)/i);
  labelled('address', /^фактический адрес/i);
  labelled('bank_name', /^(?:наименование банка|банк(?=\s|:|$))\s*:*/i);
  labelled('director', /^(?:генеральный директор|директор|руководитель организации|руководитель)\s*:*/i, 1);
  const emails = [...text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-ZА-ЯЁ]{2,}/giu)].map(x => x[0].toLowerCase());
  unique('email', emails);
  const phones = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:контактный\s+)?тел(?:ефон|\.)\s*[:.]?\s*(.*)/i.exec(lines[i]);
    if (!m) continue;
    const val = m[1] || lines[i + 1] || '';
    const p = val.match(/(?:\+?7|8)[\s(\d)-]{9,22}/);
    if (p && p[0].replace(/\D/g, '').length === 11) phones.push(p[0].trim().replace(/[,;]+$/, ''));
  }
  unique('phone', phones);
  unique('site', [...text.matchAll(/\bwww\.[a-z0-9.-]+\.[a-z]{2,}\b/gi)].map(x => x[0].toLowerCase()));
  const okved = /ОКВЭД\s*[:№]?\s*(\d{2}\.\d{1,2}(?:\.\d{1,2})?)/i.exec(text);
  if (okved) fields.okved = okved[1];
  if (fields.director && /^(?:организации|генеральный|должность|сведения)/i.test(fields.director)) delete fields.director;
  warnings.unshift('Проверьте все реквизиты по оригиналу, особенно счёт, БИК и адреса.');
  return { fields, warnings };
}
module.exports = { parseCard };
