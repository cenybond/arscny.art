// Локальный приёмник PNG для листов кадров превью: POST http://127.0.0.1:8817/save?name=xxx.png (тело = dataURL).
// Пишет только в preview/atlas/sheets/, только .png, только с 127.0.0.1. Запуск: node preview/atlas/tools/sink.mjs
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'sheets');
createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'POST') { res.end('ok'); return; }
  const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'shot.png').replace(/[^a-z0-9_.-]/gi, '_');
  if (!name.endsWith('.png')) { res.statusCode = 400; res.end('png only'); return; }
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const s = Buffer.concat(chunks).toString(); const b64 = s.slice(s.indexOf(',') + 1);
    writeFileSync(join(OUT, name), Buffer.from(b64, 'base64')); res.end('saved ' + name);
  });
}).listen(8817, '127.0.0.1');
console.log('sink on 8817');
