const { spawn } = require('child_process');
const path = require('path');
let active = 0;

function extractCard(type, buffer) {
  if (active >= 1) {
    const err = new Error('Распознавание уже выполняется. Повторите через несколько секунд.'); err.status = 429; throw err;
  }
  active++;
  return new Promise((resolve, reject) => {
    let child, output = '', finished = false, timer;
    const done = (err, result) => {
      if (finished) return;
      finished = true; active--; clearTimeout(timer);
      if (err) reject(err); else resolve(result);
    };
    try {
      child = spawn(process.execPath, ['--max-old-space-size=128', path.join(__dirname, 'client-card-worker.js'), type], {
        stdio: ['pipe', 'pipe', 'ignore'], env: { NODE_ENV: 'production', PATH: process.env.PATH || '' },
      });
      timer = setTimeout(() => { child.kill('SIGKILL'); done(new Error('Превышено время обработки документа')); }, 15000);
      child.on('error', () => done(new Error('Не удалось запустить обработку документа')));
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => {
        output += chunk.toString();
        if (output.length > 1024 * 1024) { child.kill('SIGKILL'); done(new Error('Ответ слишком большой')); }
      });
      child.on('close', code => {
        if (finished) return;
        if (code !== 0) return done(new Error('Не удалось обработать документ'));
        try { done(null, JSON.parse(output)); } catch { done(new Error('Не удалось обработать документ')); }
      });
      child.stdin.end(buffer);
    } catch (err) { done(err); }
  });
}
module.exports = { extractCard };
