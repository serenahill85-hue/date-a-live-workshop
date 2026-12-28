// 创作者通行码与 Discord OAuth2 + PKCE 共用 users、sessions、封禁和上传额度。
import { randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loginConfigured } from './config.js';
import { effectiveUploadMb, tx } from './db.js';
import { cleanLine, fail, hmac, now, randomId, randomToken, sha256, sha256Base64url } from './util.js';

const HANDOFF_TTL = 10 * 60_000;
const MAX_LIVE_HANDOFFS = 5000;
const MAX_CODE_TRIES = 5;
const B64URL_HASH = /^[A-Za-z0-9_-]{43}$/;
const SECRET = /^[A-Za-z0-9_-]{32,128}$/;
const HANDOFF_ID = /^[A-Za-z0-9_-]{24,64}$/;
const PAIR_COOKIE = 'dalcygf_pair';

// 前八位只用于查询独立盐。完整通行码只在本次请求中出现，异步派生避免阻塞其他请求。
const derive = promisify(scrypt);
const passcodeDigest = async (value, salt) => (await derive(value, salt, 32, {
  N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024,
})).toString('hex');
const hintFor = (config, value) => hmac(config.idHashKey, 'passcode:' + value.slice(0, 8));
const localOnly = user => user.provider_hash.startsWith('local:');

async function makePasscode(config) {
  const value = randomId(24).toUpperCase();
  const salt = randomToken(18);
  return {
    passcode: 'DAL-' + value.match(/.{4}/g).join('-'), hint: hintFor(config, value),
    salt, digest: await passcodeDigest(value, salt),
  };
}

function savePasscode(db, userId, { hint, salt, digest }) {
  db.prepare(`INSERT INTO user_passcodes(user_id, hint, salt, digest) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET hint = excluded.hint, salt = excluded.salt, digest = excluded.digest`)
    .run(userId, hint, salt, digest);
}

export function requireCreator(ctx) {
  const user = ctx.session?.user;
  if (!user) fail(401, 'unauthorized', '请先登录创作者账号');
  if (user.banned_at) fail(403, 'banned', '该账号已被限制发布与互动');
  return user;
}

function creatorName(value) {
  const name = cleanLine(value, 32);
  if (!name) fail(400, 'missing-name', '请填写创作者昵称');
  if (/^DAL(?:[ -][A-Z0-9]{4}){5}(?:[ -][A-Z0-9]{0,4})?$/i.test(name)) {
    fail(400, 'private-name', '昵称会公开显示，请勿在这里填写通行码。已有通行码请点「使用已有通行码登录」。');
  }
  return name;
}

const pairCookie = (value, secure) =>
  `${PAIR_COOKIE}=${value}; Path=/api/auth/; Max-Age=${HANDOFF_TTL / 1000}; HttpOnly; ${secure ? 'Secure; SameSite=None' : 'SameSite=Lax'}`;

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

const codeHash = (id, code) => sha256Base64url(`${id}:${code}`);
export const userAvatarUrl = file => (file ? `/media/avatars/${file}` : null);

export const publicUser = (u, maxUploadMb) => ({
  id: u.id,
  name: u.name,
  avatar: userAvatarUrl(u.avatar),
  role: u.role,
  banned: !!u.banned_at,
  ...(maxUploadMb != null ? { maxUploadMb } : {}),
  ...(u.has_passcode != null ? { hasPasscode: !!u.has_passcode, discordLinked: !localOnly(u) } : {}),
});

function sameSecret(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createSession(db, config, userId) {
  const token = randomToken(32);
  const t = now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?)').run(
    sha256(token),
    userId,
    t,
    t + config.sessionDays * 86_400_000,
    t,
  );
  db.prepare(
    `DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN (
       SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20)`,
  ).run(userId, userId);
  return token;
}

export function authenticate(db, config, req) {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!SECRET.test(token)) return null;
  const tokenHash = sha256(token);
  const row = db
    .prepare(`SELECT s.expires_at, s.last_used_at, u.*, EXISTS(SELECT 1 FROM user_passcodes WHERE user_id = u.id) AS has_passcode
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`)
    .get(tokenHash);
  const t = now();
  if (!row || row.expires_at < t) return null;
  if (t - row.last_used_at > 3_600_000) {
    db.prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE token_hash = ?').run(t, t + config.sessionDays * 86_400_000, tokenHash);
  }
  return { tokenHash, user: row };
}

export async function upsertUser(db, config, { providerKey, name, avatarSource = null, discordId = null }) {
  const providerHash = hmac(config.idHashKey, providerKey);
  const t = now();
  const isAdmin = Boolean(discordId && config.adminDiscordIds?.has(String(discordId)));
  const existing = db.prepare('SELECT id, name, avatar, role, custom_name FROM users WHERE provider_hash = ?').get(providerHash);
  let userId;
  if (existing) {
    userId = existing.id;
    if (existing.custom_name) name = existing.name;
    const nextRole = isAdmin ? 'admin' : existing.role;
    db.prepare('UPDATE users SET name = ?, role = ?, last_login_at = ? WHERE id = ?').run(name, nextRole, t, userId);
    if (existing.name !== name) {
      db.prepare('UPDATE works_fts SET author = ? WHERE work_id IN (SELECT id FROM works WHERE author_id = ?)').run(name, userId);
    }
  } else {
    userId = randomId(10);
    db.prepare('INSERT INTO users (id, provider_hash, name, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      userId,
      providerHash,
      name,
      isAdmin ? 'admin' : 'user',
      t,
      t,
    );
  }
  if (avatarSource) {
    const file = await downloadAvatar(config, userId, avatarSource).catch(() => null);
    if (file) {
      db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(file, userId);
      if (existing?.avatar && existing.avatar !== file) unlink(join(config.dataDir, 'avatars', existing.avatar)).catch(() => {});
    }
  }
  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
}

async function downloadAvatar(config, userId, url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 1024 * 1024) return null;
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[type];
  const dir = join(config.dataDir, 'avatars');
  await mkdir(dir, { recursive: true });
  const file = `${userId}-${randomId(6)}.${ext}`;
  await writeFile(join(dir, file), buf);
  return file;
}

function discordAvatar(cdnBase, me) {
  if (me.avatar && /^(a_)?[0-9a-f]{32}$/.test(me.avatar)) return `${cdnBase}/avatars/${me.id}/${me.avatar}.png?size=128`;
  let index = 0;
  try {
    index = me.discriminator && me.discriminator !== '0' ? Number(me.discriminator) % 5 : Number((BigInt(me.id) >> 22n) % 6n);
  } catch {}
  return `${cdnBase}/embed/avatars/${index}.png`;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function resultPage({ title, message, tone = 'halt', code = null }) {
  const codeHtml = code ? `<div class="auth-code" aria-label="确认码 ${code}">${code.slice(0, 3)}<span></span>${code.slice(3)}</div>` : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · 约战工坊</title>
<script src="/js/theme.js"></script><link rel="stylesheet" href="/auth/auth.css"></head>
<body data-ok="${{ ok: 1, code: 2, halt: 0 }[tone]}">
<main class="auth-card"><h1>${esc(title)}</h1><p>${esc(message)}</p>${codeHtml}
<button type="button" id="close">关闭页面</button></main>
<script src="/auth/done.js"></script></body></html>`;
}

function basicAuth(config) {
  return `Basic ${Buffer.from(`${config.discord.clientId}:${config.discord.clientSecret}`).toString('base64')}`;
}

export function authRoutes(router, { db, config, limiter, staticRoot }) {
  const isHttps = config.publicOrigin.startsWith('https://');

  router.get('/api/auth/config', () => ({
    discord: loginConfigured(config),
    devLogin: config.devLogin,
    passcode: true,
  }));

  router.post('/api/auth/passcode/register', async ctx => {
    limiter.hit(`register:${ctx.ip}`, 5, 60_000);
    ctx.noStore = true;
    const name = creatorName((await ctx.json(4096))?.name);
    const key = await makePasscode(config);
    const id = randomId(10);
    const t = now();
    return tx(db, () => {
      db.prepare(`INSERT INTO users(id, provider_hash, name, custom_name, created_at, last_login_at)
        VALUES (?, ?, ?, 1, ?, ?)`).run(id, 'local:' + randomId(20), name, t, t);
      savePasscode(db, id, key);
      const user = db.prepare('SELECT *, 1 AS has_passcode FROM users WHERE id = ?').get(id);
      return { token: createSession(db, config, id), user: publicUser(user, effectiveUploadMb(db, config, user)), passcode: key.passcode };
    });
  });

  router.post('/api/auth/passcode/login', async ctx => {
    limiter.hit(`login:${ctx.ip}`, 12, 60_000);
    ctx.noStore = true;
    const value = String((await ctx.json(4096))?.passcode ?? '').toUpperCase()
      .replace(/[\s‐‑–—-]/g, '').replace(/^DAL/, '').replace(/O/g, '0').replace(/[LI]/g, '1');
    const deny = () => fail(401, 'invalid-passcode', '通行码无效，请核对后重试');
    if (!/^[0-9A-HJKMNP-TV-Z]{24}$/.test(value)) deny();
    const hint = hintFor(config, value);
    limiter.hit(`passcode:${hint}`, 8, 60_000);
    const key = db.prepare('SELECT * FROM user_passcodes WHERE hint = ?').get(hint);
    const digest = await passcodeDigest(value, key?.salt || randomToken(18));
    if (!key || !sameSecret(digest, key.digest)) deny();
    // 重置通行码后，即使旧请求在派生中也不能获得新会话。
    const user = db.prepare(`SELECT u.*, 1 AS has_passcode FROM users u JOIN user_passcodes p ON p.user_id = u.id
      WHERE u.id = ? AND p.hint = ?`).get(key.user_id, hint);
    if (!user) deny();
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now(), user.id);
    return { token: createSession(db, config, user.id), user: publicUser(user, effectiveUploadMb(db, config, user)) };
  });

  router.post('/api/auth/passcode/issue', async ctx => {
    const user = requireCreator(ctx);
    ctx.noStore = true;
    limiter.hit(`issue:${user.id}`, 4, 60_000);
    const previous = db.prepare('SELECT hint FROM user_passcodes WHERE user_id = ?').get(user.id)?.hint;
    if (previous && (await ctx.json(4096))?.replace !== true) fail(409, 'replace-required', '重新生成后，原通行码将失效');
    const key = await makePasscode(config);
    if (db.prepare('SELECT hint FROM user_passcodes WHERE user_id = ?').get(user.id)?.hint !== previous) {
      fail(409, 'already-issued', '账号的通行码已经更改，请刷新后重试');
    }
    savePasscode(db, user.id, key);
    return { passcode: key.passcode };
  });

  router.post('/api/me/name', async ctx => {
    const user = requireCreator(ctx);
    const name = creatorName((await ctx.json(4096))?.name);
    tx(db, () => {
      db.prepare('UPDATE users SET name = ?, custom_name = 1 WHERE id = ?').run(name, user.id);
      db.prepare('UPDATE works_fts SET author = ? WHERE work_id IN (SELECT id FROM works WHERE author_id = ?)').run(name, user.id);
    });
    return { name };
  });

  router.post('/api/auth/handoff', async ctx => {
    limiter.hit(`handoff:${ctx.ip}`, 15, 60_000);
    const { id, challenge, bindDiscord } = await ctx.json(4096);
    const bindingUser = bindDiscord === true ? requireCreator(ctx) : null;
    if (bindingUser && !localOnly(bindingUser)) fail(409, 'already-linked', '该账号已绑定 Discord');
    if (!HANDOFF_ID.test(id ?? '') || !B64URL_HASH.test(challenge ?? '')) fail(400, 'bad-handoff', '登录参数无效');
    const t = now();
    db.prepare('DELETE FROM login_handoffs WHERE expires_at < ?').run(t);
    if (db.prepare('SELECT COUNT(*) AS n FROM login_handoffs').get().n >= MAX_LIVE_HANDOFFS) fail(503, 'busy', '当前登录请求过多，请稍后重试');
    if (db.prepare('SELECT 1 FROM login_handoffs WHERE id = ?').get(id)) fail(409, 'handoff-exists', '请重新点击登录');
    let pair = readCookie(ctx.req, PAIR_COOKIE);
    if (!SECRET.test(pair ?? '')) pair = randomToken(24);
    ctx.headers['Set-Cookie'] = pairCookie(pair, isHttps);
    db.prepare('INSERT INTO login_handoffs (id, challenge, pair_hash, status, created_at, expires_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      id,
      challenge,
      sha256Base64url(pair),
      'pending',
      t,
      t + HANDOFF_TTL,
      bindingUser?.id ?? null,
    );
    return { id, expiresIn: HANDOFF_TTL / 1000 };
  });

  router.get('/auth/discord/start', async ctx => {
    if (!ctx.sendStatic(staticRoot, 'auth/start.html')) fail(404, 'not-found', '页面不存在');
  });

  router.post('/api/auth/handoff/start', async ctx => {
    limiter.hit(`hstart:${ctx.ip}`, 20, 60_000);
    const { id } = await ctx.json(4096);
    const h = HANDOFF_ID.test(id ?? '') ? db.prepare('SELECT * FROM login_handoffs WHERE id = ?').get(id) : null;
    if (!h) fail(404, 'handoff-not-ready', '登录请求尚未就绪，请稍候或重新点击登录');
    if (h.expires_at < now() || h.status !== 'pending') fail(400, 'handoff-invalid', '登录请求已过期，请返回工坊重新点击登录');
    if (!loginConfigured(config)) fail(503, 'login-unavailable', 'Discord 登录尚未配置');
    const pair = readCookie(ctx.req, PAIR_COOKIE);
    const sameDevice = h.pair_hash && SECRET.test(pair ?? '') && sameSecret(sha256Base64url(pair), h.pair_hash);
    const binding = h.user_id ? 'link' : sameDevice ? 'cookie' : 'code';
    const state = randomToken(24);
    db.prepare('UPDATE login_handoffs SET oauth_state = ?, binding = ? WHERE id = ?').run(state, binding, id);
    const params = new URLSearchParams({
      client_id: config.discord.clientId,
      response_type: 'code',
      redirect_uri: `${config.publicOrigin}/auth/discord/callback`,
      scope: 'identify',
      state,
      prompt: binding === 'link' ? 'consent' : 'none',
    });
    return { url: `${config.discord.apiBase}/oauth2/authorize?${params}` };
  });

  router.get('/auth/discord/callback', async ctx => {
    limiter.hit(`callback:${ctx.ip}`, 30, 60_000);
    const send = (title, message, tone = 'halt', code = null) => ctx.html(resultPage({ title, message, tone, code }));
    const state = ctx.query.get('state') || '';
    const h = state ? db.prepare('SELECT * FROM login_handoffs WHERE oauth_state = ?').get(state) : null;
    if (!h || h.expires_at < now() || h.status !== 'pending') return send('链接已失效', '请关闭此页面，返回创意工坊重新登录。');
    db.prepare('UPDATE login_handoffs SET oauth_state = NULL WHERE id = ?').run(h.id);
    if (ctx.query.get('error') || !ctx.query.get('code')) {
      db.prepare("UPDATE login_handoffs SET status = 'failed' WHERE id = ?").run(h.id);
      return send('已取消授权', '未完成 Discord 授权，需要时可返回工坊重试。');
    }
    let me;
    try {
      const tokenRes = await fetch(`${config.discord.apiBase}/api/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basicAuth(config) },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: ctx.query.get('code'),
          redirect_uri: `${config.publicOrigin}/auth/discord/callback`,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}`);
      const { access_token: accessToken } = await tokenRes.json();
      const meRes = await fetch(`${config.discord.apiBase}/api/users/@me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!meRes.ok) throw new Error(`me ${meRes.status}`);
      me = await meRes.json();
      fetch(`${config.discord.apiBase}/api/oauth2/token/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basicAuth(config) },
        body: new URLSearchParams({ token: accessToken, token_type_hint: 'access_token' }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => {});
    } catch {
      db.prepare("UPDATE login_handoffs SET status = 'failed' WHERE id = ?").run(h.id);
      return send('连接 Discord 失败', '请关闭页面后返回创意工坊重试。');
    }
    if (!me?.id || !/^\d{5,25}$/.test(String(me.id))) {
      db.prepare("UPDATE login_handoffs SET status = 'failed' WHERE id = ?").run(h.id);
      return send('账号信息异常', 'Discord 未返回有效身份，请重试。');
    }
    if (h.binding === 'link') {
      const providerHash = hmac(config.idHashKey, `discord:${me.id}`);
      const target = db.prepare('SELECT name FROM users WHERE id = ?').get(h.user_id);
      if (!target || db.prepare('SELECT 1 FROM users WHERE provider_hash = ?').get(providerHash)) {
        db.prepare("UPDATE login_handoffs SET status = 'failed' WHERE id = ?").run(h.id);
        return send('无法绑定', '此 Discord 身份已有工坊账号。请用该账号登录后生成备用通行码。');
      }
      // 确认码与原账号登录态同时通过才真正绑定。在回调页关闭时不留下半绑定账号。
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      db.prepare("UPDATE login_handoffs SET status = 'confirm', bind_provider_hash = ?, code_hash = ? WHERE id = ?")
        .run(providerHash, codeHash(h.id, code), h.id);
      return send('确认绑定 Discord', `若要将当前 Discord 绑定到工坊账号「${target.name}」，请在自己打开的工坊输入下方确认码。如需放弃，请关闭此页。`, 'code', code);
    }
    const user = await upsertUser(db, config, {
      providerKey: `discord:${me.id}`,
      discordId: String(me.id),
      name: cleanLine(me.global_name || me.username, 32) || 'Discord 用户',
      avatarSource: discordAvatar(config.discord.cdnBase, me),
    });
    if (h.binding === 'cookie') {
      db.prepare("UPDATE login_handoffs SET status = 'ready', user_id = ? WHERE id = ?").run(user.id, h.id);
      return send('已登录', `${user.name}，请切回创意工坊继续操作。`, 'ok');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    db.prepare("UPDATE login_handoffs SET status = 'confirm', user_id = ?, code_hash = ?, attempts = 0 WHERE id = ?").run(
      user.id,
      codeHash(h.id, code),
      h.id,
    );
    return send('输入确认码完成登录', `请返回自己打开的创意工坊，填入以下 6 位确认码：`, 'code', code);
  });

  router.post('/api/auth/redeem', async ctx => {
    limiter.hit(`redeem:${ctx.ip}`, 150, 60_000);
    ctx.noStore = true;
    const { id, verifier, code } = await ctx.json(4096);
    const h = HANDOFF_ID.test(id ?? '') ? db.prepare('SELECT * FROM login_handoffs WHERE id = ?').get(id) : null;
    if (!h || !SECRET.test(verifier ?? '') || !sameSecret(sha256Base64url(verifier), h.challenge)) {
      fail(410, 'handoff-gone', '登录凭证已失效');
    }
    if (h.expires_at < now() || h.status === 'failed') {
      db.prepare('DELETE FROM login_handoffs WHERE id = ?').run(id);
      fail(410, 'handoff-gone', '登录已取消或超时');
    }
    if (h.status === 'pending') {
      ctx.status = 202;
      return { pending: true };
    }
    if (h.binding === 'link' && requireCreator(ctx).id !== h.user_id) fail(403, 'wrong-user', '请回到发起绑定的账号操作');
    if (h.status === 'confirm') {
      if (code == null || code === '') {
        ctx.status = 202;
        return { pending: true, needCode: true };
      }
      const digits = String(code).replace(/\s+/g, '');
      if (!/^\d{6}$/.test(digits) || !sameSecret(codeHash(h.id, digits), h.code_hash)) {
        const tries = h.attempts + 1;
        if (tries >= MAX_CODE_TRIES) {
          db.prepare('DELETE FROM login_handoffs WHERE id = ?').run(id);
          fail(410, 'code-locked', '错误次数过多，请重新登录');
        }
        db.prepare('UPDATE login_handoffs SET attempts = ? WHERE id = ?').run(tries, id);
        fail(400, 'wrong-code', `确认码有误（剩余 ${MAX_CODE_TRIES - tries} 次机会）`);
      }
    } else if (h.status !== 'ready') {
      fail(410, 'handoff-gone', '登录凭证已失效');
    }
    db.prepare('DELETE FROM login_handoffs WHERE id = ?').run(id);
    if (h.binding === 'link') {
      if (!h.bind_provider_hash || !localOnly(ctx.session.user) ||
          db.prepare('SELECT 1 FROM users WHERE provider_hash = ?').get(h.bind_provider_hash)) {
        fail(409, 'already-linked', '账号已绑定，请刷新后重试');
      }
      const linked = db.prepare('UPDATE users SET provider_hash = ? WHERE id = ? AND provider_hash = ?')
        .run(h.bind_provider_hash, h.user_id, ctx.session.user.provider_hash);
      if (!linked.changes) fail(409, 'already-linked', '账号已绑定，请刷新后重试');
      return { linked: true };
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(h.user_id);
    if (!user) fail(410, 'handoff-gone', '账号不存在');
    return { token: createSession(db, config, user.id), user: publicUser(user, effectiveUploadMb(db, config, user)) };
  });

  router.post('/api/auth/logout', ctx => {
    if (ctx.session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(ctx.session.tokenHash);
    return { ok: true };
  });

  if (config.devLogin) {
    router.post('/api/auth/dev-login', async ctx => {
      const body = await ctx.json(4096);
      const name = cleanLine(body.name, 32) || '本地创作者';
      const user = await upsertUser(db, config, { providerKey: `dev:${name}`, name });
      if (body.role === 'admin') db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
      const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      ctx.noStore = true;
      return { token: createSession(db, config, fresh.id), user: publicUser(fresh, effectiveUploadMb(db, config, fresh)) };
    });
  }
}
