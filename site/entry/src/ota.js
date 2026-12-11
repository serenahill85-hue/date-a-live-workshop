// 官方主卡「方案 A · 一键落盘热更（OTA）」引擎：
// 1) 纯本地计算当前主世界书、角色正则与 4 条内置脚本的 SHA-256 指纹（内置纯 JS SHA-256，兼容局域网 HTTP 与移动端 WebView）
// 2) 向云端拉取增量差分包，严格保护 [本局] 5 槽（UID 265~269）、保留玩家当前章节开关与已装工坊模组
// 3) 写入前自动把旧版被改部件快照存入备份世界书，支持断网一键回退至热更前状态
// 4) 检测酒馆流式生成状态，生成回复途中禁止改写角色脚本防截断
import { PROTECTED_OPENING_ENTRY_NAMES } from '../../shared/card-catalog.js';
import { hashInput } from '../../shared/parts.js';
import { applyRuntimeMediaHooks } from './media.js';
import { BACKUP_BOOK_NAME, loadLedger, saveLedger } from './store.js';

const OTA_BACKUP_PREFIX = '[ota-backup] ';
const R2_ENDPOINT_POINTER = 'https://birdimage.kdns.fr/PicGo/DateaLive/workshop-endpoint.json';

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
    if (ctx?.streamingProcessor) return true;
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

export async function collectLocalCardHashes(host) {
  const entries = {};
  const regexes = {};
  const scripts = {};

  try {
    const books = await host.getCharBookNames();
    if (books?.primary) {
      const wbList = await host.ensureWorldbook(books.primary);
      for (const e of wbList || []) {
        if (!e?.name || PROTECTED_OPENING_ENTRY_NAMES.has(e.name)) continue;
        entries[e.name] = sha256Hex(hashInput('entry', e));
      }
    }
  } catch {}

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

  return { entries, regexes, scripts };
}

export async function checkOfficialOta(host, siteOrigin) {
  const ledger = loadLedger(host);
  const effectiveVer = resolveEffectiveCardVersion(host, ledger);
  const data = await fetchWithEndpointFallback(
    host,
    siteOrigin,
    `/api/originals/ota-check?cardVer=${encodeURIComponent(effectiveVer)}`,
  );
  return {
    ...data,
    effectiveVer,
    baseCardVer: normalizeVerString(host.currentCardVersion()),
    ota: ledger?.ota
      ? {
          appliedVersion: ledger.ota.appliedVersion,
          appliedLabel: ledger.ota.appliedLabel,
          prevVersion: ledger.ota.prevVersion,
          appliedAt: ledger.ota.appliedAt,
          canRollback: Boolean(ledger.ota.canRollback),
        }
      : null,
  };
}

export async function fetchOfficialOtaDelta(host, siteOrigin) {
  const hashes = await collectLocalCardHashes(host);
  const delta = await fetchWithEndpointFallback(host, siteOrigin, '/api/originals/ota-bundle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hashes }),
  });
  return { delta, hashes };
}

function collectModdedTargets(ledger) {
  const entries = new Set();
  const regexes = new Set();
  const scripts = new Set();
  for (const inst of Object.values(ledger?.installed || {})) {
    for (const rec of inst?.records || []) {
      if (rec.op === 'add') continue;
      if (rec.kind === 'entry' && rec.targetKey) entries.add(rec.targetKey);
      if (rec.kind === 'regex' && rec.targetKey) regexes.add(rec.targetKey);
      if (rec.kind === 'script' && rec.targetKey) scripts.add(rec.targetKey);
    }
  }
  return { entries, regexes, scripts };
}

async function writeOtaRollbackSnapshot(host, snapshot) {
  const backupEntries = await host.ensureWorldbook(BACKUP_BOOK_NAME);
  const kept = backupEntries.filter(e => !String(e?.name || '').startsWith(OTA_BACKUP_PREFIX));
  kept.push({
    name: `${OTA_BACKUP_PREFIX}snapshot`,
    enabled: false,
    strategy: { type: 'selective', keys: [] },
    position: { type: 'before_character_definition', order: 998 },
    content: JSON.stringify(snapshot),
  });
  await host.saveWorldbook(BACKUP_BOOK_NAME, kept);
}

async function updateStashedModBackupIfPresent(host, kind, targetKey, newPayload) {
  const backupEntries = await host.ensureWorldbook(BACKUP_BOOK_NAME);
  const entryName = `[backup] ${kind}:${targetKey}`;
  const idx = backupEntries.findIndex(e => e.name === entryName);
  if (idx < 0) return false;
  backupEntries[idx] = {
    ...backupEntries[idx],
    content: JSON.stringify({ kind, backupKey: targetKey, savedAt: Date.now(), payload: newPayload }),
  };
  await host.saveWorldbook(BACKUP_BOOK_NAME, backupEntries);
  return true;
}

export async function applyOfficialOta(host, delta) {
  if (!delta?.original?.cardVersion) {
    throw new Error('云端热更包缺少版本信息');
  }
  const changedEntries = Array.isArray(delta.entries) ? delta.entries : [];
  const changedRegexes = Array.isArray(delta.regexes) ? delta.regexes : [];
  const changedScripts = Array.isArray(delta.scripts) ? delta.scripts : [];

  if (changedScripts.length > 0 && isHostGenerating(host)) {
    throw new Error('当前酒馆正在生成 AI 回复，请等本轮回复完成后再执行脚本热更');
  }

  const ledger = loadLedger(host);
  const prevVer = resolveEffectiveCardVersion(host, ledger);
  const modded = collectModdedTargets(ledger);
  const books = await host.getCharBookNames();
  const primaryBook = books?.primary || null;

  const rollback = {
    savedAt: Date.now(),
    prevVersion: prevVer,
    targetVersion: delta.original.cardVersion,
    primaryBook,
    entries: [],
    addedEntryNames: [],
    regexes: [],
    addedRegexIds: [],
    scripts: [],
    addedScriptIds: [],
  };

  // 1. 增量更新主世界书（死锁保护 [本局] 5 槽，保留玩家当前章节开关与已装工坊模组）
  let updatedEntriesCount = 0;
  if (changedEntries.length > 0 && primaryBook) {
    const wbList = await host.ensureWorldbook(primaryBook);
    let wbDirty = false;
    for (const item of changedEntries) {
      const name = item?.data?.name || item?.name;
      if (!name || PROTECTED_OPENING_ENTRY_NAMES.has(name)) continue;
      if (modded.entries.has(name)) {
        await updateStashedModBackupIfPresent(host, 'entry', name, item.data);
        continue;
      }
      const idx = wbList.findIndex(e => e.name === name);
      if (idx >= 0) {
        const cur = wbList[idx];
        rollback.entries.push(cur);
        const keepEnabled = typeof cur.enabled === 'boolean' ? cur.enabled : item.data.enabled;
        wbList[idx] = { ...cur, ...item.data, enabled: keepEnabled };
      } else {
        rollback.addedEntryNames.push(name);
        wbList.push({ ...item.data });
      }
      wbDirty = true;
      updatedEntriesCount++;
    }
    if (wbDirty) await host.saveWorldbook(primaryBook, wbList);
  }

  // 2. 增量更新角色局部正则（含 #14 0 楼开场建档页）
  let updatedRegexesCount = 0;
  if (changedRegexes.length > 0) {
    const rxList = await host.getCharRegexes();
    let rxDirty = false;
    for (const item of changedRegexes) {
      const id = item?.data?.id || item?.id;
      if (!id) continue;
      if (modded.regexes.has(id)) {
        await updateStashedModBackupIfPresent(host, 'regex', id, item.data);
        continue;
      }
      const idx = rxList.findIndex(r => r.id === id || r.script_name === item.name);
      if (idx >= 0) {
        rollback.regexes.push(rxList[idx]);
        rxList[idx] = { ...rxList[idx], ...item.data };
      } else {
        rollback.addedRegexIds.push(id);
        rxList.push({ ...item.data });
      }
      rxDirty = true;
      updatedRegexesCount++;
    }
    if (rxDirty) await host.saveCharRegexes(rxList);
  }

  // 3. 准备角色酒馆助手脚本更新列表（含面板、MVU 守卫、加载器与工坊自身）
  let updatedScriptsCount = 0;
  let nextScriptList = null;
  if (changedScripts.length > 0) {
    const scList = await host.getCharScripts();
    let scDirty = false;
    for (const item of changedScripts) {
      const id = item?.data?.id || item?.id;
      if (!id) continue;
      if (modded.scripts.has(id)) {
        await updateStashedModBackupIfPresent(host, 'script', id, item.data);
        continue;
      }
      const node = { type: 'script', ...item.data };
      const idx = scList.findIndex(s => s.id === id || s.name === item.name);
      if (idx >= 0) {
        rollback.scripts.push(scList[idx]);
        scList[idx] = {
          ...scList[idx],
          ...node,
          data: scList[idx].data || node.data || {},
          export_with: scList[idx].export_with || { data: true, button: true },
        };
      } else {
        rollback.addedScriptIds.push(id);
        scList.push({ ...node, export_with: { data: true, button: true } });
      }
      scDirty = true;
      updatedScriptsCount++;
    }
    if (scDirty) nextScriptList = scList;
  }

  // 4. 先持久化回滚快照、台账与云端插画热注入钩子，最后再写入脚本树触发热重载
  await writeOtaRollbackSnapshot(host, rollback);

  const freshLedger = loadLedger(host);
  freshLedger.ota = {
    appliedId: delta.original.id,
    appliedVersion: delta.original.cardVersion,
    appliedLabel: delta.original.label,
    prevVersion: prevVer,
    note: delta.original.note || '',
    appliedAt: Date.now(),
    canRollback: true,
    counts: {
      entries: updatedEntriesCount,
      regexes: updatedRegexesCount,
      scripts: updatedScriptsCount,
      cgs: Array.isArray(delta.cgs) ? delta.cgs.length : 0,
    },
    cgs: Array.isArray(delta.cgs) ? delta.cgs : [],
  };
  await saveLedger(host, freshLedger);
  applyRuntimeMediaHooks(host, freshLedger);

  if (nextScriptList) {
    await host.saveCharScripts(nextScriptList);
  }

  host.notifyCardChanged({ scope: 'ota', version: delta.original.cardVersion });
  return {
    ok: true,
    appliedVersion: delta.original.cardVersion,
    appliedLabel: delta.original.label,
    reloadedScripts: Boolean(nextScriptList),
    updated: {
      entries: updatedEntriesCount,
      regexes: updatedRegexesCount,
      scripts: updatedScriptsCount,
      cgs: Array.isArray(delta.cgs) ? delta.cgs.length : 0,
    },
  };
}

export async function rollbackOfficialOta(host) {
  if (isHostGenerating(host)) {
    throw new Error('当前酒馆正在生成 AI 回复，请等本轮回复完成后再执行回退');
  }
  const backupEntries = await host.ensureWorldbook(BACKUP_BOOK_NAME);
  const snapIdx = backupEntries.findIndex(e => e?.name === `${OTA_BACKUP_PREFIX}snapshot`);
  if (snapIdx < 0) {
    throw new Error('未找到可回退的热更快照');
  }
  let snap;
  try {
    snap = JSON.parse(backupEntries[snapIdx].content);
  } catch {
    throw new Error('热更快照数据损坏，无法回退');
  }

  const books = await host.getCharBookNames();
  const primaryBook = snap.primaryBook || books?.primary || null;
  if (primaryBook && (snap.entries?.length || snap.addedEntryNames?.length)) {
    let wbList = await host.ensureWorldbook(primaryBook);
    const addedSet = new Set(snap.addedEntryNames || []);
    if (addedSet.size) wbList = wbList.filter(e => !addedSet.has(e.name));
    for (const oldEntry of snap.entries || []) {
      const idx = wbList.findIndex(e => e.name === oldEntry.name);
      if (idx >= 0) wbList[idx] = oldEntry;
      else wbList.push(oldEntry);
    }
    await host.saveWorldbook(primaryBook, wbList);
  }

  if (snap.regexes?.length || snap.addedRegexIds?.length) {
    let rxList = await host.getCharRegexes();
    const addedSet = new Set(snap.addedRegexIds || []);
    if (addedSet.size) rxList = rxList.filter(r => !addedSet.has(r.id));
    for (const oldRx of snap.regexes || []) {
      const idx = rxList.findIndex(r => r.id === oldRx.id);
      if (idx >= 0) rxList[idx] = oldRx;
      else rxList.push(oldRx);
    }
    await host.saveCharRegexes(rxList);
  }

  backupEntries.splice(snapIdx, 1);
  await host.saveWorldbook(BACKUP_BOOK_NAME, backupEntries);

  const ledger = loadLedger(host);
  delete ledger.ota;
  await saveLedger(host, ledger);
  applyRuntimeMediaHooks(host, ledger);

  if (snap.scripts?.length || snap.addedScriptIds?.length) {
    let scList = await host.getCharScripts();
    const addedSet = new Set(snap.addedScriptIds || []);
    if (addedSet.size) scList = scList.filter(s => !addedSet.has(s.id));
    for (const oldSc of snap.scripts || []) {
      const idx = scList.findIndex(s => s.id === oldSc.id);
      if (idx >= 0) scList[idx] = oldSc;
      else scList.push(oldSc);
    }
    await host.saveCharScripts(scList);
  }

  host.notifyCardChanged({ scope: 'ota-rollback', version: snap.prevVersion || host.currentCardVersion() });
  return { ok: true, restoredVersion: snap.prevVersion || host.currentCardVersion() };
}
