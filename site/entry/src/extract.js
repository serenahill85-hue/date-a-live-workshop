// 内容仅在卡内比较。发布台先拿选项名，作者勾选后才取对应原文和图片。
import { PROTECTED_OPENING_UIDS, OPENING_REGEX_ID } from '../../shared/card-catalog.js';
import { normalizeEntry, normalizeRegex, oneLine, partName, workHashInput } from '../../shared/parts.js';
import { sha256Hex } from '../../shared/digest.js';
import { incomingPart } from './bundle.js';
import { collectMedia } from './media.js';
import { loadSavesStore } from './saves.js';
import { loadSpiritLibrary } from './spirits.js';
import { loadCurrentLedger } from './store.js';

function originalHash(kind, data) {
  if (kind === 'regex' && data.id === OPENING_REGEX_ID) {
    data = {...data, replace_string:data.replace_string.replace(/预览版 · 开场建档<\/title>/, ' · 开场建档</title>')};
  }
  return sha256Hex(workHashInput(kind,data));
}

async function available(host) {
  const ledger = await loadCurrentLedger(host);
  const bookName = ledger.bookName;
  const baseline = typeof __DAL_WORKSHOP_BASE__ === 'undefined' ? null : __DAL_WORKSHOP_BASE__;
  const installed = Object.values(ledger.installed).filter(x=>!x.paused).flatMap(x=>x.records || []);
  const sources = new Map();
  function add(kind, data, op = 'add', targetKey = '') {
    const name = oneLine(partName(kind, data));
    const id = kind + ':' + sha256Hex(workHashInput(kind, data)).slice(0,24);
    if (name) sources.set(id, {kind,name,data,op,targetKey});
  }
  function compare(kind, data) {
    const key = kind === 'entry' ? data.name : data.id;
    if (installed.some(r=>r.kind === kind && (r.targetKey === key || r.id && r.id === key || r.name === key))) return;
    const updated = ledger.ota?.sourceHashes?.[kind + ':' + key];
    const original = updated || baseline?.[kind]?.[key];
    if (original && original === (updated ? sha256Hex(workHashInput(kind,data)) : originalHash(kind,data))) return;
    add(kind, data, original ? 'replace' : 'add', original ? key : '');
  }
  if (bookName) {
    for (const row of await host.ensureWorldbook(bookName)) {
      if (PROTECTED_OPENING_UIDS.has(Number(row.uid)) || /^(?:\[本局\]|\[手改留档\]|【(?:卸载|热更回退|旧版手改)留档】)/.test(String(row.name || '').trim())) continue;
      if (!baseline && !ledger.ota?.sourceHashes?.['entry:' + row.name] && row.extra?.dal?.book_id === 'dal-card-worldbook') continue;
      compare('entry', normalizeEntry(row));
    }
  }
  for (const row of await host.getCharRegexes()) compare('regex',normalizeRegex(row));
  const ctx = host.win.SillyTavern?.getContext?.();
  const draft = ctx?.chat?.[1]?.extra?.dal_opening?.openingDraft;
  const saves = loadSavesStore(host);
  for (const row of [draft && {name:'本局开局',draft}, saves.last, ...saves.slots]) {
    if (row?.draft && !row.workId) add('save', {name:row.name || '上次开局', draft:row.draft});
  }
  for (const row of loadSpiritLibrary(host)) {
    if (!row.workId && row.spirit) add('spirit', row.spirit);
  }
  const phone = host.win.__DAL_PHONE_WORKSHOP__;
  for (const p of await phone?.list?.() || []) {
    if (['avatar','sticker','phone_preset','theme'].includes(p.kind)) add(p.kind, p.data);
  }
  return {bookName, sources};
}

export async function extractFromCard(host, selection) {
  const {bookName,sources} = await available(host);
  if (!selection) return {bookName, items:Array.from(sources, ([id, {kind,name,op}]) => ({id,kind,name,op}))};
  if (selection.bookName !== bookName) throw new Error('绑定的主书已切换，请重新提取。');
  const parts = [];
  for (const id of new Set(selection.ids || [])) {
    const raw = sources.get(id);
    if (!raw) throw new Error('所选内容已经变动，请刷新后重新选择。');
    if (raw.kind === 'avatar') {
      const phone = host.win.__DAL_PHONE_WORKSHOP__;
      if (phone?.prepareAvatar) raw.data = {...raw.data, image:(await phone.prepareAvatar(raw.data.image)).hash};
    }
    parts.push(raw);
  }
  if (!parts.length) throw new Error('请先勾选要加入草稿的内容。');
  return preparePublishDraft(host,{type:'parts',parts});
}

export async function preparePublishDraft(host, draft) {
  if (draft?.type !== 'parts') return draft || null;
  const parts = draft.parts.map(incomingPart);
  return {type:'parts',parts,...await collectMedia(host,parts,draft)};
}
