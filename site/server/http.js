import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { MEDIA_ORIGINS } from '../shared/media-origins.js';
import { HttpError } from './util.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const hosts = [...new Set(Object.values(MEDIA_ORIGINS).map(value => new URL(value).origin))].join(' ');
export const mediaCsp = "img-src 'self' data: blob: " + hosts + "; media-src 'self' blob: " + hosts;
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // 允许嵌入酒馆全屏 iframe（不设 DENY/SAMEORIGIN），同时严禁内联脚本与外域脚本执行
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " + mediaCsp + "; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'",
};

export function createRouter() {
  const routes = [];
  const add = (method, pattern, handler) => {
    const keys = [];
    const regex = new RegExp(
      '^' +
        pattern.replace(/:([A-Za-z0-9_]+)/g, (_, k) => {
          keys.push(k);
          return '([^/]+)';
        }) +
        '$',
    );
    routes.push({ method, regex, keys, handler });
  };
  return {
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    put: (p, h) => add('PUT', p, h),
    delete: (p, h) => add('DELETE', p, h),
    match(method, pathname) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.regex.exec(pathname);
        if (!m) continue;
        const params = {};
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
        return { handler: r.handler, params };
      }
      return null;
    },
  };
}

export async function readBody(req, maxBytes) {
  const lenHeader = Number(req.headers['content-length']);
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    throw new HttpError(413, 'payload-too-large', `上传内容超过上限（${Math.round(maxBytes / 1024 / 1024)}MB）`);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new HttpError(413, 'payload-too-large', `上传内容超过上限（${Math.round(maxBytes / 1024 / 1024)}MB）`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function serveStaticFile(res, rootDir, relPath, extraHeaders = {}) {
  const root = resolve(rootDir);
  const safeRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = resolve(join(root, safeRel));
  if (!full.startsWith(root) || !existsSync(full)) return false;
  const st = statSync(full);
  if (!st.isFile()) return false;
  const ext = extname(full).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const cache = ext === '.webp' || ext === '.png' ? 'public, max-age=604800' : 'no-cache, no-store, must-revalidate';
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': mime,
    'Content-Length': st.size,
    'Cache-Control': cache,
    ...extraHeaders,
  });
  createReadStream(full).pipe(res);
  return true;
}

export function baseHeaders() {
  return { ...SECURITY_HEADERS };
}
