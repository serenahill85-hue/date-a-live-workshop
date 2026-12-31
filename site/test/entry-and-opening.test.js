// 卡内入口脚本（原子导入/安全卸载/留档保护/双写钩子/TT 4 点兼容）与开场建档编译产物测试。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

import { createHash } from 'node:crypto';
import { buildEntryScriptObject } from '../entry/build.mjs';
import { buildOpeningArtifacts } from '../../tools/build-opening.mjs';
import { buildImportPlan, executeImportPlan, executeUninstallWork } from '../entry/src/core.js';
import { attachHostBridge, importBundle } from '../entry/src/bridge.js';
import { managementInfo } from '../entry/src/management.js';
import { BACKUP_BOOK_NAME, loadCurrentLedger } from '../entry/src/store.js';
import { BUILTIN_AVATARS } from '../shared/card-catalog.js';
import { MEDIA_ORIGINS } from '../shared/media-origins.js';
import { avatarKey, normalizeEntry, normalizeRegex, normalizeSpirit, workHashInput } from '../shared/parts.js';
import { extractFromCard } from '../entry/src/extract.js';
import { upsertLibrarySpirit } from '../entry/src/spirits.js';
import { createStHost } from '../entry/src/host.js';
import { regexFromTavern } from '../shared/formats.js';
import { startWorkshopEntry } from '../entry/src/main.js';
import { applyRuntimeMediaHooks } from '../entry/src/media.js';
import { sha256Hex } from '../shared/digest.js';
import { loadSpiritLibrary } from '../entry/src/spirits.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..');

function createMockHostEnvironment() {
  const vars = {};
  const ls = new Map();
  const books = {
    '约会大作战·主书': [
      {
        name: '[角色] 时崎狂三',
        enabled: false, // 玩家故意关掉了这条，替换正文时必须保留 false！
        strategy: { type: 'selective', keys: ['狂三'] },
        position: { type: 'before_character_definition', order: 10 },
        content: '原版狂三内容',
      },
    ],
  };
  let regexes = [];
  let scripts = [];
  const card={avatar:'约战.png',data:{extensions:{regex_scripts:[],tavern_helper:{scripts:[],variables:{}}}}};
  const ctx={characterId:0,characters:[card],persist:async (avatars,key,value)=>{
    if(key==='regex_scripts')regexes=value.map(regexFromTavern);
    card.data.extensions[key]=value;
    return {updated:avatars};
  }};

  const mockWin = {
    SillyTavern:{getContext:()=>ctx},
    __TAURI__: true,
    location: { protocol: 'tauri:', host: 'localhost', origin: 'tauri://localhost' },
    navigator: { userAgent: 'Mozilla/5.0 TauriTavern' },
    localStorage: {
      getItem: k => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: k => ls.delete(k),
    },
    __DAL_ART_URL__: url => `orig:${url}`,
    DALCgCatalog: {
      assets: [{ id: 'origami.CG-01', roleKey: 'origami', roleName: '鸢一折纸', sceneId: 'CG-01', kind: 'cg', title: '苍穹拔刃', stageMin: '陌生', rating: 'safe' }],
    },
    dispatchEvent: () => {},
    async fetch(url,init) {
      const s = String(url);
      if (s==='/api/characters/merge-attributes') {
        const {avatar,data:{extensions}}=JSON.parse(init.body);
        const [key]=Object.keys(extensions);
        const result=await ctx.persist([avatar],key,extensions[key]);
        return {ok:result.updated.includes(avatar)};
      }
      if (s==='/api/characters/get') return {ok:true,json:()=>structuredClone(card)};
      if (s === '/api/images/upload') {
        // 模拟 TauriTavern 返回不带前导斜杠的相对路径
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ path: 'user/images/dal-workshop/demo.webp' }),
        };
      }
      if (s.includes('/html-fallback')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'text/html; charset=utf-8' },
          text: async () => '<!doctype html><html><body>SPA Fallback</body></html>',
        };
      }
      throw new Error(`Unexpected fetch: ${s}`);
    },
    TavernHelper: {
      getVariables: () => vars,
      insertOrAssignVariables: async patch => Object.assign(vars, patch),
      getCharacterWorldbookNames: async () => ({ primary: '约会大作战·主书', additional: [] }),
      getWorldbookNames: async () => Object.keys(books),
      createWorldbook: async (n, init) => {
        books[n] = init || [];
      },
      getWorldbook: async n => books[n] || [],
      replaceWorldbook: async (n, list) => {
        books[n] = list;
      },
      rebindCharacterWorldbooks: async () => {},
      getTavernRegexes: async () => regexes,
      replaceTavernRegexes: async l => {
        regexes = l;
      },
      getScriptTrees: () => scripts,
      replaceScriptTrees: l => {
        scripts = l;
      },
    },
  };

  return { host: createStHost(mockWin), mockWin, vars, books };
}

test('工坊检查不会给尚在导入的主书或备份书写入空数组',async()=>{
  const main = '约会大作战·主书';
  for (const situation of ['names-late', 'empty', 'unavailable', 'unbound', 'names-api-missing']) {
    const {host, mockWin, books} = createMockHostEnvironment();
    const th = mockWin.TavernHelper;
    const calls = [];
    if (situation === 'names-late') th.getWorldbookNames = () => [];
    if (situation === 'empty') books[main] = [];
    if (situation === 'unavailable') th.getWorldbook = () => { throw Error('read failed'); };
    if (situation === 'unbound') th.getCharacterWorldbookNames = () => ({primary:null});
    if (situation === 'names-api-missing') { delete th.getWorldbookNames; delete books[main]; }
    const before = structuredClone(books);
    for (const key of ['createWorldbook', 'replaceWorldbook', 'updateWorldbookWith']) th[key] = (...args) => calls.push([key, args[0]]);
    Object.assign(mockWin.SillyTavern.getContext(),{loadWorldInfo:()=>({entries:{}}), saveWorldInfo:(n)=>calls.push(['disk',n])});
    host.fetchJson = () => { calls.push(['network']);return {hasUpdate:true}; };
    const ledger=await loadCurrentLedger(host);
    ledger.installed.one={records:[{kind:'entry',op:'replace',name:'原件',targetKey:'原件'}]};
    await managementInfo(host,ledger);
    assert.deepEqual(calls,[],situation);
    assert.deepEqual(books,before);
  }
});

test('书名列表延迟后恢复时，发布台重读主书，不用空结果替代玩家资料', async () => {
  const {host, mockWin, books} = createMockHostEnvironment();
  const th = mockWin.TavernHelper, primary = Object.keys(books)[0];
  let visible = false;
  th.getWorldbookNames = () => visible ? [primary] : [];
  const saved = structuredClone(books);
  const writes = [];
  th.createWorldbook = name => writes.push(name);
  await assert.rejects(extractFromCard(host),/主世界书/);
  visible = true;
  assert.equal((await extractFromCard(host)).items.length,1);
  assert.deepEqual(writes,[]);
  assert.deepEqual(books,saved);
});

test('真实助手深合并变量时，删除本书安装记录，其他全局变量与其他书不动',async()=>{
  const { host, mockWin, vars } = createMockHostEnvironment();
  vars.unrelated = { keep: true };
  vars.dal_workshop = { books: { A: { installed: { old:{} } }, B: { keep: 1 } } };
  mockWin.TavernHelper.insertOrAssignVariables = () => assert.fail('深合并会残留旧记录');
  mockWin.TavernHelper.updateVariablesWith = async (fn, options) => {
    assert.deepEqual(options, { type: 'global' });
    Object.assign(vars, fn(structuredClone(vars)));
  };
  const next = { books: { A: {}, B: { keep: 1 } } };
  assert.equal(await host.writeGlobalVar('dal_workshop', next), true);
  assert.deepEqual(vars, { unrelated: { keep: true }, dal_workshop: next });
});

test('助手跨 iframe 返回的正则主副触发词，经模组安装、重装和卸载后仍可触发', async () => {
  const { host, books } = createMockHostEnvironment();
  const [main, second] = runInNewContext(String.raw`[/\bAST\b/, /\bDEM\b/i]`);
  const strategy = { type: 'selective', keys: ['原词', main], keys_secondary: { logic: 'and_any', keys: [second] } };
  const book = '约会大作战·主书';
  books[book].push({ name: '普通条目', uid: 10, enabled: true, strategy, content: '测试' });
  const install = ()=>executeImportPlan(host,buildImportPlan(host,{work:{id:'one'},parts:[
    {kind:'entry',op:'add',data:{name:'新条目',content:'新正文'}}]}));
  const check = () => {
    const saved = books[book].find(e => e.uid === 10);
    assert.deepEqual(saved.strategy.keys, ['原词', String(main)]);
    assert.deepEqual(saved.strategy.keys_secondary, { logic: 'and_any', keys: [String(second)] });
  };
  await install();
  check();
  await install();
  check();
  await executeUninstallWork(host,'one');
  check();
  assert.equal(strategy.keys[1], main);
});

test('TauriTavern 兼容：拦截 HTML 伪装响应，并为图片上传补齐前导斜杠', async () => {
  const { host } = createMockHostEnvironment();
  assert.equal(host.isTauri, true);

  await assert.rejects(() => host.fetchJson('https://example.com/html-fallback'), /网页而非 JSON/);
  const uploadedPath = await host.uploadUserImage('a'.repeat(64), btoa('fakewebp'));
  assert.equal(uploadedPath, '/user/images/dal-workshop/demo.webp');
});

test('入口原子导入与卸载：保留玩家条目开关、原样还原备份、手工改动自动转为【卸载留档】、零侵入挂载 CG 与头像钩子', async () => {
  const { host, mockWin, books } = createMockHostEnvironment();
  const fakeHash = 'b'.repeat(64);

  const bundle = {
    work: { id: 'w-test-1', title: '狂三增强包', version: 1, wbMode: 'merge' },
    images: { [fakeHash]: btoa('RIFFxxxxWEBP') },
    parts: [
      {
        ord: 0,
        kind: 'entry',
        op: 'replace',
        targetKey: '[角色] 时崎狂三',
        name: '[角色] 时崎狂三',
        data: {
          name: '[角色] 时崎狂三',
          enabled: true,
          strategy: { type: 'selective', keys: ['狂三'] },
          position: { type: 'before_character_definition', order: 10 },
          content: '工坊新版狂三设定',
        },
      },
      {
        ord: 1,
        kind: 'entry',
        op: 'add',
        name: '[地点] 复古钟表店',
        data: {
          name: '[地点] 复古钟表店',
          enabled: true,
          strategy: { type: 'selective', keys: ['钟表店'] },
          position: { type: 'before_character_definition', order: 20 },
          content: '工坊新增地点内容',
        },
      },
      {
        ord: 2,
        kind: 'cg',
        op: 'add',
        name: '时崎狂三 · 钟表店午后',
        data: {
          id: 'sp_3.CG-WS01',
          roleKey: 'sp_3',
          roleName: '时崎狂三',
          sceneId: 'CG-WS01',
          kind: 'cg',
          title: '钟表店午后',
          stageMin: '熟络',
          rating: 'safe',
          publicSocial: false,
          cue: '午后阳光',
          image: fakeHash,
          width: 1280,
          height: 720,
        },
      },
    ],
  };

  const plan = buildImportPlan(host, bundle);
  await executeImportPlan(host, plan);

  // 1. 验证替换世界书正文但保留玩家原本的 enabled: false
  const replaced = books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三');
  assert.equal(replaced.content, '工坊新版狂三设定');
  assert.equal(replaced.enabled, false);

  // 2. 验证零侵入 CG 目录覆写钩子已包含原卡 CG + 工坊新增 CG
  assert.equal(mockWin.__DAL_CG_CATALOG_OVERRIDE__.length, 2);
  assert.ok(mockWin.__DAL_CG_CATALOG_OVERRIDE__.some(c => c.id === 'sp_3.CG-WS01'));

  // 3. 模拟玩家手工改写了新增条目「[地点] 复古钟表店」，测试卸载时自动转为停用【卸载留档】而非误删
  const added = books['约会大作战·主书'].find(e => e.name === '[地点] 复古钟表店');
  added.content = '玩家自己补充的私房剧情笔记';

  await executeUninstallWork(host, 'w-test-1');

  const restored = books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三');
  assert.equal(restored.content, '原版狂三内容');

  const archived = books['约会大作战·主书'].find(e => e.name === '【卸载留档】[地点] 复古钟表店');
  assert.ok(archived, '手工修改过的条目应转为【卸载留档】');
  assert.equal(archived.enabled, false);
  // 全部工坊 CG 卸载清空后，自动撤销覆盖数组，原卡直接使用自身完整的 DALCgCatalog
  assert.equal(mockWin.__DAL_CG_CATALOG_OVERRIDE__, undefined);
});

test('防卡死回归：入口脚本严禁调用 replaceScriptButtons、进卡零 DOM 挂载、未装扩展零改写原卡钩子、行内 display:none 防吞点击', () => {
  const built = buildEntryScriptObject(MEDIA_ORIGINS.workshop);
  // 严禁在可执行代码中调用 replaceScriptButtons（仅允许注释说明），否则会触发 16MB 角色扩展反复保存与脚本死循环重载
  const codeWithoutComments = built.content.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(codeWithoutComments.includes('replaceScriptButtons'), false, '入口打包产物绝不可包含 replaceScriptButtons 调用');
  assert.deepEqual(built.export_with, { data: true, button: true });
  assert.deepEqual(built.button, { enabled: true, buttons: [{ name: '创意工坊', visible: true }] });

  // 模拟酒馆主窗口 + TavernHelper 脚本沙箱 iframe 分离环境
  const appendedNodes = [];
  const origArtFn = url => `packaged:${url}`;
  const hostWin = {
    location: { protocol: 'http:', host: '127.0.0.1:8000', origin: 'http://127.0.0.1:8000', href: 'http://127.0.0.1:8000/' },
    navigator: { userAgent: 'Mozilla/5.0 Chrome' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    __DAL_ART_URL__: origArtFn,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    document: {
      documentElement: {},
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement(tag) {
        const children = [];
        const classes = new Set();
        const attrs = new Map();
        const styleProps = new Map();
        const el = {
          tagName: tag.toUpperCase(),
          id: '',
          className: '',
          innerHTML: '',
          textContent: '',
          src: '',
          style: {
            cssText: '',
            display: '',
            setProperty: (k, v, prio) => styleProps.set(k, { v, prio }),
            getPropertyValue: k => styleProps.get(k)?.v || '',
            getPropertyPriority: k => styleProps.get(k)?.prio || '',
          },
          classList: {
            add: (...cs) => cs.forEach(c => classes.add(c)),
            remove: (...cs) => cs.forEach(c => classes.delete(c)),
            contains: c => classes.has(c),
          },
          setAttribute: (k, v) => attrs.set(k, v),
          getAttribute: k => attrs.get(k),
          matches: () => false,
          append: (...ns) => children.push(...ns),
          appendChild: n => children.push(n),
          remove: () => {
            const i = appendedNodes.indexOf(el);
            if (i >= 0) appendedNodes.splice(i, 1);
          },
          addEventListener: () => {},
          removeEventListener: () => {},
          querySelector: sel => {
            if (sel === 'iframe') return { style: {}, contentWindow: {} };
            return {
              style: {},
              classList: { add() {}, remove() {}, contains: () => false },
              addEventListener() {},
              querySelector: () => ({ addEventListener() {}, style: {} }),
              querySelectorAll: () => [],
            };
          },
          querySelectorAll: () => [],
          attachShadow: () => ({ append: (...ns) => children.push(...ns) }),
        };
        return el;
      },
      body: {
        appendChild: node => appendedNodes.push(node),
      },
    },
  };

  const buttonHandlers = new Map(), lifecycle = new Map();
  let replaceButtonsCalled = 0;
  const scriptWin = {
    parent: hostWin,
    getVariables: () => ({}),
    getButtonEvent: name => `btn:${name}`,
    eventOn: (evName, fn) => {
      buttonHandlers.set(evName, fn);
      return () => buttonHandlers.delete(evName);
    },
    replaceScriptButtons: () => {
      replaceButtonsCalled++;
    },
    addEventListener: (type,fn) => lifecycle.set(type,fn),
    removeEventListener: (type,fn) => { if (lifecycle.get(type)===fn) lifecycle.delete(type); },
  };

  const { api, cleanup } = startWorkshopEntry(scriptWin);
  assert.deepEqual([...lifecycle.keys()],['pagehide']);

  // 1) 进卡瞬间：零 replaceScriptButtons、零 body 浮层节点、原卡 __DAL_ART_URL__ 与 __DAL_CG_CATALOG_OVERRIDE__ 完全零触碰
  assert.equal(replaceButtonsCalled, 0);
  assert.equal(appendedNodes.length, 0, '未点开创意工坊前不应向 document.body 挂载任何浮层节点');
  assert.equal(hostWin.__DAL_ART_URL__, origArtFn, '无替换头像时不应包装原卡 __DAL_ART_URL__');
  assert.equal(hostWin.__DAL_CG_CATALOG_OVERRIDE__, undefined, '无工坊 CG 时不应覆写 __DAL_CG_CATALOG_OVERRIDE__');
  assert.ok(buttonHandlers.has('btn:创意工坊'), '应通过脚本窗口自身 getButtonEvent + eventOn 绑定按钮');

  // 2) 点击「创意工坊」按钮后才懒加载创建浮层，且打开为 flex !important，关闭立刻切回 none !important
  buttonHandlers.get('btn:创意工坊')();
  assert.equal(appendedNodes.length, 1);
  assert.equal(appendedNodes[0].style.getPropertyValue('display'), 'flex');
  assert.equal(appendedNodes[0].style.getPropertyPriority('display'), 'important');

  api.close();
  assert.equal(appendedNodes[0].style.getPropertyValue('display'), 'none');
  assert.equal(appendedNodes[0].style.getPropertyPriority('display'), 'important');

  // 3) 相对路径、新旧完整 URL 及传统面板相对键都应命中同一替换项。
  applyRuntimeMediaHooks(createStHost(scriptWin), {
    avatars: { replacedDefaults: { 时崎狂三: '/user/images/dal-workshop/custom-kurumi.webp' }, extras: [] },
    cgs: [],
  });
  const target=BUILTIN_AVATARS.find(a=>a.roleName==='时崎狂三').relFile;
  const other=BUILTIN_AVATARS.find(a=>a.roleName==='夜刀神十香').relFile;
  for (const prefix of [MEDIA_ORIGINS.cdn+'panel/', 'panel/', '']) {
    assert.equal(hostWin.__DAL_ART_URL__(prefix + target), '/user/images/dal-workshop/custom-kurumi.webp');
    assert.equal(hostWin.__DAL_ART_URL__(prefix + other), 'packaged:' + prefix + other);
  }
  const external='https://external.invalid/panel/'+target;
  assert.equal(hostWin.__DAL_ART_URL__(external), 'packaged:'+external);

  lifecycle.get('pagehide')();
  cleanup();
  assert.equal(lifecycle.size, 0);
  assert.equal(appendedNodes.length, 0);
  assert.equal(buttonHandlers.size, 0);
});

test('角色 + 世界书条目一体化导入与卸载：同时写入开场角色库与主世界书，卸载时双端同步移除', async () => {
  const { host, books } = createMockHostEnvironment();
  const avHash = 'c'.repeat(64);
  const bundle = {
    work: { id: 'w-firefly-1', title: '流萤 〈Molten Knight〉', version: 1, wbMode: 'merge' },
    images: { [avHash]: btoa('RIFFxxxxWEBP') },
    parts: [
      {
        ord: 0,
        kind: 'spirit',
        op: 'add',
        name: '流萤 · 〈Molten Knight〉',
        data: {
          name: '流萤',
          codename: 'Molten Knight',
          angel: '焚天炽铠（萨姆）',
          dress: '神威灵装·十一番',
          avatar: avHash,
          appearance: '银灰色及腰渐变长发',
        },
      },
      {
        ord: 1,
        kind: 'entry',
        op: 'add',
        name: '流萤',
        data: {
          name: '流萤',
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 100 },
          content: '<流萤>\n完整四声部角色设定与台词\n</流萤>',
        },
      },
    ],
  };

  const plan = buildImportPlan(host, bundle);
  await executeImportPlan(host, plan);

  const spirits = loadSpiritLibrary(host);
  assert.equal(spirits.length, 1);
  assert.equal(spirits[0].spirit.name, '流萤');
  assert.ok(books['约会大作战·主书'].some(e => e.name === '流萤' && e.content.includes('完整四声部角色设定')));

  await executeUninstallWork(host, 'w-firefly-1');
  assert.equal(loadSpiritLibrary(host).length, 0);
  assert.equal(books['约会大作战·主书'].some(e => e.name === '流萤'), false);
});

test('工坊预览直接拼接主卡同步的运行模块、桥接与启动代码，两个预览入口一致', t => {
  const root = mkdtempSync(join(tmpdir(), 'dal-opening-preview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { previewPath } = buildOpeningArtifacts('http://localhost:8790', root);
  const previewHtml = readFileSync(previewPath, 'utf8');
  assert.ok(previewHtml === readFileSync(join(root, 'site/web/opening-preview.html'), 'utf8'));
  assert.ok(previewHtml.includes('dal-title-subactions'), '预览页应包含 P1 双排副操作栏样式');
  assert.ok(previewHtml.includes('DALWorkshop'), '预览页应内联卡内工坊入口桥接层');
  // file 预览不依赖本地工坊服务，预览目录与网页目录共用同一份已同步头像。
  const seed = previewHtml.split('window.__DAL_PREVIEW_API_ORIGIN__')[1].split('if (!window.TavernHelper)')[0];
  for (const rel of ['preview','site/web']) {
    const location = new URL('file:///fixture/workshop/' + rel + '/opening-preview.html');
    const win = {};
    runInNewContext('window.__DAL_PREVIEW_API_ORIGIN__' + seed, {window:win,location,URL,apiOrigin:'http://localhost:8790'});
    assert.equal(new URL(win.__DAL_PREVIEW_ART_BASE__ + '/',location).pathname,'/fixture/workshop/site/web/art/');
    assert.equal(new URL(win.__DAL_PREVIEW_ROOT__,location).pathname,'/fixture/date-a-live-card-dev/');
  }
  const b64 = /<script src="data:text\/javascript;charset=utf-8;base64,([A-Za-z0-9+/=]+)"/.exec(previewHtml)?.[1];
  assert.ok(b64);
  const decoded = Buffer.from(b64, 'base64').toString('utf8');
  const chunks = ['base/runtime.modules.js', 'workshop-bridge.js', 'base/runtime.boot.js']
    .map(name => readFileSync(join(repoRoot, 'opening', name), 'utf8'));
  assert.ok(decoded.endsWith(chunks.join('\n;\n')), '预览不应夹带工坊旧启动脚本或第二份手写桥接');
  const config = {};
  runInNewContext(decoded.slice(0,decoded.indexOf(chunks[0])), {window:config});
  assert.deepEqual({...config.DALMediaOrigins}, MEDIA_ORIGINS, '媒体配置须在运行模块之前可用');
  assert.equal(decoded.split('window.DALOpeningWorkshopExt =').length, 2);
  new Function(decoded);
  assert.ok(decoded.includes('DALOpeningWorkshopExt'));
  assert.ok(decoded.includes('btnOpenWorkshop'));
  assert.ok(decoded.includes('btnOpenSaves'));
  assert.ok(decoded.includes('dalP2WorkshopGroup'));
  assert.ok(decoded.includes('btnOpenUpdates') && decoded.includes('dal-updates-changed'));
  assert.ok(!decoded.includes('probeCoverOta'));
});

function mountOpeningBridge() {
  const storage = new Map(), listeners = new Map(), timers = new Set(), nodes = new Map();
  let id = 0;
  function element() {
    return {
      addEventListener(type, fn) { this[type] = fn; },
      removeEventListener(type, fn) { if (this[type] === fn) delete this[type]; },
      children: [], appendChild(node) { this.children.push(node); }, append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children=nodes; }, showModal() { this.open=true; },
      after() {}, setAttribute() {}, querySelector() { return null; },
    };
  }
  const document = {
    body: element(), createElement: element, querySelector() { return null; },
    getElementById(key) {
      if (!nodes.has(key)) nodes.set(key, element());
      return nodes.get(key);
    },
  };
  const win = {
    document, prompt: () => assert.fail('内嵌页面不能调用原生输入框'),
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    setTimeout() { timers.add(++id); return id; },
    clearTimeout(timer) { timers.delete(timer); },
  };
  win.window = win;
  win.DALMediaOrigins = MEDIA_ORIGINS;
  const modules = readFileSync(join(repoRoot, 'opening/base/runtime.modules.js'), 'utf8');
  const bridge = readFileSync(join(repoRoot, 'opening/workshop-bridge.js'), 'utf8');
  runInNewContext(modules + '\n;\n' + bridge, win);
  const draft={world:'shido-in',customSpirits:[],playerKind:'existing',identity:'shido-self'};
  win.DALOpeningWorkshopExt.mount({
    window: win, document, core: win.DALOpeningCore, lifetime: win.DALOpeningLifetime,
    getDraft: () => draft,
  });
  return { storage, listeners, timers, nodes, document };
}

test('工坊开场离线保存满 30 份时保留旧模板并提示', async () => {
  const { storage, nodes, document } = mountOpeningBridge();
  const key = 'dal-saves-backup:v1';
  const before = JSON.stringify({ slots: Array.from({ length: 30 }, (_, i) => ({ id: 'old-' + i })) });
  storage.set(key, before);
  const task=nodes.get('btnP7SaveSlot').click();
  const dialog=document.body.children.find(el=>el.open);
  const input=dialog.children.find(node=>node.className==='dal-input');
  const actions=dialog.children.find(node=>node.className==='dal-editor-actions');
  assert.match(dialog.children.find(node=>node.className==='dal-hint').textContent,/跨聊天共用.*30 份/);
  assert.match(input.value,/^五河士道/);
  input.value='新模板';
  actions.children.find(node=>node.textContent==='保存').onclick();
  dialog.onclose();
  await task;
  await new Promise(setImmediate);
  assert.ok(storage.get(key) === before, '不能把最早的存档挤掉');
  assert.match(nodes.get('openingSendStatus').textContent, /已满 30/);
});

test('工坊开场随页面缓存暂停与恢复，真正退出后清除定时器和监听', () => {
  const { listeners, timers } = mountOpeningBridge();
  listeners.get('dal-workshop-changed')();
  assert.ok(timers.size > 0);
  listeners.get('pagehide')({ persisted: true });
  assert.equal(timers.size, 0);
  listeners.get('pageshow')({ persisted: true });
  listeners.get('dal-workshop-changed')();
  assert.ok(timers.size > 0);
  listeners.get('pagehide')({ persisted: false });
  assert.equal(timers.size, 0);
  assert.equal(listeners.size, 0);
});

test('工坊原件比对的纯 JS SHA-256 与 Node 一致',()=>{
  for (const sample of ['', 'dal-workshop-v1', '约会大作战P-v1.8 · 崇宫澪万象圣堂✨'.repeat(12)]) {
    const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
    assert.equal(sha256Hex(sample), expected);
  }
});

test('已导入页不因校验重绘死循环，工坊与官方更新页分离',()=>{
  const importsSrc = readFileSync(join(repoRoot, 'site', 'web', 'js', 'views', 'imports.js'), 'utf8');
  const mainSrc = readFileSync(join(repoRoot, 'site', 'web', 'js', 'main.js'), 'utf8');
  const authSrc = readFileSync(join(repoRoot, 'site', 'web', 'js', 'lib', 'auth.js'), 'utf8');
  const indexHtml = readFileSync(join(repoRoot, 'site', 'web', 'index.html'), 'utf8');

  assert.equal(importsSrc.includes('refreshMe'), false, 'imports.js 不得调用会触发 onAuthChange 重绘死循环的 refreshMe');
  assert.ok(importsSrc.includes('宿主页桥接未响应'), '桥接未响应时应明确提示诊断原因');
  assert.doesNotMatch(importsSrc+mainSrc,/\/api\/originals\/ota-|applyOtaUpdate|checkOta/);
  assert.ok(authSrc.includes('silent = false'), 'refreshMe 应支持静默模式');
  assert.ok(indexHtml.includes('/js/main.js?v=210'), 'index.html 应带版本参数破除边缘 JS 缓存');
  assert.ok(mainSrc.includes('./views/imports.js?v=210'), 'main.js 应同步破除 imports.js 边缘缓存');
  assert.ok(mainSrc.includes('./views/guide.js?v=210'), '换卡指南应加载当前补丁说明');
  const guide = readFileSync(join(repoRoot, 'site', 'web', 'js', 'views', 'guide.js'), 'utf8');
  assert.match(guide, /更新与换卡指南/);
  assert.match(guide, /在线更新[\s\S]*迁移同步上一版作品[\s\S]*本地试装[\s\S]*通行码只显示一次/);
  assert.doesNotMatch(guide, /重新核对|预览补写|预览承接|点「核对」/);
  assert.match(guide, /手机顶栏的铅笔.*「保存」.*「导出」.*复制完整变量.*复制本轮更新.*导出 JSON/);
  assert.match(guide, /时间栏不再遮住剧情[\s\S]*故事神谕是可选插件[\s\S]*选段校正[\s\S]*只选约战变量规则/);
  assert.match(guide, /复制本轮更新[\s\S]*通讯·微笑[\s\S]*转场前人物提前消失/);
  assert.match(guide, /5 条.*本局/);
  assert.match(guide, /正文短信.*不再计数/);
  assert.match(guide, /全局或预设.*重新检查[\s\S]*让 AI 回复[\s\S]*最近一次有效场景/);
  assert.doesNotMatch(guide, /添加书签/);
  assert.match(guide, /0 条.*刷新酒馆[\s\S]*备份.*导入角色卡的世界书.*覆盖同名书/);
  assert.match(guide, /重新处理变量.*无需再请求模型.*重试额外模型解析.*保留原文和变量/);
});

test('正文演出指南的三张 WebP 与文件名指纹一致', () => {
  const guide = readFileSync(join(repoRoot, 'site/web/js/views/guide.js'), 'utf8');
  const files = [...guide.matchAll(/\/art\/guide\/(v21-prose-[a-z]+-([a-f0-9]{10})\.webp)/g)];
  assert.equal(new Set(files.map(([, name]) => name)).size, 3);
  for (const [, name, hash] of files) {
    const image = readFileSync(join(repoRoot, 'site/web/art/guide', name));
    assert.equal(image.toString('ascii', 8, 12), 'WEBP');
    assert.ok(image.length < 250_000, name);
    assert.equal(createHash('sha256').update(image).digest('hex').slice(0, 10), hash);
  }
});

test('多角色扩展导入精确保留「角色名 ↔ 头像」归属，卸载后干净回收', async () => {
  const { host, mockWin } = createMockHostEnvironment();
  const manual = JSON.stringify(Array.from({ length: 48 }, (_, i) => ({ id: 'av_player_' + i, value: 'crop' + i })));
  mockWin.localStorage.setItem('dal-phone-avatar-lib-v1', manual);
  const hashA = '1'.repeat(64);
  const hashB = '2'.repeat(64);

  const bundle = {
    work: { id: 'w-multi-roles', title: '天宫侦探社双人扩展', version: 1, wbMode: 'merge' },
    images: {
      [hashA]: btoa('RIFFaaaaWEBP'),
      [hashB]: btoa('RIFFbbbbWEBP'),
    },
    parts: [
      {
        ord: 0,
        kind: 'entry',
        op: 'add',
        name: '[角色] 神代琉璃',
        data: {
          name: '[角色] 神代琉璃',
          enabled: true,
          strategy: { type: 'selective', keys: ['神代琉璃'] },
          position: { type: 'before_character_definition', order: 100 },
          content: '角色: 神代琉璃',
        },
      },
      {
        ord: 1,
        kind: 'entry',
        op: 'add',
        name: '[角色] 雾岛凛',
        data: {
          name: '[角色] 雾岛凛',
          enabled: true,
          strategy: { type: 'selective', keys: ['雾岛凛'] },
          position: { type: 'before_character_definition', order: 101 },
          content: '角色: 雾岛凛',
        },
      },
      {
        ord: 2,
        kind: 'avatar',
        op: 'add',
        name: '头像 · 神代琉璃（工坊）',
        data: { roleName: '神代琉璃', variant: '工坊', image: hashA },
      },
      {
        ord: 3,
        kind: 'avatar',
        op: 'add',
        name: '头像 · 雾岛凛（工坊）',
        data: { roleName: '雾岛凛', variant: '工坊', image: hashB },
      },
    ],
  };

  const plan = buildImportPlan(host, bundle);
  await executeImportPlan(host, plan);

  assert.equal(mockWin.localStorage.getItem('dal-phone-avatar-lib-v1'), manual, '导入不应挤占玩家手裁的 48 个位置');
  assert.deepEqual(mockWin.__DAL_WORKSHOP_AVATARS__.map(a => a.avatarId), ['avatar:' + hashA, 'avatar:' + hashB]);
  // 2) __DAL_WORKSHOP_AVATARS__ 准确暴露两名原创角色的映射供面板直接渲染
  assert.equal(mockWin.__DAL_WORKSHOP_AVATARS__.length, 2);
  assert.equal(mockWin.__DAL_WORKSHOP_AVATARS__.find(x => x.roleName === '神代琉璃')?.hash, hashA);
  assert.equal(mockWin.__DAL_WORKSHOP_AVATARS__.find(x => x.roleName === '雾岛凛')?.hash, hashB);

  // 3) 卸载后清除工坊角色头像钩子
  await executeUninstallWork(host, 'w-multi-roles');
  assert.equal(mockWin.localStorage.getItem('dal-phone-avatar-lib-v1'), manual);
  assert.equal(mockWin.__DAL_WORKSHOP_AVATARS__.length, 0);
});

test('工坊先于面板启动时，面板发布只读基础目录后立即合并，卸载无残留', () => {
  const { host, mockWin } = createMockHostEnvironment();
  delete mockWin.DALCgCatalog;
  const extra = { id: 'test-ws', diskPath: '/ws.webp' };
  applyRuntimeMediaHooks(host, { cgs: [extra] });
  assert.equal(mockWin.__DAL_CG_CATALOG_OVERRIDE__, undefined);
  mockWin.DALCgCatalog = Object.freeze({ assets: Object.freeze([{ id: 'native', file: 'orig.webp' }]) });
  mockWin.__DAL_WS_MEDIA_READY__();
  const merged = mockWin.__DAL_CG_CATALOG_OVERRIDE__;
  assert.deepEqual(merged.map(v => v.id), ['native', 'test-ws']);
  assert.equal(merged[1].url, '/ws.webp');
  assert.equal(merged[1].previewUrl, '/ws.webp');
  assert.equal(mockWin.DALCgCatalog.assets.length, 1);
  assert.equal(mockWin.__DAL_WS_MEDIA_SYNC_TIMER__, undefined);
  applyRuntimeMediaHooks(host, {});
  assert.equal(mockWin.__DAL_CG_CATALOG_OVERRIDE__, undefined);
  assert.equal(mockWin.__DAL_WS_MEDIA_READY__, undefined);
});

test('替换头像只改指定 targetKey 变体，角色名相同也可分别撤销', async () => {
  const { host, mockWin } = createMockHostEnvironment();
  const [first, second] = BUILTIN_AVATARS.filter(a => a.roleName === '时崎狂三');
  for (const [i, preset] of [first, second].entries()) {
    await executeImportPlan(host, buildImportPlan(host, {
      work: { id: 'variant' + i },
      parts: [{ kind: 'avatar', op: 'replace', name: '同名头像', targetKey: avatarKey(preset.roleName, preset.variant),
        data: { roleName: preset.roleName, image: 'face' + i } }],
    }));
  }
  assert.match(mockWin.__DAL_ART_URL__(first.relFile), /face0.webp/);
  assert.match(mockWin.__DAL_ART_URL__(second.relFile), /face1.webp/);
  assert.deepEqual(mockWin.__DAL_WORKSHOP_AVATARS__.map(a => a.hash), ['face0', 'face1']);
  await executeUninstallWork(host, 'variant0');
  assert.equal(mockWin.__DAL_ART_URL__(first.relFile), 'orig:' + first.relFile);
  assert.match(mockWin.__DAL_ART_URL__(second.relFile), /face1.webp/);
  await executeUninstallWork(host, 'variant1');
  assert.equal(mockWin.__DAL_ART_URL__(second.relFile), 'orig:' + second.relFile);
});

test('合并作品缺主书时在写入前提示，不生成孤儿书', async () => {
  const { host, books } = createMockHostEnvironment();
  const before = structuredClone(books);
  host.getCharBookNames = async () => ({ primary: null });
  const plan = buildImportPlan(host, { work: { id: 'A', wbMode: 'merge' },
    parts: [{ kind: 'entry', op: 'add', data: { name: '设定', content: 'x' } }] });
  await assert.rejects(executeImportPlan(host, plan), /绑定主世界书/);
  assert.deepEqual(books, before);
});

test('工坊角色上传和本地角色库都拒绝不安全的变量名', async () => {
  const { host } = createMockHostEnvironment();
  for (const name of ['constructor', '_a', 'prototype', '..', '007', '星"星', 'a\\b', 'a\u0001b']) {
    const spirit = { name, ability: '星光' };
    assert.throws(() => normalizeSpirit(spirit), /角色姓名/);
    await assert.rejects(upsertLibrarySpirit(host, spirit), /角色姓名/);
  }
  assert.deepEqual(loadSpiritLibrary(host), []);
});

test('3.4 普通作品首次安装和换版都只替换一次脚本，确认局部写盘后再保存台账', async () => {
  const h=createMockHostEnvironment(),th=h.mockWin.TavernHelper;
  const writes=[];
  const ctx=h.mockWin.SillyTavern.getContext(), original=ctx.persist;
  ctx.persist=async(...args)=>{
    const result=await original(...args);
    writes.push({op:'confirmed'});
    return result;
  };
  for(const key of ['replaceScriptTrees','insertOrAssignVariables']){
    const initial=th[key];th[key]=(...args)=>{writes.push({op:key});return initial(...args);};
  }
  h.writeLog=writes;
  for (const version of [1, 2]) {
    writes.length=0;
    await executeImportPlan(h.host, buildImportPlan(h.host, { work: { id: 'demo', version },
      parts: [{ kind: 'script', op: 'add', data: { id: 'sc', name: '扩展', content: String(version) } }] }));
    assert.equal(h.writeLog.filter(w => w.op === 'replaceScriptTrees').length, 1);
    assert.equal(h.writeLog.filter(w=>w.op==='confirmed').length,1);
    assert.ok(h.writeLog.findIndex(w=>w.op==='confirmed') < h.writeLog.findIndex(w=>w.op==='replaceScriptTrees'));
    assert.equal(h.writeLog.at(-1).op,'insertOrAssignVariables');
    assert.equal((await loadCurrentLedger(h.host)).installed.demo.version, version);
    assert.equal((await h.host.getCharScripts())[0].content, String(version));
  }
});

test('批量同步只请求已安装作品，沿用原选择并识别调序，不安装同序号脚本、正则或图片', async () => {
  const { host, mockWin, books } = createMockHostEnvironment();
  let onMessage, reply;
  mockWin.addEventListener = (name, cb) => { if (name === 'message') onMessage = cb; };
  const siteOrigin = 'https://example.invalid';
  const frame = { postMessage: response => { reply = response; } };
  const bundle = {
    work: { id: 'installed', title: '原创内容', version: 1 },
    parts: [
      { kind: 'entry', op: 'add', ord: 0, name: '设定', data: { name: '设定', content: 'old' } },
      { kind: 'regex', op: 'add', ord: 1, data: { id: 'r', script_name: '新正则' } },
      { kind: 'script', op: 'add', ord: 2, data: { id: 's', name: '新脚本' } },
      { kind: 'avatar', op: 'add', ord: 3, data: { image: 'A', roleName: '头像' } },
    ], images: { A: btoa('no') },
  };
  host.uploadUserImage = () => assert.fail('不应上传未选部件的图片');
  assert.throws(() => buildImportPlan(host, bundle, []), /未选择/);
  await executeImportPlan(host, buildImportPlan(host, bundle, [0]));
  bundle.work.version++;
  bundle.parts[0].ord = 2;
  bundle.parts[0].data.content = 'new';
  bundle.parts[2].ord = 0;
  const requests = [];
  host.fetchJson = async url => { requests.push(url); return bundle; };
  attachHostBridge(host, { contentWindow: frame, confirmArmed: async () => true }, { siteOrigin });
  await onMessage({ origin: siteOrigin, source: frame, data: {
    ns: 'dal-workshop', dir: 'req', id: 'batch', action: 'importBatch',
    payload: { workIds: ['not-installed', 'installed', 'installed'] },
  } });
  assert.equal(reply.ok, true, reply.error);
  assert.equal(reply.result.count, 1);
  assert.deepEqual(requests, [siteOrigin + '/api/works/installed/bundle?ords=0']);
  assert.equal(books['约会大作战·主书'].find(e => e.name === '设定').content, 'new');
  assert.deepEqual(await host.getCharScripts(), []);
  assert.deepEqual(await host.getCharRegexes(), []);
});

test('断网应急面板显示丢失备份的作品和仅清记录入口，不改写原件', async t => {
  const h = createMockHostEnvironment();
  const primaryBook = '约会大作战·主书';
  h.vars.dal_workshop={books:{[primaryBook]:{installed:{demo:{workId:'demo',records:[
    {kind:'entry',op:'replace',targetKey:'原件',name:'原件'},
  ]}}}}};
  const before=structuredClone(h.books);
  const noop = () => {};
  const nodes = {};
  function node(selector) {
    return nodes[selector] ??= {
      classList: { add: noop, remove: noop }, style: { setProperty: noop }, setAttribute: noop,
      attachShadow: () => ({ append: noop }), remove: noop, removeEventListener: noop,
      addEventListener(event, cb) { this[event] = cb; },
      querySelector: node, querySelectorAll: () => [],
    };
  }
  Object.assign(h.mockWin, {
    addEventListener: noop, removeEventListener: noop,
    document: { ...h.mockWin.document, createElement: node, querySelectorAll: () => [], body: { appendChild: noop },
      addEventListener: noop, removeEventListener: noop },
  });
  const { api, cleanup } = startWorkshopEntry(h.mockWin);
  t.after(cleanup);
  api.open();
  node('[data-local-mgr]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(node('.offline').innerHTML,/缺少原件备份/);
  assert.match(node('.offline').innerHTML,/data-off-clear="demo">仅清记录/);
  assert.deepEqual(h.books,before);
});

async function syncFixture(t) {
  const { mkdirSync, copyFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const root = mkdtempSync(join(tmpdir(), 'dal-sync-test-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const card = join(root, 'card');
  function source(name, text) {
    const p = join(card, name);
    mkdirSync(dirname(p), {recursive:true});
    writeFileSync(p, text);
  }
  source('src/card/profile.json','{"character_version":"9.2.7","world_name":"测试书"}');
  source('src/frontend/opening/data/tree-thumbnails.json', '{}');
  const origins = {cdn:'https://images.invalid/assets/', workshop:'https://studio.invalid'};
  source('src/media/origins.json', JSON.stringify(origins));
  source('src/frontend/opening/data/catalog.js', 'module.exports={SPIRITS:[]};');
  source('src/frontend/opening/core/worldbook.js','module.exports={normalizeLore:function normalizeLore(rows){return rows ?? [];}};');
  source('src/frontend/panel/data/chat-avatar-files.json', '{}');
  source('src/frontend/panel/data/cg-catalog.js', 'module.exports={assets:[]};');
  source('src/frontend/panel/data/worldbook-projection-defaults.js', 'module.exports=[];');
  source('src/frontend/panel/data/scene-art-sources.json', '[]');
  source('src/frontend/panel/art/combat/sources.json', '{"assets":[]}');
  source('src/frontend/panel/art/gal-fallback/manifest.json', '{"files":{"room-day":"fixture"}}');
  source('src/frontend/panel/art/gal-fallback/room-day.webp', 'fixture-image');
  const chunks = {'base.css':'body{}','base.body.html':'<p>开局</p>',
    'runtime.modules.js':'window.moduleReady=true;', 'runtime.boot.js':'window.boot();',
    'workshop-bridge.js':'window.bridgeReady=true;\n'};
  source('tools/build-opening.mjs','export function buildOpening(opts){return opts.workshopBase ? '+ JSON.stringify(chunks) +' : {}}');
  mkdirSync(join(root,'tools'));
  mkdirSync(join(root,'site/shared'), {recursive:true});
  const sync = join(root, 'tools/sync-from-card-dev.mjs');
  copyFileSync(join(repoRoot,'tools/sync-from-card-dev.mjs'), sync);
  writeFileSync(join(root, 'tools/base-meta.json'), JSON.stringify({ baseCardFile:'v1.6.json', baseSha256:'obsolete' }));
  const run = (...args) => execFileSync(process.execPath, [sync,...args], {
    stdio:'pipe', env:{...process.env, CARD_DEV_ROOT:card},
  });
  writeFileSync(join(root, 'site/package.json'), '{"type":"module"}');
  return {root, run, origins, source, chunks};
}

test('主卡开场同步直接使用模块，即使脚本只有几十字节且没有旧锚点', async t => {
  const {root, run, chunks}=await syncFixture(t);
  run();
  for (const [name, value] of Object.entries(chunks)) {
    const directory = name === 'workshop-bridge.js' ? 'opening' : 'opening/base';
    assert.equal(readFileSync(join(root,directory,name),'utf8'), value.trimEnd() + '\n');
  }
  assert.equal(readFileSync(join(root,'site/web/art/gal-fallback/room-day.webp'),'utf8'), 'fixture-image');
  const {normalizeLore}=await import(pathToFileURL(join(root,'site/shared/session-lore.js')));
  assert.deepEqual(normalizeLore(),[]);
  assert.deepEqual(normalizeLore([{slot:7}]),[{slot:7}]);
  const meta = JSON.parse(readFileSync(join(root,'tools/base-meta.json'),'utf8'));
  assert.equal(meta.baseVersion, '9.2.7');
  assert.equal(meta.baseCardFile, undefined);
  assert.equal(meta.baseSha256, undefined);
  run('--check');
  const bridge = join(root, 'opening/workshop-bridge.js');
  writeFileSync(bridge, 'stale');
  assert.throws(() => run('--check'), /workshop-bridge\.js/);
  assert.equal(readFileSync(bridge, 'utf8'), 'stale', '校验只能报告差异，不能自动覆盖');
});

test('开局档满时新增和工坊批量导入都保留原件，同槽更新与置顶继续可用', async()=>{
  const {upsertSaveSlot,loadSavesStore}=await import('../entry/src/saves.js');
  const {host}=createMockHostEnvironment();
  for(let i=0;i<29;i++)await upsertSaveSlot(host,{slotId:'a'+i,name:'原档'+i,draft:{i}});
  const pack={work:{id:'s1',title:'开局合集',version:'1'},parts:['甲','乙'].map((name,ord)=>({ord,kind:'save',op:'add',name,data:{name,draft:{name}}}))};
  await assert.rejects(executeImportPlan(host,buildImportPlan(host,pack)),/30|存档已满/);
  assert.equal(loadSavesStore(host).slots.length,29);
  await upsertSaveSlot(host,{slotId:'lastManual',name:'满格',draft:{}});
  await assert.rejects(upsertSaveSlot(host,{slotId:'overflow',draft:{}}),/30|存档已满/);
  await upsertSaveSlot(host,{slotId:'a1',name:'更新',draft:{}});
  await upsertSaveSlot(host,{isLast:true,draft:{ok:true}});
  const all=loadSavesStore(host);
  assert.equal(all.slots.at(-1).id,'a0');
  assert.equal(all.slots.find(r=>r.id==='a1').name,'更新');
  assert.equal(all.last.draft.ok,true);
  const denied=createMockHostEnvironment();
  denied.mockWin.localStorage.setItem=()=>{throw Error('full')};
  delete denied.mockWin.TavernHelper.insertOrAssignVariables;
  await assert.rejects(upsertSaveSlot(denied.host,{name:'不可写',draft:{}}),/保存|存储/);
});

test('工坊写备份时区分乐观缓存和磁盘，拒写不改主书，列表陈旧不新建同名空书',async()=>{
  for(const fault of ['stale','silent','network','none']){
    const {host,mockWin,books}=createMockHostEnvironment(), th=mockWin.TavernHelper;
    const primary='约会大作战·主书',before=structuredClone(books[primary]);
    books[BACKUP_BOOK_NAME]=[{name:'已存旧备份',content:'不能误删'}];
    const disk=structuredClone(books);
    Object.assign(mockWin.SillyTavern.getContext(),{
      getRequestHeaders:()=>({}),loadWorldInfo:async name=>({entries:books[name]}),
      async saveWorldInfo(name,data){
        if(name===BACKUP_BOOK_NAME&&fault==='silent')return;
        if(name===BACKUP_BOOK_NAME&&fault==='network')throw Error('模拟断网');
        disk[name]=structuredClone(data.entries);
      }
    });
    mockWin.fetch=async(path,opts)=>{
      assert.equal(path,'/api/worldinfo/get');
      const {name}=JSON.parse(opts.body);
      return {ok:true,json:async()=>({entries:structuredClone(disk[name])})};
    };
    if(fault==='stale')th.getWorldbookNames=()=>[primary];
    const run=()=>executeImportPlan(host,buildImportPlan(host,{work:{id:'one'},parts:[
      {kind:'entry',op:'add',data:{name:'新条目',content:'新正文'}}]}));
    if(fault==='none'){
      assert.equal((await run()).ok,true);
      assert.ok(disk[BACKUP_BOOK_NAME].some(e=>e.name.includes('[backup] package:')));
      await executeUninstallWork(host,'one');
      assert.deepEqual(disk[primary],before);
    }else{
      await assert.rejects(run);
      assert.deepEqual(disk[primary],before);
      assert.deepEqual((await loadCurrentLedger(host,primary)).installed,{});
    }
    assert.equal(disk[BACKUP_BOOK_NAME][0].content,'不能误删');
  }
});

test('卸载停用部件只恢复开关，手改留在原条目；找不到目标和空主书不登记幽灵作品',async()=>{
  const {host,books}=createMockHostEnvironment(),primary='约会大作战·主书',name=books[primary][0].name;
  const work={id:'disable',title:'测试',version:1,wbMode:'merge'};
  const part={ord:0,kind:'entry',op:'disable',name,targetKey:name,targetName:name,data:{}};
  const plan=p=>buildImportPlan(host,{work,parts:[p]});
  const original=structuredClone(books[primary]);
  await executeImportPlan(host,plan(part));
  assert.equal(books[primary][0].enabled,false);
  books[primary][0].content='新增笔记';
  await executeUninstallWork(host,work.id);
  original[0].content='新增笔记';
  assert.deepEqual(books[primary],original);
  await assert.rejects(executeImportPlan(host,plan({...part,targetKey:'缺失的原件',targetName:'缺失的原件'})),/未找到/);
  books[primary]=[];
  await assert.rejects(executeImportPlan(host,plan({...part,op:'add',data:{name:'新地点',content:'附加'}})),/主世界书/);
  assert.deepEqual(books[primary],[]);
  assert.equal((await loadCurrentLedger(host,primary)).installed[work.id],undefined);
});

test('普通模组升级写脚本失败，连同备份、手改、本地槽位与台账恢复到升级前',async()=>{
  const {host,books,mockWin,vars}=createMockHostEnvironment(),primary='约会大作战·主书',name=books[primary][0].name;
  const script={id:'addon-1',type:'script',name:'自己的助手',content:'// 旧设置',enabled:false,data:{}};
  await mockWin.TavernHelper.replaceScriptTrees([script]);
  const work={id:'work-2',title:'本局试验',version:'1',wbMode:'merge'};
  const plan=ver=>buildImportPlan(host,{work:{...work,version:ver},parts:[
    {ord:0,kind:'entry',op:'replace',name,targetKey:name,targetName:name,data:{name,content:'替换'+ver}},
    {ord:1,kind:'script',op:'replace',name:script.name,targetKey:script.id,targetName:script.name,data:{...script,content:'// 新版'+ver}},
    {ord:2,kind:'save',op:'add',name:'测试开场',data:{name:'测试开场',draft:{flag:ver}}}
  ]});
  await executeImportPlan(host,plan('1'));
  books[primary][0].content='自己写的';
  const before=structuredClone({books,vars,scripts:await host.getCharScripts()});
  const save=host.saveCharScripts;
  host.saveCharScripts=async()=>{throw Error('拒绝写脚本')};
  for(const change of [()=>executeImportPlan(host,plan('2')),()=>executeUninstallWork(host,work.id)]){
    await assert.rejects(change(),/拒绝写脚本/);
    assert.deepEqual({books,vars,scripts:await host.getCharScripts()},before);
  }
  host.saveCharScripts=save;
  await executeUninstallWork(host,work.id);
  assert.equal(books[primary][0].content,'原版狂三内容');
  assert.equal((await host.getCharScripts())[0].content,script.content);
});

test('酒馆缓存显示空书但磁盘已有备份时只读提示，保存读回仅重排字段不算失败',async()=>{
  const {host,mockWin,books}=createMockHostEnvironment();
  const existing=[{uid:6,content:'备份信息',name:'备份',enabled:false}];
  let writes=0;
  books[BACKUP_BOOK_NAME]=[];
  Object.assign(mockWin.SillyTavern.getContext(),{
    getRequestHeaders:()=>({}),loadWorldInfo:async name=>({entries:books[name]}),
    async saveWorldInfo(){writes++}
  });
  mockWin.fetch=async()=>({ok:true,json:async()=>({entries:existing.map(e=>Object.fromEntries(Object.entries(e).reverse()))})});
  await assert.rejects(host.ensureWorldbook(BACKUP_BOOK_NAME,{create:true}),/刷新酒馆/);
  assert.equal(writes,0);
  books[BACKUP_BOOK_NAME]=structuredClone(existing);
  await host.saveWorldbook(BACKUP_BOOK_NAME,books[BACKUP_BOOK_NAME]);
  assert.equal(writes,1);
  books['约会大作战·主书']=[];
  await assert.rejects(extractFromCard(host),/还有 1 条.*刷新酒馆/);
});

test('宿主沿用同一数组时，普通模组后续步骤失败仍能恢复书与脚本',async()=>{
  const {host,books}=createMockHostEnvironment(),primary='约会大作战·主书',name=books[primary][0].name;
  const scripts=[{id:'addon-2',type:'script',name:'自用脚本',content:'// 旧',enabled:false,data:{}}];
  const original=structuredClone({rows:books[primary],scripts});
  host.getCharScripts=()=>scripts;
  let fail=true;
  host.saveCharScripts=async rows=>{
    scripts.splice(0,scripts.length,...rows);
    if(fail){fail=false;throw Error('脚本已变，保存失败')}
  };
  const read=host.ensureWorldbook,save=host.saveWorldbook;
  host.ensureWorldbook=(book,opt)=>book===primary?books[primary]:read(book,opt);
  host.saveWorldbook=(book,rows)=>book===primary?books[primary].splice(0,books[primary].length,...rows):save(book,rows);
  const plan=buildImportPlan(host,{work:{id:'mutable',version:'1',wbMode:'merge'},parts:[
    {ord:0,kind:'entry',op:'replace',name,targetKey:name,targetName:name,data:{name,content:'替换正文'}},
    {ord:1,kind:'script',op:'replace',name:scripts[0].name,targetKey:scripts[0].id,targetName:scripts[0].name,data:{...scripts[0],content:'// 新'}}
  ]});
  await assert.rejects(executeImportPlan(host,plan),/保存失败/);
  assert.deepEqual({rows:books[primary],scripts},original);
});

test('提取按随入口同步的原件指纹比对，保留手改和纯顺序变化', async t => {
  const { host, books } = createMockHostEnvironment();
  const rows = () => books['约会大作战·主书'];
  const revised = normalizeEntry({...rows()[0], content:'采用官方新版'});
  const local = normalizeEntry({name:'保留我的文字',content:'本地稿'});
  rows().push(local);
  rows()[0]=revised;
  const regex = normalizeRegex({id:'rx-1',script_name:'章节展示',find_regex:'章节',replace_string:'卷'});
  await host.saveCharRegexes([regex]);
  globalThis.__DAL_WORKSHOP_BASE__={
    entry:{[revised.name]:sha256Hex(workHashInput('entry',revised)),[local.name]:sha256Hex(workHashInput('entry',{...local,content:'官方稿'}))},
    regex:{[regex.id]:sha256Hex(workHashInput('regex',regex))},
  };
  t.after(()=>{delete globalThis.__DAL_WORKSHOP_BASE__;});
  const drafts = async () => (await extractFromCard(host)).items.map(r=>[r.name,r.op]);
  assert.deepEqual(await drafts(),[[local.name,'replace']]);
  rows()[0].position.order++;
  (await host.getCharRegexes())[0].replace_string = '新卷';
  assert.deepEqual(await drafts(),[[revised.name,'replace'],[local.name,'replace'],['章节展示','replace']]);
});

test('P21 工坊先加载或先卸载不重复转交面板，后装的返回脚本和原异步处理器均保留',async()=>{
  const {mockWin}=createMockHostEnvironment();
  const key=Symbol.for('date-a-live.back-chain');
  let hits=0,native=0;
  const fallback=async name=>{native++;return name;};
  mockWin.__TAURITAVERN_HANDLE_BACK__=fallback;
  const {cleanup,api}=startWorkshopEntry(mockWin);
  try{
    const back=mockWin.__TAURITAVERN_HANDLE_BACK__;
    assert.equal(typeof mockWin[key]?.register,'function');
    const remove=mockWin[key].register(10,()=>{hits++;return true;});
    let active=true;
    api.isOpen=()=>active;api.back=()=>{active=false;return true;};
    assert.equal(await back('works'),true);assert.equal(hits,0);assert.equal(native,0);
    assert.equal(await back('panel'),true);assert.equal(hits,1);
    const outer=arg=>back(arg);
    mockWin.__TAURITAVERN_HANDLE_BACK__=outer;
    cleanup();
    assert.equal(await outer('panel'),true);assert.equal(hits,2);
    remove();
    assert.equal(mockWin.__TAURITAVERN_HANDLE_BACK__,outer);
    assert.equal(await outer('native'),'native');assert.equal(native,1);
    assert.equal(mockWin[key],undefined);
  }finally{cleanup()}
});

test('P21 工坊识别独立脚本记录的版本，普通进入不请求官方清单且只有作品查新标记',async()=>{
  const {mockWin} = createMockHostEnvironment();
  const info = {characterId:0,characters:[{data:{character_version:'2.0.6',extensions:{dal_update:{version:'2.1.1'}}}}]};
  mockWin.SillyTavern = {getContext:()=>info};
  const host=createStHost(mockWin);
  assert.equal(host.currentCardVersion(),'2.1.1');
  const entry=startWorkshopEntry(mockWin);
  try {
    assert.equal(entry.api.checkOta,undefined);
    assert.equal(entry.api.hasUpdates(),false);
    assert.equal(entry.api.getEffectiveVersion(),'2.1.1');
    delete info.characters[0].data.extensions.dal_update;
    assert.equal(entry.api.getEffectiveVersion(),'2.0.6');
  } finally {entry.cleanup();}
});

test('工坊同步只落媒体路径，重载派生配置即可拼接完整 CG 地址', async t => {
  const {root, run, source, origins}=await syncFixture(t);
  source('src/frontend/panel/data/cg-catalog.js',
    "const base=require('../../../media/origins.json').cdn+'panel/cg/';module.exports={assets:[{id:'cover',file:'one.webp'}],publicBase:base,resolveUrl:item=>base+item.file};");
  source('src/frontend/opening/data/avatar-presets.js', "module.exports=[['preset:sq_sample','甲·冬服','panel/dialogue/squares/sample.webp']];");
  source('src/frontend/opening/data/catalog.js', "module.exports={SPIRITS:[],PLAYER_AVATAR_PRESETS:require('./avatar-presets.js')};");
  source('src/frontend/panel/art/dialogue/squares/sample.webp','demo');
  run();
  run('--check');
  const file=join(root,'site/shared/cg-catalog.js');
  const code=readFileSync(file,'utf8');
  assert.ok(!code.includes(origins.cdn) && code.includes('panel/cg/one.webp'));
  const {BUILTIN_CGS}=await import(pathToFileURL(file));
  const {BUILTIN_AVATARS}=await import(pathToFileURL(join(root,'site/shared/card-catalog.js')));
  const {MEDIA_ORIGINS:config}=await import(pathToFileURL(join(root,'site/shared/media-origins.js')));
  assert.deepEqual(config, origins);
  assert.ok(Object.isFrozen(config));
  assert.equal(BUILTIN_CGS[0].url,origins.cdn+'panel/cg/one.webp');
  assert.equal(BUILTIN_AVATARS[0].relFile,'dialogue/squares/sample.webp');
  assert.equal(BUILTIN_AVATARS[0].artPath,'/art/dialogue/squares/sample.webp');
  source('src/media/origins.json', JSON.stringify({...origins,cdn:'https://next.invalid/media/'}));
  assert.throws(()=>run('--check'),/media-origins\.js/);
  run();
  assert.equal(readFileSync(file,'utf8'),code,'切换图床不应重写作品目录');
});

test('紧凑图只清同角色已核实的旧哈希，--check 或新图损坏时保留旧图', async t=>{
  const {root,run,source}=await syncFixture(t);
  const {existsSync}=await import('node:fs');
  const name=(id,text)=>id+'-'+createHash('sha256').update(text).digest('hex').slice(0,10)+'.webp';
  const file=name('winter','fresh');
  const rel='chat-avatars/compact/'+file, key='src/frontend/panel/art/'+rel;
  source('src/frontend/panel/data/chat-avatar-files.json',JSON.stringify({[rel]:key}));
  source('src/frontend/opening/data/catalog.js',
    'module.exports={SPIRITS:[],ALL_SPIRIT_AVATAR_PRESETS:'+JSON.stringify([['preset:winter','甲·冬装','panel/'+rel]])+'};');
  source(key,'fresh');
  run();
  const dir=join(root,'site/web/art/chat-avatars/compact');
  const old=join(dir,name('winter','prior'));
  const other=join(dir,name('other','custom'));
  const edited=join(dir,name('winter','edited'));
  writeFileSync(old,'prior');writeFileSync(other,'custom');writeFileSync(edited,'changed by hand');
  assert.throws(()=>run('--check'),/winter-[a-f0-9]+\.webp/);
  assert.equal(readFileSync(old,'utf8'),'prior');
  source(key,'damaged');
  assert.throws(()=>run(),/指纹|哈希/);
  assert.equal(readFileSync(join(dir,file),'utf8'),'fresh');
  assert.equal(readFileSync(old,'utf8'),'prior');
  source(key,'fresh');
  run();
  run('--check');
  assert.equal(existsSync(old),false);
  assert.equal(readFileSync(other,'utf8'),'custom');
  assert.equal(readFileSync(edited,'utf8'),'changed by hand');
});

test('工坊同步拒绝沿目录链接写入或清理紧凑图', async t=>{
  const {root,run,source}=await syncFixture(t);
  const {mkdirSync,readdirSync,symlinkSync,unlinkSync}=await import('node:fs');
  const rel='chat-avatars/compact/winter-'+createHash('sha256').update('frame').digest('hex').slice(0,10)+'.webp';
  const key='src/frontend/panel/art/'+rel;
  source('src/frontend/panel/data/chat-avatar-files.json',JSON.stringify({[rel]:key}));
  source(key,'frame');
  const other=join(root,'untouched'), link=join(root,'site/web/art/chat-avatars');
  mkdirSync(other);mkdirSync(dirname(link),{recursive:true});
  symlinkSync(other,link,process.platform==='win32'?'junction':'dir');
  try {
    assert.throws(()=>run(),/链接/);
    assert.deepEqual(readdirSync(other),[]);
  } finally {
    unlinkSync(link);
  }
});

function cachedImages(win, initial = []) {
  const records = new Map(initial), writes = [];
  win.indexedDB = {open() {
    const req = {result:{close(){}, transaction() {
      const tx = {objectStore:()=>({
        put(blob,key) { records.set(key,blob); writes.push(key); return {}; },
        get(key) { return {result:records.get(key)}; }
      })};
      queueMicrotask(()=>tx.oncomplete());return tx;
    }}};
    queueMicrotask(()=>req.onsuccess());return req;
  }};
  return {records,writes};
}

test('图包只双写头像，同图兼作背景只上传一次，重新进卡也不回填大图',async()=>{
  const {host,mockWin}=createMockHostEnvironment(), {writes,records}=cachedImages(mockWin);
  const [bg,sprite,cg,avatar]=['1','2','3','4'].map(s=>s.repeat(64));
  const images=Object.fromEntries([bg,sprite,cg,avatar].map(h=>[h,btoa('RIFF'+h)]));
  const parts=[
    {kind:'scene',data:{name:'街角',day:bg,dusk:avatar,night:bg}},
    {kind:'standee',data:{character:'晴',images:{normal:sprite},anchors:{head:[34,50],facePx:26}}},
    {kind:'cg',data:{id:'晴.01',image:cg,title:'街角'}},
    {kind:'avatar',data:{roleName:'晴',image:avatar,variant:'默认'}}
  ].map((p,ord)=>({...p,ord,op:'add',name:p.kind}));
  const uploaded=[];
  host.uploadUserImage=async hash=>{uploaded.push(hash);return '/user/images/dal-workshop/'+hash+'.webp';};
  await executeImportPlan(host,{work:{id:'w-media',title:'街角',version:1},parts,images});
  assert.deepEqual(uploaded,[bg,avatar,sprite,cg]);
  assert.deepEqual(writes,['avatar:'+avatar]);
  assert.equal(mockWin.__DAL_GAL_MEDIA_OVERRIDE__.scene[0].day,'/user/images/dal-workshop/'+bg+'.webp');
  records.clear();writes.length=0;
  const {hydrateMissingPhoneBlobs,avatarHashes}=await import('../entry/src/media.js');
  mockWin.fetch = async url=>({ok:true,blob:async()=>new Blob([url])});
  await hydrateMissingPhoneBlobs(host,avatarHashes(parts));
  assert.deepEqual(writes,['avatar:'+avatar]);
  assert.deepEqual([...avatarHashes([{kind:'spirit',data:{avatar:'avatar:'+avatar}},{kind:'save',data:{draft:{playerAvatar:'avatar:'+avatar}}}])],[avatar]);
});

test('开局作品存入备份书后，清空缓存再进卡会从存档槽和上次开局回填头像', async t=>{
  const {host,mockWin}=createMockHostEnvironment(), {records,writes}=cachedImages(mockWin);
  const bytes=Buffer.from('RIFF0000WEBPVP8 '+'0'.repeat(32)), hash=sha256Hex(bytes);
  const lastHash='b'.repeat(64);
  const draft={world:'none',gender:'女',playerAvatar:'avatar:'+hash};
  await importBundle(host,{},{
    work:{id:'local:save',title:'清晨'}, parts:[{kind:'save',data:{name:'清晨',draft}}],
    images:{[hash]:bytes.toString('base64')},
  });
  const [part]=(await loadCurrentLedger(host)).installed['local:save'].parts;
  assert.equal(part.textIndex,0);
  assert.equal(part.data,undefined);
  assert.deepEqual(writes,['avatar:'+hash]);
  const {upsertSaveSlot}=await import('../entry/src/saves.js');
  await upsertSaveSlot(host,{isLast:true,draft:{...draft,customSpirits:[{avatar:'avatar:'+lastHash}]}});
  records.clear();writes.length=0;
  const requests=[];
  mockWin.fetch=async url=>{requests.push(url);return {ok:true,blob:async()=>new Blob([bytes])};};
  let hydrate;
  t.mock.method(globalThis,'setTimeout',fn=>{hydrate=fn;});
  const {cleanup}=startWorkshopEntry(mockWin);
  t.after(cleanup);
  await new Promise(setImmediate);
  assert.deepEqual(requests,[]);
  hydrate?.();
  await new Promise(setImmediate);
  assert.deepEqual(requests,[hash,lastHash].map(h=>'/user/images/dal-workshop/'+h+'.webp'));
  assert.deepEqual(writes,['avatar:'+hash,'avatar:'+lastHash]);
});

test('旧版图包仅有浏览器缓存时仍能导出原图，不补写副本', async()=>{
  const bytes=Buffer.from('RIFF0000WEBPVP8 '+'0'.repeat(32));
  const hash=sha256Hex(bytes), win={fetch:async()=>{throw Error('不应读取磁盘')}};
  const {writes}=cachedImages(win,[['avatar:'+hash,new Blob([bytes])]]);
  const {collectMedia}=await import('../entry/src/media.js');
  const result=await collectMedia({win},[{kind:'cg',data:{image:hash}}]);
  assert.equal(result.images[hash],bytes.toString('base64'));
  assert.equal(writes.length,0);
});

test('P22 发布台提取本局开局以第 1 楼为准，保留暂停项，词条变动后需重选，清空不会复活',async()=>{
  const {host,mockWin} = createMockHostEnvironment();
  const lore = {uid:1100000001,slot:1,title:'雨棚',keys:['桥边'],constant:false,content:'一把伞',enabled:false};
  const draft = {gender:'女',world:'none',extraLore:[{...lore,content:'旧稿'}],ignoredSpinoffs:['detective']};
  const receipt = {openingDraft:draft,extraLore:[lore]};
  mockWin.SillyTavern = {getContext:()=>({chat:[{}, {is_user:true,extra:{dal_opening:receipt}}]})};
  const pick = async()=>{
    const {bookName,items} = await extractFromCard(host);
    return {bookName,ids:[items.find(r=>r.name==='本局开局').id]};
  };
  const chosen = await pick();
  const data = (await extractFromCard(host,chosen)).parts[0].data;
  assert.deepEqual(data.draft.extraLore,[lore]);
  assert.equal(data.draft.ignoredSpinoffs,undefined);
  receipt.extraLore=[];
  await assert.rejects(extractFromCard(host,chosen),/变动/);
  assert.deepEqual((await extractFromCard(host,await pick())).parts[0].data.draft.extraLore,[]);
  assert.equal(draft.extraLore[0].content,'旧稿');
});

test('P22 收尾 入口只嵌入音轨表，网页地点表仍可用', async () => {
  const { content } = buildEntryScriptObject();
  assert.ok(content.includes('GAL_AUDIO_SLOTS'));
  assert.equal(content.includes('GAL_LOCATIONS'),false);
  const {GAL_AUDIO_SLOTS,GAL_LOCATIONS} = await import('../shared/gal-catalog.js');
  assert.equal(GAL_AUDIO_SLOTS, (await import('../shared/gal-audio-slots.js')).GAL_AUDIO_SLOTS);
  assert.ok(GAL_LOCATIONS.some(row => row.id === 'raizen-2-4'));
});

test('普通开局以同一份 30 槽清单管理手存和工坊模板，置顶档独立，旧备份可接续', async () => {
  const {upsertSaveSlot,loadSavesStore,deleteSaveSlot,checkSaveCapacity} = await import('../entry/src/saves.js');
  const {host,mockWin,books} = createMockHostEnvironment();
  const before = structuredClone(books);
  const draft = {gender:'女',world:'none',extraLore:[{title:'雨棚',content:'一把伞'}]};
  const slots = Array.from({length:29},(_,i)=>({id:'old-'+i,name:'旧 '+i,draft}));
  mockWin.localStorage.setItem('dal-saves-backup:v1',JSON.stringify({last:null,slots}));
  assert.doesNotThrow(()=>checkSaveCapacity(host,'pack',['最后一份']));
  await upsertSaveSlot(host,{workId:'pack',name:'最后一份',draft});
  await upsertSaveSlot(host,{isLast:true,draft});
  const store = loadSavesStore(host);
  assert.equal(store.slots.length,30);
  assert.deepEqual(store.last.draft,draft);
  assert.deepEqual(store.slots.find(row=>row.id==='old-28').draft,draft);
  assert.throws(()=>checkSaveCapacity(host,'another',['放不下']),/30/);
  await deleteSaveSlot(host,'old-28');
  assert.equal(loadSavesStore(host).slots.length,29);
  assert.deepEqual(JSON.parse(mockWin.localStorage.getItem('dal-saves-backup:v1')),loadSavesStore(host));
  assert.deepEqual(books,before);
});

test('公开交接模板不附带未知插件的私有对象和数组，保留开局选项和词条', async () => {
  const {preparePublishDraft} = await import('../entry/src/extract.js');
  const {host} = createMockHostEnvironment();
  const draft = {gender:'女',world:'none',freeBackgrounds:{detective:'all'},extraLore:[{title:'渡口',content:'灯'}],
    plugin:{notes:['本机备忘']},table:['本机条目']};
  const {save} = await preparePublishDraft(host,{type:'save',save:{name:'渡口',draft}});
  assert.deepEqual(save.draft.freeBackgrounds,draft.freeBackgrounds);
  assert.equal(save.draft.extraLore[0].title,'渡口');
  assert.doesNotMatch(JSON.stringify(save),/本机备忘|本机条目/);
  assert.deepEqual(draft.table,['本机条目']);
});
