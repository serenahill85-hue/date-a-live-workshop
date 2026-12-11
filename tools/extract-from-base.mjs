#!/usr/bin/env node
// 从只读母本《约会大作战P-v1.7 (1).json》（回退兼容 v1.6）确定性提取：
// 1. opening/base/ 原始可维护分层（base.css、base.body.html、runtime.modules.js、runtime.boot.ref.js）
// 2. site/web/art/ 全套卡内精选高清 WebP（若新底卡外置了 dal_art，则保留已有提取的 WebP 资源并校验存在性）
// 3. site/shared/card-catalog.js 三端共享的原版角色、111 款头像、60 项插画/相册与世界书保护表
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(import.meta.dirname, '..');
const CANDIDATE_CARDS = [
  '完整卡/约会大作战P-v1.7 (1).json',
  '约会大作战P-v1.7.json',
  '约会大作战P-v1.6.json',
];
const relCardFile = CANDIDATE_CARDS.find(rel => existsSync(join(ROOT, rel)));
if (!relCardFile) throw new Error('未找到可用底卡 JSON');
const BASE_CARD = join(ROOT, relCardFile);

const rawBuf = readFileSync(BASE_CARD);
const sha = createHash('sha256').update(rawBuf).digest('hex');
console.log(`母本 [${relCardFile}] SHA-256: ${sha} (${(rawBuf.length / 1024 / 1024).toFixed(2)} MB)`);

const card = JSON.parse(rawBuf.toString('utf8'));
const data = card.data;
const ext = data.extensions;

// --- 1. 提取局部正则 #14（约战·显示开场建档页） ---
const rx14 = ext.regex_scripts.find(r => r.id === 'ec7aca68-1cf0-4c4e-ba2d-51431c4e0869');
if (!rx14) throw new Error('未找到局部正则 #14（约战·显示开场建档页）');
const rxHtml = rx14.replaceString;
const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(rxHtml);
const scriptMatch = /<script src="data:text\/javascript;charset=utf-8;base64,([A-Za-z0-9+/=]+)"><\/script>/.exec(rxHtml);
const bodyMatch = /<\/head>\s*<body>([\s\S]*?)<script src="data:text\/javascript;charset=utf-8;base64,/.exec(rxHtml);
if (!styleMatch || !scriptMatch || !bodyMatch) {
  throw new Error('局部正则 #14 HTML 结构与预期不符');
}

// 若 v1.7 已内联过工坊扩展样式，剥离尾部工坊覆写段以防重复叠加
let openingCss = styleMatch[1];
const wsCssCut = openingCss.indexOf('/* 【约战·开场建档】创意工坊');
const wsCssCutAlt = openingCss.indexOf('#btnInheritProfile');
if (wsCssCut > 50_000) openingCss = openingCss.slice(0, wsCssCut).trimEnd();
else if (wsCssCutAlt > 50_000) openingCss = openingCss.slice(0, wsCssCutAlt).trimEnd();

const openingBody = bodyMatch[1].trim();
const openingJs = Buffer.from(scriptMatch[1], 'base64').toString('utf8');

const MODULES_END_MARKER = 'updateKeyboardState}}}})';
const endModIdx = openingJs.indexOf(MODULES_END_MARKER);
if (endModIdx < 400_000) throw new Error(`未找到开场页模块分界点 (idx=${endModIdx})`);
const splitPos = endModIdx + MODULES_END_MARKER.length;
const runtimeModulesJs = openingJs.slice(0, splitPos) + ';';
const runtimeOrigBootJs = '!' + openingJs.slice(splitPos + 1);

const openingRawDir = join(ROOT, 'opening', 'base');
mkdirSync(openingRawDir, { recursive: true });
writeFileSync(join(openingRawDir, 'base.css'), openingCss, 'utf8');
writeFileSync(join(openingRawDir, 'base.body.html'), openingBody + '\n', 'utf8');
writeFileSync(join(openingRawDir, 'runtime.modules.js'), runtimeModulesJs + '\n', 'utf8');
writeFileSync(join(openingRawDir, 'runtime.boot.ref.js'), runtimeOrigBootJs + '\n', 'utf8');

// --- 2. 提取 dal_art 内置高清 WebP 资源至 site/web/art/（v1.7 若外置图包则保留已落盘资源） ---
const panelScript = ext.tavern_helper.scripts.find(s => s.id === 'dal-panel-terminal-v2');
if (!panelScript) throw new Error('未找到 dal-panel-terminal-v2');
const dalArt = panelScript.data?.dal_art || {};

const KEEP_PREFIXES = ['opening-preview/', 'chat-avatars/compact/', 'combat/relics/', 'map/', 'dialogue/squares/'];
const artOutRoot = join(ROOT, 'site', 'web', 'art');
let extractedCount = 0;
let extractedBytes = 0;

for (const [relKey, b64] of Object.entries(dalArt)) {
  if (!KEEP_PREFIXES.some(p => relKey.startsWith(p))) continue;
  const buf = Buffer.from(b64, 'base64');
  const dest = join(artOutRoot, relKey);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, buf);
  extractedCount++;
  extractedBytes += buf.length;
}

// --- 3. 解析开场目录与面板内置资产索引（若底卡已带最新 m_shared_card_catalog 则合并对齐） ---
const embeddedWsScript = ext.tavern_helper.scripts.find(s => s.id === 'dal-workshop-v1');
let embeddedCat = null;
if (embeddedWsScript?.content?.includes('const m_shared_card_catalog = (() => {')) {
  const s3 = embeddedWsScript.content;
  const catStart = s3.indexOf('const m_shared_card_catalog = (() => {');
  const catEnd = s3.indexOf('// --- shared/parts.js ---');
  if (catStart >= 0 && catEnd > catStart) {
    const ctx = { globalThis: {} };
    vm.runInNewContext(`${s3.slice(catStart, catEnd)}\nglobalThis.cat = m_shared_card_catalog;`, ctx);
    embeddedCat = ctx.globalThis.cat;
  }
}

const vmCtx = { globalThis: {} };
vmCtx.window = vmCtx.globalThis;
vm.runInNewContext(runtimeModulesJs, vmCtx);
const catalog = vmCtx.globalThis.DALOpeningCatalog;

const builtinSpirits = catalog.SPIRITS.map((s, idx) => {
  const tp = catalog.treePortrait(idx) || (idx === 8 ? catalog.treePortrait(9) : null);
  const angel = catalog.ANGEL_ICONS?.[idx] ?? null;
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

// 提取内置头像（优先采用 v1.7 主卡工程同步的 111 款完整列表，否则从面板代码提取）
const panelCode = panelScript.content;
let builtInAvatars = [];
if (Array.isArray(embeddedCat?.BUILTIN_AVATARS) && embeddedCat.BUILTIN_AVATARS.length >= 100) {
  builtInAvatars = embeddedCat.BUILTIN_AVATARS.filter(a => existsSync(join(ROOT, 'site', 'web', a.artPath.replace(/^\//, ''))));
} else {
  const sqMapMatch = /o=\{get:function\(e\)\{if\("string"!=typeof e\)return"";if\(Object\.hasOwn\(i,e\)&&\(e=i\[e\]\),!Object\.hasOwn\(n,e\)\)return""/.exec(panelCode);
  let compactMap = {};
  if (sqMapMatch) {
    const sliceBefore = panelCode.slice(Math.max(0, sqMapMatch.index - 6000), sqMapMatch.index);
    const nMatch = /var n=(\{[a-z0-9_]+:"[^"]+"(?:,[a-z0-9_]+:"[^"]+")*\}),i=/.exec(sliceBefore);
    if (nMatch) compactMap = vm.runInNewContext(`(${nMatch[1]})`);
  }
  const seenRel = new Set();
  for (const [presetKey, label, fullUrl] of catalog.ALL_SPIRIT_AVATAR_PRESETS || []) {
    const rel = String(fullUrl).replace('https://birdimage.kdns.fr/PicGo/DateaLive/panel/', '');
    const segs = String(label).split('·');
    seenRel.add(rel);
    builtInAvatars.push({
      key: presetKey.replace(/^preset:/, ''),
      roleName: segs[0],
      variant: segs.slice(1).join('·') || '默认',
      relFile: rel,
      artPath: `/art/${rel}`,
    });
  }
  for (const [presetKey, label, fullUrl] of catalog.PLAYER_AVATAR_PRESETS || []) {
    if (!presetKey.startsWith('preset:') || !fullUrl.startsWith('https://')) continue;
    const rel = String(fullUrl).replace('https://birdimage.kdns.fr/PicGo/DateaLive/panel/', '');
    if (seenRel.has(rel)) continue;
    seenRel.add(rel);
    const segs = String(label).split('·');
    builtInAvatars.push({
      key: presetKey.replace(/^preset:/, ''),
      roleName: segs[0],
      variant: segs.slice(1).join('·') || '默认',
      relFile: rel,
      artPath: `/art/${rel}`,
    });
  }
  const EXTRA_ROLE_PREFIX = {
    ai: '山吹亚衣', mai: '叶樱麻衣', mii: '藤袴美衣',
    mana: '崇宫真那', reine: '村雨令音', ellen: '艾莲·梅瑟斯',
    artemisia: '阿尔缇米希亚', westcott: '维斯考特', woodman: '艾略特·伍德曼',
    karen: '嘉莲·梅瑟斯', kannazuki: '神无月恭平', kusakabe: '日下部燎子',
    tamie: '冈峰珠惠', tono: '殿町宏人', sawa: '山打纱和', hibiki: '绯衣响',
    white_queen: '白之女王', jessica: '洁西卡·贝里', nibeelcole: '妮贝可',
    shido: '五河士道', shiori: '五河士织', ast: 'AST队员', dem: 'DEM魔术师',
    yoshinon: '四糸奈',
  };
  for (const [shortKey, file] of Object.entries(compactMap)) {
    const rel = `chat-avatars/compact/${file}`;
    if (seenRel.has(rel) || !existsSync(join(artOutRoot, rel))) continue;
    seenRel.add(rel);
    const hit = Object.entries(EXTRA_ROLE_PREFIX).find(([p]) => shortKey === p || shortKey.startsWith(`${p}_`));
    const roleName = hit ? hit[1] : shortKey;
    const variant = hit && shortKey.length > hit[0].length + 1 ? shortKey.slice(hit[0].length + 1) : '默认';
    builtInAvatars.push({
      key: shortKey,
      roleName,
      variant,
      relFile: rel,
      artPath: `/art/${rel}`,
    });
  }
}

// 提取内置 CG / 相册照片 ID 列表（v1.7 共 60 项）
const cgOverrideIdx = panelCode.indexOf('__DAL_CG_CATALOG_OVERRIDE__');
const cgBlock = panelCode.slice(Math.max(0, cgOverrideIdx - 64000), cgOverrideIdx);
const cgItems = [];
const seenCgIds = new Set();
for (const m of cgBlock.matchAll(/\{id:"([^"]+)",roleKey:"([^"]+)",roleName:"([^"]+)",sceneId:"([^"]+)",kind:"(cg|sp)",title:"([^"]+)",stageMin:"([^"]+)",rating:"([^"]+)"/g)) {
  if (seenCgIds.has(m[1])) continue;
  seenCgIds.add(m[1]);
  cgItems.push({
    id: m[1],
    roleKey: m[2],
    roleName: m[3],
    sceneId: m[4],
    kind: m[5],
    title: m[6],
    stageMin: m[7],
    rating: m[8],
  });
}

// 提取世界书白名单
const wbDefaultsMatch = /\[\[0,"EVT-015-P01"[\s\S]*?\[275,"EXT-040","\[设定\]\[魔术侦探·时崎狂三\] 登场角色速览","plot",!1\]\]/.exec(panelCode);
if (!wbDefaultsMatch) throw new Error('未匹配到 DALWorldbookDefaults 表');
const wbDefaults = vm.runInNewContext(wbDefaultsMatch[0]);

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
];

const coreScripts = ext.tavern_helper.scripts.filter(s => s.id !== 'dal-workshop-v1');

const catalogModuleCode = `// 由 tools/extract-from-base.mjs 从《${data.name || '约会大作战'}》确定性生成，请勿手改。
export const CARD_ID = 'date-a-live';
export const ENTRY_SCRIPT_ID = 'dal-workshop-v1';
export const ENTRY_SCRIPT_NAME = '约会大作战 · 创意工坊';
export const OPENING_REGEX_ID = ${JSON.stringify(rx14.id)};
export const OPENING_REGEX_NAME = ${JSON.stringify(rx14.scriptName)};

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

export const BUILTIN_AVATARS = ${JSON.stringify(builtInAvatars, null, 2)};
export const BUILTIN_CGS = ${JSON.stringify(cgItems, null, 2)};
export const BUILTIN_MAP_COVERS = [
  '/art/map/tengu-tower-night.webp',
  '/art/map/raizen-2-4-dusk.webp',
  '/art/map/hilltop-park-night.webp',
  '/art/map/itsuka-shido-night.webp',
];
`;

mkdirSync(join(ROOT, 'site', 'shared'), { recursive: true });
writeFileSync(join(ROOT, 'site', 'shared', 'card-catalog.js'), catalogModuleCode, 'utf8');

writeFileSync(
  join(ROOT, 'tools', 'base-meta.json'),
  JSON.stringify(
    {
      baseCardFile: relCardFile,
      baseSha256: sha,
      baseVersion: data.character_version || '1.7.0',
      worldName: ext.world || data.name || '约会大作战P-v1.7',
      openingRegexId: rx14.id,
      coreScriptIds: coreScripts.map(s => s.id),
      protectedOpeningCount: protectedOpeningSlots.length,
      replaceOnlyCount: replaceOnlyEntries.length,
      builtInAvatarsCount: builtInAvatars.length,
      builtInCgsCount: cgItems.length,
      extractedWebpCount: extractedCount,
    },
    null,
    2,
  ) + '\n',
  'utf8',
);

console.log(
  `✅ 提取完成：内置精灵 ${builtinSpirits.length} 位，内置头像 ${builtInAvatars.length} 张，内置插画/相册 ${cgItems.length} 项 (新增落盘 WebP ${extractedCount} 张)`,
);
