// 原版基准卡（《约会大作战P-v1.6.json》或后续版本）导入、内存索引与官方主卡 OTA 差分热更快照。
import baselines from './v19-baselines.json' with { type: 'json' };
import { BUILTIN_AVATARS, BUILTIN_CGS, ENTRY_SCRIPT_ID, PROTECTED_OPENING_ENTRY_NAMES, PROTECTED_OPENING_UIDS } from '../shared/card-catalog.js';
import { analyzeCode } from '../shared/codeflags.js';
import { avatarKey, categorizeEntry, hashInput, partName, workHashInput } from '../shared/parts.js';
import { tx } from './db.js';
import { allCardScripts, partsFromCard } from './formats.js';
import { storeWebpSync } from './images.js';
import { fail, now, sha256 } from './util.js';

export const partHash = (kind, data) => sha256(hashInput(kind, data));
export const workPartHash = (kind, data) => sha256(workHashInput(kind, data));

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

function editionFor(version, edition) {
  if (edition === 'unified' || edition === 'gal-trial' || edition === 'standard') return edition;
  if (/-gal\b/i.test(version)) return 'gal-trial';
  return compareVersions(version, '2.0') >= 0 ? 'unified' : 'standard';
}

// 已发布的试玩入口不发送 edition，且它的全局台账可能被另一张普通卡改过。
function editionWarning(target, client) {
  if (editionFor(target?.cardVersion, target?.edition) !== 'standard') return '';
  const panel = baselines.panelVersions[client?.scripts?.['dal-panel-terminal-v2']];
  if (client?.edition === 'gal-trial' || /-gal\b/i.test(client?.cardVer) || panel === '1.8.1-gal') {
    return '这是 Gal 试玩版。为保留剧场世界书和脚本，本次普通版更新不会写入。请等待 v2.0 合流更新。';
  }
  return '';
}

export function buildOtaSnapshot(card, { label = '', note = '' } = {}) {
  const d = card?.data && typeof card.data === 'object' ? card.data : card;
  const parsed = partsFromCard(card);
  const allScripts = allCardScripts(card);
  const cardVersion = normalizeVerString(d?.character_version || label || '1.8.0');

  const rows = Array.isArray(d?.character_book?.entries) ? d.character_book.entries : [];
  const rowEdition = rows.find(e => e.extensions?.dal?.edition)?.extensions.dal.edition;
  const edition = editionFor(cardVersion, d?.extensions?.dal?.edition ?? d?.edition ?? rowEdition);
  let layout;
  if (compareVersions(cardVersion, '1.9') >= 0 && (!rows.length || rows.some(e => e.extensions?.dal))) {
    layout = rows.filter(e => !PROTECTED_OPENING_ENTRY_NAMES.has(e.comment))
      .map(e => [e.id, e.comment, e.extensions?.dal?.entry_id]);
    if (!layout.length || layout.some(([uid, name, key]) => !Number.isSafeInteger(uid) || uid < 0 || !name || !key || PROTECTED_OPENING_UIDS.has(uid))
        || new Set(layout.map(r=>r[0])).size !== layout.length || new Set(layout.map(r=>r[1])).size !== layout.length
        || new Set(layout.map(r=>r[2])).size !== layout.length) {
      throw new Error('正式卡世界书条目标识不完整，不能登记');
    }
  }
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
    edition,
    ...(layout ? { layout } : {}),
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
      hash: workPartHash(kind, data),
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
const historyHashCache = new Map();

export function forgetOriginalCache() {
  indexCache.clear();
  otaCache.clear();
  historyHashCache.clear();
}

export function knownOfficialHashes(db, cardId) {
  if (!cardId) return { originalsCount: 0, entries: new Map(), regexes: new Map(), scripts: new Map() };
  if (historyHashCache.has(cardId)) return historyHashCache.get(cardId);

  const origRows = db.prepare('SELECT id, ota_json FROM originals WHERE card_id = ? ORDER BY id ASC').all(cardId);
  const versions = new Map();
  const entries = new Map();
  const regexes = new Map();
  const scripts = new Map();
  const addHash = (map, k, h) => {
    if (!k || !h) return;
    let set = map.get(k);
    if (!set) {
      set = new Set();
      map.set(k, set);
    }
    set.add(h);
  };

  const partRows = db
    .prepare(
      `SELECT o.kind, o.key, o.name, o.hash,
              CASE WHEN o.kind = 'entry' AND g.ota_json IS NULL THEN o.data END AS entryData
       FROM original_parts o
       JOIN originals g ON g.id = o.original_id
       WHERE g.card_id = ? AND o.kind IN ('entry', 'regex', 'script')`,
    )
    .all(cardId);
  for (const r of partRows) {
    if (r.kind === 'entry') {
      addHash(entries, r.name || r.key, r.hash);
      if (r.entryData) addHash(entries, r.name || r.key, partHash('entry', JSON.parse(r.entryData)));
    } else if (r.kind === 'regex') addHash(regexes, r.key, r.hash);
    else if (r.kind === 'script') addHash(scripts, r.key, r.hash);
  }

  for (const g of origRows) {
    if (!g.ota_json) continue;
    try {
      const snap = JSON.parse(g.ota_json);
      const version = normalizeVerString(snap.cardVersion);
      const prior = new Map();
      if (version) versions.set(version, { positions:prior,
        buttons:new Map((snap.scripts || []).map(s => [s.id, JSON.stringify(s.data?.button)])) });
      for (const e of snap?.entries || []) {
        addHash(entries, e.name, e.hash);
        const p = e.data?.position;
        if (Number.isFinite(p?.order) && Number.isFinite(p?.depth)) prior.set(e.name, [p.order, p.depth]);
        if (e.data) addHash(entries, e.name, partHash('entry', e.data));
      }
      for (const r of snap?.regexes || []) addHash(regexes, r.id, r.hash);
      for (const s of snap?.scripts || []) addHash(scripts, s.id, s.hash);
    } catch {}
  }

  // 保留旧指纹。coreHashes 来自 card-cloud 1.6～1.9.1 与 1.8.1-gal 试玩，
  // 逐项使用 entryFromCardBook + partHash('entry')，剔除五个本局槽后按名称去重。
  if (cardId === 'date-a-live') {
    for (const table of [baselines.hashes, baselines.coreHashes]) {
      for (const [name, hashes] of Object.entries(table || {})) {
        for (const hash of hashes) addHash(entries, name, hash);
      }
    }
  }
  const out = { originalsCount: origRows.length, entries, regexes, scripts, versions };
  historyHashCache.set(cardId, out);
  return out;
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
    historyHashCache.clear();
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
  // 兼容历史数据库的全字段指纹，按正文和触发词重算当前包，无需重写数据库。
  for (const e of snap.entries || []) {
    if (!e.data) continue;
    e.hash = partHash('entry', e.data);
    e.legacyHash = workPartHash('entry', e.data);
  }
  const out = {
    originalId: row.id,
    createdAt: row.created_at,
    ...snap,
    edition: editionFor(snap.cardVersion, snap.edition),
  };
  otaCache.set(originalId, out);
  if (otaCache.size > 3) otaCache.delete(otaCache.keys().next().value);
  return out;
}

// 已发布的旧入口会在主书缺失时提交空指纹。仅查版本或下载完整包时不会附带该清单。
function missingClientBook(client) {
  const entries = client?.entries;
  return Boolean((client?.layoutVersion === 1 || client?.scripts?.[ENTRY_SCRIPT_ID]) &&
    entries && typeof entries === 'object' && !Array.isArray(entries) && !Object.keys(entries).length);
}
const restoreBook = '未读到主世界书条目。请等导入完成后重新检查。若仍为 0 条，先备份聊天和同名书，再到「角色管理 → 更多… → 导入角色卡的世界书」恢复，然后热更。';

export function checkOriginalOta(db, cardId, { cardVer = '', hashes = null } = {}) {
  const orig = currentOriginal(db, cardId);
  if (!orig) return { ok: true, hasUpdate: false, current: null };
  const ota = loadOriginalOta(db, orig.id);
  const latestVer = normalizeVerString(ota?.cardVersion || orig.label);
  const clientVer = normalizeVerString(cardVer);
  const incompatible = editionWarning(ota, { ...hashes, cardVer: clientVer });
  const bookUnavailable = !incompatible && missingClientBook(hashes);
  const blockedReason = incompatible || (bookUnavailable ? restoreBook : '');
  const versionOutdated = Boolean(latestVer && (!clientVer || compareVersions(latestVer, clientVer) > 0));

  let driftCounts = null;
  let manualRestoreDetected = false;
  const entryHashes = hashes?.entries && typeof hashes.entries === 'object' ? hashes.entries : null;
  const regexHashes = hashes?.regexes && typeof hashes.regexes === 'object' ? hashes.regexes : null;
  const scriptHashes = hashes?.scripts && typeof hashes.scripts === 'object' ? hashes.scripts : null;

  if (ota && entryHashes && Object.keys(entryHashes).length > 0) {
    const known = knownOfficialHashes(db, cardId);
    const prior = versionOutdated && known.versions?.get(clientVer)?.positions;
    let missingEntries = 0;
    let outdatedOfficialEntries = 0;
    let userModifiedEntries = 0;
    for (const e of ota.entries || []) {
      if (!e?.name || PROTECTED_OPENING_ENTRY_NAMES.has(e.name)) continue;
      const curH = entryHashes[e.name];
      if (!curH) {
        missingEntries++;
      } else if (curH !== e.hash && curH !== e.legacyHash) {
        if (known.entries.get(e.name)?.has(curH)) outdatedOfficialEntries++;
        else userModifiedEntries++;
      } else if (prior && changedPosition(e, prior.get(e.name), hashes.positions?.[e.name])) {
        outdatedOfficialEntries++;
      }
    }
    const hasObsolete = Boolean(ota.layout && (
      baselines.obsolete.some(([,name]) => Object.hasOwn(entryHashes, name) && !ota.layout.some(([,n]) => n === name)) ||
      (ota.edition === 'standard' && regexHashes?.['094c9621-62b8-4f5a-87e0-5e46f60eacc8']) ||
      hasMovedEntries(ota.layout, hashes?.uidByName)
    ));
    const outdatedRegexes = regexHashes ? (ota.regexes || []).filter(r => regexHashes[r.id] !== r.hash).length : 0;
    const outdatedScripts = scriptHashes ? (ota.scripts || []).filter(s => scriptHashes[s.id] !== s.hash).length : 0;
    driftCounts = {
      missingEntries,
      outdatedOfficialEntries,
      userModifiedEntries,
      regexes: outdatedRegexes,
      scripts: outdatedScripts,
    };
    if (!versionOutdated && (hasObsolete || missingEntries > 0 || outdatedOfficialEntries > 0 || outdatedRegexes > 0 || outdatedScripts > 0)) {
      manualRestoreDetected = true;
    }
  }

  const hasUpdate = !blockedReason && Boolean(versionOutdated || manualRestoreDetected);
  return {
    ok: true,
    hasUpdate,
    manualRestoreDetected: !blockedReason && manualRestoreDetected,
    blockedReason,
    ...(bookUnavailable ? { bookUnavailable: true } : {}),
    driftCounts,
    clientVer: clientVer || null,
    current: {
      id: orig.id,
      label: orig.label,
      cardVersion: latestVer,
      edition: ota.edition,
      cardName: ota?.cardName || '约会大作战',
      worldName: ota?.worldName || '',
      note: orig.note || ota?.note || '',
      createdAt: orig.created_at,
      counts: ota?.counts || null,
    },
  };
}

// 顺序、深度独立于正文指纹。只比较已登记版本，旧值不明时不推测手改。
function changedPosition(entry, before, local) {
  const p = entry.data?.position;
  return before && [p?.order, p?.depth].some((value, i) =>
    Number.isFinite(value) && value !== before[i] && value !== local?.[i]);
}

function hasMovedEntries(layout, uids) {
  return uids && layout.some(([uid,name]) => Object.hasOwn(uids, name) && uids[name] !== uid);
}

// Older clients match by title and cannot safely retire group entries. Give them
// the new updater first. The main update still requires the player's confirmation.
export function needsEntryUpgrade(delta, clientHashes) {
  // 仅在目录有移号时，旧入口才需要先换到能识别停用正本的新入口。
  if (!delta?.layout || !clientHashes) return false;
  // 1.9 旧入口只接受原卡名，1.9.1 旧入口还不认识新版指纹和写入顺序。
  const version = compareVersions(delta.original?.cardVersion, '1.9.1');
  return delta.needsPositions === true || clientHashes.layoutVersion !== 1 ||
    (version >= 0 && !(clientHashes.layoutPatch >= 1)) ||
    (clientHashes.layoutPatch === 1 && compareVersions(delta.original?.cardVersion, '1.9.4') >= 0 &&
      delta.scripts?.some(s => s.id === ENTRY_SCRIPT_ID) && hasMovedEntries(delta.layout, clientHashes.uidByName)) ||
    (version > 0 && !(clientHashes.entryHashVersion >= 2));
}
export function updaterOnly(delta, clientHashes) {
  const blockedReason = editionWarning(delta?.original, clientHashes);
  if (blockedReason) fail(409, 'edition-mismatch', blockedReason);
  if (!needsEntryUpgrade(delta, clientHashes)) return delta;
  const target = 'v' + delta.original.cardVersion;
  const handler = delta.scripts.find(s => s.id === ENTRY_SCRIPT_ID);
  if (!handler) throw new Error('请刷新酒馆页面，再次打开创意工坊完成 ' + target + ' 更新。');
  const input = normalizeVerString(clientHashes.cardVer || '');
  const prior = /^\d+\.\d+(?:\.\d+)?(?:-gal)?$/.test(input) ? input :
    (baselines.panelVersions[clientHashes.scripts?.['dal-panel-terminal-v2']] || '1.8.4');
  return {
    original: { ...delta.original, cardVersion: prior, label: '工坊入口更新（第 1/2 步）',
      note: '第 1/2 步只更新工坊入口。请继续第 2/2 步，同步 ' + target + ' 世界书。若点击无响应，请刷新酒馆页面后再点一次。' },
    counts: delta.counts, bootstrap: true, updaterOnly: true, targetVersion: delta.original.cardVersion,
    deltaCounts: { entries: 0, regexes: 0, scripts: 1, cgs: 0, userModifiedEntries: 0 },
    entries: [], userModifiedEntries: [], regexes: [], scripts: [handler], cgs: [],
  };
}

export function buildOriginalOtaDelta(db, cardId, clientHashes = {}) {
  const orig = currentOriginal(db, cardId);
  if (!orig) return null;
  const ota = loadOriginalOta(db, orig.id);
  if (!ota) return null;

  const blockedReason = editionWarning(ota, clientHashes);
  if (blockedReason) fail(409, 'edition-mismatch', blockedReason);
  if (missingClientBook(clientHashes)) fail(409, 'worldbook-unavailable', restoreBook);
  const known = knownOfficialHashes(db, cardId);
  const latestVer = normalizeVerString(ota.cardVersion || orig.label);
  const clientVer = normalizeVerString(clientHashes?.cardVer || '');
  const sameOrNewerClient = Boolean(clientVer && latestVer && compareVersions(clientVer, latestVer) >= 0);

  const entryHashes = clientHashes?.entries && typeof clientHashes.entries === 'object' ? clientHashes.entries : null;
  const regexHashes = clientHashes?.regexes && typeof clientHashes.regexes === 'object' ? clientHashes.regexes : null;
  const scriptHashes = clientHashes?.scripts && typeof clientHashes.scripts === 'object' ? clientHashes.scripts : null;

  const previous = known.versions?.get(clientVer);
  const prior = !sameOrNewerClient && previous?.positions;
  let needsPositions = false;
  const changedEntries = (entryHashes ? ota.entries.filter(e => {
    const local = entryHashes[e.name];
    const moved = local && prior && changedPosition(e, prior.get(e.name), clientHashes.positions?.[e.name]);
    if (moved && !clientHashes.positions) needsPositions = true;
    return moved || !local || (local !== e.hash && local !== e.legacyHash);
  }) : ota.entries).map(e => {
    const knownSet = known.entries.get(e.name);
    const localHash = entryHashes ? entryHashes[e.name] : null;
    const isKnownOfficial = Boolean(localHash && knownSet?.has(localHash));
    const likelyUserModified = Boolean(
      localHash &&
        localHash !== e.hash &&
        !isKnownOfficial &&
        (known.originalsCount >= 2 || sameOrNewerClient || ota.layout),
    );
    return {
      ...e,
      ...(clientHashes.positions && localHash ? {
        previousPosition: prior ? prior.get(e.name) ?? null : null,
        positionOnly: localHash === e.hash || localHash === e.legacyHash,
      } : {}),
      knownHashes: knownSet ? [...knownSet] : [e.hash],
      likelyUserModified,
    };
  });
  const changedRegexes = regexHashes ? ota.regexes.filter(r => regexHashes[r.id] !== r.hash) : ota.regexes;
  const changedScripts = !scriptHashes ? ota.scripts : ota.scripts
    .filter(s => scriptHashes[s.id] !== s.hash)
    .map(s => {
      // Existing updaters merge the patch into the local script. Do not send
      // unchanged factory switches and buttons over a player's preferences.
      if (!scriptHashes[s.id] || !previous?.buttons.has(s.id) ||
          previous.buttons.get(s.id) !== JSON.stringify(s.data.button)) return s;
      const { enabled, button, ...data } = s.data;
      return { ...s, data };
    });
  const userModifiedEntries = changedEntries.filter(e => e.likelyUserModified).map(e => e.name);
  // A redundant layout makes older updaters reserialize the entire primary book.
  // Send it only when there is work to do or the client cannot prove its layout.
  const retired = ota.layout && baselines.obsolete.filter(([,name]) => !ota.layout.some(([,n]) => n === name));
  const layoutUnchanged = ota.edition === 'unified' && !changedEntries.length &&
    clientHashes.layoutVersion === 1 && clientHashes.layoutPatch >= 2 && clientHashes.entryHashVersion >= 2 &&
    ota.layout?.every(([uid,name]) => clientHashes.uidByName?.[name] === uid) &&
    !retired.some(([,name]) => entryHashes?.[name]);

  return {
    original: {
      id: orig.id,
      label: orig.label,
      cardVersion: latestVer,
      edition: ota.edition,
      cardName: ota.cardName,
      worldName: ota.worldName,
      note: orig.note || ota.note || '',
      createdAt: orig.created_at,
    },
    counts: ota.counts,
    ...(needsPositions ? { needsPositions: true } : {}),
    deltaCounts: {
      entries: changedEntries.length,
      userModifiedEntries: userModifiedEntries.length,
      regexes: changedRegexes.length,
      scripts: changedScripts.length,
      cgs: BUILTIN_CGS.length,
    },
    userModifiedEntries,
    ...(ota.layout && !layoutUnchanged ? {
      layout: ota.layout,
      retired: retired.map(([uid, name, id]) => ({
        uid, name, id, hashes: [...(known.entries.get(name) || [])],
      })),
    } : {}),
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
