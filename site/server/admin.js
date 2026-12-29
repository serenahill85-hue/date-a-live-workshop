// 站长后台接口：下架/恢复作品、封禁/解封用户、两级上传额度调控、举报处理、导入新版原版基准卡。
import { publicUser } from './auth.js';
import { DEFAULT_UPLOAD_META, audit, defaultUploadMb, effectiveUploadMb, setMeta, tx } from './db.js';
import { cardJsonFromPng } from './formats.js';
import { currentOriginal, importOriginal } from './original.js';
import { cleanLine, fail, now } from './util.js';
import { updateFts } from './works.js';

function requireAdmin(ctx) {
  const u = ctx.session?.user;
  if (!u || u.role !== 'admin') fail(403, 'admin-only', '需要站长权限');
  return u;
}

export function adminRoutes(router, { db, config }) {
  router.get('/api/admin/overview', ctx => {
    requireAdmin(ctx);
    const defMb = defaultUploadMb(db, config);
    const users = db
      .prepare('SELECT * FROM users ORDER BY last_login_at DESC LIMIT 200')
      .all()
      .map(u => ({
        ...publicUser(u, effectiveUploadMb(db, config, u, defMb)),
        customUploadMb: u.max_upload_mb,
        lastLoginAt: u.last_login_at,
      }));
    const reports = db
      .prepare(
        `SELECT r.*, w.title AS work_title, u.name AS reporter_name
         FROM reports r
         LEFT JOIN works w ON w.id = r.work_id
         JOIN users u ON u.id = r.reporter_id
         ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 100`,
      )
      .all();
    const removedWorks = db
      .prepare("SELECT id, title, status, removed_reason, updated_at FROM works WHERE card_id = ? AND status = 'removed' ORDER BY updated_at DESC LIMIT 100")
      .all(config.cardId);
    const works = db.prepare(`SELECT w.id, w.title, w.status, w.removed_reason AS removedReason, w.rating, u.name AS author,
      w.featured_at IS NOT NULL AS featured FROM works w JOIN users u ON u.id = w.author_id
      WHERE w.card_id = ? ORDER BY w.featured_at DESC, w.updated_at DESC`).all(config.cardId)
      .map(w => ({ ...w, featured: !!w.featured }));
    const orig = currentOriginal(db, config.cardId);
    return {
      defaultMaxUploadMb: defMb,
      maxUploadCeilingMb: config.maxUploadCeilingMb,
      currentOriginal: orig,
      users,
      reports,
      removedWorks,
      works,
    };
  });

  router.post('/api/admin/settings/upload-limit', async ctx => {
    const admin = requireAdmin(ctx);
    const { mb } = await ctx.json(4096);
    const n = Number(mb);
    if (!Number.isInteger(n) || n < 1 || n > config.maxUploadCeilingMb) {
      fail(400, 'bad-limit', `默认上传上限须为 1～${config.maxUploadCeilingMb} MB 的整数`);
    }
    setMeta(db, DEFAULT_UPLOAD_META, n);
    audit(db, admin.id, 'settings.upload_limit', null, `${n}MB`);
    return { defaultMaxUploadMb: n };
  });

  router.post('/api/admin/users/:id/upload-limit', async ctx => {
    const admin = requireAdmin(ctx);
    const { mb } = await ctx.json(4096);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.params.id);
    if (!target) fail(404, 'not-found', '用户不存在');
    let custom = null;
    if (mb != null && String(mb).trim() !== '') {
      const n = Number(mb);
      if (!Number.isInteger(n) || n < 1 || n > config.maxUploadCeilingMb) {
        fail(400, 'bad-limit', `单用户额度须为 1～${config.maxUploadCeilingMb} MB 的整数，或留空恢复默认`);
      }
      custom = n;
    }
    db.prepare('UPDATE users SET max_upload_mb = ? WHERE id = ?').run(custom, target.id);
    audit(db, admin.id, 'user.upload_limit', target.id, custom == null ? 'default' : `${custom}MB`);
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id);
    return { customUploadMb: custom, effectiveUploadMb: effectiveUploadMb(db, config, fresh) };
  });

  router.post('/api/admin/users/:id/ban', async ctx => {
    const admin = requireAdmin(ctx);
    const { banned, reason } = await ctx.json(4096);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.params.id);
    if (!target) fail(404, 'not-found', '用户不存在');
    if (target.role === 'admin' && banned) fail(400, 'cannot-ban-admin', '不能封禁站长账号');
    db.prepare('UPDATE users SET banned_at = ?, ban_reason = ? WHERE id = ?').run(
      banned ? now() : null,
      banned ? cleanLine(reason, 200) : null,
      target.id,
    );
    audit(db, admin.id, banned ? 'user.ban' : 'user.unban', target.id, cleanLine(reason, 200));
    return { ok: true };
  });

  router.post('/api/admin/works/:id/featured', async ctx => {
    const admin = requireAdmin(ctx);
    const { featured } = await ctx.json(4096);
    if (typeof featured !== 'boolean') fail(400, 'bad-featured', '请选择是否设为精选');
    const row = db.prepare('SELECT id, status FROM works WHERE id = ? AND card_id = ?').get(ctx.params.id, config.cardId);
    if (!row) fail(404, 'not-found', '作品不存在');
    if (featured && row.status !== 'published') fail(409, 'not-published', '仅可精选已公开的作品');
    db.prepare('UPDATE works SET featured_at = ? WHERE id = ?').run(featured ? now() : null, row.id);
    audit(db, admin.id, featured ? 'work.feature' : 'work.unfeature', row.id);
    return { featured };
  });

  router.post('/api/admin/works/:id/status', async ctx => {
    const admin = requireAdmin(ctx);
    const { status, reason } = await ctx.json(4096);
    if (!['published', 'removed'].includes(status)) fail(400, 'bad-status', '状态无效');
    const w = db.prepare('SELECT * FROM works WHERE id = ? AND card_id = ?').get(ctx.params.id, config.cardId);
    if (!w) fail(404, 'not-found', '作品不存在');
    if (w.status === 'withdrawn') fail(409, 'author-withdrawn', '作品已由作者撤回，请由作者决定是否重新发布。');
    tx(db, () => {
      db.prepare('UPDATE works SET status = ?, removed_reason = ?, featured_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?').run(
        status,
        status === 'removed' ? cleanLine(reason, 200) : null,
        now(),
        w.id,
      );
      updateFts(db, w.id);
      audit(db, admin.id, `work.${status}`, w.id, cleanLine(reason, 200));
    });
    return { ok: true };
  });

  router.post('/api/admin/reports/:id/resolve', async ctx => {
    const admin = requireAdmin(ctx);
    const { note } = await ctx.json(4096);
    db.prepare("UPDATE reports SET status = 'resolved', note = ?, handled_by = ?, handled_at = ? WHERE id = ?").run(
      cleanLine(note, 200),
      admin.id,
      now(),
      Number(ctx.params.id),
    );
    return { ok: true };
  });

  router.post('/api/admin/originals', async ctx => {
    const admin = requireAdmin(ctx);
    const label = cleanLine(decodeURIComponent(String(ctx.req.headers['x-label'] || '')), 60);
    const note = cleanLine(decodeURIComponent(String(ctx.req.headers['x-note'] || '')), 300);
    const buf = await ctx.raw(config.maxUploadCeilingMb * 1024 * 1024);
    const card = cardJsonFromPng(buf) ?? JSON.parse(buf.toString('utf8'));
    const res = importOriginal(db, {
      cardId: config.cardId,
      cardName: config.cardName,
      label,
      note,
      card,
      dataDir: config.dataDir,
    });
    audit(db, admin.id, 'original.import', String(res.originalId), res.label);
    return res;
  });
}
