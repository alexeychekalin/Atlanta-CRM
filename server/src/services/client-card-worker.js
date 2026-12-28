/* Отдельный процесс ограничивает время и память разбора недоверенных документов. */
const yauzl = require('yauzl');
const mammoth = require('mammoth');
const { parseCard } = require('./client-card-parser');

function validateDocx(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (err, zip) => {
      if (err) return reject(err);
      let count = 0, total = 0, hasDocument = false, hasTypes = false;
      zip.on('error', reject);
      zip.on('entry', entry => {
        count++; total += entry.uncompressedSize;
        if (count > 500 || total > 24 * 1024 * 1024 || entry.uncompressedSize > 12 * 1024 * 1024 || (entry.generalPurposeBitFlag & 1) || /(?:^|\/)vbaProject\.bin$/i.test(entry.fileName)) {
          zip.close(); return reject(new Error('unsupported archive'));
        }
        if (entry.fileName === 'word/document.xml') hasDocument = true;
        if (entry.fileName === '[Content_Types].xml') hasTypes = true;
        zip.readEntry();
      });
      zip.on('end', () => hasDocument && hasTypes ? resolve() : reject(new Error('not docx')));
      zip.readEntry();
    });
  });
}

async function extract(type, buffer) {
  let text;
  if (type === 'pdf') {
    if (buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('invalid PDF');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false });
    const pdf = await task.promise;
    try {
      if (pdf.numPages > 10) throw new Error('too many pages');
      const pages = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        let lastY, pageText = '';
        for (const item of content.items) {
          if (!('str' in item)) continue;
          const y = item.transform[5];
          if (lastY !== undefined && Math.abs(lastY - y) > 2) pageText += '\n';
          pageText += item.str + (item.hasEOL ? '\n' : '');
          lastY = y;
          if (pageText.length > 1000000) throw new Error('text limit');
        }
        pages.push(pageText);
      }
      text = pages.join('\n');
    } finally { await task.destroy(); }
  } else if (type === 'docx') {
    if (buffer.subarray(0, 2).toString() !== 'PK') throw new Error('invalid DOCX');
    await validateDocx(buffer);
    text = (await mammoth.extractRawText({ buffer }, { externalFileAccess: false })).value;
  } else throw new Error('invalid format');
  if (typeof text !== 'string' || text.length > 1000000) throw new Error('text limit');
  if (text.replace(/\s/g, '').length < 30) return { error: 'Не удалось извлечь текст. Возможно, это скан или документ защищён; OCR пока не поддерживается.' };
  return parseCard(text);
}

if (require.main === module) {
  // PDF.js иногда пишет предупреждения в stdout; не смешиваем их с JSON.
  console.log = () => {};
  console.warn = () => {};
  const chunks = [];
  process.stdin.on('data', chunk => chunks.push(chunk));
  process.stdin.on('end', async () => {
    try {
      const result = await extract(process.argv[2], Buffer.concat(chunks));
      process.stdout.write(JSON.stringify(result));
    } catch {
      process.stdout.write(JSON.stringify({ error: 'Не удалось прочитать документ. Убедитесь, что это текстовый PDF (до 10 страниц) или DOCX без пароля.' }));
    }
  });
}
module.exports = { extract, validateDocx };
