// 跨聊天开局存档槽管理（上限 30 份常规存档 + 1 份置顶「上次开局」槽），双写酒馆全局变量与 localStorage。

import { saveWithBackup } from './store.js';

const SAVES_VAR = 'dal_saves';
const SAVES_LS = 'dal-saves-backup:v1';
const MAX_REGULAR_SAVES = 30;

function defaultStore() {
  return { last: null, slots: [] };
}

export function loadSavesStore(host) {
  const fromVar = host.readGlobalVar(SAVES_VAR, null);
  if (fromVar && typeof fromVar === 'object' && Array.isArray(fromVar.slots)) {
    return { last: fromVar.last || null, slots: fromVar.slots.slice() };
  }
  try {
    const raw = host.win.localStorage?.getItem(SAVES_LS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.slots)) return { last: parsed.last || null, slots: parsed.slots };
    }
  } catch {}
  return defaultStore();
}

export function checkSaveCapacity(host, workId, names) {
  if (!names.length) return;
  const existing = loadSavesStore(host).slots.filter(row => row.workId !== workId);
  if (existing.length + new Set(names).size > MAX_REGULAR_SAVES)
    throw new Error('普通开局存档最多 30 份，空间不足。请先导出或整理旧档，原存档已保留。');
}

export async function persistSavesStore(host, store) {
  const next = {
    last: store.last || null,
    slots: Array.isArray(store.slots) ? store.slots : [],
  };
  await saveWithBackup(host, SAVES_VAR, SAVES_LS, next, '开局存档');
  host.notifyCardChanged({ scope: 'saves', count: next.slots.length });
  return next;
}

export async function upsertSaveSlot(host, { slotId, name, draft, workId = null, isLast = false }) {
  const store = loadSavesStore(host);
  const cloned = JSON.parse(JSON.stringify(draft || {}));
  if (isLast) {
    store.last = { id: 'last', name: name || '上次开局', savedAt: Date.now(), draft: cloned };
    return persistSavesStore(host, store);
  }
  const id = slotId || (workId ? `ws:${workId}:${name}` : `save_${Date.now().toString(36)}`);
  const record = {
    id,
    name: String(name || '开局存档').slice(0, 48),
    source: workId ? 'workshop' : 'local',
    workId,
    savedAt: Date.now(),
    draft: cloned,
  };
  const idx = store.slots.findIndex(s => s.id === id);
  if (idx >= 0) store.slots[idx] = record;
  else {
    if (store.slots.length >= MAX_REGULAR_SAVES) throw new Error('普通开局存档已满 30 份，请先导出或整理旧档。');
    store.slots.unshift(record);
  }
  return persistSavesStore(host, store);
}

export async function removeSavesByWork(host, workId) {
  const store = loadSavesStore(host);
  const nextSlots = store.slots.filter(s => s.workId !== workId);
  if (nextSlots.length !== store.slots.length) {
    store.slots = nextSlots;
    await persistSavesStore(host, store);
  }
}

export async function deleteSaveSlot(host, slotId) {
  const store = loadSavesStore(host);
  store.slots = store.slots.filter(s => s.id !== slotId);
  return persistSavesStore(host, store);
}
