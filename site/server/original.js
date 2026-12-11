// 原版基准卡（《约会大作战P-v1.6.json》或后续版本）导入、内存索引与官方主卡 OTA 差分热更快照。
import { BUILTIN_AVATARS, BUILTIN_CGS, ENTRY_SCRIPT_ID, PROTECTED_OPENING_ENTRY_NAMES } from '../shared/card-catalog.js';
import { analyzeCode } from '../shared/codeflags.js';
import { avatarKey, categorizeEntry, hashInput, partName } from '../shared/parts.js';
import { tx } from './db.js';
import { allCardScripts, partsFromCard } from './formats.js';
import { storeWebpSync } from './images.js';
import { fail, now, sha256 } from './util.js';

export const partHash = (kind, data) => sha256(hashInput(kind, data));

export function normalizeVerString(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[vV]/, '')
    .replace(/^约会大作战P-v/i, '')
    .trim();
}

export function compareVersions(aRaw, bRaw) {
  const a = normalizeVerString(aRaw);
  const b = normalizeVerString(bRaw);
  if (a === b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const [aCore, aPre = ''] = a.split('-', 2);
  const [bCore, bPre = ''] = b.split('-', 2);
  const aNums = aCore.split('.').map(x => Number.parseInt(x, 10) || 0);
  const bNums = bCore.split('.').map(x => Number.parseInt(x, 10) || 0);
  const len = Math.max(aNums.length, bNums.length, 3);
  for (let i = 0; i < len; i++) {
    const da = aNums[i] ?? 0;
    const db = bNums[i] ?? 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  if (aPre === bPre) return 0;
  if (!aPre && bPre) return -1; // e.g. 1.8.0-p1 > 1.8.0 hotfix patch suffix
  if (aPre && !bPre) return 1;
  return aPre.localeCompare(bPre);
}

export function buildOtaSnapshot(card, { label = '', note = '' } = {}) {
  const d = card?.data && typeof card.data === 'object' ? card.data : card;
  const parsed = partsFromCard(card);
  const allScripts = allCardScripts(card);
  const cardVersion = normalizeVerString(d?.character_version || label || '1.8.0');

  const entries = parsed.entries.map(e => ({
    name: e.name,
    category: categorizeEntry(e.name),
    hash: partHash('entry', e),
    data: e,
  }));

  const regexes = parsed.regexes
    .filter(r => r.id)
    .map(r => ({
      id: r.id,
      name: r.script_name,
      hash: partHash('regex', r),
      data: r,
    }));

  const scripts = allScripts
    .filter(s => s.id)
    .map(s => ({
      id: s.id,
      name: s.name,
      hash: partHash('script', s),
      bytes: Buffer.byteLength(String(s.content || ''), 'utf8'),
      data: s,
    }));

  return {
    schemaVersion: 1,
    cardName: parsed.name || d?.name || '约会大作战',
    worldName: d?.extensions?.world || d?.character_book?.name || parsed.name || '约会大作战',
    cardVersion,
    label: label || `v${cardVersion}`,
    note: String(note || ''),
    counts: {
      entries: entries.length,
      regexes: regexes.length,
      scripts: scripts.length,
      cgs: BUILTIN_CGS.length,
      avatars: BUILTIN_AVATARS.length,
    },
    entries,
    regexes,
    scripts,
  };
}

export function originalRowsFromCard(card, { storeImage = null } = {}) {
  const parsed = partsFromCard(card);
  const d = card?.data && typeof card.data === 'object' ? card.data : card;
  const bookEntries = (Array.isArray(d?.character_book?.entries) ? d.character_book.entries : []).filter(
    e => !PROTECTED_OPENING_ENTRY_NAMES.has(String(e?.comment ?? '').trim()),
  );
  const dalArt =
    (d?.extensions?.tavern_helper?.scripts || []).find(s => s.id === 'dal-panel-terminal-v2')?.data?.dal_art || {};

  const rows = [];
  const seen = new Set();
  const push = (kind, key, altKey, name, ord, data, category = null) => {
    const uniq = `${kind}:${key}`;
    if (seen.has(uniq)) return;
    seen.add(uniq);
    const code = analyzeCode(kind, data);
    rows.push({
      kind,
      key,
      alt_key: altKey,
      name,
      category,
      ord,
      enabled: kind === 'avatar' || kind === 'cg' ? true : data.enabled !== false,
      data,
      hash: partHash(kind, data),
      size: JSON.stringify(data).length,
      code_flag: code.flag,
    });
  };

  parsed.entries.forEach((data, i) => {
    const rawId = bookEntries[i]?.id;
    push('entry', data.name, rawId == null ? null : String(rawId), data.name, i, data, categorizeEntry(data.name));
  });

  parsed.regexes.forEach((data, i) => {
    if (!data.id) return;
    push('regex', data.id, data.script_name, data.script_name, i, data, '正则');
  });

  parsed.scripts
    .filter(s => s.id !== ENTRY_SCRIPT_ID)
    .forEach((data, i) => {
      if (!data.id) return;
      push('script', data.id, data.name, data.name, i, data, '脚本');
    });

  // 内置头像（用于原版对照与同名变体替换目标识别）
  BUILTIN_AVATARS.forEach((av, i) => {
    const b64 = dalArt[av.relFile];
    let imgHash = sha256(av.relFile);
    if (b64 && storeImage) {
      imgHash = storeImage(Buffer.from(b64, 'base64'));
    } else if (b64) {
      imgHash = sha256(Buffer.from(b64, 'base64'));
    }
    const data = { roleName: av.roleName, variant: av.variant, image: imgHash, artPath: av.artPath };
    push('avatar', avatarKey(av.roleName, av.variant), av.key, partName('avatar', data), i, data, '头像');
  });

  // 内置插画与小手机相册（用于 ID 替换对齐）
  BUILTIN_CGS.forEach((cg, i) => {
    const data = { ...cg };
    push('cg', cg.id, `${cg.roleName}·${cg.title}`, `${cg.roleName} · ${cg.title}`, i, data, '插画');
  });

  return { name: parsed.name, rows };
}

const indexCache = new Map();
const otaCache = new Map();

export function forgetOriginalCache() {
  indexCache.clear();
  otaCache.clear();
}

export function importOriginal(db, { cardId, cardName, subtitle = '', label, note = '', card, dataDir }) {
  if (!label) {
    const version = normalizeVerString((card?.data ?? card)?.character_version);
    if (!version) fail(400, 'version-required', '角色卡未填写版本，请指定发布版本标签');
    label = `v${version}`;
  }
  const { name, rows } = originalRowsFromCard(
    card,
    dataDir ? { storeImage: buf => storeWebpSync(dataDir, buf).hash } : {},
  );
  if (!rows.some(r => r.kind === 'entry')) throw new Error('该角色卡缺少世界书条目，不能作为原版基准');
  const otaSnapshot = buildOtaSnapshot(card, { label, note });
  const otaJson = JSON.stringify(otaSnapshot);

  return tx(db, () => {
    const t = now();
    db.prepare(
      `INSERT INTO cards (id, name, subtitle, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, subtitle = excluded.subtitle`,
    ).run(cardId, cardName || name, subtitle, t);
    db.prepare('UPDATE originals SET is_current = 0 WHERE card_id = ?').run(cardId);
    const { lastInsertRowid } = db
      .prepare('INSERT INTO originals (card_id, label, note, ota_json, is_current, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run(cardId, label, note, otaJson, t);
    const originalId = Number(lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO original_parts (original_id, kind, key, alt_key, name, category, ord, enabled, data, hash, size, code_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      ins.run(originalId, r.kind, r.key, r.alt_key, r.name, r.category, r.ord, r.enabled ? 1 : 0, JSON.stringify(r.data), r.hash, r.size, r.code_flag);
    }
    indexCache.clear();
    otaCache.clear();
    const counts = {};
    for (const r of rows) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
    const partCount = rows.length;
    return { originalId, label, counts, partCount, otaVersion: otaSnapshot.cardVersion };
  });
}

export function currentOriginal(db, cardId) {
  return (
    db
      .prepare('SELECT id, card_id, label, note, is_current, created_at FROM originals WHERE card_id = ? AND is_current = 1')
      .get(cardId) ?? null
  );
}

export function loadOriginalOta(db, originalId) {
  if (!originalId) return null;
  if (otaCache.has(originalId)) return otaCache.get(originalId);
  const row = db.prepare('SELECT id, label, note, created_at, ota_json FROM originals WHERE id = ?').get(originalId);
  if (!row) return null;
  let snap = null;
  if (row.ota_json) {
    try {
      snap = JSON.parse(row.ota_json);
    } catch {}
  }
  // 兼容旧数据库尚未填充 ota_json 的历史基准行（回退从 original_parts 重建世界书/正则/3条核心脚本）
  if (!snap) {
    const idx = originalIndex(db, originalId);
    const rows = idx?.rows || [];
    snap = {
      schemaVersion: 1,
      cardName: '约会大作战',
      worldName: `约会大作战P-${row.label}`,
      cardVersion: normalizeVerString(row.label),
      label: row.label,
      note: row.note || '',
      counts: {
        entries: rows.filter(r => r.kind === 'entry').length,
        regexes: rows.filter(r => r.kind === 'regex').length,
        scripts: rows.filter(r => r.kind === 'script').length,
        cgs: BUILTIN_CGS.length,
        avatars: BUILTIN_AVATARS.length,
      },
      entries: rows.filter(r => r.kind === 'entry').map(r => ({ name: r.name, category: r.category, hash: r.hash, data: r.data })),
      regexes: rows.filter(r => r.kind === 'regex').map(r => ({ id: r.key, name: r.name, hash: r.hash, data: r.data })),
      scripts: rows
        .filter(r => r.kind === 'script')
        .map(r => ({ id: r.key, name: r.name, hash: r.hash, bytes: Buffer.byteLength(String(r.data?.content || ''), 'utf8'), data: r.data })),
    };
  }
  const out = {
    originalId: row.id,
    createdAt: row.created_at,
    ...snap,
  };
  otaCache.set(originalId, out);
  if (otaCache.size > 3) otaCache.delete(otaCache.keys().next().value);
  return out;
}

export function checkOriginalOta(db, cardId, { cardVer = '' } = {}) {
  const orig = currentOriginal(db, cardId);
  if (!orig) return { ok: true, hasUpdate: false, current: null };
  const ota = loadOriginalOta(db, orig.id);
  const latestVer = normalizeVerString(ota?.cardVersion || orig.label);
  const clientVer = normalizeVerString(cardVer);
  const hasUpdate = Boolean(latestVer && (!clientVer || compareVersions(latestVer, clientVer) > 0));
  return {
    ok: true,
    hasUpdate,
    clientVer: clientVer || null,
    current: {
      id: orig.id,
      label: orig.label,
      cardVersion: latestVer,
      cardName: ota?.cardName || '约会大作战',
      worldName: ota?.worldName || '',
      note: orig.note || ota?.note || '',
      createdAt: orig.created_at,
      counts: ota?.counts || null,
    },
  };
}

export function buildOriginalOtaDelta(db, cardId, clientHashes = {}) {
  const orig = currentOriginal(db, cardId);
  if (!orig) return null;
  const ota = loadOriginalOta(db, orig.id);
  if (!ota) return null;

  const entryHashes = clientHashes?.entries && typeof clientHashes.entries === 'object' ? clientHashes.entries : null;
  const regexHashes = clientHashes?.regexes && typeof clientHashes.regexes === 'object' ? clientHashes.regexes : null;
  const scriptHashes = clientHashes?.scripts && typeof clientHashes.scripts === 'object' ? clientHashes.scripts : null;

  const changedEntries = entryHashes ? ota.entries.filter(e => entryHashes[e.name] !== e.hash) : ota.entries;
  const changedRegexes = regexHashes ? ota.regexes.filter(r => regexHashes[r.id] !== r.hash) : ota.regexes;
  const changedScripts = scriptHashes ? ota.scripts.filter(s => scriptHashes[s.id] !== s.hash) : ota.scripts;

  return {
    original: {
      id: orig.id,
      label: orig.label,
      cardVersion: normalizeVerString(ota.cardVersion || orig.label),
      cardName: ota.cardName,
      worldName: ota.worldName,
      note: orig.note || ota.note || '',
      createdAt: orig.created_at,
    },
    counts: ota.counts,
    deltaCounts: {
      entries: changedEntries.length,
      regexes: changedRegexes.length,
      scripts: changedScripts.length,
      cgs: BUILTIN_CGS.length,
    },
    entries: changedEntries,
    regexes: changedRegexes,
    scripts: changedScripts,
    cgs: BUILTIN_CGS,
  };
}

export function originalIndex(db, originalId) {
  if (!originalId) return null;
  if (indexCache.has(originalId)) return indexCache.get(originalId);
  const rows = db
    .prepare('SELECT id, kind, key, alt_key, name, category, ord, enabled, data, hash, size, code_flag FROM original_parts WHERE original_id = ? ORDER BY kind, ord')
    .all(originalId)
    .map(r => ({ ...r, enabled: !!r.enabled, data: JSON.parse(r.data) }));
  const byKey = new Map();
  const byAlt = new Map();
  for (const r of rows) {
    byKey.set(`${r.kind}:${r.key}`, r);
    if (r.alt_key != null && !byAlt.has(`${r.kind}:${r.alt_key}`)) byAlt.set(`${r.kind}:${r.alt_key}`, r);
  }
  const index = { originalId, rows, byKey, byAlt };
  indexCache.set(originalId, index);
  if (indexCache.size > 6) indexCache.delete(indexCache.keys().next().value);
  return index;
}

export function resolveTarget(index, p) {
  if (!index || !p || p.op === 'add') return null;
  return (
    index.byKey.get(`${p.kind}:${p.target_key}`) ??
    (p.target_alt != null ? index.byAlt.get(`${p.kind}:${p.target_alt}`) : null) ??
    null
  );
}
