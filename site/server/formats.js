import { randomUUID } from 'node:crypto';
import { ENTRY_SCRIPT_ID, ENTRY_SCRIPT_NAME, PROTECTED_OPENING_ENTRY_NAMES } from '../shared/card-catalog.js';
import {
  PartError,
  INVERSE_FIELDS,
  normalizeAvatar,
  normalizeCg,
  normalizeEntry,
  normalizeRegex,
  normalizeSave,
  normalizeScript,
  normalizeSpirit,
  oneLine,
} from '../shared/parts.js';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const positive = v => (typeof v === 'number' && v > 0 ? v : null);
const LOGIC = ['and_any', 'not_all', 'not_any', 'and_all'];
const POSITION = [
  'before_character_definition',
  'after_character_definition',
  'before_author_note',
  'after_author_note',
  'at_depth',
  'before_example_messages',
  'after_example_messages',
  'outlet',
];
const ROLE = ['system', 'user', 'assistant'];

export function rawFromCardBook(entry) {
  const x = isObj(entry.extensions) ? entry.extensions : {};
  return {
    key: entry.keys ?? [],
    keysecondary: entry.secondary_keys || [],
    comment: entry.comment || '',
    content: entry.content ?? '',
    constant: entry.constant || false,
    order: entry.insertion_order ?? 100,
    position: x.position ?? (entry.position === 'before_char' ? 0 : 1),
    excludeRecursion: x.exclude_recursion ?? false,
    preventRecursion: x.prevent_recursion ?? false,
    delayUntilRecursion: x.delay_until_recursion ?? false,
    disable: !entry.enabled,
    addMemo: !!entry.comment,
    probability: x.probability ?? 100,
    useProbability: x.useProbability ?? true,
    depth: x.depth ?? 4,
    selectiveLogic: x.selectiveLogic ?? 0,
    outletName: x.outlet_name ?? '',
    group: x.group ?? '',
    groupOverride: x.group_override ?? false,
    groupWeight: x.group_weight ?? 100,
    scanDepth: x.scan_depth ?? null,
    caseSensitive: x.case_sensitive ?? null,
    matchWholeWords: x.match_whole_words ?? null,
    useGroupScoring: x.use_group_scoring ?? null,
    automationId: x.automation_id ?? '',
    role: x.role ?? 0,
    vectorized: x.vectorized ?? false,
    sticky: x.sticky ?? null,
    cooldown: x.cooldown ?? null,
    delay: x.delay ?? null,
    matchPersonaDescription: x.match_persona_description ?? false,
    matchCharacterDescription: x.match_character_description ?? false,
    matchCharacterPersonality: x.match_character_personality ?? false,
    matchCharacterDepthPrompt: x.match_character_depth_prompt ?? false,
    matchScenario: x.match_scenario ?? false,
    matchCreatorNotes: x.match_creator_notes ?? false,
    triggers: x.triggers || [],
    ignoreBudget: x.ignore_budget ?? false,
  };
}

export function entryFromWorldInfo(raw) {
  return normalizeEntry({
    ...raw,
    name: raw.comment ?? raw.name ?? '',
    enabled: !raw.disable && raw.enabled !== false,
    strategy: {
      type: raw.constant ? 'constant' : raw.vectorized ? 'vectorized' : 'selective',
      keys: raw.key ?? raw.keys ?? [],
      keys_secondary: { logic: LOGIC[raw.selectiveLogic ?? 0] ?? 'and_any', keys: raw.keysecondary ?? [] },
      scan_depth: raw.scanDepth ?? 'same_as_global',
    },
    position: {
      type: POSITION[raw.position ?? 0] ?? 'before_character_definition',
      role: ROLE[raw.role ?? 0] ?? 'system',
      depth: raw.depth ?? 4,
      order: raw.order ?? raw.insertion_order ?? 100,
    },
    content: raw.content ?? '',
    probability: raw.useProbability === false ? 100 : (raw.probability ?? 100),
    recursion: {
      prevent_incoming: !!raw.excludeRecursion,
      prevent_outgoing: !!raw.preventRecursion,
      delay_until: positive(raw.delayUntilRecursion),
    },
    effect: { sticky: positive(raw.sticky), cooldown: positive(raw.cooldown), delay: positive(raw.delay) },
  });
}

export const entryFromCardBook = entry => entryFromWorldInfo(rawFromCardBook(entry));

export function regexFromTavern(r) {
  const placement = Array.isArray(r.placement) ? r.placement : [];
  return normalizeRegex({
    id: r.id,
    script_name: r.scriptName,
    enabled: !r.disabled,
    find_regex: r.findRegex,
    replace_string: r.replaceString,
    trim_strings: r.trimStrings || [],
    source: {
      user_input: placement.includes(1),
      ai_output: placement.includes(2),
      slash_command: placement.includes(3),
      world_info: placement.includes(5),
      reasoning: placement.includes(6),
    },
    destination: { display: !!r.markdownOnly, prompt: !!r.promptOnly },
    run_on_edit: !!r.runOnEdit,
    min_depth: typeof r.minDepth === 'number' ? r.minDepth : null,
    max_depth: typeof r.maxDepth === 'number' ? r.maxDepth : null,
  });
}

function flattenScripts(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!isObj(item)) continue;
    if (item.type === 'folder') out.push(...flattenScripts(item.scripts));
    else out.push(normalizeScript(item));
  }
  return out;
}

function cardScripts(ext) {
  let list = [];
  const th = ext?.tavern_helper;
  if (isObj(th) && Array.isArray(th.scripts)) list = th.scripts;
  else if (Array.isArray(th)) list = th.find(pair => Array.isArray(pair) && pair[0] === 'scripts')?.[1] ?? [];
  else if (Array.isArray(ext?.TavernHelper_scripts)) list = ext.TavernHelper_scripts;
  return flattenScripts(list);
}

export function cardJsonFromPng(buf) {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 8 || SIG.some((b, i) => buf[i] !== b)) return null;
  const found = {};
  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const start = pos + 8;
    if (start + len > buf.length) break;
    if (type === 'tEXt') {
      const data = buf.subarray(start, start + len);
      const zero = data.indexOf(0);
      if (zero > 0) {
        const keyword = data.toString('latin1', 0, zero).toLowerCase();
        if (keyword === 'ccv3' || keyword === 'chara') found[keyword] = data.toString('latin1', zero + 1);
      }
    }
    if (type === 'IEND') break;
    pos = start + len + 4;
  }
  const b64 = found.ccv3 ?? found.chara;
  if (!b64) return null;
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

export function allCardScripts(card) {
  const d = isObj(card?.data) ? card.data : card;
  return cardScripts(d?.extensions);
}

export function partsFromCard(card) {
  const d = isObj(card.data) ? card.data : card;
  const book = isObj(d.character_book) && Array.isArray(d.character_book.entries) ? d.character_book.entries : [];
  return {
    name: oneLine(d.name, 200),
    entries: book
      .filter(e => !PROTECTED_OPENING_ENTRY_NAMES.has(String(e?.comment ?? '').trim()))
      .map(entryFromCardBook),
    regexes: (Array.isArray(d.extensions?.regex_scripts) ? d.extensions.regex_scripts : []).map(regexFromTavern),
    scripts: cardScripts(d.extensions).filter(s => s.id !== ENTRY_SCRIPT_ID && s.name !== ENTRY_SCRIPT_NAME),
  };
}

const looksLikeCard = o =>
  isObj(o) &&
  (o.spec === 'chara_card_v3' ||
    o.spec === 'chara_card_v2' ||
    (isObj(o.data) && ('first_mes' in o.data || 'character_book' in o.data)) ||
    ('first_mes' in o && 'name' in o));
const looksLikeSpiritPack = o =>
  isObj(o) &&
  (o.format === '约战精灵包' ||
    o.格式 === '约战精灵包' ||
    Array.isArray(o.spirits) ||
    (('name' in o || '姓名' in o) && ('angel' in o || 'codename' in o || 'dress' in o || 'ability' in o ||
      '魔王' in o || Object.entries(INVERSE_FIELDS).some(([k, label]) => k in o || label in o)) && !('content' in o)));
const looksLikeSavePack = o =>
  isObj(o) &&
  (o.format === '约战开局存档' ||
    o.格式 === '约战开局存档' ||
    Array.isArray(o.saves) ||
    (isObj(o.draft) && o.draft.schemaVersion === 8) ||
    (isObj(o.草稿) && o.草稿.schemaVersion === 8));
const looksLikeArtPack = o => isObj(o) && (o.format === '约战图包' || Array.isArray(o.avatars) || Array.isArray(o.cgs));
const looksLikeTavernRegex = o => isObj(o) && 'findRegex' in o && 'scriptName' in o;
const looksLikeHelperRegex = o => isObj(o) && 'find_regex' in o && 'script_name' in o;
const looksLikeScript = o => isObj(o) && (o.type === 'script' || o.type === 'folder') && ('content' in o || 'scripts' in o);
const looksLikeHelperEntry = o => isObj(o) && isObj(o.strategy) && 'content' in o;
const looksLikeRawEntry = o =>
  isObj(o) &&
  typeof o.content === 'string' &&
  ('key' in o || 'comment' in o || 'uid' in o || 'keys' in o || 'constant' in o || 'selective' in o || 'insertion_order' in o);
const looksLikeWorkshopBundle = o => isObj(o) && Array.isArray(o.parts) && o.parts.some(p => isObj(p) && 'kind' in p && 'data' in p);

function convertAnyEntry(e) {
  if (looksLikeHelperEntry(e)) return normalizeEntry(e);
  if ('keys' in e && !('key' in e)) return entryFromCardBook(e);
  return entryFromWorldInfo(e);
}

export function parseUpload(buf, filename = '') {
  let json;
  const fromPng = cardJsonFromPng(buf);
  if (fromPng) json = fromPng;
  else {
    const text = buf.toString('utf8').replace(/^\uFEFF/, '');
    try {
      json = JSON.parse(text);
    } catch {
      throw new PartError('无法识别文件：请上传有效的 JSON 文件或角色卡 PNG');
    }
  }

  const out = {
    type: 'unknown',
    name: oneLine(filename.replace(/\.(json|png)$/i, ''), 200),
    summary: '',
    spirits: [],
    saves: [],
    avatars: [],
    cgs: [],
    entries: [],
    regexes: [],
    scripts: [],
  };

  if (looksLikeSpiritPack(json) || (Array.isArray(json) && json.length && json.every(looksLikeSpiritPack))) {
    out.type = 'spirit';
    if (Array.isArray(json)) {
      out.spirits = json.map(normalizeSpirit);
    } else if (Array.isArray(json.spirits)) {
      out.name = oneLine(json.title ?? json.name ?? out.name, 200);
      out.summary = oneLine(json.summary ?? '', 120);
      out.spirits = json.spirits.map(normalizeSpirit);
    } else {
      const sp = normalizeSpirit(json);
      out.name = sp.name;
      out.spirits = [sp];
    }
  } else if (looksLikeSavePack(json) || (Array.isArray(json) && json.length && json.every(looksLikeSavePack))) {
    out.type = 'save';
    if (Array.isArray(json)) out.saves = json.map(normalizeSave);
    else if (Array.isArray(json.saves)) {
      out.name = oneLine(json.title ?? json.name ?? out.name, 200);
      out.saves = json.saves.map(normalizeSave);
    } else {
      const sv = normalizeSave(json);
      out.name = sv.name;
      out.saves = [sv];
    }
  } else if (looksLikeArtPack(json)) {
    out.type = 'art';
    out.name = oneLine(json.title ?? json.name ?? out.name, 200);
    if (Array.isArray(json.avatars)) out.avatars = json.avatars.map(normalizeAvatar);
    if (Array.isArray(json.cgs)) out.cgs = json.cgs.map((c, i) => normalizeCg(c, i));
  } else if (looksLikeCard(json)) {
    out.type = 'card';
    Object.assign(out, partsFromCard(json));
  } else if (looksLikeWorkshopBundle(json)) {
    out.type = 'bundle';
    out.name = oneLine(json.work?.title ?? json.title ?? out.name, 200);
    out.summary = oneLine(json.work?.summary ?? json.summary ?? '', 140);
    for (const p of json.parts) {
      if (!isObj(p) || p.op === 'disable' || !p.data) continue;
      if (p.kind === 'spirit') out.spirits.push(normalizeSpirit(p.data));
      else if (p.kind === 'save') out.saves.push(normalizeSave(p.data));
      else if (p.kind === 'avatar') out.avatars.push(normalizeAvatar(p.data));
      else if (p.kind === 'cg') out.cgs.push(normalizeCg(p.data, out.cgs.length));
      else if (p.kind === 'entry') out.entries.push(normalizeEntry(p.data));
      else if (p.kind === 'regex') out.regexes.push(normalizeRegex(p.data));
      else if (p.kind === 'script') out.scripts.push(normalizeScript(p.data));
    }
  } else if (isObj(json) && (isObj(json.entries) || Array.isArray(json.entries))) {
    out.type = 'worldbook';
    out.name = oneLine(json.name ?? out.name, 200);
    const list = Array.isArray(json.entries) ? json.entries : Object.values(json.entries);
    out.entries = list
      .filter(isObj)
      .filter(e => !PROTECTED_OPENING_ENTRY_NAMES.has(String(e.comment ?? e.name ?? '').trim()))
      .map(convertAnyEntry);
    if (out.entries.length === 1 && (!json.name || out.name === 'upload') && out.entries[0].name) {
      out.name = out.entries[0].name;
    }
  } else if (looksLikeHelperEntry(json) || looksLikeRawEntry(json)) {
    out.type = 'worldbook';
    const single = convertAnyEntry(json);
    if (!PROTECTED_OPENING_ENTRY_NAMES.has(single.name)) {
      out.entries = [single];
    }
    if ((!out.name || out.name === 'upload') && single.name) {
      out.name = single.name;
    }
  } else if (Array.isArray(json) && json.length && json.every(e => looksLikeHelperEntry(e) || looksLikeRawEntry(e))) {
    out.type = 'worldbook';
    out.entries = json
      .filter(e => !PROTECTED_OPENING_ENTRY_NAMES.has(String(e.comment ?? e.name ?? '').trim()))
      .map(convertAnyEntry);
    if (out.entries.length === 1 && (!out.name || out.name === 'upload') && out.entries[0].name) {
      out.name = out.entries[0].name;
    }
  } else if (looksLikeTavernRegex(json) || looksLikeHelperRegex(json) || (Array.isArray(json) && json.length && json.every(o => looksLikeTavernRegex(o) || looksLikeHelperRegex(o)))) {
    out.type = 'regex';
    const list = Array.isArray(json) ? json : [json];
    out.regexes = list.map(o => (looksLikeTavernRegex(o) ? regexFromTavern(o) : normalizeRegex(o)));
  } else if (looksLikeScript(json) || (Array.isArray(json) && json.length && json.every(looksLikeScript))) {
    out.type = 'script';
    out.scripts = flattenScripts(Array.isArray(json) ? json : [json]).filter(
      s => s.id !== ENTRY_SCRIPT_ID && s.name !== ENTRY_SCRIPT_NAME,
    );
  } else {
    throw new PartError('无法识别该 JSON 结构：支持约战精灵包、开局存档、世界书、正则、酒馆助手脚本或角色卡');
  }

  for (const r of out.regexes) r.id ??= randomUUID();
  for (const s of out.scripts) s.id ??= randomUUID();

  const total =
    out.spirits.length +
    out.saves.length +
    out.avatars.length +
    out.cgs.length +
    out.entries.length +
    out.regexes.length +
    out.scripts.length;
  if (!total) throw new PartError('文件中没有可提取的有效部件');
  return out;
}
