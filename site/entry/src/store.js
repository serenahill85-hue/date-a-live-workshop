// 已导入台账与备份世界书（「约战创意工坊·备份（勿删）」）：即使全局变量被清空，仍可从备份书完整还原原卡部件。

export const BACKUP_BOOK_NAME = '约战创意工坊·备份（勿删）';
const LEDGER_VAR = 'dal_workshop';
const LEDGER_LS = 'dal-workshop-ledger:v1';

// 当前宿主的同步入口（启动、导入预览、版本显示）也要沿用同一本书。
const currentBooks = new WeakMap();
const legacyOwners = new WeakMap();
const clone = value => JSON.parse(JSON.stringify(value));

function syncBookName(host) {
  const ctx = host.win?.SillyTavern?.getContext?.();
  const card = ctx?.characters?.[ctx.characterId];
  return card?.data?.extensions?.world || currentBooks.get(host) || '';
}

function readRoot(host) {
  const value = host.readGlobalVar(LEDGER_VAR, null);
  if (value?.books || value?.installed || value?.ota) return value;
  try {
    const parsed = JSON.parse(host.win.localStorage?.getItem(LEDGER_LS) || 'null');
    if (parsed?.books || parsed?.installed || parsed?.ota) return parsed;
  } catch {}
  return {};
}

// v1 扁平台账没有统一的归属字段。独立扩展书不代表主书，不能据此认领。
function legacyOwner(ledger) {
  if (!ledger?.installed && !ledger?.ota) return null;
  if (ledger.bookName) return ledger.bookName;
  const names = new Set([ledger.primaryBook, ledger.ota?.bookName, ledger.ota?.primaryBook].filter(Boolean));
  for (const item of Object.values(ledger.installed || {})) {
    if (item.bookName && item.wbMode !== 'separate') names.add(item.bookName);
    for (const rec of item.records || []) {
      if (rec.book && !(item.wbMode === 'separate' && rec.op === 'add')) names.add(rec.book);
    }
  }
  return names.size === 1 ? [...names][0] : names.size ? false : null;
}

function asBooks(root, owner = legacyOwner(root)) {
  if (root.books) return root;
  if (!root.installed && !root.ota) return { version: 2, books: {} };
  // 不确定归属的旧数据只留存，不向任何卡发放。
  if (!owner) return { version: 2, books: {}, unassigned: root };
  return { version: 2, books: { [owner]: { ...root, bookName: owner } } };
}

function forBook(host, root, bookName) {
  const saved = Object.hasOwn(root.books, bookName) ? root.books[bookName] : null;
  return clone({
    version: 1, cardVer: host.currentCardVersion(), installed: {},
    avatars: { replacedDefaults: {}, extras: [] }, cgs: [],
    ...saved, bookName,
  });
}

// 只允许在事务开始前从旧快照推断一次归属。提交或回退时，备份书可能已经被改写。
async function findLegacyOwner(host) {
  try {
    const names = await host.api?.('getWorldbookNames')?.();
    if (Array.isArray(names) && !names.includes(BACKUP_BOOK_NAME)) return null;
    const backups = await host.ensureWorldbook(BACKUP_BOOK_NAME);
    const saved = backups.find(e => e.name === '[ota-backup] snapshot');
    if (!saved) return null;
    const snap = JSON.parse(saved.content);
    const owners = new Set((snap.frames || [snap]).map(f => f.primaryBook).filter(Boolean));
    return owners.size === 1 ? [...owners][0] : null;
  } catch {
    return null;
  }
}

function readBooks(host, root = readRoot(host)) {
  if (!root.ota) return asBooks(root);
  const legacy = legacyOwners.get(host);
  if (legacy?.source === JSON.stringify(root)) return asBooks(root, legacy.owner);
  return asBooks(root);
}

export function loadLedger(host, bookName = syncBookName(host)) {
  return forBook(host, readBooks(host), bookName || '');
}

export async function loadCurrentLedger(host, primaryBook) {
  if (primaryBook === undefined) primaryBook = (await host.getCharBookNames?.())?.primary;
  const name = primaryBook || '';
  currentBooks.set(host, name);
  const root = readRoot(host);
  if (root.ota && legacyOwner(root) === null) {
    const source = JSON.stringify(root);
    if (legacyOwners.get(host)?.source !== source) {
      legacyOwners.set(host, { source, owner: await findLegacyOwner(host) });
    }
  }
  return forBook(host, readBooks(host, root), name);
}

// 脚本保存明确抛错时，还原事务开始前的原始格式（含未迁移的扁平台账）。
export function captureLedger(host, key = LEDGER_VAR, backup = LEDGER_LS) {
  const value = clone(host.readGlobalVar(key, null) ?? null);
  let local;
  try { local = host.win.localStorage?.getItem(backup); } catch {}
  return async () => {
    await host.writeGlobalVar(key, value);
    if (local === null) host.win.localStorage?.removeItem?.(backup);
    else if (local !== undefined) host.win.localStorage?.setItem(backup, local);
  };
}

export async function saveWithBackup(host, key, backup, value, label) {
  host.beforeStoreWrite?.(key, backup);
  const wrote = await host.writeGlobalVar(key, value);
  try {
    if (!host.win.localStorage?.setItem) throw new Error();
    host.win.localStorage.setItem(backup, JSON.stringify(value));
  } catch {
    if (wrote === false) throw new Error(label + '保存失败，酒馆全局变量和本地存储均不可用。');
    try { host.win.localStorage?.removeItem?.(backup); } catch {}
  }
}

export async function saveLedger(host, ledger) {
  const root = readBooks(host);
  const bookName = ledger.bookName ?? (await host.getCharBookNames?.())?.primary ?? '';
  currentBooks.set(host, bookName);
  const current = clone({ ...ledger, bookName });
  const next = { ...root, books: { ...root.books, [bookName]: current } };
  await saveWithBackup(host, LEDGER_VAR, LEDGER_LS, next, '工坊台账');
  return current;
}

export function backupEntryName(bookName, kind, backupKey, ledger) {
  const legacy = Object.values(ledger?.installed || {}).some(item =>
    !item.paused && item.records?.some(r => (!item.scoped || r.legacyBackup) && r.kind === kind && r.targetKey === backupKey && r.op !== 'add'));
  return '[backup] ' + kind + ':' + (legacy ? backupKey : JSON.stringify([bookName || '', backupKey]));
}

export function otherBookHasWork(host, bookName, workId) {
  return Object.entries(readRoot(host).books || {}).some(([name, ledger]) =>
    name !== bookName && Object.hasOwn(ledger.installed || {}, workId) && !ledger.installed[workId].paused);
}

// 一次安装或卸载只读写一次备份书。覆盖层独立于官方基线，OTA 改写基线不会覆盖模组。
export function modBackups(host, ledger) {
  let entries;
  let dirty = false;
  return {
    async open({ kind, targetKey, book }) {
      if (!entries) entries = [...await host.ensureWorldbook(BACKUP_BOOK_NAME, { create: true })];
      const owner = book && book !== ledger.bookName ? [ledger.bookName, book] : ledger.bookName;
      const name = backupEntryName(owner, kind, targetKey, ledger);
      const layerName = '[layers] ' + name;
      function read(key) {
        const hit = entries.find(e => e.name === key);
        return hit ? JSON.parse(hit.content) : null;
      }
      function put(key, value) {
        const idx = entries.findIndex(e => e.name === key);
        if (value != null) {
          const node = {
            name: key, enabled: false, strategy: { type: 'selective', keys: [] },
            position: { type: 'before_character_definition', order: 999 },
            content: JSON.stringify(value),
          };
          if (idx < 0) entries.push(node);
          else entries[idx] = { ...entries[idx], ...node };
        } else if (idx >= 0) entries.splice(idx, 1);
        else return;
        dirty = true;
      }
      return {
        original: read(name)?.payload,
        layers: read(layerName),
        stash: payload => put(name, { kind, backupKey: targetKey, savedAt: Date.now(), payload }),
        remove: () => put(name, null),
        saveLayers: layers => put(layerName, layers.length > 1 ? layers : null),
      };
    },
    async save() {
      if (dirty) await host.saveWorldbook(BACKUP_BOOK_NAME, entries);
    },
  };
}

export async function inspectCardMismatch(host, ledger) {
  const installedList = Object.values(ledger.installed || {}).filter(item=>!item.paused);
  if (!installedList.length) return false;
  const curVer = host.currentCardVersion();
  if (ledger.cardVer && ledger.cardVer !== curVer) return true;
  // 抽查首条已装世界书或正则是否仍在当前角色卡中
  try {
    const books = await host.getCharBookNames();
    if (books.primary) {
      const wb = await host.ensureWorldbook(books.primary);
      const wbNames = new Set(wb.map(e => e.name));
      for (const item of installedList) {
        for (const rec of item.records || []) {
          if (rec.kind === 'entry' && rec.book === books.primary && rec.op === 'add' && !wbNames.has(rec.name)) {
            return true;
          }
        }
      }
    }
  } catch {}
  return false;
}
