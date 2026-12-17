// 原子导入、冲突检测、原卡备份与安全卸载引擎（覆盖全部 7 种部件：spirit / save / avatar / cg / entry / regex / script）。
import { avatarKey, checkSpiritName, checkTargetGuard, workHashInput, isCoreTarget } from '../../shared/parts.js';
import { applyRuntimeMediaHooks, persistDualImage } from './media.js';
import { checkSaveCapacity, removeSavesByWork, upsertSaveSlot } from './saves.js';
import { removeLibrarySpiritsByWork, upsertLibrarySpirit } from './spirits.js';
import { captureLedger, loadCurrentLedger, loadLedger, modBackups, otherBookHasWork, saveLedger } from './store.js';

function fnvHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

const localPartSig = (kind, data) => fnvHash(workHashInput(kind, data));

const partName = (kind, node) => kind === 'regex' ? node.script_name : node.name;
const partKey = rec => rec.targetKey || rec.id || rec.name;

// 只在多个作品覆盖同一目标时保存层。单个作品仍只备份一份原版，不把脚本正文塞进台账。
function ownersOf(ledger, rec) {
  const owners = [];
  for (const [workId, item] of Object.entries(ledger.installed)) {
    for (const other of item.records || []) {
      if (other.kind !== rec.kind || other.book !== rec.book) continue;
      if (partKey(other) === partKey(rec) || (other.id && other.id === rec.id) || (rec.kind !== 'avatar' && other.name && other.name === rec.name)) {
        owners.push({ workId, rec: other, legacy: !item.scoped || other.legacyBackup });
      }
    }
  }
  return owners.sort((a, b) => ledger.installed[a.workId].installedAt - ledger.installed[b.workId].installedAt);
}

function applyLayer(kind, current, { op, data }) {
  if (op === 'disable') return current && { ...current, enabled: false };
  const next = { ...current, ...data };
  if (kind === 'entry' && op !== 'add' && typeof current?.enabled === 'boolean') next.enabled = current.enabled;
  if (kind === 'script') {
    next.type = 'script';
    // 保留玩家保存的配置，各模组可补充自己的字段。
    if (data.data || current?.data) next.data = { ...data.data, ...current?.data };
  }
  return next;
}

async function installPart(ledger, backups, workId, p, list, book) {
  const { kind, op, data } = p;
  const key = op === 'add' ? (data.id || partName(kind, data)) : p.targetKey;
  const name = op === 'add' ? partName(kind, data) : p.targetAlt || p.targetName || key;
  const owners = ownersOf(ledger, { kind, book, targetKey: key, name, id: data?.id });
  const active = owners.at(-1)?.rec;
  const idx = list.findIndex(e => (e.id && (e.id === key || e.id === active?.id)) ||
    partName(kind, e) === key || partName(kind, e) === name || (active && partName(kind, e) === active.name));
  if (idx < 0 && op !== 'add') throw new Error('未找到要修改的部件「' + name + '」，请核对当前卡，或取消勾选这一项。');
  const current = list[idx];
  const next = applyLayer(kind, current, p);
  const rec = {
    kind, book, targetKey: key, id: next.id, name: partName(kind, next),
    op: current && op === 'add' ? 'replace' : op,
    installedSig: localPartSig(kind, next),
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
      layers.push({ workId, op, data });
      backup.saveLayers(layers);
    } else if (!backup.original) backup.stash(current);
    list[idx] = next;
  } else list.push(next);
  return rec;
}

async function uninstallPart(ledger, backups, workId, rec, list) {
  const { kind } = rec;
  const owners = ownersOf(ledger, rec);
  const backup = await backups.open({ ...rec, targetKey: partKey(rec) });
  const layers = backup.layers || [];
  const topId = layers.at(-1)?.workId ?? owners.at(-1)?.workId;
  const top = owners.find(o => o.workId === topId)?.rec || rec;
  const idx = list.findIndex(e => (top.id && e.id === top.id) || partName(kind, e) === top.name || partName(kind, e) === partKey(top));
  const remaining = layers.filter(layer => layer.workId !== workId);
  const nextOwner = owners.find(o => o.workId === remaining.at(-1)?.workId);
  if (owners.length > 1 && !nextOwner) return false; // 老版没有覆盖层，不动其他作品仍占用的部件。
  if (rec.op !== 'add' && !backup.original) throw new Error('缺少「' + rec.name + '」的原件备份，已保留安装记录。');
  let restored = backup.original;
  for (const layer of remaining) restored = applyLayer(kind, restored, layer);
  const installed = top.installedSig || (top.op === 'disable' && backup.original && localPartSig(kind, backup.original));
  if (idx >= 0 && kind === 'entry' && installed && localPartSig(kind, list[idx]) !== installed) {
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
  } else backup.remove();
  backup.saveLayers(remaining);
  return true;
}

/** 预检导入包：检查保护槽位、统计变更、识别可执行脚本或核心规则触碰，决定是否需要高优确认框 */
export function buildImportPlan(host, bundle, selectedOrds = null) {
  if (!bundle?.work?.id || !Array.isArray(bundle.parts)) {
    throw new Error('作品数据包格式不完整');
  }
  const chosenSet = Array.isArray(selectedOrds) ? new Set(selectedOrds.map(Number)) : null;
  const parts = bundle.parts.filter(p => !chosenSet || chosenSet.has(Number(p.ord)));
  if (!parts.length) {
    throw new Error('未选择任何可导入部件');
  }

  let hasCode = false;
  let hasRemote = false;
  let touchesCore = false;
  const remoteUrls = new Set();

  for (const p of parts) {
    if (p.kind === 'spirit') checkSpiritName(p.data?.name);
    const checkKey = p.targetKey || (p.kind === 'entry' ? p.data?.name : p.kind === 'script' ? p.data?.id : p.data?.script_name);
    checkTargetGuard(p.kind, p.op, checkKey, p.data?.name);
    if (p.codeFlag === 'code' || p.kind === 'script') hasCode = true;
    if (p.codeFlag === 'remote') hasRemote = true;
    for (const u of p.remoteUrls || []) remoteUrls.add(u);
    if (p.core || isCoreTarget(p.kind, p.op, p.targetKey || '', p.targetName || '')) {
      touchesCore = true;
    }
  }

  const ledger = loadLedger(host);
  const conflicts = [];
  for (const [otherId, inst] of Object.entries(ledger.installed || {})) {
    if (otherId === bundle.work.id) continue;
    for (const rec of inst.records || []) {
      if (rec.op !== 'add' && parts.some(p => p.kind === rec.kind && p.targetKey && p.targetKey === rec.targetKey)) {
        conflicts.push(`与已装作品「${inst.title}」共同修改了「${rec.name}」`);
      }
    }
  }

  const needsArmConfirm = hasCode || hasRemote || touchesCore || conflicts.length > 0;
  return {
    work: bundle.work,
    parts,
    images: bundle.images || {},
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
  const key = p.targetKey || (p.kind === 'avatar' ? avatarKey(d.roleName, d.variant)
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
async function changeWork(host, action) {
  const names = await host.getCharBookNames();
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
  return changeWork(host, working => installWork(working, plan));
}
async function installWork(host, plan) {
  const { work, parts, images } = plan;
  checkSaveCapacity(host, work.id, parts.filter(p => p.kind === 'save').map(p => p.data?.name || work.title));
  const books = await host.getCharBookNames();
  if (!books.primary && work.wbMode !== 'separate' && parts.some(p => p.kind === 'entry')) {
    throw new Error('当前角色没有绑定主世界书，请先绑定后再导入合并型作品。');
  }
  const ledger = await loadCurrentLedger(host, books.primary);
  const pending = {};
  if (ledger.installed[work.id]) await uninstallWork(host, work.id, { silent: true, pending });
  const freshLedger = await loadCurrentLedger(host, books.primary);
  const backups = modBackups(host, freshLedger);

  // 只缓存所选部件实际使用的图片。同图多角色只上传一次。
  const hashes = new Set();
  for (const { kind, data } of parts) {
    if (kind === 'avatar' || kind === 'cg') hashes.add(data.image);
    if (kind === 'spirit') hashes.add(data.avatar);
    if (kind === 'save') {
      for (const sp of data.draft?.customSpirits || []) hashes.add(sp.avatar);
    }
  }
  const uploadedPaths = {};
  for (const [hash, b64] of Object.entries(images || {})) {
    if (hashes.has(hash) || hashes.has('avatar:' + hash)) {
      uploadedPaths[hash] = await persistDualImage(host, hash, b64);
    }
  }

  const records = [];
  const targetBook =
    work.wbMode === 'separate'
      ? work.bookName || `约战工坊·${work.title}`
      : books.primary;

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

  for (const p of parts) {
    if (p.kind === 'spirit') {
      const avHash = String(p.data?.avatar || '').replace(/^avatar:/, '');
      const isCustomHash = /^[0-9a-f]{64}$/i.test(avHash);
      const diskAvatar = uploadedPaths[avHash] || (isCustomHash ? `/user/images/dal-workshop/${avHash}.webp` : '');
      await upsertLibrarySpirit(host, p.data, {
        workId: work.id,
        workVersion: work.version,
        diskAvatar,
      });
      // 同步将单角色的自定义头像注册进 extras，确保未放进开局 3 槽、仅靠世界书绿灯登场时在正文与小手机也有头像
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
        freshLedger.avatars.replacedDefaults[targetKey] = diskPath;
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
      const rec = await installPart(freshLedger, backups, work.id, p, list, book);
      records.push(rec);
      booksToSave.set(book, list);
    } else if (p.kind === 'regex' || p.kind === 'script') {
      const list = p.kind === 'regex' ? await ensureRegexLoaded() : await ensureScriptLoaded();
      const rec = await installPart(freshLedger, backups, work.id, p, list);
      records.push(rec);
      if (p.kind === 'regex') regexDirty = true;
      else scriptDirty = true;
    }
  }

  await backups.save();
  for (const [book, list] of booksToSave) await host.saveWorldbook(book, list);
  if (work.wbMode === 'separate' && booksToSave.has(targetBook)) await host.bindAdditionalBook(targetBook);
  if (regexDirty && regexList) await host.saveCharRegexes(regexList);

  freshLedger.cardVer = host.currentCardVersion();
  freshLedger.installed[work.id] = {
    workId: work.id,
    scoped: true,
    title: work.title,
    version: work.version,
    wbMode: work.wbMode || 'merge',
    bookName: work.wbMode === 'separate' ? targetBook : null,
    installedAt: Date.now(),
    selectedParts: parts.map(selectionKey),
    records,
  };

  await saveLedger(host, freshLedger);
  applyRuntimeMediaHooks(host, freshLedger);
  host.notifyCardChanged({ scope: 'import', workId: work.id });
  // 该调用可能直接重载当前脚本，台账和备份必须已经保存。
  if (scriptDirty) await host.saveCharScripts(scriptList);
  return { ok: true, count: records.length };
}

/** 安全卸载：还原替换/停用项；若玩家导入后自行改动过某条目，自动转为停用的【卸载留档】绝不误删心血 */
export async function executeUninstallWork(host, workId, options) {
  return changeWork(host, working => uninstallWork(working, workId, options));
}
async function uninstallWork(host, workId, { silent = false, pending } = {}) {
  const ledger = await loadCurrentLedger(host);
  const backups = modBackups(host, ledger);
  const inst = ledger.installed?.[workId];
  if (!inst) return { ok: true, skipped: true };

  if (!otherBookHasWork(host, ledger.bookName, workId)) {
    await removeLibrarySpiritsByWork(host, workId);
    await removeSavesByWork(host, workId);
  }

  ledger.avatars.extras = (ledger.avatars.extras || []).filter(x => x.workId !== workId);
  ledger.cgs = (ledger.cgs || []).filter(x => x.workId !== workId);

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
      if (rec.book !== ledger.bookName && rec.book !== inst.bookName && ledger.bookName) continue;
      const list = await loadBookCached(rec.book);
      if (await uninstallPart(ledger, backups, workId, rec, list)) dirtyBooks.add(rec.book);
    } else if (rec.kind === 'regex') {
      if (!regexList) regexList = [...await host.getCharRegexes()];
      if (await uninstallPart(ledger, backups, workId, rec, regexList)) regexDirty = true;
    } else if (rec.kind === 'script') {
      if (!scriptList) scriptList = [...await host.getCharScripts()];
      if (await uninstallPart(ledger, backups, workId, rec, scriptList)) scriptDirty = true;
    }
  }

  for (const bName of dirtyBooks) {
    await host.saveWorldbook(bName, bookCache.get(bName));
  }
  if (inst.wbMode === 'separate' && inst.bookName &&
      !Object.values(ledger.installed).some(other => other !== inst && other.bookName === inst.bookName)) {
    await host.unbindAdditionalBook(inst.bookName);
  }
  if (regexDirty && regexList) await host.saveCharRegexes(regexList);
  await backups.save();

  delete ledger.installed[workId];
  await saveLedger(host, ledger);
  applyRuntimeMediaHooks(host, ledger);
  if (!silent) host.notifyCardChanged({ scope: 'uninstall', workId });
  if (scriptDirty) {
    if (pending) pending.scripts = scriptList; // 同作品升级，合并到安装的最后一次写入。
    else await host.saveCharScripts(scriptList);
  }
  return { ok: true };
}
