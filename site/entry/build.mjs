// 零依赖确定性打包器：将每个模块封装为独立作用域函数（杜绝跨文件局部变量重名污染），输出酒馆助手 4.11+ 标准脚本 JSON。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { entryFromWorldInfo, regexFromTavern } from '../shared/formats.js';
import { workHashInput } from '../shared/parts.js';
import { PROTECTED_OPENING_UIDS, ENTRY_SCRIPT_ID, ENTRY_SCRIPT_NAME } from '../shared/card-catalog.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');

function moduleVarName(relPath) {
  return `m_${relPath.replace(/\.m?js$/, '').replace(/[^A-Za-z0-9]+/g, '_')}`;
}

// 只带每个原件的指纹。发布台提取无需上传主书，也不用把整份原文再塞进入口。
function sourceFingerprints(source) {
  if (!source) return null;
  const rows = Object.values(source.book.entries).filter(e => !PROTECTED_OPENING_UIDS.has(e.uid));
  const hash = (kind, data) => createHash('sha256').update(workHashInput(kind, data)).digest('hex');
  return {
    entry: Object.fromEntries(rows.map(entryFromWorldInfo).map(row=>[row.name,hash('entry',row)])),
    regex: Object.fromEntries(source.regexes.map(regexFromTavern).map(row=>[row.id,hash('regex',row)])),
  };
}

export function bundleEntryCode(siteOrigin = process.env.PUBLIC_ORIGIN || 'http://localhost:8790', source) {
  const visited = new Set();
  const ordered = [];

  function collect(absPath) {
    const norm = resolve(absPath);
    if (visited.has(norm)) return;
    visited.add(norm);
    const src = readFileSync(norm, 'utf8');
    const importRe = /^\s*import\s+\{([^}]*)\}\s+from\s+['"](\.[^'"]+)['"];?\s*$/gm;
    let m;
    while ((m = importRe.exec(src)) !== null) {
      collect(resolve(dirname(norm), m[2]));
    }
    ordered.push(norm);
  }

  const mainAbs = join(__dirname, 'src', 'main.js');
  collect(mainAbs);

  const chunks = ordered.map(absPath => {
    const rel = relative(siteRoot, absPath).replace(/\\/g, '/');
    const src = readFileSync(absPath, 'utf8');
    const exportedNames = [];

    const body = src
      .replace(/^\s*import\s+\{([^}]*)\}\s+from\s+['"](\.[^'"]+)['"];?\s*$/gm, (_full, specifiers, depRel) => {
        const depAbs = resolve(dirname(absPath), depRel);
        const depNormRel = relative(siteRoot, depAbs).replace(/\\/g, '/');
        const mappedSpecs = specifiers.replace(/\s+as\s+/g, ': ');
        return `const { ${mappedSpecs} } = ${moduleVarName(depNormRel)};`;
      })
      .replace(/^\s*export\s+(async\s+function|function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm, (_full, decl, name) => {
        exportedNames.push(name);
        return `${decl} ${name}`;
      });

    if (/^\s*(?:import\s|export\s)/m.test(body)) {
      throw new Error(`打包失败：${rel} 含有未转换的 import / export 语句`);
    }

    return [
      `  // --- ${rel} ---`,
      `  const ${moduleVarName(rel)} = (() => {`,
      body.trim(),
      `    return { ${exportedNames.join(', ')} };`,
      '  })();',
    ].join('\n');
  });

  const cleanOrigin = String(siteOrigin).replace(/\/+$/, '');
  const mainVar = moduleVarName(relative(siteRoot, mainAbs).replace(/\\/g, '/'));
  const content = [
    '(function () {',
    '  "use strict";',
    `  const __DAL_WORKSHOP_SITE_ORIGIN__ = ${JSON.stringify(cleanOrigin)};`,
    '  const __DAL_WORKSHOP_BASE__ = ' + JSON.stringify(sourceFingerprints(source)) + ';',
    ...chunks,
    '  try {',
    `    ${mainVar}.startWorkshopEntry(typeof window !== "undefined" ? window : globalThis);`,
    '  } catch (err) {',
    '    console.error("[约战创意工坊] 启动异常", err);',
    '  }',
    '})();',
  ].join('\n\n');

  // 构建期语法自检
  new Function(content);
  return content;
}

export function buildEntryScriptObject(siteOrigin = process.env.PUBLIC_ORIGIN || 'http://localhost:8790', source) {
  const content = bundleEntryCode(siteOrigin, source);
  return {
    type: 'script',
    enabled: true,
    name: ENTRY_SCRIPT_NAME,
    id: ENTRY_SCRIPT_ID,
    content,
    info: '《约会大作战》创意工坊入口与图片/角色库/跨局存档桥接层（免登录浏览导入，随时一键卸载还原）。',
    button: {
      enabled: true,
      buttons: [{ name: '创意工坊', visible: true }],
    },
    data: {},
    export_with: {
      data: true,
      button: true,
    },
  };
}

export function buildEntryArtifacts(origin, outputRoot = dirname(siteRoot), check = false) {
  const script = buildEntryScriptObject(origin);
  const outDir = join(outputRoot, 'site', 'dist');
  const outPath = join(outDir, '酒馆助手脚本-约战创意工坊.json');
  const content = JSON.stringify(script,null,2)+'\n';
  if (check) {
    if (readFileSync(outPath,'utf8') !== content) throw Error('工坊入口与源码不一致 ' + outPath);
  } else {
    mkdirSync(outDir,{recursive:true});
    writeFileSync(outPath,content,'utf8');
  }
  return {outPath,bytes:Buffer.byteLength(script.content)};
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const check = process.argv.includes('--check');
  const dest = process.argv.indexOf('--out-root');
  const res = buildEntryArtifacts(undefined,dest>0 ? resolve(process.argv[dest+1]) : undefined,check);
  console.log('[build:entry] '+(check?'核验通过 ':'已生成 ')+res.outPath+' '+res.bytes+' 字节');
}
