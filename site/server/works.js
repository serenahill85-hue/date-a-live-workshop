import { WORKSHOP_SCHEMA, buildAiPrompt } from '../shared/ai-protocol.js';
import { BUILTIN_SPIRITS } from '../shared/card-catalog.js';
import { analyzeCode } from '../shared/codeflags.js';
import { MAX_AUDIO_BYTES } from '../shared/audio.js';
import {
  KINDS,
  KIND_OPS,
  PartError,
  SECTION_ORDER,
  WB_CATEGORIES,
  categorizeEntry,
  checkTargetGuard,
  formatRegexDiff,
  isCoreTarget,
  normalizePart,
  oneLine,
  partBrief,
  partImageHashes,
  partName,
  resolveAutoCover,
  resolveWorkSections,
} from '../shared/parts.js';
import { publicUser, userAvatarUrl, requireCreator as requireUser } from './auth.js';
import { audioSize, readAudio, storeAudio } from './audio.js';
import { compareParsedUpload } from './compare.js';
import { audit, effectiveUploadMb, highestRating, tx } from './db.js';
import { parseUpload } from './formats.js';
import { HASH64, hasImage, readImage, storeUploadedImage } from './images.js';
import {
  buildOriginalOtaDelta,
  updaterOnly,
  needsEntryUpgrade,
  checkOriginalOta,
  currentOriginal,
  originalIndex,
  workPartHash as partHash,
  resolveTarget,
} from './original.js';
import { cleanLine, fail, hmac, now, randomId } from './util.js';

function highestCodeFlag(flags) {
  if (flags.includes('remote')) return 'remote';
  if (flags.includes('code')) return 'code';
  return 'none';
}

function normalizeTags(value) {
  const tags = Array.isArray(value) ? value : String(value || '').split(/[,，、\n]/);
  return [...new Set(tags.map(v => oneLine(v, 24).replace(/^#+/, '').trim()).filter(Boolean))].slice(0, 20);
}

function validateAndNormalizeSubmittedParts(config, body, index, maxBytes) {
  const rawParts = body?.parts;
  if (!Array.isArray(rawParts) || !rawParts.length) fail(400, 'empty-parts', '请至少包含一个部件');
  if (rawParts.length > 600) fail(400, 'too-many-parts', '单个作品最多包含 600 个部件');

  let avatarCount = 0;
  let cgCount = 0;
  const out = [];
  const audioHashes = new Set();
  let totalAudio = 0;

  rawParts.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') fail(400, 'bad-part', `第 ${i + 1} 个部件格式无效`);
    const kind = String(raw.kind ?? '');
    const op = String(raw.op ?? 'add');
    if (!KINDS.includes(kind) || !KIND_OPS[kind].includes(op)) {
      fail(400, 'bad-part-op', `部件类型 ${kind} 不支持操作 ${op}`);
    }
    if (kind === 'avatar' && ++avatarCount > 500) fail(400, 'too-many-avatars', '单个作品最多包含 500 张头像');
    if (kind === 'cg' && ++cgCount > 200) fail(400, 'too-many-cgs', '单个作品最多包含 200 张插画/相册照片');

    let targetRow = null;
    if (op !== 'add') {
      const targetKey = oneLine(raw.target_key ?? raw.targetKey, 200);
      const targetAlt = oneLine(raw.target_alt ?? raw.targetAlt, 200);
      if (!targetKey) fail(400, 'missing-target', `第 ${i + 1} 项「${op}」缺少指向的原版目标`);
      targetRow =
        index?.byKey.get(`${kind}:${targetKey}`) ??
        (targetAlt ? index?.byAlt.get(`${kind}:${targetAlt}`) : null) ??
        null;
      if (!targetRow) fail(400, 'target-not-found', `当前原版中不存在目标「${targetKey}」`);
    }

    let data = null;
    if (op !== 'disable') {
      data = normalizePart(kind, raw.data, i);
      if (partImageHashes(kind, data).some(hash => !hasImage(config.dataDir, hash))) {
        fail(400, 'missing-image', `部件「${partName(kind, data)}」引用的图片尚未上传`);
      }
      if (kind === 'audio' && data.hash) {
        const bytes = audioSize(config.dataDir, data);
        if (!audioHashes.has(data.hash)) totalAudio += bytes;
        audioHashes.add(data.hash);
      }
      if (kind === 'script') checkTargetGuard(kind, op, data.id, data.name);
    }

    const checkKey = targetRow ? targetRow.key : kind === 'entry' ? data?.name : kind === 'script' ? data?.id : data?.script_name;
    checkTargetGuard(kind, op, checkKey, data?.name);

    const name = op === 'disable' ? targetRow.name : partName(kind, data);
    const code = op === 'disable' ? { flag: 'none', urls: [], hiddenChars: false } : analyzeCode(kind, data);
    const hash = op === 'disable' ? null : partHash(kind, data);
    const jsonData = op === 'disable' ? null : JSON.stringify(data);

    out.push({
      ord: i,
      kind,
      op,
      target_key: targetRow ? targetRow.key : null,
      target_alt: targetRow ? targetRow.alt_key : null,
      target_name: targetRow ? targetRow.name : null,
      target_hash: targetRow ? targetRow.hash : null,
      name,
      data,
      jsonData,
      hash,
      size: jsonData ? jsonData.length : 0,
      code_flag: code.flag,
      remote_urls: JSON.stringify(code.urls),
      brief: op === 'disable' ? null : partBrief(kind, data),
    });
  });

  if (totalAudio && totalAudio + Buffer.byteLength(JSON.stringify(body)) > maxBytes) {
    fail(413, 'upload-limit', '作品内容与音频合计超过本次上传额度');
  }
  return out;
}

function summarizeWorkRow(w, author) {
  const cover = w.cover || resolveAutoCover(JSON.parse(w.preview || '[]'), w.title);
  return {
    id: w.id,
    section: w.section,
    sections: w.sections ? w.sections.split(',').filter(Boolean) : [w.section],
    category: w.category,
    title: w.title,
    summary: w.summary,
    tags: JSON.parse(w.tags || '[]'),
    featured: w.featured_at != null,
    rating: w.rating || 'safe',
    cover,
    wbMode: w.wb_mode,
    bookName: w.book_name,
    status: w.status,
    revision: w.revision,
    version: w.version_no,
    likes: w.like_count,
    downloads: w.download_count,
    codeFlag: w.code_flag,
    ops: w.ops ? w.ops.split(',').filter(Boolean) : [],
    kinds: w.kinds ? w.kinds.split(',').filter(Boolean) : [],
    partCount: w.part_count,
    preview: JSON.parse(w.preview || '[]'),
    createdAt: w.created_at,
    updatedAt: w.updated_at,
    publishedAt: w.published_at,
    author: {
      id: author.id,
      name: author.name,
      avatar: userAvatarUrl(author.avatar),
    },
  };
}

function updateFts(db, workId, { title, summary, intro, authorName, partNames }) {
  db.prepare('DELETE FROM works_fts WHERE work_id = ?').run(workId);
  db.prepare('INSERT INTO works_fts (work_id, title, summary, intro, author, parts) VALUES (?, ?, ?, ?, ?, ?)').run(
    workId,
    title,
    summary,
    intro,
    authorName,
    partNames,
  );
}

export function workRoutes(router, { db, config, limiter }) {
  router.get('/api/health', () => ({ ok: true, cardId: config.cardId }));

  router.get('/api/schema', () => ({
    ...WORKSHOP_SCHEMA,
    prompts: {
      spirit: buildAiPrompt('spirit'),
      worldbook: buildAiPrompt('worldbook'),
      story_pack: buildAiPrompt('story_pack'),
    },
  }));

  router.get('/api/images/:file', async ctx => {
    const m = /^([0-9a-f]{64})\.webp$/i.exec(ctx.params.file || '');
    if (!m) fail(404, 'not-found', '图片不存在');
    const buf = await readImage(config.dataDir, m[1].toLowerCase());
    if (!buf) fail(404, 'not-found', '图片不存在');
    ctx.headers['Access-Control-Allow-Origin'] = '*';
    ctx.headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    return ctx.binary(buf, 'image/webp');
  });

  router.get('/api/audio/:file', async ctx => {
    const pair = /^([0-9a-f]{64})\.(mp3|ogg|opus)$/.exec(ctx.params.file);
    if (!pair) fail(404, 'bad-audio-path', '音频不存在');
    const { bytes, mime } = await readAudio(config.dataDir, pair[1], pair[2]);
    ctx.headers['Access-Control-Allow-Origin'] = '*';
    ctx.headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    return ctx.binary(bytes, mime);
  });

  router.get('/api/stats', () => {
    const orig = currentOriginal(db, config.cardId);
    const totalWorks = db
      .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(download_count), 0) AS dl FROM works WHERE card_id = ? AND status = 'published'")
      .get(config.cardId);
    const sections = Object.fromEntries(SECTION_ORDER.map(s => [s, 0]));
    const rows = db.prepare("SELECT sections FROM works WHERE card_id = ? AND status = 'published'").all(config.cardId);
    for (const r of rows) {
      for (const s of String(r.sections || '').split(',')) {
        if (s in sections) sections[s]++;
      }
    }
    const categories = Object.fromEntries(WB_CATEGORIES.map(c => [c, 0]));
    const catRows = db
      .prepare("SELECT category, COUNT(*) AS n FROM works WHERE card_id = ? AND status = 'published' AND category IS NOT NULL GROUP BY category")
      .all(config.cardId);
    for (const r of catRows) if (r.category in categories) categories[r.category] = r.n;

    const origCounts = {};
    if (orig) {
      for (const r of db.prepare('SELECT kind, COUNT(*) AS n FROM original_parts WHERE original_id = ? GROUP BY kind').all(orig.id)) {
        origCounts[r.kind] = r.n;
      }
    }
    return {
      works: totalWorks.n,
      downloads: totalWorks.dl,
      sections,
      categories,
      original: orig ? { id: orig.id, label: orig.label, createdAt: orig.created_at, counts: origCounts } : null,
    };
  });

  router.get('/api/originals/current', () => {
    const orig = currentOriginal(db, config.cardId);
    if (!orig) return { original: null, spirits: BUILTIN_SPIRITS, parts: [] };
    const idx = originalIndex(db, orig.id);
    return {
      original: { id: orig.id, label: orig.label, note: orig.note, createdAt: orig.created_at },
      spirits: BUILTIN_SPIRITS,
      parts: idx.rows.map(r => ({
        kind: r.kind,
        key: r.key,
        altKey: r.alt_key,
        hash: r.hash,
        imageHash: r.kind === 'avatar' ? r.data?.image : undefined,
        name: r.name,
        category: r.category,
        enabled: r.enabled,
        size: r.size,
        codeFlag: r.code_flag,
        artPath: r.data?.artPath || null,
        stageMin: r.data?.stageMin || null,
        rating: r.data?.rating || null,
      })),
    };
  });

  // 轻量检查官方主卡是否有新版本 OTA 热更（供酒馆内 0 楼封面与工坊顶栏轮询，支持跨域调用）
  router.get('/api/originals/ota-check', ctx => {
    ctx.headers['Access-Control-Allow-Origin'] = '*';
    ctx.noStore = true;
    const cardVer = String(ctx.query.get('cardVer') || '').slice(0, 60);
    return checkOriginalOta(db, config.cardId, { cardVer });
  });

  // 带当前绑定主世界书/正则/脚本实时哈希指纹的深度 OTA 检查（可检测玩家手动切回/还原旧世界书后重新解锁热更）
  router.post('/api/originals/ota-check', async ctx => {
    ctx.headers['Access-Control-Allow-Origin'] = '*';
    ctx.noStore = true;
    const body = await ctx.json(262_144);
    const cardVer = String(body?.cardVer || ctx.query.get('cardVer') || '').slice(0, 60);
    const check = checkOriginalOta(db, config.cardId, { cardVer, hashes: body?.hashes || null });
    if (body?.preview === true && !check.blockedReason && (check.hasUpdate || check.driftCounts?.userModifiedEntries > 0)) {
      check.previewEntries = buildOriginalOtaDelta(db, config.cardId, { ...body.hashes, cardVer })?.entries || [];
    }
    return check;
  });

  // 拉取官方主卡完整 OTA 热更包（无哈希对照时的只读回退）
  router.get('/api/originals/ota-bundle', ctx => {
    ctx.headers['Access-Control-Allow-Origin'] = '*';
    ctx.noStore = true;
    const delta = buildOriginalOtaDelta(db, config.cardId, {});
    if (!delta) fail(404, 'no-original', '当前尚未导入原版基准卡');
    return delta;
  });

  // 按客户端本地各部件 SHA-256 只下发有变动的增量差分 OTA 热更包（世界书 / 正则 / 4 条角色脚本 / CG 目录）
  router.post('/api/originals/ota-bundle', async ctx => {
    ctx.headers['Access-Control-Allow-Origin'] = '*';
    ctx.noStore = true;
    const body = await ctx.json(262_144);
    const rawHashes = body?.hashes && typeof body.hashes === 'object' ? body.hashes : {};
    const client = { ...rawHashes, cardVer: body?.cardVer || rawHashes.cardVer || '' };
    const delta = buildOriginalOtaDelta(db, config.cardId, client);
    if (!delta) fail(404, 'no-original', '当前尚未导入原版基准卡');
    // Clients still using the old entry need the updater even when the stored
    // script bytes already match but the running iframe has not yet reloaded.
    if (needsEntryUpgrade(delta, client)) {
      const full = buildOriginalOtaDelta(db, config.cardId, {});
      return updaterOnly({ ...full, needsPositions: delta.needsPositions }, client);
    }
    return delta;
  });

  // 免登录公开列表（支持 1~2 字短中文名如“狂三”“澪”精准搜索 + 3 字以上 FTS5 trigram 搜索）
  function listWorks(ctx, authorId = ctx.query.get('author')) {
    const section = SECTION_ORDER.includes(ctx.query.get('section')) ? ctx.query.get('section') : '';
    const legacyKind = ['regex', 'script'].includes(ctx.query.get('section')) ? ctx.query.get('section') : '';
    const kind = KINDS.includes(ctx.query.get('kind')) ? ctx.query.get('kind') : legacyKind;
    const tag = oneLine(ctx.query.get('tag'), 24);
    const category = WB_CATEGORIES.includes(ctx.query.get('category')) ? ctx.query.get('category') : '';
    const code = ['none', 'code', 'remote'].includes(ctx.query.get('code')) ? ctx.query.get('code') : '';
    const sort = ['updated', 'new', 'likes', 'downloads'].includes(ctx.query.get('sort')) ? ctx.query.get('sort') : 'featured';
    const q = (ctx.query.get('q') ?? '').trim().slice(0, 80);
    const page = Math.max(1, Math.min(200, Math.trunc(Number(ctx.query.get('page'))) || 1));
    const size = 24;

    const conds = ["w.card_id = ?", "w.status = 'published'"];
    const args = [config.cardId];

    if (authorId) {
      conds.push('w.author_id = ?');
      args.push(authorId);
    }
    if (ctx.query.get('hideIntimate') === '1') conds.push("w.rating = 'safe'");
    if (ctx.query.get('featured') === '1') conds.push('w.featured_at IS NOT NULL');
    if (tag) {
      conds.push('EXISTS (SELECT 1 FROM json_each(w.tags) WHERE value = ?)');
      args.push(tag);
    }
    if (kind) {
      conds.push("instr(',' || w.kinds || ',', ?) > 0");
      args.push(`,${kind},`);
    }
    if (section) {
      conds.push("(',' || w.sections || ',') LIKE ?");
      args.push(`%,${section},%`);
    }
    if (category) {
      conds.push('w.category = ?');
      args.push(category);
    }
    if (code) {
      conds.push('w.code_flag = ?');
      args.push(code);
    }
    if (q) {
      if ([...q].length >= 3 && !/["'*^()]/.test(q)) {
        conds.push('w.id IN (SELECT work_id FROM works_fts WHERE works_fts MATCH ?)');
        args.push(`"${q.replace(/"/g, '""')}"`);
      } else {
        const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
        conds.push("(w.title LIKE ? ESCAPE '\\' OR w.summary LIKE ? ESCAPE '\\' OR w.preview LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')");
        args.push(like, like, like, like);
      }
    }

    const orderSql = {
      featured: 'w.featured_at DESC, w.updated_at DESC, w.id DESC',
      updated: 'w.updated_at DESC, w.published_at DESC',
      new: 'w.published_at DESC, w.id DESC',
      likes: 'w.like_count DESC, w.updated_at DESC',
      downloads: 'w.download_count DESC, w.updated_at DESC',
    }[sort];

    const where = conds.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS n FROM works w JOIN users u ON u.id = w.author_id WHERE ${where}`).get(...args).n;
    const rows = db
      .prepare(
        `SELECT w.*, u.id AS u_id, u.name AS u_name, u.avatar AS u_avatar
         FROM works w JOIN users u ON u.id = w.author_id
         WHERE ${where}
         ORDER BY ${orderSql}
         LIMIT ? OFFSET ?`,
      )
      .all(...args, size, (page - 1) * size);

    return {
      total,
      page,
      size,
      items: rows.map(r => summarizeWorkRow(r, { id: r.u_id, name: r.u_name, avatar: r.u_avatar })),
    };
  }
  router.get('/api/works', ctx => listWorks(ctx));

  // 免登录公开详情（带原版对照信息，供预览与逐项勾选导入）
  router.get('/api/works/:id', ctx => {
    const w = db
      .prepare(
        `SELECT w.*, u.id AS u_id, u.name AS u_name, u.avatar AS u_avatar
         FROM works w JOIN users u ON u.id = w.author_id
         WHERE w.id = ? AND w.card_id = ?`,
      )
      .get(ctx.params.id, config.cardId);
    if (!w) fail(404, 'not-found', '找不到该作品');
    const viewer = ctx.session?.user ?? null;
    if (w.status !== 'published' && viewer?.id !== w.author_id && viewer?.role !== 'admin') {
      fail(404, 'not-found', '该作品已撤回或下架');
    }

    const ver = db.prepare('SELECT * FROM work_versions WHERE id = ?').get(w.current_version_id);
    const orig = currentOriginal(db, config.cardId);
    const idx = orig ? originalIndex(db, orig.id) : null;

    const partRows = ver
      ? db.prepare('SELECT * FROM parts WHERE version_id = ? ORDER BY ord').all(ver.id)
      : [];

    const parts = partRows.map(p => {
      const data = p.data ? JSON.parse(p.data) : null;
      const target = resolveTarget(idx, p);
      return {
        id: p.id,
        ord: p.ord,
        kind: p.kind,
        op: p.op,
        name: p.name,
        targetKey: p.target_key,
        targetAlt: p.target_alt,
        targetName: p.target_name,
        targetState: p.op === 'add' ? null : !target ? 'missing' : target.hash === p.target_hash ? 'ok' : 'changed',
        originalContent: p.op !== 'replace' ? null : target?.kind === 'entry' ? target.data?.content ?? ''
          : target?.kind === 'regex' ? formatRegexDiff(target.data) : null,
        data,
        hash: p.hash,
        size: p.size,
        codeFlag: p.code_flag,
        remoteUrls: JSON.parse(p.remote_urls || '[]'),
        brief: p.brief ? JSON.parse(p.brief) : null,
        core: isCoreTarget(p.kind, p.op, p.target_key ?? '', p.target_name ?? ''),
      };
    });

    const liked = viewer
      ? Boolean(db.prepare('SELECT 1 FROM likes WHERE user_id = ? AND work_id = ?').get(viewer.id, w.id))
      : false;

    return {
      ...summarizeWorkRow(w, { id: w.u_id, name: w.u_name, avatar: w.u_avatar }),
      intro: w.intro,
      changelog: ver?.changelog ?? '',
      versions: db.prepare(`SELECT version_no AS version, created_at AS createdAt, changelog
        FROM work_versions WHERE work_id = ? ORDER BY version_no DESC`).all(w.id),
      liked,
      canEdit: Boolean(viewer && (viewer.id === w.author_id || viewer.role === 'admin')),
      parts,
    };
  });

  // 免登录一键导入数据包（直接带齐所选部件与关联图片的 Base64，使酒馆入口零跨域障碍落盘）
  router.get('/api/works/:id/bundle', async ctx => {
    const w = db
      .prepare(
        `SELECT w.*, u.id AS u_id, u.name AS u_name
         FROM works w JOIN users u ON u.id = w.author_id
         WHERE w.id = ? AND w.card_id = ? AND w.status = 'published'`,
      )
      .get(ctx.params.id, config.cardId);
    if (!w) fail(404, 'not-found', '该作品不存在或已下架');
    const ver = db.prepare('SELECT * FROM work_versions WHERE id = ?').get(w.current_version_id);
    const partRows = ver ? db.prepare('SELECT * FROM parts WHERE version_id = ? ORDER BY ord').all(ver.id) : [];

    const imageHashes = new Set();
    const audioFiles = new Map();
    const ords = ctx.query.get('ords')?.split(',').map(Number);
    const parts = partRows.filter(p => !ords || ords.includes(p.ord)).map(p => {
      const data = p.data ? JSON.parse(p.data) : null;
      for (const image of partImageHashes(p.kind, data)) imageHashes.add(image);
      if (p.kind === 'audio' && data?.hash) audioFiles.set(data.hash, data.ext);
      return {
        ord: p.ord,
        kind: p.kind,
        op: p.op,
        name: p.name,
        targetKey: p.target_key,
        targetAlt: p.target_alt,
        targetName: p.target_name,
        targetHash: p.target_hash,
        data,
        hash: p.hash,
        codeFlag: p.code_flag,
        remoteUrls: JSON.parse(p.remote_urls || '[]'),
        core: isCoreTarget(p.kind, p.op, p.target_key ?? '', p.target_name ?? ''),
      };
    });

    const images = {};
    for (const h of imageHashes) {
      const buf = await readImage(config.dataDir, h);
      if (!buf) fail(409, 'missing-image', '作品引用的图片缺失，请联系作者补传');
      images[h] = buf.toString('base64');
    }
    const audio = {};
    for (const [hash, ext] of audioFiles) {
      const { bytes } = await readAudio(config.dataDir, hash, ext);
      audio[hash] = bytes.toString('base64');
    }

    ctx.headers['Access-Control-Allow-Origin'] = '*';
    return {
      work: {
        id: w.id,
        title: w.title,
        summary: w.summary,
        tags: JSON.parse(w.tags || '[]'),
        rating: w.rating,
        version: w.version_no,
        revision: w.revision,
        wbMode: w.wb_mode,
        bookName: w.book_name,
        author: { id: w.u_id, name: w.u_name },
      },
      parts,
      images,
      audio,
    };
  });

  // 批量检查已导入作品是否有新版本
  router.post('/api/works/check-updates', async ctx => {
    ctx.headers['Access-Control-Allow-Origin'] = '*';
    const body = await ctx.json(32_768);
    const list = Array.isArray(body?.items) ? body.items.slice(0, 100) : [];
    const updates = [];
    const stmt = db.prepare("SELECT id, title, version_no, status FROM works WHERE id = ? AND card_id = ?");
    for (const item of list) {
      const w = stmt.get(String(item?.workId || ''), config.cardId);
      if (w && w.status === 'published' && w.version_no > Number(item?.version || 0)) {
        updates.push({ workId: w.id, title: w.title, latestVersion: w.version_no });
      }
    }
    return { updates };
  });

  // 记录导入次数（免登录可用，用 HMAC 去重不存原始 IP）
  router.post('/api/works/:id/downloaded', ctx => {
    limiter.hit(`dl:${ctx.ip}`, 60, 60_000);
    const w = db.prepare("SELECT id FROM works WHERE id = ? AND card_id = ? AND status = 'published'").get(ctx.params.id, config.cardId);
    if (!w) fail(404, 'not-found', '作品不存在');
    const actorKey = ctx.session?.user ? `u:${ctx.session.user.id}` : `ip:${hmac(config.idHashKey, ctx.ip).slice(0, 24)}`;
    const inserted = db
      .prepare('INSERT OR IGNORE INTO download_dedup (actor_key, work_id, created_at) VALUES (?, ?, ?)')
      .run(actorKey, w.id, now());
    if (inserted.changes > 0) {
      db.prepare('UPDATE works SET download_count = download_count + 1 WHERE id = ?').run(w.id);
    }
    const cur = db.prepare('SELECT download_count FROM works WHERE id = ?').get(w.id);
    return { downloads: cur.download_count };
  });

  router.get('/api/me', ctx => {
    if (!ctx.session?.user) return { user: null };
    const u = ctx.session.user;
    const maxUploadMb = effectiveUploadMb(db, config, u);
    const myWorks = db
      .prepare('SELECT * FROM works WHERE author_id = ? AND card_id = ? ORDER BY updated_at DESC')
      .all(u.id, config.cardId)
      .map(w => summarizeWorkRow(w, u));
    const likedWorks = db
      .prepare(
        `SELECT w.*, au.id AS u_id, au.name AS u_name, au.avatar AS u_avatar
         FROM likes l JOIN works w ON w.id = l.work_id JOIN users au ON au.id = w.author_id
         WHERE l.user_id = ? AND w.card_id = ? AND w.status = 'published'
         ORDER BY l.created_at DESC`,
      )
      .all(u.id, config.cardId)
      .map(r => summarizeWorkRow(r, { id: r.u_id, name: r.u_name, avatar: r.u_avatar }));
    return { user: publicUser(u, maxUploadMb), works: myWorks, likes: likedWorks };
  });

  router.get('/api/users/:id', ctx => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.params.id);
    if (!u) fail(404, 'not-found', '找不到该作者');
    const page = listWorks(ctx, u.id);
    return { user: publicUser(u), works: page.items, ...page };
  });

  // 图片上传（头像 / 插画 / 封面）
  router.post('/api/images', async ctx => {
    const u = requireUser(ctx);
    limiter.hit(`img:${u.id}`, 120, 60_000);
    const kind = ['avatar', 'cg', 'cover', 'standee', 'scene', 'sticker', 'theme'].includes(ctx.query.get('kind')) ? ctx.query.get('kind') : 'avatar';
    const limitMb = Math.min(effectiveUploadMb(db, config, u), 10);
    const buf = await ctx.raw(limitMb * 1024 * 1024);
    const saved = await storeUploadedImage(config, buf, kind);
    return { ...saved, url: `/api/images/${saved.hash}.webp` };
  });

  router.post('/api/audio', async ctx => {
    const u = requireUser(ctx);
    limiter.hit(`audio:${u.id}`, 30, 60_000);
    const ext = (ctx.query.get('ext') || '').replace(/^\./, '').toLowerCase();
    const limit = Math.min(MAX_AUDIO_BYTES, effectiveUploadMb(db, config, u) * 1024 * 1024);
    return storeAudio(config.dataDir, await ctx.raw(limit), ext);
  });

  // 上传文件智能拆包与原版对照预览（零入库）
  router.post('/api/parse', async ctx => {
    const u = requireUser(ctx);
    limiter.hit(`parse:${u.id}`, 30, 60_000);
    const maxBytes = effectiveUploadMb(db, config, u) * 1024 * 1024;
    const filename = decodeURIComponent(String(ctx.req.headers['x-filename'] || 'upload.json')).slice(0, 120);
    const buf = await ctx.raw(maxBytes);
    try {
      const parsed = parseUpload(buf, filename);
      const orig = currentOriginal(db, config.cardId);
      const idx = orig ? originalIndex(db, orig.id) : null;
      return compareParsedUpload(idx, parsed);
    } catch (err) {
      if (err instanceof PartError) fail(400, 'bad-upload', err.message);
      throw err;
    }
  });

  // 新作与更新共用上传校验、分级、配额和版本记录。
  async function publish(ctx) {
    const u = requireUser(ctx);
    if (!ctx.params.id) limiter.hit(`pub:${u.id}`, 15, 60_000);
    const maxBytes = effectiveUploadMb(db, config, u) * 1024 * 1024;
    const body = await ctx.json(maxBytes);
    // 等文件收完再读版本，避免两次上传同时检查到旧 revision。
    const w = ctx.params.id
      ? db.prepare('SELECT * FROM works WHERE id = ? AND card_id = ?').get(ctx.params.id, config.cardId)
      : null;
    if (ctx.params.id && !w) fail(404, 'not-found', '找不到该作品');
    if (w && w.author_id !== u.id && u.role !== 'admin') fail(403, 'forbidden', '只能更新自己发布的作品');
    if (w && body?.revision != null && Number(body.revision) !== w.revision) {
      fail(409, 'package-conflict', '作品已在别处更新，请刷新后再发布新版本');
    }
    const title = cleanLine(body?.title, 80) || w?.title;
    if (!title) fail(400, 'missing-title', '请填写作品标题');

    const orig = currentOriginal(db, config.cardId);
    const idx = orig ? originalIndex(db, orig.id) : null;
    let parts;
    try {
      parts = validateAndNormalizeSubmittedParts(config, body, idx, maxBytes);
    } catch (err) {
      if (err instanceof PartError) fail(400, 'bad-part', err.message);
      throw err;
    }

    const summary = cleanLine(body.summary ?? w?.summary, 140);
    const intro = String(body.intro ?? w?.intro ?? '').trim().slice(0, 12_000);
    const wbMode = (body.wbMode || w?.wb_mode) === 'separate' ? 'separate' : 'merge';
    const bookName = wbMode === 'separate' ? cleanLine(body.bookName || w?.book_name || `约战工坊·${title}`, 64) : null;
    const tags = body.tags == null ? w?.tags || '[]' : JSON.stringify(normalizeTags(body.tags));
    let cover = w?.cover || null;
    if (body.cover !== undefined) {
      const c = String(body.cover || '').trim();
      if (!c) cover = null;
      else if (HASH64.test(c) && hasImage(config.dataDir, c)) cover = `/api/images/${c}.webp`;
      else if (c.startsWith('/art/') && !c.includes('..')) cover = c;
      else if (/^\/api\/images\/[0-9a-f]{64}\.webp$/.test(c)) cover = c;
    }

    const { section, sections } = resolveWorkSections(parts);
    const entryCats = [...new Set(parts.filter(p => p.kind === 'entry').map(p => categorizeEntry(p.name)))];
    const category = entryCats.length === 1 ? entryCats[0] : null;
    const ops = [...new Set(parts.map(p => p.op))].join(',');
    const kinds = [...new Set(parts.map(p => p.kind))].join(',');
    const codeFlag = highestCodeFlag(parts.map(p => p.code_flag));
    const preview = parts.slice(0, 6).map(p => ({ kind: p.kind, op: p.op, name: p.name, brief: p.brief }));

    const id = w?.id || randomId(10);
    const version = (w?.version_no || 0) + 1;
    const revision = (w?.revision || 0) + 1;
    const t = now();

    tx(db, () => {
      if (!w) {
        db.prepare(`INSERT INTO works (id, card_id, author_id, section, title, created_at, updated_at, published_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, config.cardId, u.id, section, title, t, t, t);
      }
      const { lastInsertRowid } = db
        .prepare('INSERT INTO work_versions (work_id, version_no, changelog, original_id, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, version, cleanLine(body.changelog, 300), orig?.id ?? null, t);
      const verId = Number(lastInsertRowid);
      const insPart = db.prepare(
        `INSERT INTO parts (
           version_id, ord, kind, op, target_key, target_alt, target_name, target_hash,
           name, data, hash, size, code_flag, remote_urls, brief
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of parts) {
        insPart.run(
          verId, p.ord, p.kind, p.op, p.target_key, p.target_alt, p.target_name, p.target_hash,
          p.name, p.jsonData, p.hash, p.size, p.code_flag, p.remote_urls, p.brief ? JSON.stringify(p.brief) : null,
        );
      }

      db.prepare(
        `UPDATE works SET
           section = ?, sections = ?, category = ?, title = ?, summary = ?, intro = ?, cover = ?,
           wb_mode = ?, book_name = ?, status = 'published', current_version_id = ?,
           revision = ?, version_no = ?, code_flag = ?, ops = ?, kinds = ?, part_count = ?,
           preview = ?, updated_at = ?, tags = ?, rating = ?
         WHERE id = ?`,
      ).run(
        section, sections.join(','), category, title, summary, intro, cover, wbMode, bookName,
        verId, revision, version, codeFlag, ops, kinds, parts.length, JSON.stringify(preview), t,
        tags, highestRating(parts.map(p => p.data?.rating)), id,
      );

      const author = w ? db.prepare('SELECT name FROM users WHERE id = ?').get(w.author_id) : u;
      updateFts(db, id, { title, summary, intro, authorName: author.name, partNames: parts.map(p => p.name).join(' ') });
      audit(db, u.id, w ? 'work.version' : 'work.publish', id, w ? `v${version}` : title);
    });
    return { id, version, revision };
  }

  router.post('/api/works', publish);
  router.post('/api/works/:id/versions', publish);

  // 作者撤回作品（移出公开列表，不远删玩家本地数据）
  router.delete('/api/works/:id', ctx => {
    const u = requireUser(ctx);
    const w = db.prepare('SELECT * FROM works WHERE id = ? AND card_id = ?').get(ctx.params.id, config.cardId);
    if (!w) fail(404, 'not-found', '找不到该作品');
    if (w.author_id !== u.id && u.role !== 'admin') fail(403, 'forbidden', '无权撤回他人作品');
    tx(db, () => {
      db.prepare("UPDATE works SET status = 'withdrawn', featured_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?").run(now(), w.id);
      db.prepare('DELETE FROM works_fts WHERE work_id = ?').run(w.id);
      audit(db, u.id, 'work.withdraw', w.id);
    });
    return { ok: true };
  });

  // 点赞切换
  router.post('/api/works/:id/like', ctx => {
    const u = requireUser(ctx);
    limiter.hit(`like:${u.id}`, 60, 60_000);
    const w = db.prepare("SELECT id FROM works WHERE id = ? AND card_id = ? AND status = 'published'").get(ctx.params.id, config.cardId);
    if (!w) fail(404, 'not-found', '作品不存在');
    let liked = false;
    tx(db, () => {
      const has = db.prepare('SELECT 1 FROM likes WHERE user_id = ? AND work_id = ?').get(u.id, w.id);
      if (has) {
        db.prepare('DELETE FROM likes WHERE user_id = ? AND work_id = ?').run(u.id, w.id);
        db.prepare('UPDATE works SET like_count = MAX(0, like_count - 1) WHERE id = ?').run(w.id);
      } else {
        db.prepare('INSERT INTO likes (user_id, work_id, created_at) VALUES (?, ?, ?)').run(u.id, w.id, now());
        db.prepare('UPDATE works SET like_count = like_count + 1 WHERE id = ?').run(w.id);
        liked = true;
      }
    });
    const cur = db.prepare('SELECT like_count FROM works WHERE id = ?').get(w.id);
    return { liked, likes: cur.like_count };
  });

  // 举报作品
  router.post('/api/reports', async ctx => {
    const u = requireUser(ctx);
    limiter.hit(`rep:${u.id}`, 10, 60_000);
    const body = await ctx.json(4096);
    const workId = cleanLine(body.workId, 24);
    const reason = cleanLine(body.reason, 400);
    if (!workId || !reason) fail(400, 'bad-report', '请填写举报原因');
    const w = db.prepare('SELECT id FROM works WHERE id = ? AND card_id = ?').get(workId, config.cardId);
    if (!w) fail(404, 'not-found', '作品不存在');
    db.prepare('INSERT INTO reports (work_id, reporter_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?)').run(
      w.id,
      u.id,
      reason,
      'open',
      now(),
    );
    return { ok: true };
  });
}
