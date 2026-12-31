// 已导入台账与备份世界书（「约战创意工坊·备份（勿删）」）：即使全局变量被清空，仍可从备份书完整还原原卡部件。

export const BACKUP_BOOK_NAME = '约战创意工坊·备份（勿删）';
const LEDGER_VAR = 'dal_workshop';
const LEDGER_LS = 'dal-workshop-ledger:v1';

// 当前宿主的同步入口（启动、导入预览、版本显示）也要沿用同一本书。
const currentBooks = new WeakMap();
const clone = value => JSON.parse(JSON.stringify(value));

function syncBookName(host) {
  const ctx = host.win?.SillyTavern?.getContext?.();
  const card = ctx?.characters?.[ctx.characterId];
  return card?.data?.extensions?.world || currentBooks.get(host.ledgerOwner || host) || '';
}

function readRoot(host) {
  const value = host.readGlobalVar(LEDGER_VAR, null);
  if (value?.books || value?.installed) return value;
  try {
    const parsed = JSON.parse(host.win.localStorage?.getItem(LEDGER_LS) || 'null');
    if (parsed?.books || parsed?.installed) return parsed;
  } catch {}
  return {};
}

// v1 扁平台账没有统一的归属字段。独立扩展书不代表主书，不能据此认领。
function legacyOwner(ledger) {
  if (!ledger?.installed) return null;
  if (ledger.bookName) return ledger.bookName;
  const names = new Set([ledger.primaryBook].filter(Boolean));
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
  if (!Object.keys(root).length) return { version: 2, books: {} };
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

function readBooks(host) {
  return asBooks(readRoot(host));
}

// 只在本机按主书名查找旧安装。读取旧书时不能切换当前卡的工作台账。
export function installedBooks(host) {
  return readBooks(host).books;
}

export function loadLedger(host, bookName = syncBookName(host)) {
  return forBook(host, readBooks(host), bookName || '');
}

export async function loadCurrentLedger(host, primaryBook) {
  if (primaryBook === undefined) primaryBook = (await host.getCharBookNames?.())?.primary;
  const name = primaryBook || '';
  currentBooks.set(host.ledgerOwner || host, name);
  return loadLedger(host, name);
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
  if(host.writeSignal?.aborted)throw host.writeSignal.reason;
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
  currentBooks.set(host.ledgerOwner || host, bookName);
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

// 世界书文件属于酒馆账号，主书台账却按卡分开。旧版可有多张卡绑定同一物理书。
export function otherBookUsesExtension(host, primary, book) {
  return Object.entries(readBooks(host).books).some(([name, ledger]) =>
    name !== primary && (name === book || Object.values(ledger.installed || {}).some(item =>
      item.wbMode === 'separate' && item.bookName === book)));
}

// 预览、导出和迁移源只读。没有备份时，查阅操作不能建立空书。
export function modBackups(host, ledger, { readOnly = false } = {}) {
  let entries;
  let dirty = false;
  return {
    async open({ kind, targetKey, book }) {
      if (!entries) entries = [...await host.ensureWorldbook(BACKUP_BOOK_NAME,
        readOnly ? {allowMissing:true} : {create:true})];
      const owner = book && book !== ledger.bookName ? [ledger.bookName, book] : ledger.bookName;
      const name = backupEntryName(owner, kind, targetKey, ledger);
      const layerName = '[layers] ' + name;
      function read(key) {
        const hit = entries.find(e => e.name === key);
        return hit ? JSON.parse(hit.content) : null;
      }
      function put(key, value) {
        if (readOnly) throw new Error('不能修改正在查阅的备份。');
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
    // An added script has no lower original to carry personal changes.
    // Persist just its private delta first. The original package and every
    // existing backup stay intact until removal is acknowledged.
    async archiveBeforeRemoval(targetKey,changes) {
      const archive=modBackups(host,ledger);
      const local=await archive.open({kind:'手改留档',targetKey});
      local.stash({...local.original,...changes});
      await archive.save();
      const name=backupEntryName(ledger.bookName,'手改留档',targetKey,ledger);
      const saved=(await host.ensureWorldbook(BACKUP_BOOK_NAME)).find(r=>r.name===name);
      if(!saved)throw new Error('手改留档尚未确认，请重试。');
      entries=entries.filter(row=>row.name!==name);
      entries.push(saved);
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
