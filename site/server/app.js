import { createServer } from 'node:http';
import { join } from 'node:path';
import { adminRoutes } from './admin.js';
import { authRoutes, authenticate } from './auth.js';
import { openDb } from './db.js';
import { baseHeaders, createRouter, mediaCsp, readBody, serveStaticFile } from './http.js';
import { HttpError, createLimiter } from './util.js';
import { workRoutes } from './works.js';

export function createApp(config, existingDb = null) {
  const db = existingDb ?? openDb(join(config.dataDir, 'dalcygf.db'));
  // 空库尚未登记原版时仍可发布纯新增作品，替换目标继续由原版索引确认。
  db.prepare('INSERT OR IGNORE INTO cards(id, name, created_at) VALUES (?, ?, ?)').run(config.cardId, config.cardName, Date.now());
  const limiter = createLimiter();
  const router = createRouter();
  const sharedRoot = join(config.staticRoot, '..', 'shared');
  const avatarsDir = join(config.dataDir, 'avatars');

  const deps = { db, config, limiter, staticRoot: config.staticRoot };
  authRoutes(router, deps);
  workRoutes(router, deps);
  adminRoutes(router, deps);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    // 只为公共作品与原件索引放行预检请求
    if (
      req.method === 'OPTIONS' &&
      (pathname.startsWith('/api/works/') || pathname.startsWith('/api/images/') || pathname.startsWith('/api/audio/') || pathname === '/api/originals/current')
    ) {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const ip =
      config.trustProxy && req.headers['x-forwarded-for']
        ? String(req.headers['x-forwarded-for']).split(',')[0].trim()
        : req.socket?.remoteAddress || '127.0.0.1';

    const matched = router.match(req.method || 'GET', pathname);
    if (matched) {
      const ctx = {
        req,
        res,
        ip,
        params: matched.params,
        query: url.searchParams,
        status: 200,
        noStore: false,
        sent: false,
        headers: baseHeaders(),
        session: authenticate(db, config, req),
        raw: maxBytes => readBody(req, maxBytes),
        async json(maxBytes = 65_536) {
          const buf = await readBody(req, maxBytes);
          try {
            return buf.length ? JSON.parse(buf.toString('utf8')) : {};
          } catch {
            throw new HttpError(400, 'bad-json', '请求体不是有效的 JSON');
          }
        },
        html(markup) {
          ctx.sent = true;
          res.writeHead(ctx.status, {
            ...ctx.headers,
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(markup);
        },
        binary(buf, mime) {
          ctx.sent = true;
          res.writeHead(ctx.status, {
            ...ctx.headers,
            'Content-Type': mime,
            'Content-Length': buf.length,
          });
          res.end(buf);
        },
        sendStatic(root, rel) {
          ctx.sent = serveStaticFile(res, root, rel);
          return ctx.sent;
        },
      };

      try {
        const result = await matched.handler(ctx);
        if (!ctx.sent) {
          const payload = Buffer.from(JSON.stringify(result ?? {}), 'utf8');
          res.writeHead(ctx.status, {
            ...ctx.headers,
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': payload.length,
            ...(ctx.noStore ? { 'Cache-Control': 'no-store' } : {}),
          });
          res.end(payload);
        }
      } catch (err) {
        const status = err instanceof HttpError ? err.status : 500;
        const code = err instanceof HttpError ? err.code : 'internal-error';
        const message = err instanceof HttpError ? err.message : '服务器内部错误';
        if (!(err instanceof HttpError)) console.error('[dal-workshop]', pathname.startsWith('/api/auth/') ? '登录服务异常' : err);
        if (!res.headersSent) {
          const payload = Buffer.from(JSON.stringify({ error: code, message, ...(err.extra || {}) }), 'utf8');
          res.writeHead(status, {
            ...baseHeaders(),
            // 只继承公共接口已授予的跨域读取权限，不转发敏感头或成功响应的缓存策略。
            ...(ctx.headers['Access-Control-Allow-Origin'] === '*' ? {'Access-Control-Allow-Origin':'*'} : {}),
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': payload.length,
            'Cache-Control': 'no-store',
          });
          res.end(payload);
        }
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'not-found', message: '接口不存在' }));
      return;
    }

    // 共享模块同源暴露至 /shared/*
    if (pathname.startsWith('/shared/')) {
      if (serveStaticFile(res, sharedRoot, pathname.slice('/shared/'.length))) return;
    }
    // 用户下载到本地的 Discord 头像
    if (pathname.startsWith('/media/avatars/')) {
      if (serveStaticFile(res, avatarsDir, pathname.slice('/media/avatars/'.length), { 'Cache-Control': 'public, max-age=86400' })) return;
    }
    // 本地开场建档与视觉方案预览页（仅本机生成预览时存在，放行内联与 data: 脚本及同源工坊 iframe）
    if (pathname === '/opening-preview.html' || /^\/design-[123]\.html$/.test(pathname)) {
      const previewCsp =
        "default-src 'self'; script-src 'self' 'unsafe-inline' data:; style-src 'self' 'unsafe-inline'; " + mediaCsp + "; connect-src 'self'; font-src 'self' data:; frame-src 'self'";
      if (serveStaticFile(res, config.staticRoot, pathname.slice(1), { 'Content-Security-Policy': previewCsp })) return;
    }
    // 前端静态资源
    if (pathname !== '/' && serveStaticFile(res, config.staticRoot, pathname.slice(1))) return;

    // 对缺扩展名的静态路径返回 404，其余 SPA 路由返回 index.html
    if (/\.[a-z0-9]{1,6}$/i.test(pathname) || pathname.startsWith('/api/')) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'not-found', message: '资源不存在' }));
      return;
    }

    if (!serveStaticFile(res, config.staticRoot, 'index.html')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
  });

  return { server, db, config };
}
