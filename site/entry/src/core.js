// 所有作品共用同一套导入、冲突、暂停和还原路径，媒体不进全局变量。
import { normalizePart, stableStringify, avatarKey, checkSpiritName, checkTargetGuard, workHashInput, isCoreTarget, KIND_OPS, compileStoryEntry } from '../../shared/parts.js';
import { withCardWriteLock } from '../../shared/card-write-lock.js';
import { sha256Hex } from '../../shared/digest.js';
import { analyzeCode } from '../../shared/codeflags.js';
import { checkWorkId, incomingPart, protectTarget, storeParts, installedParts, forgetParts, bundleIdentity } from './bundle.js';
import { applyRuntimeMediaHooks, collectMedia, persistImages } from './media.js';
import { checkSaveCapacity, loadSavesStore, removeSavesByWork, upsertSaveSlot } from './saves.js';
import { loadSpiritLibrary, removeLibrarySpiritsByWork, upsertLibrarySpirit } from './spirits.js';
import { captureLedger, loadCurrentLedger, loadLedger, modBackups, otherBookHasWork, otherBookUsesExtension, saveLedger } from './store.js';

function fnvHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

const settingsSig = node => fnvHash(stableStringify(node?.data || {}));
const localPartSig = (kind, data) => fnvHash(workHashInput(kind, data));

const partName = (kind, node) => kind === 'regex' ? node.script_name : node.name;
const partKey = rec => rec.targetKey || rec.id || rec.name;

// 只在多个作品覆盖同一目标时保存层。单个作品仍只备份一份原版，不把脚本正文塞进台账。
function ownersOf(ledger, rec) {
  const owners = [];
  for (const [workId, item] of Object.entries(ledger.installed)) {
    if (item.paused) continue;
    for (const other of item.records || []) {
      if (other.kind !== rec.kind || other.book !== rec.book) continue;
      if (partKey(other) === partKey(rec) || (other.id && other.id === rec.id) || (rec.kind !== 'avatar' && !(rec.id && other.id) && other.name && other.name === rec.name)) {
        owners.push({ workId, rec: other, legacy: !item.scoped || other.legacyBackup });
      }
    }
  }
  return owners.sort((a, b) => ledger.installed[a.workId].installedAt - ledger.installed[b.workId].installedAt);
}

function applyLayer(kind, current, { op, data, personal }) {
  if (op === 'disable') return current && { ...current, enabled: false };
  const next = { ...current, ...data };
  if (kind === 'entry' && op !== 'add' && typeof current?.enabled === 'boolean') next.enabled = current.enabled;
  if (kind === 'script') {
    next.type = 'script';
    // 保留玩家保存的配置，各模组可补充自己的字段。
    if (data.data || current?.data) next.data = { ...data.data, ...current?.data };
  }
  if (personal?.row) Object.assign(next, personal.row);
  if (personal?.settings) next.data = {...next.data, ...personal.settings};
  return next;
}

// 同一作品只占目标的一层。重复投稿的同名奇遇保留两条，显式覆盖同一目标取最后一项。
function installSteps(parts) {
  const seen = new Set(), steps = new Map();
  for (let p of parts) {
    if (p.kind === 'story_pack') {
      const data = compileStoryEntry(p.data), title = data.name;
      for (let n=2; seen.has(data.name); n++) data.name = title + '（' + n + '）';
      p = {kind:'entry', op:'add', data};
    }
    if (p.kind === 'entry') seen.add(p.data?.name || p.targetKey);
    const key = p.op === 'add' ? p.data?.id || partName(p.kind, p.data) : p.targetKey;
    const oneLayer = ['entry','regex','script'].includes(p.kind) || p.kind === 'avatar' && p.op === 'replace';
    steps.set(oneLayer ? p.kind + ':' + key : steps.size, p);
  }
  return steps.values();
}

// 迁移只能在当前空位新增，或替换能由旧备份、本卡原件表确认为原件的目标。
function matchesOriginal(kind, key, current, original) {
  const actual = workHashInput(kind, current);
  if (original && actual === workHashInput(kind, original)) return true;
  const base = typeof __DAL_WORKSHOP_BASE__ === 'undefined' ? null : __DAL_WORKSHOP_BASE__;
  return base?.[kind]?.[key] === sha256Hex(actual);
}

async function installPart(ledger, backups, workId, p, list, book, installedAt, migration) {
  const { kind, op, data } = p;
  const key = op === 'add' ? (data.id || partName(kind, data)) : p.targetKey;
  const name = op === 'add' ? partName(kind, data) : p.targetAlt || p.targetName || key;
  const owners = ownersOf(ledger, { kind, book, targetKey: key, name, id: data?.id });
  const active = owners.at(-1)?.rec;
  if (migration && kind === 'script') {
    const matches = row => row.type === 'folder' ? row.scripts?.some(matches) : row.id === key || (!data?.id && row.name === name);
    if (list.some(row => row.type === 'folder' && matches(row))) {
      throw new Error('脚本文件夹里已有「' + name + '」，已保留当前内容。');
    }
  }
  let idx = list.findIndex(e => e.id && (e.id === key || e.id === active?.id));
  if (idx < 0 && !(op === 'add' && data.id)) {
    idx = list.findIndex(e => partName(kind, e) === key || partName(kind, e) === name ||
      (active && partName(kind, e) === active.name));
  }
  if (idx < 0 && op !== 'add') throw new Error('未找到要修改的部件「' + name + '」，请核对当前卡，或取消勾选这一项。');
  const current = list[idx];
  protectTarget(kind, op, current);
  if (migration && (owners.length || current)) {
    if (op === 'add' || owners.length) throw new Error('「' + name + '」在当前卡已有内容。');
    const old = await migration.backups.open({kind,targetKey:key,book:book && migration.source});
    if (!matchesOriginal(kind, key, current, old.original)) {
      throw new Error('「' + name + '」与原件不一致，已保留当前内容。');
    }
  }
  let next = applyLayer(kind, current, p);
  const rec = {
    kind, book, targetKey: key, id: next.id, name: partName(kind, next),
    op: current && op === 'add' ? 'replace' : op,
    installedSig: p.personal?.installedSig || localPartSig(kind, next),
    ...(kind === 'script' ? { settingsSig:p.personal?.settingsSig || settingsSig(next) } : {}),
  };
  if (current) {
    if (owners.length) {
      const first = owners[0].rec;
      rec.targetKey = partKey(first);
      if (owners[0].legacy) rec.legacyBackup = true;
      if (first.op === 'add') rec.op = 'add';
    }
    const backup = await backups.open(rec);
    if (owners.length) {
      const top = owners.at(-1);
      const layers = backup.layers || [{ workId: top.workId, op: top.rec.op, data: current }];
      const above = layers.findIndex(layer => ledger.installed[layer.workId]?.installedAt > installedAt);
      const layer = {workId, op, data, ...(p.personal && {personal:p.personal})};
      if (above < 0) layers.push(layer);
      else {
        layers.splice(above, 0, layer);
        if (top.rec.installedSig && localPartSig(kind, current) !== top.rec.installedSig) next = current;
        else {
          next = layers.reduce((row, level) => applyLayer(kind, row, level), backup.original);
          top.rec.installedSig = localPartSig(kind, next);
          if (kind === 'script' && top.rec.settingsSig === settingsSig(current)) top.rec.settingsSig = settingsSig(next);
        }
      }
      backup.saveLayers(layers);
    } else if (!backup.original) backup.stash(current);
    list[idx] = next;
  } else list.push(next);
  return rec;
}

async function uninstallPart(ledger, backups, workId, rec, list, edits) {
  const { kind } = rec;
  const owners = ownersOf(ledger, rec);
  const backup = await backups.open({ ...rec, targetKey: partKey(rec) });
  const layers = backup.layers || [];
  const topId = layers.at(-1)?.workId ?? owners.at(-1)?.workId;
  const top = owners.find(o => o.workId === topId)?.rec || rec;
  // 有 ID 时，找不到表示目标已不在了，不能转而删除另一条同名原件。
  const idx = top.id ? list.findIndex(e => e.id === top.id)
    : list.findIndex(e => partName(kind, e) === top.name || partName(kind, e) === partKey(top));
  protectTarget(kind, rec.op, list[idx]);
  const remaining = layers.filter(layer => layer.workId !== workId);
  const nextOwner = owners.find(o => o.workId === remaining.at(-1)?.workId);
  if (owners.length > 1 && !nextOwner) return false; // 老版没有覆盖层，不动其他作品仍占用的部件。
  if (rec.op !== 'add' && !backup.original) throw new Error('缺少「' + rec.name + '」的原件备份，已保留安装记录。');
  let restored = backup.original;
  for (const layer of remaining) restored = applyLayer(kind, restored, layer);
  const installed = top.installedSig || (top.op === 'disable' && backup.original && localPartSig(kind, backup.original));
  const live = list[idx];
  // 停用只占开关。移除顶层停用时，不回填旧正文、旧脚本配置或已被玩家删除的整行。
  const switchOnly = topId === workId && (layers.at(-1)?.op || rec.op) === 'disable';
  if (switchOnly && restored) restored = live && {...live, enabled:restored.enabled !== false};
  const changed = !switchOnly && live && installed && localPartSig(kind, live) !== installed;
  if (changed && topId !== workId) {
    // 撤的是下层，玩家后来改过的上层仍应原位生效。
    backup.saveLayers(remaining);
    return false;
  }
  if (edits && live && topId === workId && rec.op !== 'disable') {
    const personal = {installedSig:installed};
    if (changed) {
      personal.row = normalizePart(kind, live);
      if (kind === 'script') delete personal.row.data;
    }
    if (kind === 'script' && live.data && settingsSig(live) !== rec.settingsSig) {
      personal.settingsSig = rec.settingsSig;
      // 不把来自下层的默认设置带到下一次启用，更不把本机设置送入作品导出清单。
      personal.settings = Object.fromEntries(Object.entries(live.data).filter(([k,v]) =>
        JSON.stringify(v) !== JSON.stringify(restored?.data?.[k])));
    }
    if (personal.row || Object.keys(personal.settings || {}).length) edits.set(rec,personal);
  }
  if (changed && kind === 'entry' && !edits) {
    const archive = { ...list[idx], enabled: false, name: '【卸载留档】' + list[idx].name };
    if (restored) delete archive.uid;
    list.push(archive);
  }
  if (restored && idx >= 0) list[idx] = restored;
  else if (restored) list.push(restored);
  else if (idx >= 0) list.splice(idx, 1);
  if (nextOwner && restored) {
    nextOwner.rec.name = partName(kind, restored);
    nextOwner.rec.installedSig = localPartSig(kind, restored);
    if (kind === 'script' && nextOwner.rec.settingsSig === settingsSig(live)) nextOwner.rec.settingsSig = settingsSig(restored);
  } else backup.remove();
  backup.saveLayers(remaining);
  return true;
}

const mediaTypes = new Set(['standee','scene','audio','phone_preset','sticker','theme']);

function mediaTarget(kind, d) {
  if (kind === 'standee') return JSON.stringify([d.character, d.mode, d.outfit, ...(d.mode === 'cutin' ? d.triggers : [])]);
  if (kind === 'scene') return d.locationId || d.name;
  if (kind === 'audio') return d.kind + ':' + d.id;
  return d.id || d.name;
}

// 原网页、离线文件和本地试装都从这里进入，按勾选范围提取依赖。
export async function planForBundle(host, bundle, selectedOrds, trial = false) {
  if (!Array.isArray(bundle?.parts)) throw new Error('请选用带部件清单的工坊作品包。');
  const work = bundleIdentity(bundle.work || {title:bundle.title}, trial);
  const chosen = Array.isArray(selectedOrds) ? new Set(selectedOrds.map(Number)) : null;
  const parts = bundle.parts.flatMap((part, i) => {
    const ord = Number.isSafeInteger(part?.ord) ? part.ord : i;
    return chosen && !chosen.has(ord) ? [] : [incomingPart(part, i)];
  });
  const plan = buildImportPlan(host, {work, parts});
  Object.assign(plan, await collectMedia(host, plan.parts, bundle), { local:trial || work.id.startsWith('local:') });
  return plan;
}

/** 预检导入包：检查保护槽位、统计变更、识别可执行脚本或核心规则触碰，决定是否需要高优确认框 */
export function buildImportPlan(host, bundle, selectedOrds = null) {
  if (!bundle?.work?.id || !Array.isArray(bundle.parts)) {
    throw new Error('作品数据包格式不完整');
  }
  checkWorkId(bundle.work.id);
  const chosenSet = Array.isArray(selectedOrds) ? new Set(selectedOrds.map(Number)) : null;
  const parts = bundle.parts.filter((p,i) => !chosenSet || chosenSet.has(Number(p.ord ?? i))).map((p, i) => {
    if (!Object.hasOwn(KIND_OPS, p.kind) || !KIND_OPS[p.kind].includes(p.op || 'add')) throw new Error('未知部件或操作。');
    if (mediaTypes.has(p.kind) || p.kind === 'story_pack') return incomingPart(p, i);
    return {ord:i, op:'add', ...p};
  });
  if (!parts.length) {
    throw new Error('未选择任何可导入部件');
  }

  let hasCode = false;
  let hasRemote = false;
  let touchesCore = false;
  const remoteUrls = new Set();

  for (const p of parts) {
    if (p.kind === 'spirit') checkSpiritName(p.data?.name);
    protectTarget(p.kind, p.op, p.data);
    for (const key of [p.targetKey, p.targetName, p.targetAlt]) {
      if (key) checkTargetGuard(p.kind, p.op, key, p.data?.name);
    }
    const checkKey = p.targetKey || (p.kind === 'entry' ? p.data?.name : p.kind === 'script' ? p.data?.id : p.data?.script_name);
    checkTargetGuard(p.kind, p.op, checkKey, p.data?.name);
    const scan = p.kind === 'story_pack' ? analyzeCode('entry', compileStoryEntry(p.data)) : analyzeCode(p.kind, p.data);
    if (scan.flag === 'code' || p.kind === 'script' || p.codeFlag === 'code') hasCode = true;
    if (scan.flag === 'remote' || p.codeFlag === 'remote') hasRemote = true;
    for (const u of scan.urls || []) {
      try { remoteUrls.add(new URL(u).hostname); } catch {}
    }
    if (p.core || isCoreTarget(p.kind, 'replace', checkKey, p.targetName || p.data?.name || p.data?.script_name)) {
      touchesCore = true;
    }
  }

  const ledger = loadLedger(host);
  const conflicts = [];
  for (const [otherId, inst] of Object.entries(ledger.installed || {})) {
    if (otherId === bundle.work.id || inst.paused) continue;
    for (const rec of inst.records || []) {
      if (parts.some(p => {
        if (p.kind === 'story_pack') return rec.kind === 'entry' && rec.name === '[奇遇] ' + p.data.title;
        if (p.kind !== rec.kind) return false;
        if (mediaTypes.has(p.kind)) return rec.targetKey === mediaTarget(p.kind, p.data);
        const key = p.targetKey || p.data?.id || p.data?.script_name || p.data?.name;
        return key && (rec.targetKey === key || rec.id === key || rec.name === key);
      })) {
        conflicts.push(`与已装作品「${inst.title}」共同修改了「${rec.name}」`);
      }
    }
  }

  const needsArmConfirm = hasCode || hasRemote || touchesCore || conflicts.length > 0;
  return {
    work: bundle.work,
    parts,
    images: bundle.images || {},
    audio: bundle.audio || {},
    hasCode,
    hasRemote,
    touchesCore,
    remoteUrls: [...remoteUrls],
    conflicts,
    needsArmConfirm,
  };
}

// 部件顺序在新版本中可能改变。按原勾选的类型、操作和目标匹配，不把同序号新脚本当成旧条目。
function selectionKey(p) {
  const d = p.data || {};
  const key = mediaTypes.has(p.kind) ? mediaTarget(p.kind, d) : p.kind === 'story_pack' ? d.title :
    p.targetKey || (p.kind === 'avatar' ? avatarKey(d.roleName, d.variant)
    : d.id || d.script_name || d.name || p.name);
  return JSON.stringify([p.kind, p.op, key]);
}

export function buildSyncPlan(host, bundle, installed) {
  const selected = installed.selectedParts || installed.records || [];
  const parts = [];
  for (const rec of selected) {
    const matches = bundle.parts.filter(p => {
      if (typeof rec === 'string') return selectionKey(p) === rec;
      // 旧台账没有选项快照，只认原安装记录里可唯一对应的部件。
      if (p.kind !== rec.kind || p.op !== rec.op) return false;
      if (p.op !== 'add') return rec.targetKey && rec.targetKey === p.targetKey;
      return rec.id ? rec.id === p.data?.id : rec.name && rec.name === p.name;
    });
    if (matches.length !== 1 || parts.includes(matches[0])) {
      throw new Error('「' + installed.title + '」的部件已变动，请单独打开作品重新选择。');
    }
    parts.push(matches[0]);
  }
  return buildImportPlan(host, { ...bundle, parts });
}

// A work upgrade first removes its old layers. Keep one undo record per
// affected resource across both operations, including the shared backup book.
// Image cache entries are content-addressed and may already serve other works.
export async function changeWork(host, action, bookName) {
  const expected = bookName ?? (await host.getCharBookNames()).primary ?? '';
  return withCardWriteLock(host.win, async () => {
    const names = await host.getCharBookNames();
    host.writableContext?.();
    if ((names.primary || '') !== expected) throw new Error('主书已切换，请重新确认。');
    return changeWorkLocked(host, action, names);
  });
}

async function changeWorkLocked(host, action, names) {
  const ledger = await loadCurrentLedger(host, names.primary);
  const undo = new Map(), books = new Map();
  const working = {
    ...host,
    beforeStoreWrite(key, local) {
      if (!undo.has(key)) undo.set(key, captureLedger(host, key, local));
    },
    async ensureWorldbook(name, options) {
      const rows = await host.ensureWorldbook(name, options);
      if (!books.has(name)) books.set(name, rows);
      return rows;
    },
    async saveWorldbook(name, rows) {
      const key = 'book:' + name;
      if (!undo.has(key)) {
        const before = JSON.stringify(books.get(name) || await host.ensureWorldbook(name));
        undo.set(key, () => host.saveWorldbook(name, JSON.parse(before)));
      }
      await host.saveWorldbook(name, rows);
    },
  };
  for (const [getter, setter] of [['getCharRegexes','saveCharRegexes'],['getCharScripts','saveCharScripts']]) {
    working[setter] = async value => {
      if (!undo.has(setter)) {
        const original = JSON.stringify(await host[getter]());
        undo.set(setter, async () => {
          if (JSON.stringify(await host[getter]()) !== original) await host[setter](JSON.parse(original));
        });
      }
      return host[setter](value);
    };
  }
  for (const setter of ['bindAdditionalBook','unbindAdditionalBook']) {
    working[setter] = async name => {
      undo.set('binding:' + name, () => names.additional?.includes(name)
        ? host.bindAdditionalBook(name) : host.unbindAdditionalBook(name));
      return host[setter](name);
    };
  }
  try {
    return await action(working);
  } catch (error) {
    let incomplete = false;
    for (const restore of Array.from(undo.values()).reverse()) {
      try { await restore(); } catch { incomplete = true; }
    }
    if (undo.size) {
      applyRuntimeMediaHooks(host, ledger);
      host.notifyCardChanged({scope:'restore'});
    }
    if (incomplete) throw new Error(error.message + ' 部分还原写入也失败了，请保留备份书，检查连接后核对已导入列表。');
    throw error;
  }
}

export async function executeImportPlan(host, plan) {
  return changeWork(host, working => installWork(working, plan), plan.migration?.target);
}
async function installWork(host, plan, resume) {
  const { work, parts, images, migration } = plan;
  checkSaveCapacity(host, work.id, parts.filter(p => p.kind === 'save').map(p => p.data?.name || work.title));
  const books = await host.getCharBookNames();
  if (!books.primary && work.wbMode !== 'separate' && parts.some(p => p.kind === 'entry' || p.kind === 'story_pack')) {
    throw new Error('当前角色没有绑定主世界书，请先绑定后再导入合并型作品。');
  }
  const ledger = await loadCurrentLedger(host, books.primary);
  if (migration) {
    if (Object.hasOwn(ledger.installed, work.id)) throw new Error('本书已安装，保留现有版本。');
    const conflicts = buildImportPlan(host, {work, parts}).conflicts;
    if (conflicts.length) throw new Error(conflicts[0]);
  }
  const pending = {};
  if (Object.hasOwn(ledger.installed, work.id) && !resume) await uninstallWork(host, work.id, { silent: true, pending });
  const freshLedger = await loadCurrentLedger(host, books.primary);
  const backups = modBackups(host, freshLedger);

  const uploadedPaths = await persistImages(host, parts, images);
  const sounds = new Map(parts.filter(p => p.kind === 'audio' && p.data.hash).map(p => [p.data.hash,p.data.ext]));
  for (const [hash, ext] of sounds) {
    if (plan.audio?.[hash]) await host.uploadUserAudio(hash, ext, plan.audio[hash]);
  }

  const installedAt = resume?.installedAt ?? Math.max(Date.now(), ...Object.values(freshLedger.installed).map(x=>(x.installedAt || 0) + 1));
  const records = [];
  const separate = work.wbMode === 'separate' &&
    parts.some(p => p.kind === 'story_pack' || (p.kind === 'entry' && p.op === 'add'));
  let targetBook = books.primary, ownsBinding = false;
  if (separate) {
    const requested = work.bookName || `约战工坊·${work.title}`;
    const owner = books.primary || '';
    const known = new Set([...(books.additional || []), ...await host.api?.('getWorldbookNames')?.() || []]);
    const own = new Set(Object.values(ledger.installed)
      .filter(item => item.wbMode === 'separate' && item.records?.some(rec => rec.book === item.bookName))
      .map(item => item.bookName));
    // 不认领同名手工书，也不把私人主书名拼进可导出的作品。仅本卡已有的扩展可共用。
    const occupied = name => name === owner || otherBookUsesExtension(host, owner, name) || (known.has(name) && !own.has(name));
    targetBook = requested;
    for (let n = 2; occupied(targetBook); n++) targetBook = requested.slice(0, 108) + '（' + n + '）';
    // 换版卸载过旧件后重新读取绑定。若同一张卡有多件作品共用工坊绑定，最后一件负责解绑。
    const bound = (await host.getCharBookNames()).additional?.includes(targetBook);
    ownsBinding = !bound || Object.values(freshLedger.installed).some(item => !item.paused && item.bookName === targetBook && item.ownsBinding);
  }

  const booksToSave = new Map();

  let regexList = null;
  let regexDirty = false;
  const ensureRegexLoaded = async () => {
    if (!regexList) regexList = [...await host.getCharRegexes()];
    return regexList;
  };

  let scriptList = pending.scripts;
  let scriptDirty = Boolean(scriptList);
  const ensureScriptLoaded = async () => {
    if (!scriptList) scriptList = [...await host.getCharScripts()];
    return scriptList;
  };

  const local = resume?.hasEdits && await backups.open({kind:'paused',targetKey:work.id});
  if (local && !local.original) throw new Error('暂停时的手改备份暂时读不到，请检查工坊备份书。');
  for (let p of installSteps(parts)) {
    const personal = local?.original?.[records.length];
    if (personal) p = {...p, personal};
    if (mediaTypes.has(p.kind)) {
      records.push({ kind:p.kind, op:p.op, targetKey:mediaTarget(p.kind, p.data), name:p.name });
      continue;
    }
    if (p.kind === 'spirit') {
      const avHash = String(p.data?.avatar || '').replace(/^avatar:/, '');
      const isCustomHash = /^[0-9a-f]{64}$/i.test(avHash);
      const diskAvatar = uploadedPaths[avHash] || (isCustomHash ? `/user/images/dal-workshop/${avHash}.webp` : '');
      if (!migration || !loadSpiritLibrary(host).some(row=>row.workId === work.id && row.spirit?.name === p.data.name))
        await upsertLibrarySpirit(host, p.data, {
        workId: work.id,
        workVersion: work.version,
        diskAvatar,
      });
      // 同步将单角色的自定义头像注册进 extras，确保未加入本局席位、仅靠世界书绿灯登场时在正文与小手机也有头像
      const spName = String(p.data?.name || '').trim();
      const hasExplicitAvatarPart = parts.some(x => x.kind === 'avatar' && x.data.image === avHash && String(x.data?.roleName || '').trim() === spName);
      if (isCustomHash && spName && !hasExplicitAvatarPart) {
        const cleanHash = avHash.toLowerCase();
        freshLedger.avatars.extras = (freshLedger.avatars.extras || []).filter(
          x => !(x.workId === work.id && x.roleName === spName && x.variant === '默认'),
        );
        freshLedger.avatars.extras.push({
          workId: work.id,
          roleName: spName,
          variant: '默认',
          hash: cleanHash,
          avatarId: `avatar:${cleanHash}`,
          diskPath: diskAvatar,
        });
      }
      records.push({ kind: 'spirit', op: 'add', name: p.name });
      continue;
    }

    if (p.kind === 'save') {
      if (!migration || !loadSavesStore(host).slots.some(row=>row.workId === work.id && row.name === (p.data?.name || work.title)))
        await upsertSaveSlot(host, {
        name: p.data?.name || work.title,
        draft: p.data?.draft,
        workId: work.id,
      });
      records.push({ kind: 'save', op: 'add', name: p.name });
      continue;
    }

    if (p.kind === 'avatar') {
      const d = p.data;
      const diskPath = uploadedPaths[d.image] || `/user/images/dal-workshop/${d.image}.webp`;
      if (p.op === 'replace') {
        const targetKey = p.targetKey || p.targetAlt || d.roleName;
        const prev = freshLedger.avatars.replacedDefaults[targetKey] || null;
        const rec = { kind: 'avatar', op: 'replace', targetKey, name: p.name, diskPath };
        if (ownersOf(freshLedger, rec).some(o => o.legacy)) rec.legacyBackup = true;
        const backup = await backups.open(rec);
        if (!backup.original) backup.stash({ prev });
        const top = ownersOf(freshLedger, rec).at(-1);
        if (!top || freshLedger.installed[top.workId].installedAt <= installedAt) freshLedger.avatars.replacedDefaults[targetKey] = diskPath;
        records.push(rec);
      } else {
        records.push({ kind: 'avatar', op: 'add', name: p.name, hash: d.image });
      }
      // 替换默认头像的图片也可以单独作为玩家或其他角色头像选用。
      freshLedger.avatars.extras ||= [];
      freshLedger.avatars.extras.push({
        workId: work.id,
        roleName: d.roleName,
        variant: d.variant || '工坊',
        hash: d.image,
        avatarId: 'avatar:' + d.image,
        diskPath,
      });
      continue;
    }

    if (p.kind === 'cg') {
      const d = p.data;
      const diskPath = uploadedPaths[d.image] || `/user/images/dal-workshop/${d.image}.webp`;
      freshLedger.cgs = (freshLedger.cgs || []).filter(x => x.id !== d.id || x.workId !== work.id);
      freshLedger.cgs.push({ ...d, workId: work.id, diskPath });
      records.push({ kind: 'cg', op: p.op, id: d.id, name: p.name });
      continue;
    }

    if (p.kind === 'entry') {
      const mainEdit = p.op !== 'add' && books.primary && targetBook !== books.primary;
      const book = mainEdit ? books.primary : targetBook;
      const separate = work.wbMode === 'separate' && book !== books.primary;
      const list = booksToSave.get(book) || [...await host.ensureWorldbook(book, { create: separate })];
      if (!separate && !list.length) throw new Error('主世界书为空，请先完成导入或恢复原书。');
      const rec = await installPart(freshLedger, backups, work.id, p, list, book, installedAt, migration);
      records.push(rec);
      booksToSave.set(book, list);
    } else if (p.kind === 'regex' || p.kind === 'script') {
      const list = p.kind === 'regex' ? await ensureRegexLoaded() : await ensureScriptLoaded();
      const rec = await installPart(freshLedger, backups, work.id, p, list, undefined, installedAt, migration);
      records.push(rec);
      if (p.kind === 'regex') regexDirty = true;
      else scriptDirty = true;
    }
  }

  if (local) local.remove();
  const manifest = resume?.parts || await storeParts(backups, work.id, parts);
  await backups.save();
  for (const [book, list] of booksToSave) await host.saveWorldbook(book, list);
  if (separate && booksToSave.has(targetBook)) await host.bindAdditionalBook(targetBook);
  if (regexDirty && regexList) await host.saveCharRegexes(regexList);

  freshLedger.cardVer = host.currentCardVersion();
  freshLedger.installed[work.id] = {
    workId: work.id,
    scoped: true,
    title: work.title,
    version: work.version,
    wbMode: work.wbMode || 'merge',
    bookName: separate ? targetBook : null,
    ...(separate && {ownsBinding}),
    installedAt,
    local: Boolean(plan.local),
    parts: manifest,
    selectedParts: parts.map(selectionKey),
    records,
  };

  if (resume) {
    const byLayer = (a, b) => (freshLedger.installed[a.workId]?.installedAt || 0) - (freshLedger.installed[b.workId]?.installedAt || 0);
    freshLedger.avatars.extras.sort(byLayer);
    freshLedger.cgs.sort(byLayer);
  }
  await saveLedger(host, freshLedger);
  applyRuntimeMediaHooks(host, freshLedger);
  host.notifyCardChanged({ scope: 'import', workId: work.id });
  // 该调用可能直接重载当前脚本，台账和备份必须已经保存。
  if (scriptDirty) await host.saveCharScripts(scriptList);
  return { ok: true, count: records.length, workId: work.id };
}

export async function setWorkPaused(host, workId, paused) {
  return changeWork(host, async working => {
    const ledger = await loadCurrentLedger(working);
    const item = ledger.installed[checkWorkId(workId)];
    if (!item) throw new Error('这件作品已在其他页面卸载。');
    if (Boolean(item.paused) === paused) return {ok:true, paused};
    if (paused) return uninstallWork(working, workId, { pause:true });
    const parts = await installedParts(working, ledger, item);
    const work = bundleIdentity({ ...item, id:workId });
    const plan = buildImportPlan(working, {work, parts});
    await installWork(working, {...plan,local:item.local}, item);
    return {ok:true, paused:false};
  });
}

/** 安全卸载：还原替换/停用项；若玩家导入后自行改动过某条目，自动转为停用的【卸载留档】绝不误删心血 */
export async function executeUninstallWork(host, workId, options) {
  return changeWork(host, working => uninstallWork(working, workId, options));
}
async function uninstallWork(host, workId, { silent = false, pending, pause = false } = {}) {
  const ledger = await loadCurrentLedger(host);
  const backups = modBackups(host, ledger);
  const inst = ledger.installed?.[checkWorkId(workId)];
  if (!inst) return { ok: true, skipped: true };
  if (pause && !inst.parts) {
    inst.workId = workId;
    inst.parts = await storeParts(backups, workId, await installedParts(host, ledger, inst, backups));
  }
  if (!pause) await forgetParts(backups, inst);
  if (inst.paused) {
    if (inst.hasEdits) {
      const local = await backups.open({kind:'paused',targetKey:workId});
      // 彻底卸载时只留一份确有改动的停用备份，不把它重新挂回角色卡。
      const kept = await backups.open({kind:'手改留档',targetKey:workId});
      if (local.original) kept.stash(local.original);
      local.remove();
    }
    delete ledger.installed[workId];
    await backups.save();
    await saveLedger(host, ledger);
    if (!silent) host.notifyCardChanged({scope:'uninstall', workId});
    return {ok:true};
  }

  if (!otherBookHasWork(host, ledger.bookName, workId)) {
    await removeLibrarySpiritsByWork(host, workId);
    await removeSavesByWork(host, workId);
  }

  ledger.avatars.extras = (ledger.avatars.extras || []).filter(x => x.workId !== workId);
  ledger.cgs = (ledger.cgs || []).filter(x => x.workId !== workId);

  const extension = inst.wbMode === 'separate' && inst.bookName && inst.bookName !== ledger.bookName ? inst.bookName : null;
  const attached = extension && (await host.getCharBookNames()).additional?.includes(extension);
  const writable = attached && !otherBookUsesExtension(host, ledger.bookName, extension);
  const bookCache = new Map();
  const dirtyBooks = new Set();
  const loadBookCached = async name => {
    if (!bookCache.has(name)) bookCache.set(name, [...await host.ensureWorldbook(name)]);
    return bookCache.get(name);
  };

  let regexList = null;
  let regexDirty = false;
  let scriptList = null;
  let scriptDirty = false;

  const edits = pause ? new Map() : null;
  for (const rec of inst.records || []) {
    if (rec.kind === 'avatar' && rec.op === 'replace') {
      const remaining = ownersOf(ledger, rec).filter(o => o.workId !== workId);
      if (remaining.length) ledger.avatars.replacedDefaults[rec.targetKey] = remaining.at(-1).rec.diskPath;
      else {
        const backup = await backups.open(rec);
        if (backup.original?.prev) ledger.avatars.replacedDefaults[rec.targetKey] = backup.original.prev;
        else delete ledger.avatars.replacedDefaults[rec.targetKey];
        backup.remove();
      }
    } else if (rec.kind === 'entry' && rec.book) {
      if (rec.book !== ledger.bookName && (rec.book !== extension || !writable)) continue;
      const list = await loadBookCached(rec.book);
      if (await uninstallPart(ledger, backups, workId, rec, list, edits)) dirtyBooks.add(rec.book);
    } else if (rec.kind === 'regex') {
      if (!regexList) regexList = [...await host.getCharRegexes()];
      if (await uninstallPart(ledger, backups, workId, rec, regexList, edits)) regexDirty = true;
    } else if (rec.kind === 'script') {
      if (!scriptList) scriptList = [...await host.getCharScripts()];
      if (await uninstallPart(ledger, backups, workId, rec, scriptList, edits)) scriptDirty = true;
    }
  }

  for (const bName of dirtyBooks) {
    await host.saveWorldbook(bName, bookCache.get(bName));
  }
  if (attached && inst.ownsBinding !== false &&
      !Object.values(ledger.installed).some(other => other !== inst && !other.paused && other.bookName === extension)) {
    await host.unbindAdditionalBook(extension);
  }
  if (regexDirty && regexList) await host.saveCharRegexes(regexList);
  if (edits?.size) {
    const local = await backups.open({kind:'paused',targetKey:workId});
    local.stash(Object.fromEntries([...edits].map(([rec,data])=>[inst.records.indexOf(rec),data])));
    inst.hasEdits = true;
  }
  await backups.save();

  if (pause) inst.paused = true;
  else delete ledger.installed[workId];
  await saveLedger(host, ledger);
  applyRuntimeMediaHooks(host, ledger);
  if (!silent) host.notifyCardChanged({ scope: pause ? 'pause' : 'uninstall', workId });
  if (scriptDirty) {
    if (pending) pending.scripts = scriptList; // 同作品升级，合并到安装的最后一次写入。
    else await host.saveCharScripts(scriptList);
  }
  return { ok: true, ...(pause ? { paused: true } : {}) };
}
