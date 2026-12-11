// 排他合成《约会大作战》创意工坊版角色卡：
// 1) 严格核验底卡《约会大作战P-v1.6.json》SHA-256 未被改动
// 2) 仅更新角色正则 #14（约战·显示开场建档页）与追加脚本 #3（dal-workshop-v1）
// 3) 零侵入保留原有 223 条世界书与脚本 #0/#1/#2 源码及内置图包
// 4) 以 'wx' 排他写标志写入 完整卡/ 目录并执行读回校验

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENTRY_SCRIPT_ID, OPENING_REGEX_ID } from '../site/shared/card-catalog.js';
import { buildEntryScriptObject } from '../site/entry/build.mjs';
import { buildOpeningArtifacts } from './build-opening.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function mergeCard({ siteOrigin = process.env.PUBLIC_ORIGIN || 'http://localhost:8790' } = {}) {
  const metaPath = join(repoRoot, 'tools', 'base-meta.json');
  const baseMeta = JSON.parse(readFileSync(metaPath, 'utf8'));
  const baseCardPath = join(repoRoot, baseMeta.baseCardFile || '约会大作战P-v1.6.json');

  const actualBaseHash = sha256File(baseCardPath);
  if (actualBaseHash !== baseMeta.baseSha256) {
    throw new Error(`底卡 SHA-256 校验不匹配！预期 ${baseMeta.baseSha256}，实际 ${actualBaseHash}`);
  }

  // 1. 先编译最新开场页与入口脚本
  buildOpeningArtifacts(siteOrigin);
  const regexReplace = readFileSync(join(repoRoot, 'opening', 'dist', 'regex14-replace.txt'), 'utf8');
  const entryScript = buildEntryScriptObject(siteOrigin);

  // 2. 深拷贝解析底卡
  const card = JSON.parse(readFileSync(baseCardPath, 'utf8'));
  const d = card.data;

  // 3. 更新正则 #14
  const regexes = d.extensions?.regex_scripts;
  if (!Array.isArray(regexes)) throw new Error('底卡缺少 extensions.regex_scripts');
  const rxIdx = regexes.findIndex(r => r.id === OPENING_REGEX_ID);
  if (rxIdx < 0) throw new Error(`未找到开场正则 ${OPENING_REGEX_ID}`);
  regexes[rxIdx] = {
    ...regexes[rxIdx],
    replaceString: regexReplace,
  };

  // 4. 追加或原地更新脚本 #3（绝不触碰 #0/#1/#2）
  const th = d.extensions?.tavern_helper;
  const scripts = th?.scripts;
  if (!Array.isArray(scripts) || scripts.length < 3) {
    throw new Error('底卡缺少预期的 3 条内置酒馆助手脚本');
  }
  const existIdx = scripts.findIndex(s => s.id === ENTRY_SCRIPT_ID);
  if (existIdx >= 0) scripts[existIdx] = entryScript;
  else scripts.push(entryScript);

  const baseVer = String(baseMeta.baseVersion || d.character_version || '1.7.0').replace(/-ws$/, '');
  d.character_version = `${baseVer}-ws`;

  // 5. 使用 'wx' 排他标志先写入唯一临时文件，读回核验通过后原子替换目标文件
  const outDir = join(repoRoot, '完整卡');
  mkdirSync(outDir, { recursive: true });
  const verShort = baseVer.split('.').slice(0, 2).join('.');
  const finalPath = join(outDir, `约会大作战P-v${verShort}_创意工坊版.json`);
  const tmpPath = join(outDir, `.tmp_${ process.pid }_${ Date.now() }.json`);

  const jsonBuf = Buffer.from(JSON.stringify(card, null, 2), 'utf8');
  const fd = openSync(tmpPath, 'wx');
  try {
    writeSync(fd, jsonBuf, 0, jsonBuf.length);
  } finally {
    closeSync(fd);
  }

  // 6. 读回完整性与红线核验
  const verifyCard = JSON.parse(readFileSync(tmpPath, 'utf8'));
  if (verifyCard.data?.character_book?.entries?.length !== 223) {
    unlinkSync(tmpPath);
    throw new Error('读回校验失败：世界书条目数不等于 223');
  }
  const verifyScripts = verifyCard.data?.extensions?.tavern_helper?.scripts || [];
  if (verifyScripts.length !== 4 || verifyScripts[3].id !== ENTRY_SCRIPT_ID) {
    unlinkSync(tmpPath);
    throw new Error('读回校验失败：脚本列表长度或第 4 条入口脚本 ID 异常');
  }
  const verifyRxStr = verifyCard.data?.extensions?.regex_scripts?.[rxIdx]?.replaceString || '';
  const verifyB64 = /base64,([A-Za-z0-9+/=]+)/.exec(verifyRxStr)?.[1] || '';
  const verifyDecodedJs = verifyB64 ? Buffer.from(verifyB64, 'base64').toString('utf8') : '';
  if (!verifyRxStr.includes('dal-title-subactions') || !verifyDecodedJs.includes('btnOpenWorkshop')) {
    unlinkSync(tmpPath);
    throw new Error('读回校验失败：开场正则未包含创意工坊按钮');
  }

  if (existsSync(finalPath)) unlinkSync(finalPath);
  renameSync(tmpPath, finalPath);

  // 再次确认原底卡纹丝未动
  if (sha256File(baseCardPath) !== baseMeta.baseSha256) {
    throw new Error('合成后底卡哈希异常变动！');
  }

  return {
    outputPath: finalPath,
    sizeMb: (jsonBuf.length / (1024 * 1024)).toFixed(2),
    siteOrigin,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const res = mergeCard();
  console.log(`[merge-card] 合成完成：${res.outputPath} (${res.sizeMb} MB, SITE_ORIGIN=${res.siteOrigin})`);
}
