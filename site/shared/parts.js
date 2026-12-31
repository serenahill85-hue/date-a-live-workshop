// 发布台、服务端与卡内入口共用部件契约。
import {
  BUILTIN_AVATARS,
  BUILTIN_CANON_NAMES,
  BUILTIN_MAP_COVERS,
  BUILTIN_SPIRITS,
  CORE_RULE_ENTRY_NAMES,
  CORE_SCRIPT_IDS,
  CORE_SCRIPT_NAMES,
  ENTRY_SCRIPT_ID,
  ENTRY_SCRIPT_NAME,
  OPENING_REGEX_ID,
  OPENING_REGEX_NAME,
  PROTECTED_OPENING_ENTRY_NAMES,
  REPLACE_ONLY_ENTRY_NAMES,
} from './card-catalog.js';
import { analyzeCode } from './codeflags.js';
import { sharePreset } from './phone-preset-share.js';
import { normalizeLore } from './session-lore.js';

export const KINDS = ['spirit', 'save', 'avatar', 'cg', 'entry', 'regex', 'script',
  'standee', 'scene', 'audio', 'phone_preset', 'sticker', 'theme', 'story_pack'];
export const OPS = ['add', 'replace', 'disable'];

export const KIND_OPS = {
  spirit: ['add'],
  save: ['add'],
  avatar: ['add', 'replace'],
  cg: ['add', 'replace'],
  entry: ['add', 'replace', 'disable'],
  regex: ['add', 'replace', 'disable'],
  script: ['add', 'replace', 'disable'],
  // 图层由角色、地点或曲目等业务键覆盖，原版素材本身始终保留。
  standee: ['add'],
  scene: ['add'],
  audio: ['add'],
  phone_preset: ['add'],
  sticker: ['add'],
  theme: ['add'],
  story_pack: ['add'],
};

export const KIND_LABEL = {
  spirit: '角色',
  save: '存档',
  avatar: '头像',
  cg: '插画',
  entry: '条目',
  regex: '正则',
  script: '脚本',
  standee: '立绘与特写',
  scene: '场景',
  audio: '配乐与音效',
  phone_preset: '手机预设',
  sticker: '表情',
  theme: '手机主题',
  story_pack: '奇遇',
};

export const OP_LABEL = {
  add: '新添',
  replace: '替换',
  disable: '停用',
};

export const SECTION_ORDER = ['spirit', 'art', 'media', 'phone', 'save', 'worldbook'];
export const SECTION_LABEL = {
  spirit: '角色',
  art: '立绘与图包',
  media: '场景与音画',
  phone: '小手机',
  save: '开局与奇遇',
  worldbook: '世界书与脚本',
};

export const KIND_SECTION = {
  spirit: 'spirit',
  save: 'save',
  avatar: 'art',
  cg: 'art',
  entry: 'worldbook',
  regex: 'worldbook',
  script: 'worldbook',
  standee: 'art',
  scene: 'media',
  audio: 'media',
  phone_preset: 'phone',
  sticker: 'phone',
  theme: 'phone',
  story_pack: 'save',
};

export const COMMON_TAGS = ['Gal立绘', '换装', '反转', '日常甜向', '战斗扩展', '小手机预设', '表情包', '奇遇', '多角色'];
export const EXPRESSION_IDS = ['normal', 'smile', 'shy', 'angry', 'rage', 'sad', 'surprised', 'smug'];

export const WB_CATEGORIES = ['角色与能力', '剧情', '地点与设定', '其他'];

export const POWER_TIERS = ['', 'E', 'D', 'C', 'B-A', 'AA-AAA', 'S'];
export const ROMANCE_STAGES = ['陌生', '戒备', '相识', '熟络', '心动', '告白', '恋人'];
export const CG_RATINGS = ['safe', 'ecchi', 'nsfw'];

export const LIMITS = {
  name: 200,
  keys: 500,
  entryContent: 10_000_000,
  regexFind: 200_000,
  regexReplace: 20_000_000,
  scriptContent: 100_000_000,
  scriptData: 10_000_000,
  spiritText: 4_000,
};

export class PartError extends Error {}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const HASH64 = /^[0-9a-f]{64}$/;

export function oneLine(v, max = 200) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function text(v, max, what) {
  const s = v == null ? '' : typeof v === 'string' ? v : String(v);
  if (s.length > max) throw new PartError(`${what}超过长度上限（${s.length} > ${max}）`);
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

function noTemplateMacro(s, what) {
  if (/\{\{(?!\s*(?:user|char)\s*\}\})|<%/i.test(s) || analyzeCode('entry', { content: s }).flag !== 'none') {
    throw new PartError(`${what}不能包含脚本或模板指令，可以用 {{user}}、{{char}}、<user> 和 <char>`);
  }
  return s;
}

function int(v, min, max, fallback) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

const positiveOrNull = v => {
  const n = int(v, 0, 1_000_000, 0);
  return n > 0 ? n : null;
};

/** 世界书条目分类（用于筛选） */
export function categorizeEntry(name) {
  const s = String(name ?? '').trim();
  if (/^\[(?:角色|能力)\]/.test(s)) return '角色与能力';
  if (/^\[剧情\]/.test(s)) return '剧情';
  if (/^\[(?:地点|设定|武装|组织)\]/.test(s)) return '地点与设定';
  return '其他';
}

// 工坊与官方更新两个入口不能由作品包提供、改写或停用。
export function protectedScript(id, name) {
  for (const value of [id,name]) {
    const key = String(value || '').trim();
    if (key === ENTRY_SCRIPT_ID || key === ENTRY_SCRIPT_NAME) return ENTRY_SCRIPT_NAME;
    if (key === 'dal-updater-v1' || key === '约战 · 在线更新') return '约战 · 在线更新';
  }
  return '';
}

export function checkTargetGuard(kind, op, nameOrId, altName = '') {
  if (kind === 'entry') {
    const nm = String(nameOrId ?? '').trim();
    const reserved = [nm, String(altName ?? '').trim()].find(name => PROTECTED_OPENING_ENTRY_NAMES.has(name) || /^\[本局\]/.test(name));
    if (reserved) {
      throw new PartError(`「${reserved}」属于本局动态预留槽，工坊作品不能新增、替换或停用它`);
    }
    if (op === 'disable' && REPLACE_ONLY_ENTRY_NAMES.has(nm)) {
      throw new PartError(`「${nm}」由原卡按剧情路线动态开关，只允许替换正文，不能停用`);
    }
  }
  if (kind === 'script') {
    const reserved = protectedScript(nameOrId,altName);
    if (reserved) throw new PartError(`不能新增、替换或停用「${reserved}」入口脚本本身`);
  }
}

/** 是否触碰了核心引擎条目/脚本/开场正则（用于在导入确认框显著标黄提醒） */
export function isCoreTarget(kind, op, targetKey, targetName = '') {
  if (op === 'add') return false;
  if (kind === 'entry') return CORE_RULE_ENTRY_NAMES.has(targetKey) || CORE_RULE_ENTRY_NAMES.has(targetName);
  if (kind === 'script') return CORE_SCRIPT_IDS.has(targetKey) || CORE_SCRIPT_NAMES.has(targetName) || CORE_SCRIPT_NAMES.has(targetKey);
  if (kind === 'regex') return targetKey === OPENING_REGEX_ID || targetName === OPENING_REGEX_NAME;
  return false;
}

export const avatarKey = (roleName, variant = '') => `${oneLine(roleName, 48)}|${oneLine(variant, 24)}`;

// --- 1. 原创精灵（spirit） ---
// Optional v1 extension. Legacy records omit the entire block, including the default form.
export const INVERSE_FIELDS = {
  demon: '魔王名称', demonAbility: '魔王权能', inverseDress: '反转灵装',
  inversePersonality: '反转人格', inverseTrigger: '反转诱因', demonLimit: '反转限制与代价',
};
export const INVERSE_TIERS = ['', 'SS', 'SSS'];

export function normalizeInverse(raw) {
  const out = {};
  for (const [k, label] of Object.entries(INVERSE_FIELDS)) {
    const source = raw[k] ?? raw[label] ?? (k === 'demon' ? raw.魔王 : '');
    if (source == null || source === '') continue;
    if (typeof source !== 'string') throw new PartError(label + '须为纯文字');
    const value = noTemplateMacro(text(source, k === 'demon' ? 48 : LIMITS.spiritText, label).trim(), label);
    if (value) out[k] = k === 'demon' ? oneLine(value, 48) : value;
  }
  const tier = raw.inversePowerTier ?? raw.反转战力;
  if (tier && INVERSE_TIERS.includes(tier)) out.inversePowerTier = tier;
  const form = raw.startForm ?? raw.开局形态;
  if (form === 'inverse' || form === '反转状态' || form === '反转') out.startForm = 'inverse';
  return out;
}

// 与角色卡 opening-seed.js 的角色变量键保持一致。角色库和上传入口共用。
export function checkSpiritName(name) {
  if (typeof name !== 'string' || !name || name.trim() !== name ||
      /^_|^\d+$|^\.{1,2}$|^(?:prototype|constructor)$|["\\\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(name)) {
    throw new PartError('角色姓名不能是纯数字、保留字段、以下划线开头，或含双引号、反斜线和控制字符。');
  }
}

export function normalizeSpirit(raw) {
  if (!isObj(raw)) throw new PartError('角色资料格式不对');
  const name = noTemplateMacro(oneLine(raw.name ?? raw.姓名, 24), '角色姓名');
  if (!name) throw new PartError('请填写角色姓名');
  checkSpiritName(raw.name ?? raw.姓名);
  checkSpiritName(name);
  if (BUILTIN_CANON_NAMES.has(name)) {
    throw new PartError(`原创精灵不能与原作角色「${name}」重名（如需修改原作角色请使用世界书替换或头像包）`);
  }
  const fields = {
    codename: noTemplateMacro(oneLine(raw.codename ?? raw.识别代号, 32), '识别代号'),
    angel: noTemplateMacro(oneLine(raw.angel ?? raw.天使名称 ?? raw.天使, 48), '天使名称'),
    dress: noTemplateMacro(oneLine(raw.dress ?? raw.灵装描述 ?? raw.灵装, 80), '灵装描述'),
    appearance: noTemplateMacro(text(raw.appearance ?? raw.外貌, LIMITS.spiritText, '外貌').trim(), '外貌'),
    personality: noTemplateMacro(text(raw.personality ?? raw.性格, LIMITS.spiritText, '性格').trim(), '性格'),
    background: noTemplateMacro(text(raw.background ?? raw.背景, LIMITS.spiritText, '背景').trim(), '背景'),
    ability: noTemplateMacro(text(raw.ability ?? raw.核心能力 ?? raw.能力, LIMITS.spiritText, '核心能力').trim(), '核心能力'),
    limit: noTemplateMacro(text(raw.limit ?? raw.限制或代价 ?? raw.代价, LIMITS.spiritText, '限制或代价').trim(), '限制或代价'),
  };
  const inverse = normalizeInverse(raw);
  if (![fields.appearance, fields.personality, fields.background, fields.ability, fields.limit].some(Boolean)
      && !Object.keys(INVERSE_FIELDS).some(key => inverse[key])) {
    throw new PartError(`角色「${name}」至少需要填写一项设定（外貌、性格、背景、能力、限制或反转设定）`);
  }
  const powerTier = POWER_TIERS.includes(String(raw.powerTier ?? '')) ? String(raw.powerTier ?? '') : '';
  const encounter = ['s1', 's2', 's3'].includes(String(raw.encounter ?? '')) ? String(raw.encounter) : '';
  const aliases = noTemplateMacro(oneLine(raw.aliases ?? raw.别称 ?? '', 120), '别称');

  let avatar = '';
  const rawAv = String(raw.avatar ?? raw.图 ?? '').trim().replace(/^avatar:/, '');
  if (HASH64.test(rawAv.toLowerCase())) avatar = rawAv.toLowerCase();
  else if (/^preset:[a-z0-9_-]{1,64}$/i.test(rawAv)) avatar = rawAv;

  return {
    name,
    ...fields,
    ...inverse,
    powerTier,
    encounter,
    aliases,
    avatar,
  };
}

// --- 2. 开局存档（save） ---
export function sanitizeDraftForPublish(rawDraft) {
  if (!isObj(rawDraft)) throw new PartError('存档草稿格式不对');
  const d = JSON.parse(JSON.stringify(rawDraft));
  delete d._savedAt;
  delete d.ignoredSpinoffs;
  d.schemaVersion = 8;
  d.extraLore = normalizeLore(d.extraLore);
  // Save parts travel as data, without a separate script consent step.
  for (const key of ['playerSupplement','worldSupplement']) {
    if (typeof d[key] !== 'string' || !d[key].trim()) delete d[key];
    else noTemplateMacro(d[key], '本局补充');
  }
  for (const row of d.extraLore) {
    for (const value of [row.title, ...row.keys, row.content]) noTemplateMacro(value, '开局词条');
  }
  // Only the selected scene belongs in a shared start. Do not carry the
  // editor's alternate identities, local Persona or discarded writing.
  // 普通开局只有这四类资料用到对象或数组，编辑缓存和插件附加数据留在本机。
  for (const [key, value] of Object.entries(d)) {
    if (value && typeof value === 'object' && !['playerSpirit','customSpirits','freeBackgrounds','extraLore'].includes(key)) delete d[key];
  }
  delete d.npcEditor;
  delete d.existingPlayer;
  if (d.playerKind && d.playerKind !== 'custom') delete d.playerSpirit;
  if (d.identity !== 'free') delete d.background;
  if (d.scene !== 'free') {
    for (const key of ['freeDate','freeTime','freePlace','freeMode','freeText','openingOutline']) delete d[key];
  } else {
    delete d.customDate;
    if (d.freeMode === 'outline') delete d.freeText;
    else delete d.openingOutline;
  }
  if (!d.customDate) delete d.presetDate;
  if (!d.customHistory) delete d.historyText;
  if (d.anchor === false) { delete d.routeStart; delete d.routeEvent; }
  const named = d.nameOverride && d.nameOverride !== '{{user}}';
  if (d.playerKind !== 'canon' && !['shido-self', 'shiori-self'].includes(d.identity)) {
    d.nameOverride = named ? d.nameOverride : '';
    d.name = d.nameOverride || '{{user}}';
    if (d.playerKind === 'custom' && isObj(d.playerSpirit)) d.playerSpirit.name = d.name;
  }
  // 清理仅属于本机 IndexedDB 的私有临时头像引用（保留 preset:* 与随包分发的工坊头像）
  if (typeof d.playerAvatar === 'string' && /^avatar:r-/.test(d.playerAvatar)) d.playerAvatar = '';
  if (isObj(d.playerSpirit)) {
    // Never apply NPC name restrictions to the player of a saved opening.
    const inverse = normalizeInverse(d.playerSpirit);
    for (const key of [...Object.keys(INVERSE_FIELDS), ...Object.values(INVERSE_FIELDS),
      'inversePowerTier', 'startForm', '反转战力', '开局形态', '魔王']) delete d.playerSpirit[key];
    Object.assign(d.playerSpirit, inverse);
  }
  if (Array.isArray(d.customSpirits)) {
    // Reserve every supplied ID before filling gaps in old imported drafts.
    // Otherwise generating oc-5 for a missing ID may move the encounter target.
    const validId = id => typeof id === 'string' && /^oc-[1-9]\d{0,8}$/.test(id);
    const ids = new Set();
    for (const sp of d.customSpirits) if (validId(sp?.id)) {
      if (ids.has(sp.id)) throw new PartError('开局存档的原创角色标识重复');
      ids.add(sp.id);
    }
    let nextId = 1;
    d.customSpirits = d.customSpirits.map((sp,i) => {
      const norm = normalizeSpirit(sp);
      let id = sp?.id;
      if (!validId(id)) {
        id = 'oc-' + (i+1);
        while (ids.has(id)) id = 'oc-' + nextId++;
        ids.add(id);
      }
      return {
        id,
        ...norm,
        avatar: norm.avatar ? (HASH64.test(norm.avatar) ? `avatar:${norm.avatar}` : norm.avatar) : '',
      };
    });
  } else {
    d.customSpirits = [];
  }
  return d;
}

export function normalizeSave(raw) {
  if (!isObj(raw)) throw new PartError('开局存档格式不对');
  const name = oneLine(raw.name ?? raw.名, 48) || '未命名开局存档';
  const draft = sanitizeDraftForPublish(raw.draft ?? raw.草稿);
  if (!['男', '女'].includes(draft.gender) && draft.playerKind !== 'canon') {
    throw new PartError(`存档「${name}」缺少有效的性别选择`);
  }
  if (!['shido-in', 'shiori-in', 'none'].includes(draft.world)) {
    throw new PartError(`存档「${name}」缺少有效的世界原主角设置`);
  }
  return { name, draft };
}

// --- 3. 角色头像（avatar） ---
export function normalizeAvatar(raw) {
  if (!isObj(raw)) throw new PartError('头像格式不对');
  const roleName = oneLine(raw.roleName ?? raw.全名, 48);
  if (!roleName) throw new PartError('头像必须填写角色姓名');
  const variant = oneLine(raw.variant ?? raw.变体 ?? '', 24);
  const image = String(raw.image ?? raw.图 ?? '').trim().toLowerCase();
  if (!HASH64.test(image)) throw new PartError(`角色「${roleName}」的头像文件尚未上传成功`);
  return { roleName, variant, image };
}

// --- 4. 插画与小手机相册（cg） ---
function slugifyRoleKey(roleName, rawKey) {
  const clean = String(rawKey ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (clean) return clean.slice(0, 24);
  // 匹配内置精灵色表或生成稳定简码
  const hitIdx = BUILTIN_SPIRITS.findIndex(s => s.name === roleName);
  if (hitIdx >= 0) return `sp_${hitIdx}`;
  let h = 2166136261;
  for (let i = 0; i < roleName.length; i++) h = Math.imul(h ^ roleName.charCodeAt(i), 16777619);
  return `oc_${(h >>> 0).toString(16)}`;
}

export function normalizeCg(raw, idx = 0) {
  if (!isObj(raw)) throw new PartError('插画/相册格式不对');
  const roleName = oneLine(raw.roleName ?? raw.角色 ?? raw.全名, 48);
  if (!roleName) throw new PartError(`第 ${idx + 1} 张插画缺少角色姓名`);
  const title = oneLine(raw.title ?? raw.标题, 40);
  if (!title) throw new PartError(`角色「${roleName}」的插画缺少标题`);
  const kind = raw.kind === 'sp' ? 'sp' : 'cg';
  const stageMin = ROMANCE_STAGES.includes(raw.stageMin) ? raw.stageMin : '相识';
  const rating = CG_RATINGS.includes(raw.rating) ? raw.rating : 'safe';
  const publicSocial = kind === 'sp' && rating === 'safe' ? raw.publicSocial !== false : false;
  const cue = noTemplateMacro(oneLine(raw.cue ?? raw.画面描述 ?? title, 200), '画面描述');
  const image = String(raw.image ?? raw.图 ?? '').trim().toLowerCase();
  if (!HASH64.test(image)) throw new PartError(`插画「${title}」的图片文件尚未上传成功`);

  const roleKey = slugifyRoleKey(roleName, raw.roleKey);
  const rawScene = String(raw.sceneId ?? '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  const sceneId = rawScene || `${kind.toUpperCase()}-${image.slice(0, 8)}`;
  const id = typeof raw.id === 'string' && /^[a-z0-9_]+\.[A-Za-z0-9_-]+$/.test(raw.id)
    ? raw.id
    : `${roleKey}.${sceneId}`;
  const width = int(raw.width, 64, 4096, kind === 'sp' ? 768 : 1280);
  const height = int(raw.height, 64, 4096, kind === 'sp' ? 1024 : 720);

  return {
    id,
    roleKey,
    roleName,
    sceneId,
    kind,
    title,
    stageMin,
    rating,
    publicSocial,
    cue,
    image,
    width,
    height,
  };
}

// --- 5. 世界书条目（entry） ---
export const LOGIC = ['and_any', 'not_all', 'not_any', 'and_all'];
export const POSITION = [
  'before_character_definition',
  'after_character_definition',
  'before_author_note',
  'after_author_note',
  'at_depth',
  'before_example_messages',
  'after_example_messages',
  'outlet',
];
export const ROLE = ['system', 'user', 'assistant'];

export const ENTRY_EXTRA_DEFAULTS = {
  addMemo: true,
  matchPersonaDescription: false,
  matchCharacterDescription: false,
  matchCharacterPersonality: false,
  matchCharacterDepthPrompt: false,
  matchScenario: false,
  matchCreatorNotes: false,
  group: '',
  groupOverride: false,
  groupWeight: 100,
  caseSensitive: null,
  matchWholeWords: null,
  useGroupScoring: null,
  automationId: '',
  ignoreBudget: false,
  outletName: '',
  triggers: [],
  characterFilter: { isExclude: false, names: [], tags: [] },
};

const strList = (v, max) => (Array.isArray(v) ? v : []).map(x => String(x ?? '')).filter(Boolean).slice(0, max);

function normalizeExtras(e) {
  const out = {};
  for (const [k, d] of Object.entries(ENTRY_EXTRA_DEFAULTS)) {
    const v = e[k];
    if (k === 'characterFilter') {
      const cf = isObj(v) ? v : {};
      out[k] = { isExclude: !!cf.isExclude, names: strList(cf.names, 200), tags: strList(cf.tags, 200) };
    } else if (k === 'triggers') {
      out[k] = strList(v, 20);
    } else if (k === 'groupWeight') {
      out[k] = int(v, 0, 1_000_000, d);
    } else if (typeof d === 'string') {
      out[k] = v == null ? d : String(v).slice(0, 1000);
    } else if (d === null) {
      out[k] = v === true ? true : v === false ? false : null;
    } else {
      out[k] = v == null ? d : !!v;
    }
  }
  return out;
}

const keyList = v =>
  (Array.isArray(v) ? v : [])
    .map(k => (k instanceof RegExp ? String(k) : String(k ?? '')))
    .filter(k => k.trim())
    .slice(0, LIMITS.keys);

function secondaryKeys(e) {
  const second = e.strategy?.keys_secondary ?? e.strategy?.secondary_keys;
  return keyList(Array.isArray(second) ? second : second?.keys ?? e.keysecondary ?? e.secondary_keys);
}

export function normalizeEntry(e) {
  if (!isObj(e)) throw new PartError('世界书条目格式不对');
  const s = isObj(e.strategy) ? e.strategy : {};
  const second = isObj(s.keys_secondary) ? s.keys_secondary : {};
  const p = isObj(e.position) ? e.position : {};
  const r = isObj(e.recursion) ? e.recursion : {};
  const f = isObj(e.effect) ? e.effect : {};
  const content = text(e.content, LIMITS.entryContent, '条目正文');
  const name = oneLine(e.name ?? e.comment, LIMITS.name) || oneLine(content, 24) || '未命名条目';
  return {
    ...normalizeExtras(e),
    name,
    enabled: e.enabled !== false,
    strategy: {
      type: ['constant', 'selective', 'vectorized'].includes(s.type) ? s.type : 'selective',
      keys: keyList(s.keys ?? e.key ?? e.keys),
      keys_secondary: { logic: LOGIC.includes(second.logic) ? second.logic : 'and_any', keys: secondaryKeys(e) },
      scan_depth: s.scan_depth == null || s.scan_depth === 'same_as_global' ? 'same_as_global' : int(s.scan_depth, 0, 1000, 'same_as_global'),
    },
    position: {
      type: POSITION.includes(p.type) ? p.type : 'before_character_definition',
      role: ROLE.includes(p.role) ? p.role : 'system',
      depth: int(p.depth, 0, 10_000, 4),
      order: int(p.order ?? e.insertion_order, -1_000_000, 1_000_000, 100),
    },
    content,
    probability: int(e.probability, 0, 100, 100),
    recursion: {
      prevent_incoming: !!r.prevent_incoming,
      prevent_outgoing: !!r.prevent_outgoing,
      delay_until: r.delay_until == null || r.delay_until === false ? null : int(r.delay_until, 1, 100, 1),
    },
    effect: { sticky: positiveOrNull(f.sticky), cooldown: positiveOrNull(f.cooldown), delay: positiveOrNull(f.delay) },
  };
}

// --- 6. 局部正则（regex） ---
export function normalizeRegex(r) {
  if (!isObj(r)) throw new PartError('正则格式不对');
  const src = isObj(r.source) ? r.source : { ai_output: true };
  const dst = isObj(r.destination) ? r.destination : { display: false, prompt: false };
  const depth = v => (v == null || v === '' ? null : int(v, -1, 1_000_000, null));
  return {
    id: typeof r.id === 'string' && r.id.trim() ? oneLine(r.id, 100) : null,
    script_name: oneLine(r.script_name ?? r.scriptName, LIMITS.name) || '未命名正则',
    enabled: r.enabled !== false && r.disabled !== true,
    find_regex: text(r.find_regex ?? r.findRegex, LIMITS.regexFind, '查找正则'),
    replace_string: text(r.replace_string ?? r.replaceString, LIMITS.regexReplace, '替换内容'),
    trim_strings: (Array.isArray(r.trim_strings ?? r.trimStrings) ? (r.trim_strings ?? r.trimStrings) : []).map(String).filter(Boolean).slice(0, 100),
    source: {
      user_input: !!src.user_input,
      ai_output: !!src.ai_output,
      slash_command: !!src.slash_command,
      world_info: !!src.world_info,
      reasoning: !!src.reasoning,
    },
    destination: { display: !!dst.display, prompt: !!dst.prompt },
    run_on_edit: !!(r.run_on_edit ?? r.runOnEdit),
    min_depth: depth(r.min_depth ?? r.minDepth),
    max_depth: depth(r.max_depth ?? r.maxDepth),
  };
}

// --- 7. 酒馆助手脚本（script） ---
// randomUUID is unavailable on many LAN / WebView origins. getRandomValues
// works there as well. Keep valid author IDs, including non-UUID script IDs.
export function scriptId(value) {
  const id=typeof value==='string' && oneLine(value,100);
  if (id && id!=='null')return id;
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('');
}

export function normalizeScript(s) {
  if (!isObj(s)) throw new PartError('脚本格式不对');
  const button = isObj(s.button) ? s.button : {};
  const data = isObj(s.data) ? s.data : {};
  if (JSON.stringify(data).length > LIMITS.scriptData) throw new PartError('脚本携带的 data 数据超过上限');
  return {
    type: 'script',
    enabled: s.enabled !== false,
    name: oneLine(s.name, LIMITS.name) || '未命名脚本',
    id: scriptId(s.id),
    content: text(s.content, LIMITS.scriptContent, '脚本内容'),
    info: text(s.info, 50_000, '脚本说明'),
    button: {
      enabled: button.enabled !== false,
      buttons: (Array.isArray(button.buttons) ? button.buttons : [])
        .filter(isObj)
        .map(b => ({ name: oneLine(b.name, 100), visible: b.visible !== false }))
        .filter(b => b.name)
        .slice(0, 50),
    },
    data,
    export_with: { data: s.export_with?.data !== false, button: s.export_with?.button !== false },
  };
}

// --- 8～14. 剧场、小手机与奇遇 ---
const listOfNames = value => [...new Set((Array.isArray(value) ? value : String(value || '').split(/[,，、\n]/))
  .map(item => oneLine(item, 80)).filter(Boolean))].slice(0, 40);
const ratingOf = raw => CG_RATINGS.includes(raw.rating) ? raw.rating : 'safe';
const assetId = (value, fallback) => {
  const id = oneLine(value, 64).replace(/[^a-zA-Z0-9\u3400-\u9fff._-]+/g, '-').replace(/^-+|-+$/g, '');
  return id && !['.', '..', '__proto__', 'constructor', 'prototype'].includes(id) ? id : fallback;
};
function imageHash(value, label, optional = false) {
  const s = String(value || '').trim().toLowerCase();
  if (!s && optional) return '';
  if (!HASH64.test(s)) throw new PartError(`${label}需要一张随包上传的图片`);
  return s;
}

export function normalizeStandee(raw) {
  const character = oneLine(raw.character ?? raw.roleName, 48);
  if (!character) throw new PartError('请填写立绘所属角色');
  const images = { normal: imageHash(raw.images?.normal || raw.normal || raw.image, '常态立绘或特写') };
  for (const id of EXPRESSION_IDS.slice(1)) {
    if (raw.images?.[id]) images[id] = imageHash(raw.images[id], '表情差分');
  }
  const width = int(raw.width, 1, 8192, 1024);
  const height = int(raw.height, 1, 8192, 1536);
  const head = raw.anchors?.head;
  return {
    character, outfit: oneLine(raw.outfit, 80), mode: raw.mode === 'cutin' ? 'cutin' : 'sprite', images,
    width, height, anchors: {
      head: [int(head?.[0], 0, width, Math.round(width / 2)), int(head?.[1], 0, height, Math.round(height * 0.16))],
      facePx: int(raw.anchors?.facePx, 1, height, Math.max(1, Math.round(height * 0.16))),
    },
    triggers: listOfNames(raw.triggers), layout: raw.layout === 'banner' ? 'banner' : 'portrait', rating: ratingOf(raw),
  };
}

export function normalizeScene(raw) {
  const locationId = oneLine(raw.locationId, 80);
  const name = noTemplateMacro(oneLine(raw.name || locationId, 80), '地点名');
  if (!name) throw new PartError('请填写地点名或选择已有地点');
  const day = imageHash(raw.day || raw.image, '日间背景');
  const dusk = imageHash(raw.dusk, '黄昏背景', true);
  const night = imageHash(raw.night, '夜晚背景', true);
  return {
    name, locationId, aliases: listOfNames(raw.aliases), locationType: oneLine(raw.locationType, 64),
    atmosphere: noTemplateMacro(oneLine(raw.atmosphere, 240), '地点氛围'),
    day, ...(dusk && { dusk }), ...(night && { night }), rating: ratingOf(raw),
  };
}

export function normalizeAudio(raw) {
  const kind = raw.kind === 'se' ? 'se' : 'bgm';
  const name = oneLine(raw.name || raw.id, 80) || (kind === 'se' ? '剧情音效' : '剧场配乐');
  const id = assetId(raw.id || name, kind);
  const usage = oneLine(raw.usage, 120);
  const track = { id, name, kind, ...(usage && { usage }) };
  if (String(raw.url ?? '').trim()) {
    let url;
    try { url = new URL(String(raw.url).trim()); } catch {}
    if (!url || url.protocol !== 'https:' || url.username || url.password ||
        [...url.searchParams.keys()].some(k => /^(?:api[-_]?key|access[-_]?token|token|key|password|authorization)$/i.test(k))) {
      throw new PartError('音频外链须为不带账号、密钥或令牌的 HTTPS 直链');
    }
    return { ...track, url: url.href };
  }
  const hash = String(raw.hash || '').toLowerCase();
  const ext = String(raw.ext || '').replace(/^\./, '').toLowerCase();
  if (!HASH64.test(hash) || !['ogg', 'opus', 'mp3'].includes(ext)) throw new PartError('请上传 OGG、Opus 或 MP3，或填写 HTTPS 音频直链');
  return { ...track, hash, ext };
}

export function normalizePhonePreset(raw) {
  try {
    const source = raw.preset?.preset ?? raw.preset ?? raw;
    const name = oneLine(raw.name || source.sourceName, 80) || '手机预设';
    return { name, preset: sharePreset({ ...source, sourceName: name }) };
  } catch (err) {
    throw new PartError(err.message);
  }
}

export function normalizeSticker(raw) {
  const image = imageHash(raw.image, '表情');
  const name = noTemplateMacro(oneLine(raw.name, 64) || '自制表情', '表情名');
  return {
    id: assetId(raw.id, `sticker-${image.slice(0, 16)}`),
    character: noTemplateMacro(oneLine(raw.character, 48), '所属角色'), name,
    meaning: noTemplateMacro(oneLine(raw.meaning, 300), '表情含义') || name,
    image, rating: ratingOf(raw),
  };
}

export function normalizeTheme(raw) {
  const home = imageHash(raw.home, '主屏壁纸', true);
  const chat = imageHash(raw.chat, '聊天壁纸', true);
  const accent = String(raw.accent ?? '').trim();
  const mask = raw.mask == null || raw.mask === '' ? NaN : Number(raw.mask);
  return {
    name: oneLine(raw.name, 80) || '我的主题', mode: ['light', 'dark'].includes(raw.mode) ? raw.mode : 'auto',
    ...(home && { home }), ...(chat && { chat }), mask: Number.isFinite(mask) ? Math.max(0, Math.min(1, mask)) : 0.5,
    accent: /^#[\da-f]{6}$/i.test(accent) ? accent : '#9d8041', rating: ratingOf(raw),
  };
}

export function normalizeStoryPack(raw) {
  const row = {};
  for (const field of ['title', 'location', 'character', 'stage', 'time', 'weather', 'setting', 'choices']) {
    const value = ['setting', 'choices'].includes(field)
      ? text(raw[field], 32_000, '奇遇正文').trim() : oneLine(raw[field], 120);
    row[field] = noTemplateMacro(value, '奇遇设定');
  }
  row.title ||= oneLine(row.setting, 24) || '无题奇遇';
  return row;
}

export function compileStoryEntry(data) {
  const s = normalizeStoryPack(data);
  const keys = listOfNames(s.location);
  const characters = listOfNames(s.character);
  const conditions = [s.location && '地点 ' + s.location, s.character && '人物 ' + s.character,
    s.stage && '好感阶段至少为' + s.stage, s.time && '时间 ' + s.time, s.weather && '天气 ' + s.weather].filter(Boolean);
  return normalizeEntry({
    name: '[奇遇] ' + s.title,
    strategy: {
      keys: keys.length ? keys : characters.length ? characters : [s.title],
      keys_secondary: { logic: 'and_any', keys: keys.length ? characters : [] },
    },
    content: [
      '【奇遇·' + s.title + '】',
      conditions.length && '仅在下列条件符合当前剧情时自然引入。' + conditions.join('，') + '。',
      s.setting, s.choices && '可供参考的互动方向（玩家也可以另作选择）\n' + s.choices,
    ].filter(Boolean).join('\n'),
  });
}

/** 发布、在线下载与离线导入共用依赖清单。封面只在网页展示。 */
export function partImageHashes(kind, data) {
  if (!data) return [];
  let hashes = [];
  if (kind === 'spirit') hashes = [data.avatar];
  if (kind === 'save') {
    const d = data.draft || {};
    hashes = [d.playerAvatar, d.playerSpirit?.avatar, ...(Array.isArray(d.customSpirits) ? d.customSpirits.map(sp => sp?.avatar) : [])];
  }
  if (['avatar', 'cg', 'sticker'].includes(kind)) hashes = [data.image];
  if (kind === 'scene') hashes = [data.day, data.dusk, data.night];
  if (kind === 'standee') hashes = EXPRESSION_IDS.map(id => data.images?.[id]);
  if (kind === 'theme') hashes = [data.home, data.chat];
  return [...new Set(hashes.map(v => String(v || '').replace(/^avatar:/, '')).filter(h => HASH64.test(h)))];
}

export function formatRegexDiff(data) {
  const r = normalizeRegex(data);
  return [
    '查找 ' + r.find_regex, '替换为', r.replace_string,
    '裁剪 ' + r.trim_strings.join(' / '),
    '来源 ' + Object.keys(r.source).filter(key => r.source[key]).join(' / '),
    '去向 ' + Object.keys(r.destination).filter(key => r.destination[key]).join(' / '),
    '深度 ' + (r.min_depth ?? '不限') + ' 至 ' + (r.max_depth ?? '不限'),
    (r.enabled ? '已启用' : '已停用') + (r.run_on_edit ? '，编辑时运行' : ''),
  ].join('\n');
}

export function normalizePart(kind, data, idx = 0) {
  if (!isObj(data)) throw new PartError('部件缺少可用的数据');
  switch (kind) {
    case 'spirit':
      return normalizeSpirit(data);
    case 'save':
      return normalizeSave(data);
    case 'avatar':
      return normalizeAvatar(data);
    case 'cg':
      return normalizeCg(data, idx);
    case 'entry':
      return normalizeEntry(data);
    case 'regex':
      return normalizeRegex(data);
    case 'script':
      return normalizeScript(data);
    case 'standee': return normalizeStandee(data);
    case 'scene': return normalizeScene(data);
    case 'audio': return normalizeAudio(data);
    case 'phone_preset': return normalizePhonePreset(data);
    case 'sticker': return normalizeSticker(data);
    case 'theme': return normalizeTheme(data);
    case 'story_pack': return normalizeStoryPack(data);
    default:
      throw new PartError(`未知的部件种类：${kind}`);
  }
}

export function partName(kind, data) {
  if (kind === 'spirit') return data.codename ? `${data.name} · 〈${data.codename.replace(/^[〈<]|[〉>]$/g, '')}〉` : data.name;
  if (kind === 'save') return data.name;
  if (kind === 'avatar') return data.variant ? `${data.roleName}·${data.variant}` : data.roleName;
  if (kind === 'cg') return `${data.roleName} · ${data.title}`;
  if (kind === 'standee') return [data.character, data.mode === 'cutin' ? '特写' : '立绘', data.outfit].filter(Boolean).join(' · ');
  if (kind === 'story_pack') return data.title;
  if (['scene', 'audio', 'phone_preset', 'sticker', 'theme'].includes(kind)) return data.name;
  if (kind === 'entry') return data.name;
  if (kind === 'regex') return data.script_name;
  if (kind === 'script') return data.name;
  return '未命名部件';
}

export function partBrief(kind, data) {
  if (kind === 'spirit') {
    return {
      codename: data.codename,
      angel: data.angel,
      ...(data.demon ? { demon: data.demon } : {}),
      ...(data.startForm === 'inverse' ? { startForm: 'inverse' } : {}),
      ...(data.inversePowerTier ? { inversePowerTier: data.inversePowerTier } : {}),
      dress: data.dress,
      powerTier: data.powerTier,
      personality: data.personality.slice(0, 120),
      ability: data.ability.slice(0, 140),
      avatar: data.avatar,
    };
  }
  if (kind === 'save') {
    const d = data.draft || {};
    return {
      gender: d.gender || '',
      world: d.world || '',
      playerKind: d.playerKind || 'existing',
      openingSpirit: d.openingSpirit || '',
      mode: d.anchor === false ? 'free' : 'route',
      customCount: Array.isArray(d.customSpirits) ? d.customSpirits.length : 0,
    };
  }
  if (kind === 'avatar') return { roleName: data.roleName, variant: data.variant, image: data.image };
  if (kind === 'standee') return { character: data.character, outfit: data.outfit, mode: data.mode, image: data.images.normal, rating: data.rating };
  if (kind === 'scene') return { image: data.day, locationType: data.locationType, rating: data.rating };
  if (kind === 'audio') return { kind: data.kind, id: data.id, remote: !!data.url };
  if (kind === 'phone_preset') return { prompts: data.preset.prompts.length };
  if (kind === 'sticker') return { character: data.character, image: data.image, meaning: data.meaning, rating: data.rating };
  if (kind === 'theme') return { image: data.home || data.chat, accent: data.accent, rating: data.rating };
  if (kind === 'story_pack') return { location: data.location, character: data.character, stage: data.stage, excerpt: data.setting.slice(0, 140) };
  if (kind === 'cg') {
    return {
      roleName: data.roleName,
      kind: data.kind,
      stageMin: data.stageMin,
      rating: data.rating,
      image: data.image,
      cue: data.cue.slice(0, 80),
    };
  }
  if (kind === 'entry') {
    return {
      category: categorizeEntry(data.name),
      strategy: data.strategy?.type,
      keys: (data.strategy?.keys ?? []).slice(0, 6),
      excerpt: data.content.slice(0, 140),
    };
  }
  return null;
}

export function contentOf(kind, data) {
  if (kind === 'entry') {
    // Use the same native fields on both sides. Helper also returns a local UID,
    // extension metadata and implicit defaults. They do not express an edit.
    let row = data;
    if (data?.strategy && data?.position && typeof data?.content === 'string') {
      try { row = normalizeEntry(data); } catch { /* Oversize local edits must remain distinguishable. */ }
    }
    const { enabled, addMemo, uid, extra, extensions, ...rest } = row;
    return rest;
  }
  if (kind === 'regex') {
    const { id, enabled, ...rest } = data;
    return rest;
  }
  if (kind === 'script') {
    const { id, enabled, data: _data, export_with, info, ...rest } = data;
    // MVU registers its own shortcuts at runtime. Only the two actions shipped
    // with the card identify the loader. Visibility is a player preference.
    if (id === 'dal-mvu-loader-v1' && Array.isArray(rest.button?.buttons)) {
      const shipped = new Set(['重新处理变量', '重试额外模型解析']);
      rest.button = { enabled:true, buttons:rest.button.buttons
        .filter(b => shipped.has(b.name)).map(b => ({name:b.name, visible:true})) };
    }
    return rest;
  }
  return data;
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

// 模组投稿和卸载仍需识别纯元数据改动，并兼容旧作品对照值。
export function workHashInput(kind, data) {
  return `${kind}:${stableStringify(contentOf(kind, data))}`;
}

/** 根据作品内含部件推算所属分区（主分区 + 全部命中分区） */
export function resolveWorkSections(parts) {
  const seen = new Set();
  for (const p of parts) {
    const sec = KIND_SECTION[p.kind];
    if (sec) seen.add(sec);
  }
  const ordered = SECTION_ORDER.filter(s => seen.has(s));
  return {
    section: ordered[0] || 'worldbook',
    sections: ordered.length ? ordered : ['worldbook'],
  };
}

/** 智能配图：未传自定义封面时，优先取作品自带图片，其次匹配内置精灵高清立绘，最后取天宫市背景 */
export function resolveAutoCover(parts = [], title = '') {
  for (const p of parts) {
    const d = p.data || p.brief || {};
    const image = d.image || partImageHashes(p.kind, d)[0];
    if (HASH64.test(String(image || ''))) return `/api/images/${image}.webp`;
  }
  const blob = `${title} ${parts.map(p => `${p.name || ''} ${p.target_name || ''}`).join(' ')}`;
  for (const sp of BUILTIN_SPIRITS) {
    const shortName = sp.name.length >= 3 ? sp.name.slice(-2) : sp.name;
    if ((blob.includes(sp.name) || (shortName.length >= 2 && blob.includes(shortName))) && sp.previewArt) {
      return sp.previewArt;
    }
  }
  for (const av of BUILTIN_AVATARS) {
    if (blob.includes(av.roleName) && av.artPath) return av.artPath;
  }
  let h = 0;
  for (let i = 0; i < title.length; i++) h = (h * 31 + title.charCodeAt(i)) >>> 0;
  return BUILTIN_MAP_COVERS[h % BUILTIN_MAP_COVERS.length];
}
