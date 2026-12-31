#!/usr/bin/env node
// 从主卡工程单向同步开场、共享目录与预览素材。--check 只比较，不写文件。
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = resolve(import.meta.dirname, '..');
const CARD_DEV = resolve(process.env.CARD_DEV_ROOT || join(ROOT, '..', 'date-a-live-card-dev'));
const check = process.argv.includes('--check');
if (process.argv.slice(2).some(arg => arg !== '--check')) throw new Error('用法：node tools/sync-from-card-dev.mjs [--check]');
const stale = [];
function localFile(root, file) {
  const rel = relative(root, file);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw Error('同步路径越界 ' + rel);
  let here = root;
  for (const part of rel.split(sep)) {
    here = join(here, part);
    if (lstatSync(here, {throwIfNoEntry:false})?.isSymbolicLink()) throw Error('拒绝沿链接同步 ' + rel);
  }
  return file;
}
function syncOutput(dest, content) {
  localFile(ROOT, dest);
  if (existsSync(dest)) {
    const current = readFileSync(dest);
    const same = typeof content === 'string'
      ? current.toString('utf8').replace(/\r\n/g, '\n') === content.replace(/\r\n/g, '\n')
      : current.equals(content);
    if (same) return;
  }
  if (check) {
    stale.push(relative(ROOT, dest));
    return;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, content);
}

if (!existsSync(join(CARD_DEV, 'src', 'card', 'profile.json'))) {
  throw new Error(`未找到主卡源码仓：${CARD_DEV}`);
}

const profile = JSON.parse(readFileSync(join(CARD_DEV, 'src', 'card', 'profile.json'), 'utf8'));
for (const field of ['character_version', 'world_name']) {
  if (typeof profile[field] !== 'string' || !profile[field].trim()) {
    throw new Error(`主卡 src/card/profile.json 缺少有效的 ${field}，无法同步发布资料`);
  }
}
const treePortraits = JSON.parse(
  readFileSync(join(CARD_DEV, 'src', 'frontend', 'opening', 'data', 'tree-thumbnails.json'), 'utf8'),
);

// 1. CJS 与主卡读取同一份生命树和头像预设，无需从运行源码中截取数据块。
const openingCatalog = require(join(CARD_DEV, 'src/frontend/opening/data/catalog.js'));
const origins = JSON.parse(readFileSync(join(CARD_DEV, 'src/media/origins.json'), 'utf8'));
for (const key of ['cdn','workshop']) {
  const url = new URL(origins[key]);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error('无效的媒体来源 ' + key);
  }
}
if (!origins.cdn.endsWith('/')) throw Error('媒体根路径必须以 / 结尾');
const mediaPath = url => url?.startsWith(origins.cdn) ? url.slice(origins.cdn.length) : url;

const builtinSpirits = openingCatalog.SPIRITS.map((s, idx) => {
  const tp = openingCatalog.treePortrait(idx) || (idx === 8 ? openingCatalog.treePortrait(9) : null);
  const angel = openingCatalog.ANGEL_ICONS?.[idx] ?? null;
  let previewFocus = '68% 24%';
  if (Array.isArray(tp?.frame) && tp.frame[0] > 0 && tp.frame[1] > 0) {
    const fx = idx === 8 ? 38 : idx === 9 ? 68 : Math.round(((tp.frame[6] || tp.frame[2]) / tp.frame[0]) * 100);
    const fy = Math.round((tp.frame[3] / tp.frame[1]) * 100);
    previewFocus = `${Math.min(88, Math.max(15, fx))}% ${Math.min(65, Math.max(12, fy))}%`;
  }
  return {
    index: idx,
    name: s[0],
    sigil: s[1],
    rank: s[2],
    color: s[3],
    previewArt: tp?.previewFile ? `/art/${tp.previewFile}` : null,
    previewFocus,
    angelName: angel?.n ?? null,
    angelLatin: angel?.l ?? null,
  };
});

// 2. 同步内置头像（精灵预设 + 玩家预设 + 配角紧凑方形头像）
const avatarFilesMap = JSON.parse(
  readFileSync(join(CARD_DEV, 'src', 'frontend', 'panel', 'data', 'chat-avatar-files.json'), 'utf8'),
);
const compactFolder = 'chat-avatars/compact/';
const hashedAvatar = /^([a-zA-Z0-9_-]+)-([a-f0-9]{10})\.webp$/;
const fingerprint = data => createHash('sha256').update(data).digest('hex').slice(0,10);
const compactMap = new Map();
for (const [key, path] of Object.entries(avatarFilesMap)) {
  if (!key.startsWith(compactFolder)) continue;
  const file = key.slice(compactFolder.length);
  const match = hashedAvatar.exec(file);
  if (!match || compactMap.has(match[1]) || path !== 'src/frontend/panel/art/' + key)
    throw Error('紧凑头像清单不一致 ' + key);
  compactMap.set(match[1], file);
}

const builtInAvatars = [];
const seenRel = new Set();
for (const [presetKey, label, url] of [
  ...openingCatalog.ALL_SPIRIT_AVATAR_PRESETS || [],
  ...openingCatalog.PLAYER_AVATAR_PRESETS || [],
]) {
  if (!presetKey.startsWith('preset:')) continue;
  const path = mediaPath(url);
  if (!path?.startsWith('panel/')) throw Error('预设头像路径无效 ' + presetKey);
  const rel = path.slice('panel/'.length);
  if (seenRel.has(rel)) continue;
  seenRel.add(rel);
  const segs = String(label).split('·');
  builtInAvatars.push({
    key: presetKey.slice('preset:'.length),
    roleName: segs[0],
    variant: segs.slice(1).join('·') || '默认',
    relFile: rel,
  });
}

const EXTRA_ROLE_PREFIX = {
  ai: '山吹亚衣', mai: '叶樱麻衣', mii: '藤袴美衣',
  mana: '崇宫真那', reine: '村雨令音', ellen: '艾莲·梅瑟斯',
  artemisia: '阿尔缇米希亚', westcott: '维斯考特', woodman: '艾略特·伍德曼',
  karen: '嘉莲·梅瑟斯', kannazuki: '神无月恭平', kusakabe: '日下部燎子',
  tamie: '冈峰珠惠', mikie: '冈峰美纪惠', tono: '殿町宏人', tonomachi: '殿町宏人',
  sawa: '山打纱和', hibiki: '绯衣响', phantom: '幻影',
  white_queen: '白之女王', jessica: '洁西卡·贝里', nibeelcole: '妮贝可',
  shido: '五河士道', shiori: '五河士织', ast: 'AST队员', dem: 'DEM魔术师',
  yoshinon: '四糸奈',
};

for (const [shortKey, file] of compactMap) {
  const rel = compactFolder + file;
  if (seenRel.has(rel)) continue;
  seenRel.add(rel);
  const hit = Object.entries(EXTRA_ROLE_PREFIX).find(([p]) => shortKey === p || shortKey.startsWith(`${p}_`));
  const roleName = hit ? hit[1] : shortKey;
  const variant = hit && shortKey.length > hit[0].length + 1 ? shortKey.slice(hit[0].length + 1) : '默认';
  builtInAvatars.push({
    key: shortKey,
    roleName,
    variant,
    relFile: rel,
  });
}

// 3. 同步最新内置 CG 与相册照片目录（目录只记相对路径，页面加载时解析）
const cgCatalog = require(join(CARD_DEV, 'src', 'frontend', 'panel', 'data', 'cg-catalog.js'));
const cgItems = (cgCatalog.assets || []).map(item => ({
  id: item.id,
  roleKey: item.roleKey,
  roleName: item.roleName,
  sceneId: item.sceneId,
  kind: item.kind,
  title: item.title,
  stageMin: item.stageMin,
  rating: item.rating,
  publicSocial: Boolean(item.publicSocial),
  cue: item.cue || item.title,
  url: mediaPath(item.url || cgCatalog.resolveUrl(item)),
  width: item.width || (item.kind === 'sp' ? 768 : 1152),
  height: item.height || (item.kind === 'sp' ? 1152 : 768),
  unlockLabel: item.unlockLabel || null,
  unlockBadge: item.unlockBadge || null,
  safeFallback: item.safeFallback || null,
  gate: item.gate || null,
}));

const cgIds = new Set();
for (const item of cgItems) {
  if (!item.id || cgIds.has(item.id) || mediaPath(cgCatalog.publicBase) !== 'panel/cg/' || !item.url?.startsWith('panel/cg/')) {
    throw new Error('Missing or duplicate published CG: ' + item.id);
  }
  cgIds.add(item.id);
}

// 4. 同步世界书保护与替换白名单
const wbDefaults = require(join(CARD_DEV, 'src', 'frontend', 'panel', 'data', 'worldbook-projection-defaults.js'));
const protectedOpeningSlots = wbDefaults.filter(r => r[3] === 'opening').map(r => ({ uid: r[0], code: r[1], name: r[2] }));
const replaceOnlyEntries = wbDefaults.filter(r => r[3] === 'plot' || r[3] === 'protagonist').map(r => r[2]);
const coreRuleEntries = [
  '[InitVar]',
  '变量列表',
  '[mvu_update]变量更新规则',
  '[mvu_update]变量输出格式',
  '[通讯] 小手机往来',
  '[演出] 正文能力演出',
  '[演出] 正文对话演出',
  '[演出] 正文插画演出',
  '[演出] Gal剧场演出',
];

const {buildOpening} = await import(pathToFileURL(join(CARD_DEV, 'tools', 'build-opening.mjs')));
const openingBase = await buildOpening({workshopBase:true});
const openingFiles = ['base.css','base.body.html','runtime.modules.js','runtime.boot.js','workshop-bridge.js'];
for (const name of openingFiles) {
  if (!openingBase[name]?.trim()) throw new Error('主卡开场构建没有提供 ' + name);
}

// 5. 按需同步静态 WebP 预览图至 site/web/art/
const artOutRoot = join(ROOT, 'site', 'web', 'art');
let syncedWebpCount = 0;
function syncAsset(relKey, absSrc) {
  if (!/^[a-zA-Z0-9_/-]+\.webp$/.test(relKey)) throw Error('非法素材路径 ' + relKey);
  const data = readFileSync(localFile(join(CARD_DEV, 'src/frontend'), absSrc));
  if (relKey.startsWith(compactFolder)) {
    const file = relKey.slice(compactFolder.length);
    const match = hashedAvatar.exec(file);
    if (!match || compactMap.get(match[1]) !== file || fingerprint(data) !== match[2])
      throw Error('紧凑头像内容指纹不符 ' + relKey);
  }
  syncOutput(join(artOutRoot, relKey), data);
  syncedWebpCount++;
}

for (const tp of Object.values(treePortraits)) {
  if (tp?.previewFile) {
    syncAsset(tp.previewFile, join(CARD_DEV, 'src', 'frontend', 'opening', 'art', tp.previewFile));
  }
}
// 热更新不覆盖玩家的角色卡扩展，旧卡缺少的通用背景和临时人物由工坊按需提供。
const fallbackDir = join(CARD_DEV, 'src', 'frontend', 'panel', 'art', 'gal-fallback');
const {files} = JSON.parse(readFileSync(join(fallbackDir, 'manifest.json'), 'utf8'));
for (const id of Object.keys(files)) {
  if (!/^[a-z-]+$/.test(id)) throw new Error('无效的剧场图片编号');
  const file = join(fallbackDir, id + '.webp');
  if (!existsSync(file)) throw new Error('缺少剧场图片 ' + id);
  syncAsset('gal-fallback/' + id + '.webp', file);
}
// Player presets can point directly at a portrait that has no chat-avatar alias.
const previews = new Set(builtInAvatars.map(avatar => avatar.relFile));
for (const key of Object.keys(avatarFilesMap)) {
  if (key.startsWith(compactFolder) || key.startsWith('dialogue/squares/')) previews.add(key);
}
for (const key of previews) {
  syncAsset(key, join(CARD_DEV, avatarFilesMap[key] || 'src/frontend/panel/art/' + key));
}
const sceneSources = JSON.parse(
  readFileSync(join(CARD_DEV, 'src', 'frontend', 'panel', 'data', 'scene-art-sources.json'), 'utf8'),
);
for (const sc of sceneSources) {
  if (sc?.file?.startsWith('map/')) {
    syncAsset(sc.file, join(CARD_DEV, 'src', 'frontend', 'panel', 'art', sc.file));
  }
}
const combatSources = JSON.parse(
  readFileSync(join(CARD_DEV, 'src', 'frontend', 'panel', 'art', 'combat', 'sources.json'), 'utf8'),
);
for (const cb of combatSources.assets || []) {
  if (cb?.file?.startsWith('relics/')) {
    syncAsset(`combat/${cb.file}`, join(CARD_DEV, 'src', 'frontend', 'panel', 'art', 'combat', cb.file));
  }
}

const coreScripts = (profile.tavern_helper_scripts || []).filter(s => s.id !== 'dal-workshop-v1');
const openingRegexId = 'ec7aca68-1cf0-4c4e-ba2d-51431c4e0869';
const openingRegexName = '约战·显示开场建档页';

const catalogModuleCode = `// 由 tools/sync-from-card-dev.mjs 从主卡工程源码确定性生成，请勿手改。
export const CARD_ID = 'date-a-live';
export const ENTRY_SCRIPT_ID = 'dal-workshop-v1';
export const ENTRY_SCRIPT_NAME = '约会大作战 · 创意工坊';
export const OPENING_REGEX_ID = ${JSON.stringify(openingRegexId)};
export const OPENING_REGEX_NAME = ${JSON.stringify(openingRegexName)};

export const CORE_SCRIPT_IDS = new Set(${JSON.stringify(coreScripts.map(s => s.id))});
export const CORE_SCRIPT_NAMES = new Set(${JSON.stringify(coreScripts.map(s => s.name))});

export const PROTECTED_OPENING_ENTRY_NAMES = new Set(${JSON.stringify(protectedOpeningSlots.map(s => s.name))});
export const PROTECTED_OPENING_UIDS = new Set(${JSON.stringify(protectedOpeningSlots.map(s => s.uid))});
export const REPLACE_ONLY_ENTRY_NAMES = new Set(${JSON.stringify(replaceOnlyEntries)});
export const CORE_RULE_ENTRY_NAMES = new Set(${JSON.stringify(coreRuleEntries)});

export const BUILTIN_SPIRITS = ${JSON.stringify(builtinSpirits, null, 2)};
export const BUILTIN_CANON_NAMES = new Set([
  ...BUILTIN_SPIRITS.map(s => s.name),
  '五河士道',
  '五河士织',
  '八舞姐妹',
]);

export const BUILTIN_AVATARS = ${JSON.stringify(builtInAvatars.map(a=>[a.key,a.roleName,a.variant,a.relFile]), null, 2)}
  .map(([key,roleName,variant,relFile])=>({key,roleName,variant,relFile,artPath:'/art/'+relFile}));
export const BUILTIN_MAP_COVERS = [
  '/art/map/tengu-tower-night.webp',
  '/art/map/raizen-2-4-dusk.webp',
  '/art/map/hilltop-park-night.webp',
  '/art/map/itsuka-shido-night.webp',
];
`;

const generated = '// 由 tools/sync-from-card-dev.mjs 从主卡维护源码生成，请勿手改。\n';
syncOutput(join(ROOT, 'site', 'shared', 'media-origins.js'),
  generated + 'export const MEDIA_ORIGINS = Object.freeze(' + JSON.stringify(origins, null, 2) + ');\n');
syncOutput(join(ROOT, 'site', 'shared', 'card-catalog.js'), catalogModuleCode);
const {normalizeLore} = require(join(CARD_DEV, 'src/frontend/opening/core/worldbook.js'));
syncOutput(join(ROOT, 'site', 'shared', 'session-lore.js'),
  generated + 'export ' + normalizeLore.toString().replace(/\r\n/g, '\n').replace(/^  /gm, '') + '\n');
// Only the web catalogue and its server use the illustration list. Keep it out of the card entry graph.
syncOutput(join(ROOT, 'site', 'shared', 'cg-catalog.js'), generated + `import { MEDIA_ORIGINS } from './media-origins.js';
export const BUILTIN_CGS = ${JSON.stringify(cgItems, null, 2)}.map(row => ({...row, url: MEDIA_ORIGINS.cdn + row.url}));
`);

// 预设只同步一份允许公开的字段清单。编辑器的选项表不引入卡内脚本。
const panelRoot = join(CARD_DEV, 'src', 'frontend', 'panel');
const phoneConfig = join(panelRoot, 'core', 'phone-config.js');
const galCatalog = join(panelRoot, 'data', 'gal-media-catalog.js');
const phoneMedia = join(panelRoot, 'core', 'phone-media.js');
if (existsSync(phoneMedia)) {
  const source = readFileSync(phoneMedia,'utf8').replace(/\r\n/g,'\n');
  const digest = /\/\/ DAL_IMAGE_DIGEST_BEGIN\n([\s\S]*?)\n\s*\/\/ DAL_IMAGE_DIGEST_END/.exec(source)?.[1];
  if (!digest?.includes('function sha256Hex(')) throw new Error('未找到图片摘要算法');
  syncOutput(join(ROOT,'site','shared','digest.js'),
    generated + digest.replace(/^  /gm,'').replace('function sha256Hex(', 'export function sha256Hex(') + '\n');
}
const writeLock = join(CARD_DEV, 'src','updater','write-lock.mjs');
if (existsSync(writeLock)) {
  const source = readFileSync(writeLock,'utf8').replace(/\r\n/g,'\n');
  if (!source.includes('export async function withCardWriteLock(')) throw new Error('未找到主卡写入锁');
  syncOutput(join(ROOT,'site','shared','card-write-lock.js'),generated + source);
}
const panelMain = join(panelRoot,'main.js');
if (existsSync(panelMain)) {
  const source = readFileSync(panelMain,'utf8').replace(/\r\n/g,'\n');
  const chain = /\/\/ DAL_BACK_CHAIN_BEGIN\n([\s\S]*?)\n\s*\/\/ DAL_BACK_CHAIN_END/.exec(source)?.[1];
  if (!chain?.includes('function installBackHandler(')) throw new Error('未找到移动端返回键注册逻辑');
  syncOutput(join(ROOT,'site','shared','back-chain.js'),
    generated + chain.replace(/^  /gm,'').replace('function installBackHandler(', 'export function installBackHandler(') + '\n');
}
if (existsSync(phoneConfig)) {
  const source = readFileSync(phoneConfig, 'utf8').replace(/\r\n/g, '\n');
  const body = /\/\/ WORKSHOP_SHARE_PRESET_BEGIN\n([\s\S]*?)\n\s*\/\/ WORKSHOP_SHARE_PRESET_END/.exec(source)?.[1];
  if (!body?.includes('function sharePreset(preset)')) throw new Error('未找到小手机预设公开字段清单');
  syncOutput(join(ROOT, 'site', 'shared', 'phone-preset-share.js'),
    generated + body.replace(/^  /gm, '').replace('function sharePreset(', 'export function sharePreset(') + '\n');
}
if (existsSync(galCatalog)) {
  const gal = require(galCatalog);
  const places = gal.listLocations().map(({id, name}) => ({id, name}));
  syncOutput(join(ROOT, 'site', 'shared', 'gal-audio-slots.js'), generated +
    `export const GAL_AUDIO_SLOTS = ${JSON.stringify(gal.listAudioSlots(), null, 2)};\n`);
  syncOutput(join(ROOT, 'site', 'shared', 'gal-catalog.js'), generated +
    `export { GAL_AUDIO_SLOTS } from './gal-audio-slots.js';\n` +
    `export const GAL_LOCATIONS = ${JSON.stringify(places, null, 2)};\n`);
}

// 6. 从主卡构建器直接取拆分好的模块，不解析压缩后的 JS/CSS。
for (const file of openingFiles) {
  if (file === 'workshop-bridge.js') {
    syncOutput(join(ROOT, 'opening', file), openingBase[file]);
  } else {
    const content = file === 'base.body.html' ? openingBase[file].replace(/[ \t]+$/gm, '') : openingBase[file];
    syncOutput(join(ROOT, 'opening', 'base', file), content + '\n');
  }
}

syncOutput(
  join(ROOT, 'tools', 'base-meta.json'),
  JSON.stringify(
    {
      baseVersion: profile.character_version.trim(),
      worldName: profile.world_name.trim(),
      openingRegexId,
      coreScriptIds: coreScripts.map(s => s.id),
      protectedOpeningCount: protectedOpeningSlots.length,
      replaceOnlyCount: replaceOnlyEntries.length,
      builtInAvatarsCount: builtInAvatars.length,
      builtInCgsCount: cgItems.length,
      extractedWebpCount: syncedWebpCount,
    },
    null,
    2,
  ) + '\n',
);

// 最后才清理有同名继任图的可重建副本。手改图、孤立文件和其他目录都不碰。
const compactDir = localFile(ROOT, join(artOutRoot, compactFolder));
if (existsSync(compactDir)) {
  const superseded = [];
  for (const name of readdirSync(compactDir)) {
    const match = hashedAvatar.exec(name);
    const active = match && compactMap.get(match[1]);
    if (!active || active === name) continue;
    const path = localFile(ROOT, join(compactDir, name));
    if (lstatSync(path).isFile() && fingerprint(readFileSync(path)) === match[2]) superseded.push(path);
  }
  for (const path of superseded) {
    if (check) stale.push(relative(ROOT, path));
    else unlinkSync(localFile(ROOT, path));
  }
}

if (stale.length) throw new Error('主卡同步件不一致，请运行 node tools/sync-from-card-dev.mjs 后复核：\n' + stale.join('\n'));
console.log(
  `[sync-from-card-dev] ${check ? '校验通过' : '同步完成'}：内置精灵 ${builtinSpirits.length} 位，内置头像 ${builtInAvatars.length} 张，内置插画/相册 ${cgItems.length} 项，WebP 资源 ${syncedWebpCount} 张`,
);
