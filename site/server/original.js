// 只维护工坊原件索引，供投稿比对、浏览和替换目标识别使用。
import { BUILTIN_AVATARS } from '../shared/card-catalog.js';
import { BUILTIN_CGS } from '../shared/cg-catalog.js';
import { analyzeCode } from '../shared/codeflags.js';
import { originalPartsIndex } from '../shared/compare.js';
import { avatarKey, categorizeEntry, partName, workHashInput } from '../shared/parts.js';
import { tx } from './db.js';
import { canExtract, partsFromCard } from './formats.js';
import { storeWebpSync } from './images.js';
import { fail, now, sha256 } from './util.js';

export const workPartHash = (kind, data) => sha256(workHashInput(kind, data));

export function normalizeVerString(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[vV]/, '')
    .replace(/^约会大作战P-v/i, '')
    .trim();
}

export function originalRowsFromCard(card, { storeImage = null } = {}) {
  const parsed = partsFromCard(card);
  const d = card?.data && typeof card.data === 'object' ? card.data : card;
  const bookEntries = (Array.isArray(d?.character_book?.entries) ? d.character_book.entries : []).filter(canExtract);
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
      hash: workPartHash(kind, data),
      size: JSON.stringify(data).length,
      code_flag: code.flag,
    });
  };

  parsed.entries.forEach((data, i) => {
    const rawId = bookEntries[i]?.uid ?? bookEntries[i]?.id;
    push('entry', data.name, rawId == null ? null : String(rawId), data.name, i, data, categorizeEntry(data.name));
  });

  parsed.regexes.forEach((data, i) => {
    if (!data.id) return;
    push('regex', data.id, data.script_name, data.script_name, i, data, '正则');
  });

  parsed.scripts.forEach((data, i) => {
    if (data.id) push('script', data.id, data.name, data.name, i, data, '脚本');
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

export function forgetOriginalCache() {
  indexCache.clear();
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

  return tx(db, () => {
    const t = now();
    db.prepare(
      `INSERT INTO cards (id, name, subtitle, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, subtitle = excluded.subtitle`,
    ).run(cardId, cardName || name, subtitle, t);
    db.prepare('UPDATE originals SET is_current = 0 WHERE card_id = ?').run(cardId);
    const { lastInsertRowid } = db
      .prepare('INSERT INTO originals (card_id, label, note, is_current, created_at) VALUES (?, ?, ?, 1, ?)')
      .run(cardId, label, note, t);
    const originalId = Number(lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO original_parts (original_id, kind, key, alt_key, name, category, ord, enabled, data, hash, size, code_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      ins.run(originalId, r.kind, r.key, r.alt_key, r.name, r.category, r.ord, r.enabled ? 1 : 0, JSON.stringify(r.data), r.hash, r.size, r.code_flag);
    }
    indexCache.clear();
    const counts = {};
    for (const r of rows) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
    const partCount = rows.length;
    return { originalId, label, counts, partCount };
  });
}

export function currentOriginal(db, cardId) {
  return (
    db
      .prepare('SELECT id, card_id, label, note, is_current, created_at FROM originals WHERE card_id = ? AND is_current = 1')
      .get(cardId) ?? null
  );
}

export function originalIndex(db, originalId) {
  if (!originalId) return null;
  if (indexCache.has(originalId)) return indexCache.get(originalId);
  const rows = db
    .prepare('SELECT id, kind, key, alt_key, name, category, ord, enabled, data, hash, size, code_flag FROM original_parts WHERE original_id = ? ORDER BY kind, ord')
    .all(originalId)
    .map(r => ({ ...r, enabled: !!r.enabled, data: JSON.parse(r.data) }));
  const index = { originalId, ...originalPartsIndex(rows) };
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
