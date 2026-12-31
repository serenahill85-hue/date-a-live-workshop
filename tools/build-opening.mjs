// 从主卡同步的开场模块和本仓卡内入口生成可交互预览。整卡的正则和脚本由主卡工程构建。

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEDIA_ORIGINS } from '../site/shared/media-origins.js';
import { BUILTIN_AVATARS } from '../site/shared/card-catalog.js';
import { bundleEntryCode } from '../site/entry/build.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const openingDir = join(repoRoot, 'opening');

export function buildOpeningArtifacts(siteOrigin = process.env.PUBLIC_ORIGIN || 'http://localhost:8790', outputRoot = repoRoot, check = false) {
  const baseCss = readFileSync(join(openingDir, 'base', 'base.css'), 'utf8');
  const bodyHtml = readFileSync(join(openingDir, 'base', 'base.body.html'), 'utf8');
  const runtimeModules = readFileSync(join(openingDir, 'base', 'runtime.modules.js'), 'utf8');
  const workshopBridge = readFileSync(join(openingDir, 'workshop-bridge.js'), 'utf8');
  const bootstrapJs = readFileSync(join(openingDir, 'base', 'runtime.boot.js'), 'utf8');

  const cleanOrigin = String(siteOrigin || 'http://localhost:8790').replace(/\/+$/, '');
  const combinedJs = `var __DAL_WORKSHOP_FALLBACK_ORIGIN__ = ${JSON.stringify(cleanOrigin)};\nwindow.DALMediaOrigins = ${JSON.stringify(MEDIA_ORIGINS)};\n${runtimeModules}\n;\n${workshopBridge}\n;\n${bootstrapJs}`;
  const b64Js = Buffer.from(combinedJs, 'utf8').toString('base64');

  // 预览专用的酒馆接口和样例数据不进入主卡。
  const entryBundle = bundleEntryCode(cleanOrigin);
  const previewSeedScript = `
  (function() {
    var apiOrigin = ${JSON.stringify(cleanOrigin)};
    window.__DAL_PREVIEW_API_ORIGIN__ = apiOrigin;
    if (location.protocol === 'file:') {
      // 两个预览入口指向同一份紧凑头像，海报和原画由并排的主卡仓提供。
      const repo = new URL(location.pathname.endsWith('/site/web/opening-preview.html') ? '../../' : '../',location);
      window.__DAL_PREVIEW_ART_BASE__ = new URL('site/web/art',repo).href;
      window.__DAL_PREVIEW_ROOT__ = new URL('../date-a-live-card-dev/',repo).href;
    } else window.__DAL_PREVIEW_ART_BASE__ = apiOrigin + '/art';

    // 在浏览器预览环境中模拟轻量 TavernHelper 内存仓库，使点击「创意工坊 -> 一键导入」在预览页中也能真实跑通并实时同步到角色库！
    if (!window.TavernHelper) {
      var memVars = {};
      try {
        var savedVars = localStorage.getItem('dal_preview_mem_vars');
        if (savedVars) memVars = JSON.parse(savedVars) || {};
      } catch (e) {}

      // 默认预置 2 位样板精灵与 1 份样板存档，开箱即可在 P2「角色库选入」及 P1「开局模板」中点击体验
      if (!Array.isArray(memVars.dal_workshop_spirits) || !memVars.dal_workshop_spirits.length) {
        memVars.dal_workshop_spirits = [
          {
            libId: 'ws:demo-1:星野纱雾',
            source: 'workshop',
            workId: 'demo-1',
            workVersion: 1,
            spirit: {
              name: '星野纱雾',
              codename: 'Stargazer',
              angel: '天球仪（Astrolabe）',
              dress: '神威灵装·十一番',
              powerTier: 'AA-AAA',
              encounter: 's1',
              avatar: ${JSON.stringify(`preset:${BUILTIN_AVATARS[18]?.key || BUILTIN_AVATARS[0].key}`)},
              diskAvatar: location.protocol === 'file:' ? '' : apiOrigin + ${JSON.stringify(BUILTIN_AVATARS[18]?.artPath || BUILTIN_AVATARS[0].artPath)},
              appearance: '银蓝色及腰长发，瞳色如黎明前的深海，常服为宽松针织开衫配百褶裙。',
              personality: '安静慢热，习惯在随身携带的星历手账里记录星轨与心事。',
              background: '常在夜晚的天宫塔顶独自观测空间震余波的夜行精灵。',
              ability: '展开「天球仪」重构局部引力方向与折射星幕。',
              limit: '连续改写引力超过五分钟会导致自身短暂失重眩晕。'
            }
          },
          {
            libId: 'ws:demo-2:白羽铃音',
            source: 'workshop',
            workId: 'demo-2',
            workVersion: 1,
            spirit: {
              name: '白羽铃音',
              codename: 'Snowbell',
              angel: '霜音钟（Campanula）',
              dress: '纯白斗篷与银铃束腰礼装',
              powerTier: 'B-A',
              encounter: 's1',
              avatar: ${JSON.stringify(`preset:${BUILTIN_AVATARS[28]?.key || BUILTIN_AVATARS[1].key}`)},
              diskAvatar: location.protocol === 'file:' ? '' : apiOrigin + ${JSON.stringify(BUILTIN_AVATARS[28]?.artPath || BUILTIN_AVATARS[1].artPath)},
              appearance: '浅雪色短发配淡青发带，怀中总抱着一只修剪整齐的铃兰花篮。',
              personality: '礼貌温柔但对机械噪音高度敏感，受惊时身周飘落不融细雪。',
              background: '隐居在天宫市商店街尽头温室花房打工的温和精灵。',
              ability: '敲响「霜音钟」吸收周围的冲击波与爆音，凝结为冰晶花瓣。',
              limit: '情绪剧烈波动时结界会自行碎裂。'
            }
          }
        ];
      }

      if (!memVars.dal_saves) {
        memVars.dal_saves = {
          last: {
            id: 'last',
            name: '上次开局（五河士道 · 4月10日初遇十香）',
            savedAt: Date.now() - 3600000,
            draft: {
              schemaVersion: 8,
              gender: '男',
              world: 'shido-in',
              playerKind: 'existing',
              identity: 'shido-self',
              name: '五河士道',
              openingSpirit: '夜刀神十香',
              storyMode: 'route',
              openingMode: 'preset',
              presetScene: 's1',
              tone: '原作少年向',
              customSpirits: []
            }
          },
          slots: [
            {
              id: 'ws:demo-save-1',
              name: '佛拉克西纳斯副司令 · 星野纱雾参战档',
              source: 'workshop',
              savedAt: Date.now() - 1800000,
              draft: {
                schemaVersion: 8,
                gender: '男',
                world: 'none',
                playerKind: 'existing',
                identity: 'substitute',
                name: '天宫观测者',
                nameOverride: '天宫观测者',
                openingSpirit: 'oc-1',
                storyMode: 'free',
                openingMode: 'preset',
                presetScene: 's1',
                tone: '原作少年向',
                nextCustomId: 2,
                customSpirits: [
                  {
                    id: 'oc-1',
                    name: '星野纱雾',
                    codename: 'Stargazer',
                    angel: '天球仪（Astrolabe）',
                    dress: '神威灵装·十一番',
                    powerTier: 'AA-AAA',
                    encounter: 's1',
                    avatar: 'preset:kurumi_casual',
                    appearance: '银蓝色及腰长发，瞳色如深海。',
                    personality: '安静慢热，习惯在手账记录星轨。',
                    background: '常在天宫塔顶观测空间震余波的夜行精灵。',
                    ability: '重构局部引力方向与折射星幕。',
                    limit: '连续展开超过五分钟会短暂眩晕。'
                  }
                ]
              }
            }
          ]
        };
      }

      var memBooks = { '约会大作战·主世界书': [] };
      var memRegexes = [];
      var memScripts = [];
      window.TavernHelper = {
        getVariables: function() { return memVars; },
        insertOrAssignVariables: async function(patch) {
          Object.assign(memVars, patch);
          try { localStorage.setItem('dal_preview_mem_vars', JSON.stringify(memVars)); } catch(e){}
        },
        getCharacterWorldbookNames: async function() { return { primary: '约会大作战·主世界书', additional: [] }; },
        getWorldbookNames: async function() { return Object.keys(memBooks); },
        createWorldbook: async function(n, list) { memBooks[n] = list || []; },
        getWorldbook: async function(n) { return memBooks[n] || []; },
        replaceWorldbook: async function(n, list) { memBooks[n] = list || []; },
        rebindCharacterWorldbooks: async function() {},
        getTavernRegexes: async function() { return memRegexes; },
        replaceTavernRegexes: async function(l) { memRegexes = l || []; },
        getScriptTrees: async function() { return memScripts; },
        replaceScriptTrees: async function(l) { memScripts = l || []; }
      };

      // 拦截预览环境下的 /api/images/upload，返回工坊图片直链以便无酒馆时也能完整体验导入流程
      var rawFetch = window.fetch.bind(window);
      window.fetch = async function(input, init) {
        if (String(input) === '/api/images/upload' && init && init.body) {
          var body = JSON.parse(init.body);
          var h = String(body.filename || '').replace(/\\.webp$/i, '');
          return new Response(JSON.stringify({ path: apiOrigin + '/api/images/' + h + '.webp' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return rawFetch(input, init);
      };
    }
  })();
  `;

  const previewHtml = [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<title>【本地验收预览】约会大作战 · 开场建档 + 创意工坊联动</title>',
    '<style>',
    baseCss,
    '</style>',
    '</head>',
    '<body>',
    bodyHtml,
    `<script>${previewSeedScript}\n${entryBundle}</script>`,
    `<script src="data:text/javascript;charset=utf-8;base64,${b64Js}"></script>`,
    '</body>',
    '</html>',
  ].join('\n');

  const previewDir = join(outputRoot, 'preview');
  const webDir = join(outputRoot, 'site', 'web');
  for (const dir of [webDir,previewDir]) {
    const file = join(dir,'opening-preview.html');
    if(check) {
      if(readFileSync(file,'utf8')!==previewHtml) throw Error('工坊预览与源码不一致 '+file);
    } else {
      mkdirSync(dir,{recursive:true});
      writeFileSync(file,previewHtml,'utf8');
    }
  }

  return {
    previewPath: join(previewDir, 'opening-preview.html'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const check = process.argv.includes('--check');
  const dest = process.argv.indexOf('--out-root');
  const res = buildOpeningArtifacts(undefined,dest>0 ? resolve(process.argv[dest+1]) : undefined,check);
  console.log('[build-opening] '+(check?'核验通过 ':'已生成工坊交互预览页 ')+res.previewPath);
}
