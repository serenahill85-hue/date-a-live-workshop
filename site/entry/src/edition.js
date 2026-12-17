import { PROTECTED_OPENING_ENTRY_NAMES, PROTECTED_OPENING_UIDS } from '../../shared/card-catalog.js';

const OLD_GROUPS = new Map([
  [228, '[角色] AST天宫分队成员'],
  [238, '[角色] 精灵亲属故人'],
  [241, '[角色] DEM次要人物'],
  [242, '[角色] 学园演艺配角'],
  [250, '[角色][赤黑新章] 邻界核心人物'],
  [270, '[角色][赤黑新章] 邻界十域支配者'],
  [271, '[角色][魔术侦探·时崎狂三] 侦探社相关人物'],
  [291, '[演出] Gal剧场演出'],
]);
const LEGACY_REGEX = '094c9621-62b8-4f5a-87e0-5e46f60eacc8';

export function releaseLayout(delta) {
  if (!delta?.layout) return null;
  const known = new Map(), uids = new Set(), retired = new Map();
  if (!Array.isArray(delta.layout) || !delta.layout.length) {
    throw new Error('工坊更新目录与主卡版本不符。');
  }
  for (const [uid, name, id] of delta.layout) {
    if (!Number.isSafeInteger(uid) || uid < 0 || PROTECTED_OPENING_UIDS.has(uid)
        || !name || !id || /^\[本局\]/.test(name) || known.has(name) || uids.has(uid)) {
      throw new Error('主世界书目录有重复或受保护的编号。');
    }
    known.set(name, {uid, id});
    uids.add(uid);
  }
  for (const row of delta.retired || []) {
    if (OLD_GROUPS.get(row.uid) !== row.name || known.has(row.name) || !row.id || !Array.isArray(row.hashes)) {
      throw new Error('无法核对旧版条目的归属。');
    }
    retired.set(row.name, row);
  }
  return {known, retired, regex: delta.original?.edition === 'unified' ? null : LEGACY_REGEX};
}

export function localEdition(version, entries = []) {
  if (/^v?1\.8\.1-gal\b/i.test(version)) return 'gal-trial';
  if (/^v?[2-9]\d*\./.test(version)) return 'unified';
  const edition = entries.find(e => metadata(e)?.book_id === 'dal-card-worldbook' && metadata(e)?.edition);
  return metadata(edition)?.edition || 'standard';
}

function metadata(e) {
  return e?.extra?.dal || e?.extensions?.dal || e?.extensions?.extra?.dal;
}

// 先选同名条目中的正本。保留停用的副本，单独停用的官方章节仍然接收正文更新。
export function canonicalEntries(list, layout) {
  const rows = new Map();
  const score = (e, def) => (e.enabled === false || e.disable === true ? 0 : 4)
    + (def && e.uid === def.uid ? 2 : 0) + (metadata(e)?.book_id === 'dal-card-worldbook' ? 1 : 0);
  for (const e of list) {
    const name = e?.name || e?.comment;
    if (!name) continue;
    const def = layout?.known.get(name);
    if (def && (e.enabled === false || e.disable === true) && Number.isInteger(e.uid) &&
        e.uid !== def.uid && metadata(e)?.entry_id !== def.id) continue;
    const prev = rows.get(name);
    if (!prev || score(e, def) > score(prev, def)) rows.set(name, e);
  }
  return rows;
}

export function retireEntries(layout, list, mods, frame, hash, archive) {
  const removed = [];
  const originals = canonicalEntries(list, layout);
  for (let i = list.length - 1; i >= 0; --i) {
    const e = list[i];
    const def = layout.retired.get(e?.name);
    if (!def || originals.get(e.name) !== e || mods.addedEntries.has(e.name) || mods.getEntryBackupKey(e.name)) continue;
    const dal = metadata(e);
    const official = def.hashes.includes(hash(e));
    const sameOwner = dal ? dal.book_id === 'dal-card-worldbook' && dal.entry_id === def.id : e.uid === def.uid || official;
    if (!sameOwner) continue;
    if (!official) archive(e);
    frame.retiredOrder[e.name] = i;
    frame.entries.push(e);
    list.splice(i, 1);
    removed.push(e.name);
  }
  return removed;
}

export function nextEntryUid(list, layout) {
  let max = list.reduce((n, e) => Number.isSafeInteger(e.uid) ? Math.max(n, e.uid) : n, 0);
  if (layout) for (const def of layout.known.values()) max = Math.max(max, def.uid);
  return max + 1;
}

export function alignEntries(layout, list, mods, frame, hash) {
  const originals = canonicalEntries(list, layout);
  const reserved = new Map();
  const changed = new Set([...frame.addedEntryNames, ...frame.entries.map(e => e.name)]);
  let touched = false;
  // 早期差分包没有整份目录，只处理包内明确给出编号的新条目。
  if (!layout) {
    for (const name of frame.addedEntryNames) {
      const e = originals.get(name);
      if (Number.isSafeInteger(e?.uid) && !PROTECTED_OPENING_UIDS.has(e.uid)) reserved.set(e.uid, e);
    }
  }
  for (const [name, def] of layout?.known || []) {
    // 差分写完仍无正本时，Helper 可能只返回了一份移号、停用且无来源的原条目。
    // 只在这里给单份条目对齐编号。写正文时仍跳过异号停用副本。
    let e = originals.get(name);
    if (!e) {
      const matches = list.filter(row => row?.name === name);
      if (matches.length === 1 && !metadata(matches[0])) e = matches[0];
    }
    if (!e || mods.addedEntries.has(name)) continue;
    const dal = metadata(e);
    reserved.set(def.uid, e);
    if (e.uid === def.uid && dal?.entry_id === def.id) continue;
    if (!changed.has(name)) {
      frame.entries.push({...e});
      frame.postEntryHashes[name] = hash(e);
    }
    e.uid = def.uid;
    e.extra = { ...e.extra, dal: { ...dal, book_id: 'dal-card-worldbook', entry_id: def.id } };
    touched = true;
  }
  let nextUid = nextEntryUid(list);
  for (const e of list) {
    if (!reserved.has(e.uid) || reserved.get(e.uid) === e) continue;
    const to = nextUid++;
    frame.relocations.push({name: e.name || e.comment, from: e.uid, to});
    e.uid = to;
    touched = true;
  }
  return touched;
}

// 仅核对这次应写的正文和五个本局槽，允许宿主补默认值或重排元数据。
export function checkLayout(list, expected, withSlots) {
  const text = content => String(content ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  for (const [name, content] of expected) {
    if (!list.some(e => e.name === name && text(e.content) === text(content))) {
      throw new Error('世界书正文未完整保存「' + name + '」。');
    }
  }
  if (withSlots) {
    const uids = [...PROTECTED_OPENING_UIDS];
    for (const [i, name] of [...PROTECTED_OPENING_ENTRY_NAMES].entries()) {
      if (!list.some(e => e.name === name && Number(e.uid) === uids[i])) {
        throw new Error('开局需要本局资料「' + name + '」在 ' + uids[i] + ' 号。请先核对绑定的主世界书，已保留现有条目。');
      }
    }
  }
}
