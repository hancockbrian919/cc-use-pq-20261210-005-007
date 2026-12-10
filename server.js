import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lot } from './lot/catalog.js';
import { previewSheet } from './qualification/sheet.js';
import { openLedger } from './book/ledger.js';
import { read } from './book/queries.js';
import { Invalid, requireTruth } from './qualification/values.js';

const formats = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const json = 'application/json';

function write(response, status, type, data, cache = 'no-store') {
  response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff' });
  response.end(type === json ? JSON.stringify(data) : data);
}

async function readBody(request) {
  requireTruth(request.headers['content-type']?.split(';')[0] === json, 'media', '请提交 JSON', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 8192) chunks.push(chunk);
  }
  requireTruth(size <= 8192, 'size', '请求过大', 413);
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
  } catch {
    throw new Invalid('json', '读不到有效的 JSON');
  }
  requireTruth(value && typeof value === 'object' && !Array.isArray(value), 'body', '须提交 JSON 对象');
  return value;
}

async function staticAsset(request, response, root, path) {
  requireTruth(request.method === 'GET', 'method', '此入口只提供读取', 405);
  const name = path === '/' ? 'index.html' : path.slice(1);
  requireTruth(['index.html', 'main.css'].includes(name) || /^assets\/[A-Za-z0-9-]+\.js$/.test(name),
    'path', '资源不存在', 404);
  try {
    const bytes = await readFile(resolve(root, name));
    write(response, 200, formats[extname(name)], bytes, name.startsWith('assets/') ?
      'public, max-age=31536000, immutable' : 'no-cache');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Invalid('path', '未找到构建资源，请先执行构建', 404);
    throw error;
  }
}

async function dispatch(ledger, request, response, url) {
  const path = url.pathname.slice(5);
  if (request.method === 'GET') {
    const result = read(ledger, path, url.searchParams);
    if (path === 'certificate') {
      response.setHeader('Content-Disposition', 'attachment; filename="' + result.filename + '"');
      write(response, 200, 'text/csv', result.content);
    } else {
      write(response, 200, json, result);
    }
    return;
  }
  requireTruth(request.method === 'POST', 'method', '不支持的请求方法', 405);
  const body = await readBody(request);
  if (path === 'sheet-preview') {
    const info = lot(body.id);
    requireTruth(info, 'batch', '批次不存在', 404);
    requireTruth(body.data && typeof body.data === 'object', 'input', '需要对象请求');
    write(response, 200, json, previewSheet(info, ledger.get(body.id), body.data, ledger.now()));
    return;
  }
  const result = ledger.perform(path, body.id, body.request, body.data);
  write(response, result.replayed ? 200 : 201, json, result);
}

export function station(ledger, directory) {
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) await dispatch(ledger, request, response, url);
      else await staticAsset(request, response, directory, url.pathname);
    } catch (error) {
      if (error instanceof Invalid) {
        write(response, error.status, json, { code: error.code, message: error.message, details: error.details });
      } else {
        console.error(error);
        write(response, 500, json, { code: 'server', message: '账册暂时不可用' });
      }
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const ledger = openLedger(process.env.PILOT_LEDGER ?? 'var/pilot.sqlite3');
  const server = station(ledger, process.env.PILOT_BUILD ?? 'dist/split');
  server.on('close', () => ledger.close());
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  server.listen(Number(process.env.PORT ?? 4195), '127.0.0.1',
    () => console.log('http://127.0.0.1:' + server.address().port));
}
