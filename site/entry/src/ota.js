// 官方主卡「方案 A · 一键落盘热更（OTA）」引擎：
// 1) 纯本地计算当前主世界书、角色正则与 4 条内置脚本的 SHA-256 指纹（内置纯 JS SHA-256，兼容局域网 HTTP 与移动端 WebView）
// 2) 向云端拉取增量差分包，严格保护 [本局] 5 槽（UID 265~269）、保留玩家当前章节开关与已装工坊模组
// 3) 写入前自动把旧版被改部件快照存入备份世界书，支持断网一键回退至热更前状态
// 4) 检测酒馆流式生成状态，生成回复途中禁止改写角色脚本防截断
import { ENTRY_SCRIPT_ID, PROTECTED_OPENING_ENTRY_NAMES } from '../../shared/card-catalog.js';
import { hashInput, stableStringify } from '../../shared/parts.js';
import { localEdition, canonicalEntries, nextEntryUid, releaseLayout, retireEntries, alignEntries, checkLayout } from './edition.js';
import { applyRuntimeMediaHooks } from './media.js';
import { BACKUP_BOOK_NAME, backupEntryName, captureLedger, loadCurrentLedger, loadLedger, saveLedger } from './store.js';

const OTA_BACKUP_PREFIX = '[ota-backup] ';
const OTA_SNAPSHOT_ENTRY_NAME = `${OTA_BACKUP_PREFIX}snapshot`;
const OTA_OFFICIAL_REF_PREFIX = '[ota-official-new] ';
const OTA_ROLLBACK_ARCHIVE_PREFIX = '【热更回退留档】';
const R2_ENDPOINT_POINTER = 'https://birdimage.kdns.fr/PicGo/DateaLive/workshop-endpoint.json';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function cloneJson(val) {
  if (val === undefined || val === null) return val;
  return JSON.parse(JSON.stringify(val));
}

function isProtectedOpeningEntryName(name) {
  const nm = String(name ?? '').trim();
  return !nm || PROTECTED_OPENING_ENTRY_NAMES.has(nm) || /^\[本局\]/.test(nm);
}

// 紧凑纯 JS UTF-8 SHA-256（与服务端 node:crypto sha256 逐字节一致，不依赖 HTTPS window.crypto.subtle）
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

export function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  const bitLen = bytes.length * 8;
  const totalLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(totalLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Int32Array(64);

  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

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
  if (!aPre && bPre) return -1;
  if (aPre && !bPre) return 1;
  return aPre.localeCompare(bPre);
}

export function resolveEffectiveCardVersion(host, ledger = null) {
  const l = ledger || loadLedger(host);
  const rawVer = normalizeVerString(host.currentCardVersion());
  const otaVer = normalizeVerString(l?.ota?.appliedVersion || '');
  if (otaVer && compareVersions(otaVer, rawVer) > 0) return otaVer;
  return rawVer || '1.8.0';
}

export function isHostGenerating(host) {
  try {
    const doc = host.win?.document;
    if (doc?.body?.classList?.contains('is_generating')) return true;
    const stopBtn = doc?.getElementById?.('mes_stop');
    if (stopBtn && stopBtn.offsetParent !== null && stopBtn.style?.display !== 'none') return true;
    const ctx = host.win?.SillyTavern?.getContext?.();
    const stream = ctx?.streamingProcessor;
    if (stream && !stream.isFinished && !stream.isStopped) return true;
  } catch {}
  return false;
}

async function fetchWithEndpointFallback(host, primaryOrigin, subPath, init = {}) {
  const cleanPrimary = String(primaryOrigin || '').replace(/\/+$/, '');
  try {
    return await host.fetchJson(`${cleanPrimary}${subPath}`, init);
  } catch (primaryErr) {
    try {
      const ptr = await host.fetchJson(R2_ENDPOINT_POINTER);
      const altOrigin = String(ptr?.siteOrigin || '').trim().replace(/\/+$/, '');
      if (altOrigin && /^https:\/\//i.test(altOrigin) && altOrigin !== cleanPrimary) {
        return await host.fetchJson(`${altOrigin}${subPath}`, init);
      }
    } catch {}
    throw primaryErr;
  }
}

// The five opening slots never travel in an OTA delta. An empty book must
// first be restored from the card, not treated as a full-update request.
const BOOK_UNAVAILABLE = '暂时读不到主世界书。请等导入完成，保留草稿后刷新酒馆。若仍为 0 条，请先备份同名书，再到「角色管理 → 更多 → 导入角色卡的世界书」恢复。';

async function readPrimaryBook(host, name) {
  if (!name) throw new Error('请先导入并绑定原卡的主世界书。');
  let rows;
  try {
    rows = await host.ensureWorldbook(name);
  } catch (cause) {
    if (cause?.storedEntries > 0) throw cause;
    throw new Error(BOOK_UNAVAILABLE, { cause });
  }
  if (!Array.isArray(rows) || !rows.length) throw new Error(BOOK_UNAVAILABLE);
  return rows;
}

export async function collectLocalCardHashes(host) {
  const entries = Object.create(null);
  const uidByName = Object.create(null);
  const positions = Object.create(null);
  const regexes = {};
  const scripts = {};

  const books = await host.getCharBookNames();
  const wbList = await readPrimaryBook(host, books?.primary);
  const edition = localEdition(host.currentCardVersion(), wbList);
  for (const e of canonicalEntries(wbList).values()) {
    if (isProtectedOpeningEntryName(e?.name)) continue;
    if (Number.isInteger(e.uid)) uidByName[e.name] = e.uid;
    if (e.position) positions[e.name] = [e.position.order, e.position.depth];
    entries[e.name] = sha256Hex(hashInput('entry', e));
  }

  try {
    const rxList = await host.getCharRegexes();
    for (const r of rxList || []) {
      if (!r?.id) continue;
      regexes[r.id] = sha256Hex(hashInput('regex', r));
    }
  } catch {}

  try {
    const scList = await host.getCharScripts();
    for (const s of scList || []) {
      if (!s?.id) continue;
      scripts[s.id] = sha256Hex(hashInput('script', s));
    }
  } catch {}

  return { entries, regexes, scripts, edition, entryHashVersion: 2, layoutVersion: 1, layoutPatch: 2, uidByName, positions };
}

export function detectLocalOtaWorldbookRestore(hashes, ledger) {
  const appliedMap = ledger?.ota?.appliedEntryHashes;
  if (!appliedMap || typeof appliedMap !== 'object') return false;
  const entries = hashes?.entries || {};
  const recordedNames = Object.keys(appliedMap).filter(n => !isProtectedOpeningEntryName(n));
  if (!recordedNames.length) return false;
  let missingCount = 0;
  for (const name of recordedNames) {
    if (!entries[name]) missingCount++;
  }
  return missingCount > 0;
}

function priorOfficialHashes(ledger) {
  // The old script-only updater used to record *all* local entries as
  // official, even when it never received any replacement worldbook data.
  const ota = ledger?.ota;
  return ota?.appliedLabel === '工坊入口更新（第 1/2 步）' ? {} : (ota?.appliedEntryHashes || {});
}

function isEntryUserModified(item, curHash, appliedHash) {
  if (!curHash || curHash === item?.hash) return false;
  const knownList = Array.isArray(item?.knownHashes) ? item.knownHashes.filter(Boolean) : [];
  const knownSet = new Set(knownList);
  if (appliedHash) knownSet.add(appliedHash);
  if (knownSet.has(curHash)) return false;
  const hasHistoricalOfficialHashes = knownList.some(h => h !== item?.hash);
  return Boolean(item?.likelyUserModified) || Boolean(appliedHash && appliedHash !== curHash) || hasHistoricalOfficialHashes;
}

function collectModdedTargets(ledger, primaryBook = null) {
  const entryBackupKeys = new Map();
  const addedEntries = new Set();
  const regexBackupKeys = new Map();
  const regexNameBackupKeys = new Map();
  const addedRegexIds = new Set();
  const addedRegexNames = new Set();
  const scriptBackupKeys = new Map();
  const scriptNameBackupKeys = new Map();
  const addedScriptIds = new Set();
  const addedScriptNames = new Set();

  for (const inst of Object.values(ledger?.installed || {})) {
    for (const rec of inst?.records || []) {
      if (!rec || !rec.kind) continue;
      if (rec.kind === 'entry') {
        if (primaryBook && rec.book && rec.book !== primaryBook) continue;
        if (rec.op === 'add') {
          if (rec.name) addedEntries.add(rec.name);
        } else {
          const bKey = rec.targetKey || rec.name;
          if (bKey) {
            if (rec.targetKey) entryBackupKeys.set(rec.targetKey, bKey);
            if (rec.name) entryBackupKeys.set(rec.name, bKey);
          }
        }
        continue;
      }
      if (rec.kind === 'regex') {
        if (rec.op === 'add') {
          if (rec.id) addedRegexIds.add(rec.id);
          if (rec.name) addedRegexNames.add(rec.name);
        } else {
          const bKey = rec.targetKey || rec.id;
          if (bKey) {
            if (rec.targetKey) regexBackupKeys.set(rec.targetKey, bKey);
            if (rec.id) regexBackupKeys.set(rec.id, bKey);
            if (rec.name) regexNameBackupKeys.set(rec.name, bKey);
          }
        }
        continue;
      }
      if (rec.kind === 'script') {
        if (rec.op === 'add') {
          if (rec.id) addedScriptIds.add(rec.id);
          if (rec.name) addedScriptNames.add(rec.name);
        } else {
          const bKey = rec.targetKey || rec.id;
          if (bKey) {
            if (rec.targetKey) scriptBackupKeys.set(rec.targetKey, bKey);
            if (rec.id) scriptBackupKeys.set(rec.id, bKey);
            if (rec.name) scriptNameBackupKeys.set(rec.name, bKey);
          }
        }
      }
    }
  }

  return {
    entries: new Set(entryBackupKeys.keys()),
    addedEntries,
    getEntryBackupKey(name) {
      return entryBackupKeys.get(name) || null;
    },
    getRegexBackupKey(id, scriptName = '') {
      return (id && regexBackupKeys.get(id)) || (scriptName && regexNameBackupKeys.get(scriptName)) || null;
    },
    isAddedRegex(id, scriptName = '') {
      return Boolean((id && addedRegexIds.has(id)) || (scriptName && addedRegexNames.has(scriptName)));
    },
    getScriptBackupKey(id, name = '') {
      return (id && scriptBackupKeys.get(id)) || (name && scriptNameBackupKeys.get(name)) || null;
    },
    isAddedScript(id, name = '') {
      return Boolean((id && addedScriptIds.has(id)) || (name && addedScriptNames.has(name)));
    },
  };
}

// 本地值未改才跟随官方。只记实际写入的字段，回退时可避开后来手改的值。
const positionFields = ['order', 'depth'];
function positionChanges(item, local) {
  if (!item.previousPosition || !local) return [];
  const changes = [];
  for (const [i, field] of positionFields.entries()) {
    const from = local[i], old = item.previousPosition[i], to = item.data.position?.[field];
    if (Number.isFinite(from) && Number.isFinite(old) && Number.isFinite(to) && old !== to && from !== to)
      changes.push({ field, from, to, conflict: from !== old });
  }
  return changes;
}

function mergeEntry(item, cur, keepBody, force, edits) {
  const changes = positionChanges(item, positionFields.map(k => cur?.position?.[k]))
    .filter(change => force || !change.conflict);
  if (keepBody && !changes.length) return cur;
  const next = keepBody ? cloneJson(cur) : { ...cloneJson(cur), ...cloneJson(item.data) };
  if (typeof cur?.enabled === 'boolean') next.enabled = cur.enabled;
  if (Object.hasOwn(item, 'previousPosition') && cur?.position && next.position) {
    for (const field of positionFields) {
      if (Number.isFinite(cur.position[field])) next.position[field] = cur.position[field];
    }
    for (const { field, from, to } of changes) {
      next.position[field] = to;
      edits?.push({ name: cur.name, field, from, to });
    }
  }
  return next;
}

export function classifyOtaEntryChanges(delta, localHashes = null, ledger = null) {
  const modded = collectModdedTargets(ledger, ledger?.bookName);
  const entryHashes = localHashes?.entries && typeof localHashes.entries === 'object' ? localHashes.entries : null;
  const appliedMap = priorOfficialHashes(ledger);
  const cleanEntries = [];
  const positionConflicts = [];
  const userModifiedEntries = [];

  for (const item of Array.isArray(delta?.entries) ? delta.entries : []) {
    const name = item?.data?.name || item?.name;
    if (isProtectedOpeningEntryName(name) || modded.getEntryBackupKey(name) || modded.addedEntries.has(name)) continue;
    const curHash = entryHashes ? entryHashes[name] : null;
    if (!curHash) {
      cleanEntries.push(name);
      continue;
    }
    const changes = positionChanges(item, localHashes?.positions?.[name]);
    for (const change of changes) {
      if (change.conflict) positionConflicts.push(name + ' · ' + (change.field === 'order' ? '顺序' : '深度') + ' ' + change.from + ' → ' + change.to);
    }
    if (item.positionOnly || curHash === item.hash) {
      if (changes.some(c => !c.conflict)) cleanEntries.push(name);
      continue;
    }
    if (isEntryUserModified(item, curHash, appliedMap[name])) userModifiedEntries.push(name);
    else cleanEntries.push(name);
  }
  return { cleanEntries, userModifiedEntries, positionConflicts };
}

// 只为当前书补齐旧版缺省字段，其他书的快照（含未知字段）原样带回。
function normalizeSnapshotFrame(raw) {
  const frame = { ...raw };
  for (const key of ['entries', 'addedEntryNames', 'regexes', 'addedRegexIds', 'scripts',
    'addedScriptIds', 'modBackups', 'officialRefs', 'relocations']) {
    if (!Array.isArray(frame[key])) frame[key] = [];
  }
  frame.retiredOrder ??= {};
  frame.retiredRegexOrder ??= {};
  return frame;
}

function readOtaSnapshotFrames(backupEntries) {
  const hit = backupEntries.find(e => e?.name === OTA_SNAPSHOT_ENTRY_NAME);
  if (!hit) return [];
  try {
    const parsed = JSON.parse(hit.content);
    const frames = parsed.schema === 2 ? parsed.frames : [parsed];
    if (Array.isArray(frames) && frames.every(isObj)) return frames;
  } catch {}
  throw new Error('热更快照数据损坏，无法回退');
}

function composeBackupBookEntries(sideEntries, frames) {
  const kept = cloneJson(Array.isArray(sideEntries) ? sideEntries : []).filter(
    e => !String(e?.name || '').startsWith(OTA_BACKUP_PREFIX),
  );
  if (Array.isArray(frames) && frames.length > 0) {
    kept.push({
      name: OTA_SNAPSHOT_ENTRY_NAME,
      enabled: false,
      strategy: { type: 'selective', keys: [] },
      position: { type: 'before_character_definition', order: 998 },
      content: JSON.stringify({
        schema: 2,
        updatedAt: Date.now(),
        frames,
      }),
    });
  }
  return kept;
}

function mergeRollbackFrames(olderRaw, newerRaw) {
  const older = normalizeSnapshotFrame(olderRaw);
  const newer = normalizeSnapshotFrame(newerRaw);

  const entryMap = new Map(older.entries.map(e => [e.name, cloneJson(e)]));
  const addedEntries = new Set(older.addedEntryNames);
  for (const e of newer.entries) {
    if (!e?.name) continue;
    if (!entryMap.has(e.name) && !addedEntries.has(e.name)) {
      entryMap.set(e.name, cloneJson(e));
    }
  }
  for (const nm of newer.addedEntryNames) {
    if (nm && !entryMap.has(nm)) addedEntries.add(nm);
  }

  // 同版本连续同步时，以前一次写入的 ID 关联后一次的旧 ID。保留最早一份原件。
  function mergeComponents(field, added, renamed) {
    const first = new Map(older[field].map(row => [older[renamed]?.[row.id] || row.id, row]));
    const additions = new Set(older[added]);
    for (const row of newer[field]) {
      if (!first.has(row.id) && !additions.has(row.id)) first.set(row.id, row);
    }
    const after = id => newer[renamed]?.[id] || id;
    const ids = Object.fromEntries([...first].filter(([id, row]) => after(id) !== row.id)
      .map(([id, row]) => [row.id, after(id)]));
    return { [field]: [...first.values()], [added]: [...new Set([...additions].map(after).concat(newer[added]))], [renamed]: ids };
  }
  const scripts = mergeComponents('scripts', 'addedScriptIds', 'postScriptIds');
  const regexes = mergeComponents('regexes', 'addedRegexIds', 'postRegexIds');
  const addedScriptDataKeys = { ...older.addedScriptDataKeys };
  const scriptDataHashes = { ...older.scriptDataHashes };
  for (const sc of newer.scripts) {
    const first = older.scripts.find(s => (older.postScriptIds?.[s.id] || s.id) === sc.id) || sc;
    const keys = new Set([...(addedScriptDataKeys[first.id] || []), ...(newer.addedScriptDataKeys?.[sc.id] || [])]);
    for (const k of Object.keys(first.data || {})) keys.delete(k);
    addedScriptDataKeys[first.id] = [...keys];
    scriptDataHashes[first.id] = { ...scriptDataHashes[first.id], ...newer.scriptDataHashes?.[sc.id] };
  }

  const modBackupMap = new Map(older.modBackups.map(m => [m.entryName, cloneJson(m)]));
  for (const m of newer.modBackups) {
    if (!m?.entryName) continue;
    if (modBackupMap.has(m.entryName)) {
      const existing = modBackupMap.get(m.entryName);
      modBackupMap.set(m.entryName, {
        ...existing,
        postHash: m.postHash || existing.postHash || null,
        postId: m.postId || existing.postId,
        postDataHashes: m.postDataHashes ? { ...existing.postDataHashes, ...m.postDataHashes } : existing.postDataHashes,
      });
    } else {
      modBackupMap.set(m.entryName, cloneJson(m));
    }
  }

  const refMap = new Map(older.officialRefs.map(r => [r.entryName, cloneJson(r)]));
  for (const r of newer.officialRefs) {
    if (!r?.entryName) continue;
    if (!refMap.has(r.entryName)) {
      refMap.set(r.entryName, cloneJson(r));
    }
  }

  return {
    savedAt: Date.now(),
    committed: true,
    coalesceIntoPrev: false,
    updaterOnly: newer.updaterOnly,
    prevVersion: older.prevLedgerOta?.appliedVersion || older.prevVersion,
    targetVersion: newer.targetVersion || older.targetVersion,
    prevLedgerOta: older.prevLedgerOta ? cloneJson(older.prevLedgerOta) : null,
    primaryBook: older.primaryBook || newer.primaryBook || null,
    entries: [...entryMap.values()],
    relocations: [...older.relocations, ...newer.relocations],
    addedEntryNames: [...addedEntries],
    retiredOrder: { ...newer.retiredOrder, ...older.retiredOrder },
    retiredRegexOrder: { ...newer.retiredRegexOrder, ...older.retiredRegexOrder },
    postEntryHashes: { ...older.postEntryHashes, ...newer.postEntryHashes },
    positionEdits: [...(older.positionEdits || []), ...(newer.positionEdits || [])],
    ...regexes,
    ...scripts,
    addedScriptDataKeys,
    scriptDataHashes,
    modBackups: [...modBackupMap.values()],
    officialRefs: [...refMap.values()],
  };
}

function bookFrameIndex(frames, bookName) {
  return bookName ? frames.findLastIndex(f => f.primaryBook === bookName) : -1;
}

// 旧入口写脚本时可能已经被销毁，来不及写入第一步的标签或台账。
function isUpdaterFrame(frame, ledger) {
  if (!frame) return false;
  if (typeof frame.updaterOnly === 'boolean') return frame.updaterOnly;
  const scripts = [...frame.scripts.map(s => s.id), ...frame.addedScriptIds];
  return scripts.length === 1 && scripts[0] === ENTRY_SCRIPT_ID &&
    !frame.entries.length && !frame.addedEntryNames.length && !frame.regexes.length && !frame.addedRegexIds.length &&
    (frame.targetVersion === frame.prevVersion || frame.targetVersion === frame.prevLedgerOta?.appliedVersion ||
      ledger?.ota?.appliedLabel === '工坊入口更新（第 1/2 步）');
}

export async function getOtaStatus(host, ledger) {
  ledger ??= await loadCurrentLedger(host);
  const book = ledger.bookName ?? (await host.getCharBookNames?.())?.primary;
  if (!book) return null;
  const ota = ledger.ota;
  let top, backupWarning;
  try {
    const names = await host.api?.('getWorldbookNames')?.();
    if (!names || names.includes(BACKUP_BOOK_NAME)) {
      const frames = readOtaSnapshotFrames(await host.ensureWorldbook(BACKUP_BOOK_NAME));
      const index = bookFrameIndex(frames, book);
      if (index >= 0) top = normalizeSnapshotFrame(frames[index]);
    }
  } catch (err) {
    backupWarning = '工坊备份书读取异常，暂时无法回退。' + err.message;
  }
  if (!top && !ota && !backupWarning) return null;
  return {
    appliedVersion: ota?.appliedVersion || '',
    appliedLabel: ota?.appliedLabel || (top ? '未完成的热更写入' : ''),
    prevVersion: top?.prevLedgerOta?.appliedVersion || top?.prevVersion || ota?.prevVersion || host.currentCardVersion(),
    appliedAt: ota?.appliedAt || null,
    counts: ota?.counts,
    savedAt: top?.savedAt,
    canRollback: Boolean(top),
    pendingRecovery: top?.committed === false,
    updaterOnly: isUpdaterFrame(top, ledger) || Boolean(ota?.updaterOnly) || ota?.appliedLabel === '工坊入口更新（第 1/2 步）',
    backupWarning,
  };
}

export async function hasOtaRollbackSnapshot(host) {
  const status = await getOtaStatus(host);
  if (status?.backupWarning) throw new Error(status.backupWarning);
  return Boolean(status?.canRollback);
}

export async function checkOfficialOta(host, siteOrigin) {
  const ledger = await loadCurrentLedger(host);
  const baseCardVer = normalizeVerString(host.currentCardVersion());
  const effectiveVer = resolveEffectiveCardVersion(host, ledger);
  let hashes;
  try {
    hashes = await collectLocalCardHashes(host);
  } catch (error) {
    const blockedReason = error?.storedEntries > 0 ? error.message :
      ledger.bookName ? BOOK_UNAVAILABLE : '请先导入并绑定原卡的主世界书。';
    return { hasUpdate: false, bookUnavailable: true, blockedReason, baseCardVer, effectiveVer,
      bookName: ledger.bookName, ota: await getOtaStatus(host, ledger) };
  }
  const localMissingRestore = detectLocalOtaWorldbookRestore(hashes, ledger);
  const queryVer = localMissingRestore && baseCardVer ? baseCardVer : effectiveVer;

  let data;
  try {
    data = await fetchWithEndpointFallback(host, siteOrigin, '/api/originals/ota-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardVer: queryVer, hashes }),
    });
  } catch {
    data = await fetchWithEndpointFallback(
      host,
      siteOrigin,
      `/api/originals/ota-check?cardVer=${encodeURIComponent(queryVer)}`,
    );
  }

  const ota = await getOtaStatus(host, ledger);
  // Before publication a local patch is newer than the public original.
  // Its different article and script hashes must not suggest a downgrade.
  const ahead = data?.current?.cardVersion && compareVersions(effectiveVer, data.current.cardVersion) > 0;
  const manualRestoreDetected = !ahead && Boolean(data?.manualRestoreDetected || localMissingRestore);
  return {
    ...data,
    hasUpdate: !data?.blockedReason && !ahead && Boolean(data?.hasUpdate || localMissingRestore),
    manualRestoreDetected,
    effectiveVer,
    baseCardVer,
    bookName: ledger.bookName,
    ota,
  };
}

export async function fetchOfficialOtaDelta(host, siteOrigin) {
  const ledger = await loadCurrentLedger(host);
  const effectiveVer = resolveEffectiveCardVersion(host, ledger);
  const hashes = await collectLocalCardHashes(host);
  const delta = await fetchWithEndpointFallback(host, siteOrigin, '/api/originals/ota-bundle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardVer: effectiveVer, hashes }),
  });
  return { delta, hashes, bookName: ledger.bookName };
}

// 只记录官方明确写入的字段，回退时可分辨默认值和玩家后续改动。
function scriptDataHashesOf(data) {
  return Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, sha256Hex(stableStringify(v))]));
}

function stageModBackupUpdate(ledger, backupSideList, modBackupRecordsMap, kind, backupKey, newOfficialData) {
  const entryName = backupEntryName(ledger.bookName, kind, backupKey, ledger);
  const idx = backupSideList.findIndex(e => e?.name === entryName);
  if (idx < 0) return { updated: false, mergedPayload: null };

  const prevNode = cloneJson(backupSideList[idx]);
  let prevParsed = null;
  try {
    prevParsed = JSON.parse(prevNode.content);
  } catch {}
  const prevPayload = prevParsed?.payload ?? null;

  let mergedPayload;
  let addedScriptKeys = [];
  if (kind === 'entry') {
    const item = newOfficialData;
    const hash = prevPayload && sha256Hex(hashInput('entry', prevPayload));
    const keepBody = item.positionOnly || isEntryUserModified(item, hash, priorOfficialHashes(ledger)[item.data.name]);
    mergedPayload = mergeEntry(item, prevPayload, keepBody, false);
    if (mergedPayload === prevPayload) return { updated: false };
  } else if (kind === 'script') {
    const prevData = isObj(prevPayload?.data) ? cloneJson(prevPayload.data) : {};
    const nextData = isObj(newOfficialData?.data) ? cloneJson(newOfficialData.data) : {};
    addedScriptKeys = Object.keys(nextData).filter(k => !Object.hasOwn(prevData, k));
    mergedPayload = {
      ...(isObj(prevPayload) ? cloneJson(prevPayload) : {}),
      type: 'script',
      ...cloneJson(newOfficialData),
      data: { ...prevData, ...nextData },
      export_with: prevPayload?.export_with || newOfficialData?.export_with || { data: true, button: true },
    };
  } else {
    mergedPayload = {
      ...(isObj(prevPayload) ? cloneJson(prevPayload) : {}),
      ...cloneJson(newOfficialData),
    };
  }

  const postHash = kind === 'entry' ? sha256Hex(hashInput('entry', mergedPayload)) : null;
  if (!modBackupRecordsMap.has(entryName)) {
    modBackupRecordsMap.set(entryName, {
      entryName,
      kind,
      targetKey: backupKey,
      prevEntry: prevNode,
      prevPayload: cloneJson(prevPayload),
      postId: mergedPayload.id,
      postDataHashes: kind === 'script' ? scriptDataHashesOf(newOfficialData.data) : undefined,
      postHash,
    });
  } else {
    modBackupRecordsMap.get(entryName).postHash = postHash;
  }

  backupSideList[idx] = {
    ...prevNode,
    content: JSON.stringify({ kind, backupKey, savedAt: Date.now(), payload: mergedPayload }),
  };
  return { updated: true, mergedPayload, postHash, addedScriptKeys };
}

function stageOfficialRefForUserEdit(book, backupSideList, officialRefsMap, entryName, officialEntryData) {
  const refName = OTA_OFFICIAL_REF_PREFIX + JSON.stringify([book, entryName]);
  const idx = backupSideList.findIndex(e => e?.name === refName);
  if (!officialRefsMap.has(refName)) {
    officialRefsMap.set(refName, {
      entryName: refName,
      prevEntry: idx >= 0 ? cloneJson(backupSideList[idx]) : null,
    });
  }
  const node = {
    name: refName,
    enabled: false,
    strategy: { type: 'selective', keys: [] },
    position: { type: 'before_character_definition', order: 997 },
    content: JSON.stringify({ savedAt: Date.now(), officialEntry: cloneJson(officialEntryData) }),
  };
  if (idx >= 0) backupSideList[idx] = node;
  else backupSideList.push(node);
}

function upsertRollbackArchiveEntry(wbList, entry) {
  const archiveBaseName = `${OTA_ROLLBACK_ARCHIVE_PREFIX}${entry.name}`;
  const targetSig = sha256Hex(hashInput('entry', { ...entry, name: archiveBaseName, enabled: false }));
  const alreadyArchived = wbList.some(
    e =>
      !e?.enabled &&
      String(e?.name || '').startsWith(archiveBaseName) &&
      sha256Hex(hashInput('entry', { ...e, name: archiveBaseName, enabled: false })) === targetSig,
  );
  if (alreadyArchived) return;

  let candidateName = archiveBaseName;
  let suffix = 2;
  while (wbList.some(e => e?.name === candidateName)) {
    candidateName = `${archiveBaseName} (${suffix})`;
    suffix++;
  }
  wbList.push({
    ...cloneJson(entry),
    uid: nextEntryUid(wbList),
    name: candidateName,
    enabled: false,
  });
}

function sameScript(a, b) {
  const normalize = s => s && { type: 'script', data: {}, export_with: { data: true, button: true }, ...s };
  return stableStringify(normalize(a)) === stableStringify(normalize(b));
}

// replaceScriptTrees 可能在 Promise 完成前销毁执行环境。调用后不再依赖本入口完成任何提交。
async function writeScriptsLast(host, bookName, before, after, result) {
  const entry = list => list.find(s => s.id === ENTRY_SCRIPT_ID);
  const reload = host.win && !sameScript(entry(before), entry(after));
  if (reload) host.win.__DAL_OTA_RESUME__ = { bookName, at: Date.now(), result: cloneJson(result) };
  try {
    await host.saveCharScripts(after);
  } catch (err) {
    if (reload) delete host.win.__DAL_OTA_RESUME__;
    throw err;
  }
}

// An explicit rejection may leave the old contents intact. A failed flush
// instead leaves optimistic data in the host cache; only the latter needs undo.
async function undoBookWrite(host, name, before) {
  const current = await host.ensureWorldbook(name);
  if (JSON.stringify(current) !== JSON.stringify(before)) await host.saveWorldbook(name, before);
}

export async function applyOfficialOta(host, delta, options = {}) {
  if (!delta?.original?.cardVersion) {
    throw new Error('云端热更包缺少版本信息');
  }
  const primaryBook = (await host.getCharBookNames())?.primary;
  if (!primaryBook) throw new Error('请先导入并绑定原卡的主世界书。');
  if (options.bookName && options.bookName !== primaryBook) throw new Error('当前绑定的主书已切换，请重新检查更新。');
  const initialLedger = await loadCurrentLedger(host, primaryBook);
  const prevVer = resolveEffectiveCardVersion(host, initialLedger);
  const updaterOnly = Boolean(delta.updaterOnly || delta.bootstrap);
  const targetVer = updaterOnly ? prevVer : String(delta.original.cardVersion);
  const wbInitial = cloneJson(await readPrimaryBook(host, primaryBook));
  const edition = localEdition(host.currentCardVersion(), wbInitial);
  if (edition === 'gal-trial' && (delta.original.edition || delta.edition || 'standard') === 'standard') {
    throw new Error('当前是 Gal 试玩版，普通版更新会覆盖剧场内容。请保留本卡，等 v2.0 合流后再更新。');
  }
  if (compareVersions(prevVer, targetVer) > 0) throw new Error('当前卡片比工坊版本新，已取消更新。');
  const preserveUserEdits = options.preserveUserEdits !== false;
  const changedEntries = !updaterOnly && Array.isArray(delta.entries) ? delta.entries : [];
  const changedRegexes = !updaterOnly && Array.isArray(delta.regexes) ? delta.regexes : [];
  const changedScripts = (Array.isArray(delta.scripts) ? delta.scripts : [])
    .filter(s => !updaterOnly || (s.data?.id || s.id) === ENTRY_SCRIPT_ID);
  if (changedScripts.length && isHostGenerating(host)) {
    throw new Error('当前酒馆正在生成 AI 回复，请等本轮回复完成后再执行脚本热更');
  }

  const layout = updaterOnly ? null : releaseLayout(delta);
  const modded = collectModdedTargets(initialLedger, primaryBook);
  const appliedEntryHashes = { ...priorOfficialHashes(initialLedger) };

  const backupEntriesInitial = cloneJson(await host.ensureWorldbook(BACKUP_BOOK_NAME, { create: true }));
  const frames = readOtaSnapshotFrames(backupEntriesInitial);
  const topIndex = bookFrameIndex(frames, primaryBook);
  const top = topIndex >= 0 ? normalizeSnapshotFrame(frames[topIndex]) : null;
  // 旧版只写入口就重载时，新入口已经在运行。保留它的原脚本快照，直接续更。
  const continuing = isUpdaterFrame(top, initialLedger);
  if (top?.committed === false && !continuing) {
    await rollbackOfficialOta(host, primaryBook);
    // 前一次写了一半的条目可能不在差分包里。用恢复后的书重新请求差分。
    const retry = options.siteOrigin ? (await fetchOfficialOtaDelta(host, options.siteOrigin)).delta : delta;
    return applyOfficialOta(host, retry, { ...options, bookName: primaryBook });
  }
  const backupSideInitial = backupEntriesInitial.filter(e => !String(e?.name || '').startsWith(OTA_BACKUP_PREFIX));
  const backupSideNext = cloneJson(backupSideInitial);

  const rxInitial = (layout || changedRegexes.length > 0) ? cloneJson(await host.getCharRegexes()) : null;
  const scInitial = changedScripts.length > 0 ? cloneJson(await host.getCharScripts()) : null;

  const wbNext = cloneJson(wbInitial);
  const rxNext = rxInitial ? cloneJson(rxInitial) : null;
  const scNext = scInitial ? cloneJson(scInitial) : null;

  const coalesce = continuing || Boolean(!updaterOnly && top &&
    normalizeVerString(top.targetVersion) === normalizeVerString(targetVer) &&
    normalizeVerString(initialLedger.ota?.appliedVersion) === normalizeVerString(targetVer));

  const modBackupRecordsMap = new Map();
  const officialRefsMap = new Map();
  const rawFrame = {
    savedAt: Date.now(),
    committed: false,
    coalesceIntoPrev: coalesce,
    updaterOnly,
    relocations: [],
    prevVersion: prevVer,
    targetVersion: targetVer,
    prevLedgerOta: initialLedger?.ota ? cloneJson(initialLedger.ota) : null,
    primaryBook,
    entries: [],
    addedEntryNames: [],
    postEntryHashes: {},
    positionEdits: [],
    retiredOrder: {},
    retiredRegexOrder: {},
    regexes: [],
    addedRegexIds: [],
    scripts: [],
    addedScriptIds: [],
    postScriptIds: {},
    postRegexIds: {},
    scriptDataHashes: {},
    addedScriptDataKeys: {},
    modBackups: [],
    officialRefs: [],
  };

  // 1. 纯内存规划主世界书增量（死锁保护全部 [本局] 槽，默认跳过玩家手改条目，保留当前章节开关与第三方工坊模组）
  let updatedEntriesCount = 0;
  let wbDirty = false;
  const preservedEntryNames = [];
  const hashEntry = e => sha256Hex(hashInput('entry', e));
  const expected = new Map(wbInitial.filter(e => PROTECTED_OPENING_ENTRY_NAMES.has(e?.name)).map(e => [e.name, e.content]));
  let archivedEntries = 0;
  let retiredNames = [];
  if (layout) {
    if (!wbNext.some(e => layout.known.has(e?.name) || e.extra?.dal?.book_id === 'dal-card-worldbook')) {
      throw new Error('当前绑定的不是约战主世界书，未执行热更。');
    }
    retiredNames = retireEntries(layout, wbNext, modded, rawFrame, hashEntry, e => {
      const name = '【旧版手改留档】' + e.name;
      if (!backupSideNext.some(b => b.name === name && b.content === e.content)) {
        backupSideNext.push({ name, enabled: false, strategy: {type:'selective',keys:[]}, content: e.content });
      }
      preservedEntryNames.push(e.name);
    });
    for (const name of retiredNames) delete appliedEntryHashes[name];
    wbDirty = retiredNames.length > 0;
  }
  if (changedEntries.length) {
    const originals = canonicalEntries(wbNext, layout);
    for (const item of changedEntries) {
      const name = item?.data?.name || item?.name;
      if (isProtectedOpeningEntryName(name)) continue;
      if (layout && !layout.known.has(name)) throw new Error('更新包中存在不属于本版本的条目。');
      if (modded.addedEntries.has(name)) continue;
      const modBackupKey = modded.getEntryBackupKey(name);
      if (modBackupKey) {
        const res = stageModBackupUpdate(initialLedger, backupSideNext, modBackupRecordsMap, 'entry', modBackupKey, item);
        if (res.postHash) appliedEntryHashes[name] = res.postHash;
        continue;
      }
      const idx = wbNext.indexOf(originals.get(name));
      if (idx >= 0) {
        const cur = wbNext[idx];
        const curHash = hashEntry(cur);
        const modified = !item.positionOnly && curHash !== hashEntry(item.data) && isEntryUserModified(item, curHash, appliedEntryHashes[name]);
        const keepBody = item.positionOnly || (modified && preserveUserEdits);
        const next = mergeEntry(item, cur, keepBody, !preserveUserEdits, rawFrame.positionEdits);
        if (modified && preserveUserEdits) {
          preservedEntryNames.push(name);
          stageOfficialRefForUserEdit(primaryBook, backupSideNext, officialRefsMap, name, item.data);
        }
        if (keepBody) {
          if (next !== cur) {
            wbNext[idx] = next;
            wbDirty = true;
            updatedEntriesCount++;
          }
          continue;
        }
        if (modified) {
          const archiveName = '[手改留档] ' + (cur.comment || name);
          const uid = nextEntryUid(wbNext, layout);
          wbNext.push({ ...cloneJson(cur), uid, name: archiveName, comment: archiveName, enabled: false, disable: true });
          archivedEntries++;
        }
        rawFrame.entries.push(cloneJson(cur));
        wbNext[idx] = next;
        const nextHash = sha256Hex(hashInput('entry', wbNext[idx]));
        appliedEntryHashes[name] = nextHash;
        rawFrame.postEntryHashes[name] = nextHash;
      } else {
        if (item.positionOnly) continue;
        rawFrame.addedEntryNames.push(name);
        const addedEntry = cloneJson(item.data);
        wbNext.push(addedEntry);
        const nextHash = sha256Hex(hashInput('entry', addedEntry));
        appliedEntryHashes[name] = nextHash;
        rawFrame.postEntryHashes[name] = nextHash;
      }
      wbDirty = true;
      updatedEntriesCount++;
      expected.set(name, item.data.content);
    }
  }
  if (layout || rawFrame.addedEntryNames.length) {
    wbDirty = alignEntries(layout, wbNext, modded, rawFrame, hashEntry) || wbDirty;
  }
  if (layout) checkLayout(wbNext, expected, true);

  // 2. 纯内存规划角色局部正则增量
  let updatedRegexesCount = 0;
  let rxDirty = false;
  if (layout?.regex && !modded.isAddedRegex(layout.regex) && !modded.getRegexBackupKey(layout.regex)) {
    const pos = rxNext.findIndex(r => r?.id === layout.regex);
    if (pos >= 0) {
      rawFrame.retiredRegexOrder[layout.regex] = pos;
      rawFrame.regexes.push(...rxNext.splice(pos, 1));
      rxDirty = true;
    }
  }
  if (changedRegexes.length > 0 && rxNext) {
    for (const item of changedRegexes) {
      const id = item?.data?.id || item?.id;
      const rxName = item?.data?.script_name || item?.name || '';
      if (!id) continue;
      if (modded.isAddedRegex(id, rxName)) continue;
      const modBackupKey = modded.getRegexBackupKey(id, rxName);
      if (modBackupKey) {
        stageModBackupUpdate(initialLedger, backupSideNext, modBackupRecordsMap, 'regex', modBackupKey, item.data);
        continue;
      }
      let idx = rxNext.findIndex(r => r?.id === id);
      if (idx < 0 && rxName) idx = rxNext.findIndex(r => r?.script_name === rxName);
      if (idx >= 0) {
        rawFrame.regexes.push(cloneJson(rxNext[idx]));
        if (rxNext[idx].id !== id) rawFrame.postRegexIds[rxNext[idx].id] = id;
        rxNext[idx] = { ...cloneJson(rxNext[idx]), ...cloneJson(item.data) };
      } else {
        rawFrame.addedRegexIds.push(id);
        rxNext.push(cloneJson(item.data));
      }
      rxDirty = true;
      updatedRegexesCount++;
    }
  }

  // 3. 纯内存规划角色酒馆助手脚本增量（合并并保护玩家原有 script.data 字段）
  let updatedScriptsCount = 0;
  let scDirty = false;
  if (changedScripts.length > 0 && scNext) {
    for (const item of changedScripts) {
      const id = item?.data?.id || item?.id;
      const scName = item?.data?.name || item?.name || '';
      if (!id) continue;
      if (modded.isAddedScript(id, scName)) continue;
      const modBackupKey = modded.getScriptBackupKey(id, scName);
      if (modBackupKey) {
        const res = stageModBackupUpdate(initialLedger, backupSideNext, modBackupRecordsMap, 'script', modBackupKey, item.data);
        if (res.addedScriptKeys?.length) rawFrame.addedScriptDataKeys[id] = res.addedScriptKeys;
        continue;
      }
      const node = { type: 'script', ...cloneJson(item.data) };
      let idx = scNext.findIndex(s => s?.id === id);
      if (idx < 0 && scName) idx = scNext.findIndex(s => s?.name === scName);
      if (idx >= 0) {
        const prevSc = cloneJson(scNext[idx]);
        const prevData = isObj(prevSc.data) ? cloneJson(prevSc.data) : {};
        const nextData = isObj(node.data) ? cloneJson(node.data) : {};
        const nextSc = { ...prevSc, ...node, data: { ...prevData, ...nextData } };
        if (sameScript(prevSc, nextSc)) continue;
        rawFrame.scripts.push(prevSc);
        if (prevSc.id !== id) rawFrame.postScriptIds[prevSc.id] = id;
        rawFrame.scriptDataHashes[prevSc.id] = scriptDataHashesOf(nextData);
        const newlyIntroducedKeys = Object.keys(nextData).filter(k => !Object.hasOwn(prevData, k));
        if (newlyIntroducedKeys.length > 0) {
          rawFrame.addedScriptDataKeys[prevSc.id || id] = newlyIntroducedKeys;
        }
        scNext[idx] = nextSc;
      } else {
        rawFrame.addedScriptIds.push(id);
        scNext.push({
          ...node,
          data: isObj(node.data) ? cloneJson(node.data) : {},
          export_with: node.export_with || { data: true, button: true },
        });
      }
      scDirty = true;
      updatedScriptsCount++;
    }
  }

  rawFrame.modBackups = [...modBackupRecordsMap.values()];
  rawFrame.officialRefs = [...officialRefsMap.values()];

  const finalFrame = coalesce ? mergeRollbackFrames(top, rawFrame) : { ...rawFrame, committed: true };
  const committedFinalFrames = frames.filter((_, i) => !coalesce || i !== topIndex);
  committedFinalFrames.push(finalFrame);
  const updated = {
    entries: updatedEntriesCount,
    preservedEntries: preservedEntryNames.length,
    relocatedEntries: rawFrame.relocations.length,
    archivedEntries,
    regexes: updatedRegexesCount,
    scripts: updatedScriptsCount,
    cgs: Array.isArray(delta.cgs) ? delta.cgs.length : 0,
  };
  const result = {
    ok: true, updaterOnly, targetVersion: delta.targetVersion || targetVer,
    appliedVersion: targetVer, appliedLabel: delta.original.label, reloadedScripts: scDirty,
    retiredNames, preservedEntryNames, updated,
  };
  const freshLedger = { ...initialLedger, ota: {
    appliedId: delta.original.id,
    appliedVersion: targetVer,
    updaterOnly,
    appliedLabel: delta.original.label,
    prevVersion: finalFrame.prevVersion,
    note: delta.original.note || '',
    appliedAt: Date.now(),
    canRollback: true,
    counts: updated,
    appliedEntryHashes,
    cgs: updaterOnly ? initialLedger.ota?.cgs || [] : cloneJson(delta.cgs || []),
  } };

  // 只在提交时合并回退起点。第二步写到一半时仍可单独撤销本次写入。
  const walFrames = [...frames, rawFrame];
  const restoreLedger = captureLedger(host);
  let wbWrote = false, rxWrote = false, backupFinalized = false, ledgerSaved = false;
  try {
    await host.saveWorldbook(BACKUP_BOOK_NAME, composeBackupBookEntries(backupSideInitial, walFrames));
    if (wbDirty) {
      wbWrote = true;
      await host.saveWorldbook(primaryBook, cloneJson(wbNext));
      checkLayout(await host.ensureWorldbook(primaryBook), expected, Boolean(layout));
    }
    if (rxDirty) {
      await host.saveCharRegexes(rxNext);
      rxWrote = true;
    }
    backupFinalized = true;
    await host.saveWorldbook(BACKUP_BOOK_NAME, composeBackupBookEntries(backupSideNext, committedFinalFrames));
    await saveLedger(host, freshLedger);
    ledgerSaved = true;
    applyRuntimeMediaHooks(host, freshLedger);
    host.notifyCardChanged({ scope: 'ota', version: targetVer });
    if (scDirty) await writeScriptsLast(host, primaryBook, scInitial, scNext, result);
    return result;
  } catch (applyErr) {
    // 明确拒写与 iframe 消失不同。拒写时补偿已完成的写入，双重故障仍留下 WAL。
    let rollbackClean = true;
    if (ledgerSaved) {
      try { await restoreLedger(); } catch { rollbackClean = false; }
    }
    if (rxWrote && rxInitial) {
      try {
        await host.saveCharRegexes(cloneJson(rxInitial));
      } catch {
        rollbackClean = false;
      }
    }
    if (wbWrote && primaryBook && wbInitial) {
      try {
        await undoBookWrite(host, primaryBook, cloneJson(wbInitial));
      } catch {
        rollbackClean = false;
      }
    }

    if (rollbackClean) {
      try {
        await host.saveWorldbook(BACKUP_BOOK_NAME, cloneJson(backupEntriesInitial));
      } catch {}
      applyRuntimeMediaHooks(host, initialLedger);
    } else if (backupFinalized) {
      // 若备份书已被标为 committed 但后续 saveLedger 失败且组件补偿也失败，尝试退回未提交 WAL 帧以便下次自动恢复
      try {
        await host.saveWorldbook(BACKUP_BOOK_NAME, composeBackupBookEntries(backupSideInitial, walFrames));
      } catch {}
    }

    throw applyErr;
  }
}

function applyBackupPayloadRollback(ledger, backupSideList, kind, backupKey, restoredPayload) {
  const entryName = backupEntryName(ledger.bookName, kind, backupKey, ledger);
  const idx = backupSideList.findIndex(e => e?.name === entryName);
  if (idx < 0) return false;
  const curNode = cloneJson(backupSideList[idx]);
  let curParsed = null;
  try {
    curParsed = JSON.parse(curNode.content);
  } catch {}
  const curPayload = curParsed?.payload ?? null;

  let nextPayload = cloneJson(restoredPayload);
  if (kind === 'entry' && isObj(nextPayload) && typeof curPayload?.enabled === 'boolean') {
    nextPayload.enabled = curPayload.enabled;
  }
  backupSideList[idx] = {
    ...curNode,
    content: JSON.stringify({ kind, backupKey, savedAt: Date.now(), payload: nextPayload }),
  };
  return true;
}

function restoreOrder(rows, order, field) {
  for (const [key, target] of Object.entries(order || {}).sort((a,b) => a[1]-b[1])) {
    const pos = rows.findIndex(row => row[field] === key);
    if (pos >= 0 && Number.isInteger(target) && target >= 0) rows.splice(target, 0, ...rows.splice(pos, 1));
  }
}

export async function rollbackOfficialOta(host, expectedBook) {
  if (isHostGenerating(host)) {
    throw new Error('当前酒馆正在生成 AI 回复，请等本轮回复完成后再执行回退');
  }
  const backupEntriesInitial = cloneJson(await host.ensureWorldbook(BACKUP_BOOK_NAME));
  const frames = readOtaSnapshotFrames(backupEntriesInitial);
  const primaryBook = (await host.getCharBookNames())?.primary;
  if (expectedBook && primaryBook !== expectedBook) throw new Error('主书已切换，请重新确认。');
  const index = bookFrameIndex(frames, primaryBook);
  if (index < 0) throw new Error('未找到当前主世界书可回退的热更快照');
  const snap = normalizeSnapshotFrame(frames[index]);
  const remainingFrames = frames.filter((_, i) => i !== index);
  const currentLedger = await loadCurrentLedger(host, primaryBook);
  const modded = collectModdedTargets(currentLedger, primaryBook);
  const pendingPostOtaModBackups = new Map();
  let wbInitial, wbNext, rxInitial, rxNext;

  // 1. 还原主世界书（保护全部 [本局] 槽、保留活跃第三方模组、保留游玩期开关、对热更后玩家手改条目幂等生成停用留档）
  const uninstalledEntryModBackups = (snap.modBackups || []).filter(
    m => m?.kind === 'entry' && m.prevPayload && !modded.getEntryBackupKey(m.targetKey) && !modded.addedEntries.has(m.targetKey),
  );
  if (primaryBook && (snap.entries.length || snap.positionEdits?.length || snap.relocations.length || snap.addedEntryNames.length || uninstalledEntryModBackups.length)) {
    wbInitial = cloneJson(await readPrimaryBook(host, primaryBook));
    const wbList = cloneJson(wbInitial);

    const originals = canonicalEntries(wbList);
    for (const addedName of snap.addedEntryNames) {
      if (isProtectedOpeningEntryName(addedName)) continue;
      if (modded.getEntryBackupKey(addedName) || modded.addedEntries.has(addedName)) continue;
      const idx = wbList.indexOf(originals.get(addedName));
      if (idx < 0) continue;
      const cur = wbList[idx];
      const postHash = snap.postEntryHashes?.[addedName];
      const curHash = sha256Hex(hashInput('entry', cur));
      if (postHash && curHash !== postHash) {
        wbList.splice(idx, 1);
        upsertRollbackArchiveEntry(wbList, cur);
      } else {
        wbList.splice(idx, 1);
      }
    }

    const restoreSingleEntry = (oldEntry, postHash) => {
      if (!oldEntry?.name || isProtectedOpeningEntryName(oldEntry.name)) return;
      if (modded.addedEntries.has(oldEntry.name)) return;
      const activeModBackupKey = modded.getEntryBackupKey(oldEntry.name);
      if (activeModBackupKey) {
        pendingPostOtaModBackups.set(`entry:${activeModBackupKey}`, {
          kind: 'entry',
          backupKey: activeModBackupKey,
          payload: cloneJson(oldEntry),
        });
        return;
      }
      // 已退役的原档可能另有停用副本。还原原档时不能覆盖那份副本。
      const idx = Object.hasOwn(snap.retiredOrder, oldEntry.name)
        ? wbList.findIndex(e => e.name === oldEntry.name && e.uid === oldEntry.uid)
        : wbList.indexOf(originals.get(oldEntry.name));
      if (idx >= 0) {
        const cur = wbList[idx];
        const preHash = sha256Hex(hashInput('entry', oldEntry));
        const curHash = sha256Hex(hashInput('entry', cur));
        if (postHash && curHash !== postHash && curHash !== preHash) {
          upsertRollbackArchiveEntry(wbList, cur);
        }
        const keepEnabled = typeof cur.enabled === 'boolean' ? cur.enabled : oldEntry.enabled;
        wbList[idx] = { ...cloneJson(oldEntry), enabled: keepEnabled };
        if (snap.positionEdits && oldEntry.position && cur.position) {
          for (const field of positionFields) if (Number.isFinite(cur.position[field])) wbList[idx].position[field] = cur.position[field];
        }
      } else {
        wbList.push(cloneJson(oldEntry));
      }
    };

    for (const oldEntry of snap.entries) {
      restoreSingleEntry(oldEntry, snap.postEntryHashes?.[oldEntry?.name]);
    }
    for (const mb of uninstalledEntryModBackups) {
      restoreSingleEntry(mb.prevPayload, mb.postHash);
    }

    if (snap.positionEdits?.length) {
      const restored = canonicalEntries(wbList);
      for (const {name, field, from, to} of [...snap.positionEdits].reverse()) {
        if (!positionFields.includes(field) || isProtectedOpeningEntryName(name) || modded.getEntryBackupKey(name) || modded.addedEntries.has(name)) continue;
        const row = restored.get(name);
        if (row?.position?.[field] === to) row.position[field] = from;
      }
    }
    for (const { name, from, to } of [...snap.relocations].reverse()) {
      const row = wbList.find(e => (e.name || e.comment) === name && e.uid === to);
      if (row && !wbList.some(e => e.uid === from)) row.uid = from;
    }
    restoreOrder(wbList, snap.retiredOrder, 'name');
    wbNext = wbList;
  }

  // 2. 还原角色局部正则
  const uninstalledRegexModBackups = (snap.modBackups || []).filter(
    m => m?.kind === 'regex' && m.prevPayload && !modded.getRegexBackupKey(m.targetKey) && !modded.isAddedRegex(m.targetKey),
  );
  if (snap.regexes.length || snap.addedRegexIds.length || uninstalledRegexModBackups.length) {
    rxInitial = cloneJson(await host.getCharRegexes());
    let rxList = cloneJson(rxInitial);
    const addedSet = new Set(
      snap.addedRegexIds.filter(id => !modded.getRegexBackupKey(id) && !modded.isAddedRegex(id)),
    );
    if (addedSet.size) rxList = rxList.filter(r => !addedSet.has(r?.id));

    const restoreSingleRegex = (oldRx, backup) => {
      if (!oldRx?.id) return;
      const installedId = backup?.postId || snap.postRegexIds?.[oldRx.id] || oldRx.id;
      if (modded.isAddedRegex(installedId, oldRx.script_name)) return;
      const activeModBackupKey = modded.getRegexBackupKey(installedId, oldRx.script_name);
      if (activeModBackupKey) {
        pendingPostOtaModBackups.set(`regex:${activeModBackupKey}`, {
          kind: 'regex',
          backupKey: activeModBackupKey,
          payload: cloneJson(oldRx),
        });
        return;
      }
      let idx = rxList.findIndex(r => r?.id === installedId);
      if (idx < 0) idx = rxList.findIndex(r => r?.id === oldRx.id);
      if (idx >= 0) rxList[idx] = cloneJson(oldRx);
      else rxList.push(cloneJson(oldRx));
    };

    for (const oldRx of snap.regexes) restoreSingleRegex(oldRx);
    for (const mb of uninstalledRegexModBackups) restoreSingleRegex(mb.prevPayload, mb);
    restoreOrder(rxList, snap.retiredRegexOrder, 'id');
    rxNext = rxList;
  }

  // 3. 只在内存规划脚本回退。最后才允许替换正在运行的入口。
  let scInitial, scNext;
  const uninstalledScriptModBackups = (snap.modBackups || []).filter(
    m => m?.kind === 'script' && m.prevPayload && !modded.getScriptBackupKey(m.targetKey) && !modded.isAddedScript(m.targetKey),
  );
  if (snap.scripts.length || snap.addedScriptIds.length || uninstalledScriptModBackups.length) {
    scInitial = await host.getCharScripts();
    let scList = cloneJson(scInitial);
    const addedSet = new Set(
      snap.addedScriptIds.filter(id => !modded.getScriptBackupKey(id) && !modded.isAddedScript(id)),
    );
    if (addedSet.size) scList = scList.filter(s => !addedSet.has(s?.id));

    const restoreSingleScript = (oldSc, backup) => {
      if (!oldSc?.id) return;
      const installedId = backup?.postId || snap.postScriptIds?.[oldSc.id] || oldSc.id;
      if (modded.isAddedScript(installedId, oldSc.name)) return;
      const activeModBackupKey = modded.getScriptBackupKey(installedId, oldSc.name);
      if (activeModBackupKey) {
        pendingPostOtaModBackups.set(`script:${activeModBackupKey}`, {
          kind: 'script',
          backupKey: activeModBackupKey,
          payload: cloneJson(oldSc),
        });
        return;
      }
      let idx = scList.findIndex(s => s?.id === installedId);
      if (idx < 0) idx = scList.findIndex(s => s?.id === oldSc.id);
      const restored = cloneJson(oldSc);
      if (idx >= 0) {
        const curSc = scList[idx];
        // Unchanged script controls were never part of the update. Keep later choices.
        if (curSc.id === oldSc.id && curSc.id === 'dal-mvu-loader-v1') {
          restored.enabled = curSc.enabled;
          restored.button = cloneJson(curSc.button);
        }
        const otaAddedKeys = new Set(snap.addedScriptDataKeys?.[oldSc.id] || []);
        if (isObj(curSc?.data)) {
          const hashes = backup?.postDataHashes || snap.scriptDataHashes?.[oldSc.id];
          const preferences = Object.entries(curSc.data).filter(([key, value]) => {
            if (hashes && Object.hasOwn(hashes, key)) return hashes[key] !== sha256Hex(stableStringify(value));
            return !otaAddedKeys.has(key);
          });
          if (preferences.length) restored.data = { ...restored.data, ...Object.fromEntries(preferences) };
        }
        scList[idx] = restored;
      } else {
        scList.push(restored);
      }
    };

    for (const oldSc of snap.scripts) restoreSingleScript(oldSc);
    for (const mb of uninstalledScriptModBackups) restoreSingleScript(mb.prevPayload, mb);
    if (scInitial.length !== scList.length || scList.some((s, i) => !sameScript(s, scInitial[i]))) scNext = scList;
  }

  // 4. 同步备份书中的模组原版基准与参考条目，并弹出栈顶快照帧
  const backupSideNext = backupEntriesInitial.filter(e => !String(e?.name || '').startsWith(OTA_BACKUP_PREFIX));
  for (const mb of snap.modBackups || []) {
    const stillInstalled =
      (mb.kind === 'entry' && modded.getEntryBackupKey(mb.targetKey)) ||
      (mb.kind === 'regex' && modded.getRegexBackupKey(mb.targetKey)) ||
      (mb.kind === 'script' && modded.getScriptBackupKey(mb.targetKey));
    if (!stillInstalled || !mb.prevEntry) continue;
    const idx = backupSideNext.findIndex(e => e?.name === mb.entryName);
    if (idx >= 0) backupSideNext[idx] = cloneJson(mb.prevEntry);
    else backupSideNext.push(cloneJson(mb.prevEntry));
  }
  for (const upd of pendingPostOtaModBackups.values()) {
    applyBackupPayloadRollback(currentLedger, backupSideNext, upd.kind, upd.backupKey, upd.payload);
  }
  for (const ref of snap.officialRefs || []) {
    const idx = backupSideNext.findIndex(e => e?.name === ref.entryName);
    if (ref.prevEntry) {
      if (idx >= 0) backupSideNext[idx] = cloneJson(ref.prevEntry);
      else backupSideNext.push(cloneJson(ref.prevEntry));
    } else if (idx >= 0) {
      backupSideNext.splice(idx, 1);
    }
  }

  const restoreLedger = captureLedger(host);

  const nextLedger = cloneJson(currentLedger);
  const canRollback = bookFrameIndex(remainingFrames, primaryBook) >= 0;
  if (snap.prevLedgerOta) nextLedger.ota = { ...snap.prevLedgerOta, canRollback };
  else delete nextLedger.ota;

  const restoredVersion = snap.prevLedgerOta?.appliedVersion || snap.prevVersion || host.currentCardVersion();
  const result = { ok: true, restoredVersion, canRollback };
  let wbWrote = false, rxWrote = false, backupSaved = false, ledgerSaved = false;
  try {
    if (wbNext) {
      wbWrote = true;
      await host.saveWorldbook(primaryBook, wbNext);
    }
    if (rxNext) {
      await host.saveCharRegexes(rxNext);
      rxWrote = true;
    }
    backupSaved = true;
    await host.saveWorldbook(BACKUP_BOOK_NAME, composeBackupBookEntries(backupSideNext, remainingFrames));
    await saveLedger(host, nextLedger);
    ledgerSaved = true;
    applyRuntimeMediaHooks(host, nextLedger);
    host.notifyCardChanged({ scope: 'ota-rollback', version: restoredVersion });
    if (scNext) await writeScriptsLast(host, primaryBook, scInitial, scNext, result);
    return result;
  } catch (err) {
    // 入口明确拒写时，恢复回退前的主书、正则和台账。若补偿也失败，标记未完成，供离线重试。
    let clean = true;
    if (rxWrote) {
      try { await host.saveCharRegexes(rxInitial); } catch { clean = false; }
    }
    if (wbWrote) {
      try { await undoBookWrite(host, primaryBook, wbInitial); } catch { clean = false; }
    }
    if (ledgerSaved) {
      try { await restoreLedger(); } catch { clean = false; }
      applyRuntimeMediaHooks(host, currentLedger);
    }
    if (backupSaved || !clean) {
      if (clean) {
        try { await host.saveWorldbook(BACKUP_BOOK_NAME, backupEntriesInitial); } catch { clean = false; }
      }
      if (!clean) {
        frames[index] = { ...snap, committed: false, updaterOnly: false };
        await host.saveWorldbook(BACKUP_BOOK_NAME, composeBackupBookEntries(backupEntriesInitial, frames));
      }
    }
    throw err;
  }
}
