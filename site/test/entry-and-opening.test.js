// 卡内入口脚本（原子导入/安全卸载/留档保护/双写钩子/TT 4 点兼容）与开场建档编译产物测试。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { createHash } from 'node:crypto';
import { buildEntryScriptObject } from '../entry/build.mjs';
import { buildImportPlan, executeImportPlan, executeUninstallWork } from '../entry/src/core.js';
import { attachHostBridge } from '../entry/src/bridge.js';
import { checkOfficialOta, fetchOfficialOtaDelta, getOtaStatus, isHostGenerating } from '../entry/src/ota.js';
import { BACKUP_BOOK_NAME, loadCurrentLedger } from '../entry/src/store.js';
import { BUILTIN_AVATARS } from '../shared/card-catalog.js';
import { avatarKey, normalizeEntry, normalizeRegex, normalizeSpirit, workHashInput } from '../shared/parts.js';
import { extractFromCard } from '../entry/src/extract.js';
import { upsertLibrarySpirit } from '../entry/src/spirits.js';
import { createStHost } from '../entry/src/host.js';
import { startWorkshopEntry } from '../entry/src/main.js';
import { applyRuntimeMediaHooks } from '../entry/src/media.js';
import { applyOfficialOta, classifyOtaEntryChanges, collectLocalCardHashes, resolveEffectiveCardVersion, rollbackOfficialOta, sha256Hex } from '../entry/src/ota.js';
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

  const mockWin = {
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
    async fetch(url) {
      const s = String(url);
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
      getScriptTrees: async () => scripts,
      replaceScriptTrees: async l => {
        scripts = l;
      },
    },
  };

  return { host: createStHost(mockWin), mockWin, vars, books };
}

test('封面查新和工坊检查不会给尚在导入的主书或备份书写入空数组', async () => {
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
    mockWin.SillyTavern = {getContext:()=>({loadWorldInfo:()=>({entries:{}}), saveWorldInfo:(n)=>calls.push(['disk',n])})};
    host.fetchJson = () => { calls.push(['network']);return {hasUpdate:true}; };
    const result = await checkOfficialOta(host, 'https://example.test');
    assert.equal(result.hasUpdate, false, situation);
    assert.match(result.blockedReason,/主世界书|导入角色卡的世界书/);
    await assert.rejects(fetchOfficialOtaDelta(host,'https://example.test'),/主世界书|导入角色卡的世界书/);
    await assert.rejects(applyOfficialOta(host,makeSampleOtaDelta('1.9.4')), /主世界书|导入角色卡的世界书/);
    assert.deepEqual(calls,[],situation);
    assert.deepEqual(books,before);
  }
});

test('书名列表延迟后恢复时，查新重读主书，不用空结果替代玩家资料', async () => {
  const {host, mockWin, books} = createMockHostEnvironment();
  const th = mockWin.TavernHelper, primary = Object.keys(books)[0];
  let visible = false;
  th.getWorldbookNames = () => visible ? [primary] : [];
  const saved = structuredClone(books);
  const writes = [];
  th.createWorldbook = name => writes.push(name);
  host.fetchJson = (_url, init) => {
    const {hashes} = JSON.parse(init.body);
    assert.equal(Object.keys(hashes.entries).length,1);
    return {hasUpdate:true, current:{cardVersion:'1.9.4'}};
  };
  const check = () => checkOfficialOta(host,'https://example.test');
  assert.match((await check()).blockedReason,/主世界书/);
  visible = true;
  assert.equal((await check()).hasUpdate,true);
  assert.deepEqual(writes,[]);
  assert.deepEqual(books,saved);
});

test('真实助手深合并变量时，回退删除本书 OTA 台账，其他全局变量与其他书不动', async () => {
  const { host, mockWin, vars } = createMockHostEnvironment();
  vars.unrelated = { keep: true };
  vars.dal_workshop = { books: { A: { ota: { appliedVersion: '1.9.3' } }, B: { keep: 1 } } };
  mockWin.TavernHelper.insertOrAssignVariables = () => assert.fail('深合并会残留旧 ota 字段');
  mockWin.TavernHelper.updateVariablesWith = async (fn, options) => {
    assert.deepEqual(options, { type: 'global' });
    Object.assign(vars, fn(structuredClone(vars)));
  };
  const next = { books: { A: {}, B: { keep: 1 } } };
  assert.equal(await host.writeGlobalVar('dal_workshop', next), true);
  assert.deepEqual(vars, { unrelated: { keep: true }, dal_workshop: next });
});

test('助手跨 iframe 返回的正则主副触发词，经 OTA 快照、同版重刷和回退后仍可触发', async () => {
  const { host, books } = createMockHostEnvironment();
  const [main, second] = runInNewContext(String.raw`[/\bAST\b/, /\bDEM\b/i]`);
  const strategy = { type: 'selective', keys: ['原词', main], keys_secondary: { logic: 'and_any', keys: [second] } };
  const book = '约会大作战·主书';
  books[book].push({ name: '普通条目', uid: 10, enabled: true, strategy, content: '测试' });
  const delta = { original: { cardVersion: '1.9.3' }, entries: [{ data: { uid: 20, name: '新条目', content: '新正文' } }] };
  const check = () => {
    const saved = books[book].find(e => e.uid === 10);
    assert.deepEqual(saved.strategy.keys, ['原词', String(main)]);
    assert.deepEqual(saved.strategy.keys_secondary, { logic: 'and_any', keys: [String(second)] });
  };
  await applyOfficialOta(host, delta);
  check();
  await applyOfficialOta(host, delta);
  check();
  await rollbackOfficialOta(host);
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
  const built = buildEntryScriptObject('https://datealive.kdns.fr');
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

  // 3) 测试完整 CDN URL 头像替换匹配
  applyRuntimeMediaHooks(createStHost(scriptWin), {
    avatars: { replacedDefaults: { 时崎狂三: '/user/images/dal-workshop/custom-kurumi.webp' }, extras: [] },
    cgs: [],
  });
  assert.equal(
    hostWin.__DAL_ART_URL__('https://birdimage.kdns.fr/PicGo/DateaLive/panel/chat-avatars/compact/kurumi_winter-54a854e798.webp'),
    '/user/images/dal-workshop/custom-kurumi.webp',
  );
  assert.equal(
    hostWin.__DAL_ART_URL__('https://birdimage.kdns.fr/PicGo/DateaLive/panel/chat-avatars/compact/tohka_winter-1d9c51426e.webp'),
    'packaged:https://birdimage.kdns.fr/PicGo/DateaLive/panel/chat-avatars/compact/tohka_winter-1d9c51426e.webp',
  );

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

test('开场建档编译产物完整性：P1 双排按钮、创意工坊入口与读取存档均已就绪', () => {
  const previewHtml = readFileSync(join(repoRoot, 'preview', 'opening-preview.html'), 'utf8');
  assert.ok(previewHtml.includes('dal-title-subactions'), '预览页应包含 P1 双排副操作栏样式');
  assert.ok(previewHtml.includes('DALWorkshop'), '预览页应内联卡内工坊入口桥接层');
  const rxTxt = readFileSync(join(repoRoot, 'opening', 'dist', 'regex14-replace.txt'), 'utf8');
  assert.ok(rxTxt.startsWith('```html\n<!DOCTYPE html>'));
  const b64 = /base64,([A-Za-z0-9+/=]+)/.exec(rxTxt)?.[1];
  assert.ok(b64);
  const decoded = Buffer.from(b64, 'base64').toString('utf8');
  assert.ok(decoded.includes('DALOpeningWorkshopExt'));
  assert.ok(decoded.includes('btnOpenWorkshop'));
  assert.ok(decoded.includes('btnOpenSaves'));
  assert.ok(decoded.includes('dalP2WorkshopGroup'));
  assert.ok(decoded.includes('probeCoverOta'), '开场页应包含官方 OTA 热更角标探测');
});

test('方案 A 主卡一键落盘热更：纯 JS SHA-256 一致、保护 [本局] 5 槽与章节开关、生成期拦截脚本覆写、支持完整回退', async () => {
  for (const sample of ['', 'dal-ota-1.8.0', '约会大作战P-v1.8 · 崇宫澪万象圣堂✨'.repeat(12)]) {
    const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
    assert.equal(sha256Hex(sample), expected);
  }

  const { host, mockWin, books } = createMockHostEnvironment();
  mockWin.SillyTavern = {
    getContext: () => ({ characterId: 0, characters: [{ data: { character_version: '1.8.0' } }] }),
  };
  books['约会大作战·主书'].push({
    name: '[本局] 玩家资料',
    enabled: true,
    strategy: { type: 'constant', keys: [] },
    position: { type: 'before_character_definition', order: 1 },
    content: '玩家本局私密建档内容',
  });
  await host.saveCharRegexes([
    {
      id: 'rx-open',
      script_name: '约战·显示开场建档页',
      enabled: true,
      find_regex: '/open/',
      replace_string: 'v1.8.0-html',
      trim_strings: [],
      source: { ai_output: true },
      destination: { display: true },
    },
  ]);
  await host.saveCharScripts([
    {
      type: 'script',
      id: 'dal-panel-terminal-v2',
      name: '约会大作战 · 全息终端与正文演出面板',
      enabled: true,
      content: '// panel v1.8.0',
      data: {},
    },
  ]);

  const localHashes = await collectLocalCardHashes(host);
  assert.ok(localHashes.entries['[角色] 时崎狂三']);
  assert.equal(localHashes.entries['[本局] 玩家资料'], undefined, '本局槽不应参与云端哈希上报');
  assert.ok(localHashes.regexes['rx-open']);
  assert.ok(localHashes.scripts['dal-panel-terminal-v2']);
  assert.equal(resolveEffectiveCardVersion(host), '1.8.0');

  const delta = {
    original: { id: 4, label: 'v1.9.0', cardVersion: '1.9.0', note: '新增十香插画与面板升级' },
    deltaCounts: { entries: 2, regexes: 1, scripts: 1, cgs: 2 },
    entries: [
      {
        name: '[本局] 玩家资料',
        data: {
          name: '[本局] 玩家资料',
          enabled: false,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 1 },
          content: '恶意覆盖本局资料',
        },
      },
      {
        name: '[角色] 时崎狂三',
        data: {
          name: '[角色] 时崎狂三',
          enabled: true,
          strategy: { type: 'selective', keys: ['狂三'] },
          position: { type: 'before_character_definition', order: 10 },
          content: 'v1.9.0 官方热更狂三内容',
        },
      },
    ],
    regexes: [
      {
        id: 'rx-open',
        name: '约战·显示开场建档页',
        data: {
          id: 'rx-open',
          script_name: '约战·显示开场建档页',
          enabled: true,
          find_regex: '/open/',
          replace_string: 'v1.9.0-html',
          trim_strings: [],
          source: { ai_output: true },
          destination: { display: true },
        },
      },
    ],
    scripts: [
      {
        id: 'dal-panel-terminal-v2',
        name: '约会大作战 · 全息终端与正文演出面板',
        data: {
          id: 'dal-panel-terminal-v2',
          name: '约会大作战 · 全息终端与正文演出面板',
          enabled: true,
          content: '// panel v1.9.0',
        },
      },
    ],
    cgs: [
      {
        id: 'tohka.CG-01',
        roleKey: 'tohka',
        roleName: '夜刀神十香',
        sceneId: 'CG-01',
        kind: 'cg',
        title: '黄昏王座初见',
        stageMin: '陌生',
        rating: 'safe',
        url: 'https://birdimage.kdns.fr/PicGo/DateaLive/panel/cg/tohka-cg-01.webp',
      },
    ],
  };

  // 流式生成中必须拒绝改写脚本
  mockWin.document = { body: { classList: { contains: cls => cls === 'is_generating' } } };
  await assert.rejects(() => applyOfficialOta(host, delta), /正在生成 AI 回复/);

  // 生成结束后正常落盘热更
  mockWin.document = { body: { classList: { contains: () => false } } };
  const res = await applyOfficialOta(host, delta);
  assert.equal(res.ok, true);
  assert.equal(res.appliedVersion, '1.9.0');
  assert.equal(resolveEffectiveCardVersion(host), '1.9.0');

  const slotEntry = books['约会大作战·主书'].find(e => e.name === '[本局] 玩家资料');
  assert.equal(slotEntry.content, '玩家本局私密建档内容', '严禁覆盖玩家 [本局] 槽位');
  const kurumiEntry = books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三');
  assert.equal(kurumiEntry.content, 'v1.9.0 官方热更狂三内容');
  assert.equal(kurumiEntry.enabled, false, '必须保留玩家当前存档对该条目的开关状态');
  assert.equal((await host.getCharRegexes())[0].replace_string, 'v1.9.0-html');
  assert.equal((await host.getCharScripts())[0].content, '// panel v1.9.0');
  assert.ok(mockWin.__DAL_CG_CATALOG_OVERRIDE__.some(c => c.id === 'tohka.CG-01'));

  // 一键回退至 v1.8.0 原卡状态
  const rb = await rollbackOfficialOta(host);
  assert.equal(rb.restoredVersion, '1.8.0');
  assert.equal(resolveEffectiveCardVersion(host), '1.8.0');
  assert.equal(books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content, '原版狂三内容');
  assert.equal((await host.getCharRegexes())[0].replace_string, 'v1.8.0-html');
  assert.equal((await host.getCharScripts())[0].content, '// panel v1.8.0');
  assert.equal(mockWin.__DAL_CG_CATALOG_OVERRIDE__, undefined, '回退且无扩展时应干净清除全局插画覆盖钩子');
});

test('已导入页热更防死循环与真实状态守卫', () => {
  const importsSrc = readFileSync(join(repoRoot, 'site', 'web', 'js', 'views', 'imports.js'), 'utf8');
  const mainSrc = readFileSync(join(repoRoot, 'site', 'web', 'js', 'main.js'), 'utf8');
  const authSrc = readFileSync(join(repoRoot, 'site', 'web', 'js', 'lib', 'auth.js'), 'utf8');
  const indexHtml = readFileSync(join(repoRoot, 'site', 'web', 'index.html'), 'utf8');

  assert.equal(importsSrc.includes('refreshMe'), false, 'imports.js 不得调用会触发 onAuthChange 重绘死循环的 refreshMe');
  assert.equal(importsSrc.includes("curCardVer || '1.8.0'"), false, '桥接失败时不得伪造当前 v1.8.0（已是云端最新）');
  assert.ok(importsSrc.includes('宿主页桥接未响应'), '桥接未响应时应明确提示诊断原因');
  assert.ok(importsSrc.includes('云端更新检查失败'), '云端检查失败时应明确提示而非误报已是最新');
  assert.ok(importsSrc.includes('暂未内置一键热更脚本'), '旧版 P-v1.7 卡应提示先重导一次 P-v1.8');
  assert.ok(mainSrc.includes("cache: 'no-store'"), 'ota-check 请求必须显式禁缓存');
  assert.ok(authSrc.includes('silent = false'), 'refreshMe 应支持静默模式');
  assert.ok(indexHtml.includes('/js/main.js?v=206'), 'index.html 应带版本参数破除边缘 JS 缓存');
  assert.ok(mainSrc.includes('./views/imports.js?v=206'), 'main.js 应同步破除 imports.js 边缘缓存');
  assert.ok(mainSrc.includes('./views/guide.js?v=206'), '换卡指南应加载当前补丁说明');
  const guide = readFileSync(join(repoRoot, 'site', 'web', 'js', 'views', 'guide.js'), 'utf8');
  assert.match(guide, /P-v2\.0\.6 · 更新与换卡指南/);
  assert.match(guide, /第 2\/2 步[\s\S]*手改冲突[\s\S]*本地试装[\s\S]*重新核对[\s\S]*通行码只显示一次/);
  assert.match(guide, /时间栏不再遮住剧情[\s\S]*故事神谕是可选插件[\s\S]*选段校正[\s\S]*只选约战变量规则/);
  assert.match(guide, /复制本轮更新[\s\S]*通讯·微笑[\s\S]*转场前人物提前消失/);
  assert.match(guide, /260 条.*255 条.*5 条/);
  assert.match(guide, /正文短信.*不再计数/);
  assert.match(guide, /全局或预设.*重新检查[\s\S]*让 AI 回复[\s\S]*最近一次有效场景/);
  assert.doesNotMatch(guide, /添加书签/);
  assert.match(guide, /0 条.*刷新酒馆[\s\S]*备份.*导入角色卡的世界书.*覆盖同名书/);
  assert.match(guide, /重新处理变量.*无需再请求模型.*重试额外模型解析.*保留原文和变量/);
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

test('OTA 热更默认跳过玩家手改世界书条目，且手动还原旧世界书后可检测并重新同步', async () => {
  const { host, mockWin, books } = createMockHostEnvironment();
  mockWin.document = { body: { classList: { contains: () => false } } };

  // 1) 先执行一次 v1.8.5 官方热更，建立台账官方哈希基准
  await applyOfficialOta(host, {
    original: { id: 10, label: 'v1.8.5', cardVersion: '1.8.5' },
    entries: [
      {
        name: '[角色] 时崎狂三',
        hash: 'official-185-hash',
        data: {
          name: '[角色] 时崎狂三',
          enabled: true,
          strategy: { type: 'selective', keys: ['狂三'] },
          position: { type: 'before_character_definition', order: 10 },
          content: 'v1.8.5 官方狂三设定',
        },
      },
      {
        name: '[设定] 世界观基础',
        hash: 'world-185-hash',
        data: {
          name: '[设定] 世界观基础',
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 1 },
          content: 'v1.8.5 官方世界观设定',
        },
      },
    ],
    regexes: [],
    scripts: [],
    cgs: [],
  });

  // 2) 玩家在酒馆里手改了 [角色] 时崎狂三，但没改 [设定] 世界观基础
  books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content = '玩家自己魔改的狂三专属人设';

  // 3) v1.8.6 热更下发时，默认 preserveUserEdits=true：自动保留玩家手改狂三，仅更新未手改的世界观，并在备份书留存官方新版参考
  const res186 = await applyOfficialOta(host, {
    original: { id: 11, label: 'v1.8.6', cardVersion: '1.8.6' },
    entries: [
      {
        name: '[角色] 时崎狂三',
        hash: 'official-186-hash',
        likelyUserModified: true,
        knownHashes: ['official-185-hash'],
        data: {
          name: '[角色] 时崎狂三',
          enabled: true,
          strategy: { type: 'selective', keys: ['狂三'] },
          position: { type: 'before_character_definition', order: 10 },
          content: 'v1.8.6 官方狂三设定',
        },
      },
      {
        name: '[设定] 世界观基础',
        hash: 'world-186-hash',
        likelyUserModified: false,
        knownHashes: ['world-185-hash', ' sha'],
        data: {
          name: '[设定] 世界观基础',
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 1 },
          content: 'v1.8.6 官方世界观设定',
        },
      },
    ],
    regexes: [],
    scripts: [],
    cgs: [],
  });

  assert.deepEqual(res186.preservedEntryNames, ['[角色] 时崎狂三']);
  assert.equal(books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content, '玩家自己魔改的狂三专属人设');
  assert.equal(books['约会大作战·主书'].find(e => e.name === '[设定] 世界观基础').content, 'v1.8.6 官方世界观设定');
  assert.ok(books['约战创意工坊·备份（勿删）'].some(e => e.name === '[ota-official-new] ["约会大作战·主书","[角色] 时崎狂三"]'));
});

function createFaultInjectableOtaHarness() {
  const env = createMockHostEnvironment();
  const { host, mockWin, vars, books } = env;
  mockWin.document = { body: { classList: { contains: () => false } } };
  mockWin.SillyTavern = {
    getContext: () => ({ characterId: 0, characters: [{ data: { character_version: '1.8.0' } }] }),
  };

  books['约会大作战·主书'].push(
    {
      name: '[设定] 世界观基础',
      enabled: true,
      strategy: { type: 'constant', keys: [] },
      position: { type: 'before_character_definition', order: 1 },
      content: 'v1.8.0 世界观内容',
    },
    {
      name: '[本局] 玩家资料',
      enabled: true,
      strategy: { type: 'constant', keys: [] },
      position: { type: 'before_character_definition', order: 2 },
      content: '玩家本局私密档案（不可触碰）',
    },
    {
      name: '[本局] 自定义扩展槽',
      enabled: true,
      strategy: { type: 'constant', keys: [] },
      position: { type: 'before_character_definition', order: 3 },
      content: '玩家本局扩展状态（不可触碰）',
    },
    {
      name: '[自定义] 玩家私设备忘',
      enabled: true,
      strategy: { type: 'selective', keys: ['备忘'] },
      position: { type: 'before_character_definition', order: 99 },
      content: '玩家自建世界书条目',
    },
  );

  const writeLog = [];
  let faultRule = null;

  const th = mockWin.TavernHelper;
  const origReplaceWb = th.replaceWorldbook.bind(th);
  const origCreateWb = th.createWorldbook.bind(th);
  const origReplaceRx = th.replaceTavernRegexes.bind(th);
  const origReplaceSc = th.replaceScriptTrees.bind(th);
  const origAssignVars = th.insertOrAssignVariables.bind(th);

  const checkFault = (op, target = '') => {
    const step = { index: writeLog.length, op, target };
    writeLog.push(step);
    if (faultRule && faultRule(step)) {
      throw new Error(`注入故障: ${op}${target ? `(${target})` : ''}#${step.index}`);
    }
  };

  th.createWorldbook = async (name, init) => {
    checkFault('createWorldbook', name);
    return origCreateWb(name, init);
  };
  th.replaceWorldbook = async (name, list) => {
    checkFault('replaceWorldbook', name);
    return origReplaceWb(name, list);
  };
  th.replaceTavernRegexes = async list => {
    checkFault('replaceTavernRegexes', 'character');
    return origReplaceRx(list);
  };
  th.replaceScriptTrees = async list => {
    checkFault('replaceScriptTrees', 'character');
    return origReplaceSc(list);
  };
  th.insertOrAssignVariables = async patch => {
    const keys = Object.keys(patch || {}).join(',');
    checkFault('insertOrAssignVariables', keys);
    return origAssignVars(patch);
  };

  return {
    ...env,
    writeLog,
    clearWriteLog() {
      writeLog.length = 0;
    },
    setFault(fn) {
      faultRule = fn;
    },
    async seedBaseComponents() {
      faultRule = null;
      await host.saveCharRegexes([
        {
          id: 'rx-open',
          script_name: '约战·显示开场建档页',
          enabled: true,
          find_regex: '/open/',
          replace_string: 'v1.8.0-html',
          trim_strings: [],
          source: { ai_output: true },
          destination: { display: true },
        },
        {
          id: 'rx-player-own',
          script_name: '玩家自写局部正则',
          enabled: true,
          find_regex: '/player/',
          replace_string: 'player-regex',
          trim_strings: [],
          source: { ai_output: true },
          destination: { display: true },
        },
      ]);
      await host.saveCharScripts([
        {
          type: 'script',
          id: 'dal-panel-terminal-v2',
          name: '约会大作战 · 全息终端与正文演出面板',
          enabled: true,
          content: '// panel v1.8.0',
          data: { playerTheme: 'astral-blue' },
        },
        {
          type: 'script',
          id: 'player-custom-helper',
          name: '玩家自装辅助脚本',
          enabled: true,
          content: '// player custom script',
          data: { keepMe: 1 },
        },
      ]);
      writeLog.length = 0;
    },
    async snapshotState() {
      return JSON.parse(
        JSON.stringify({
          effectiveVer: resolveEffectiveCardVersion(host),
          vars,
          ls: Object.fromEntries(
            ['dal-workshop-ledger:v1', 'dal-workshop-spirits:v1', 'dal-saves-backup:v1', 'dal-phone-avatar-lib-v1'].map(k => [
              k,
              mockWin.localStorage.getItem(k),
            ]),
          ),
          primaryBook: books['约会大作战·主书'] || [],
          backupBook: books['约战创意工坊·备份（勿删）'] || [],
          regexes: await host.getCharRegexes(),
          scripts: await host.getCharScripts(),
          cgOverride: mockWin.__DAL_CG_CATALOG_OVERRIDE__ || null,
        }),
      );
    },
  };
}

function makeSampleOtaDelta(ver = '1.9.0') {
  return {
    original: { id: 9, label: `v${ver}`, cardVersion: ver, note: `热更至 ${ver}` },
    entries: [
      {
        name: '[角色] 时崎狂三',
        hash: `hash-kurumi-${ver}`,
        data: {
          name: '[角色] 时崎狂三',
          enabled: true,
          strategy: { type: 'selective', keys: ['狂三'] },
          position: { type: 'before_character_definition', order: 10 },
          content: `v${ver} 官方狂三设定`,
        },
      },
      {
        name: `[设定] 新增条目-${ver}`,
        hash: `hash-added-${ver}`,
        data: {
          name: `[设定] 新增条目-${ver}`,
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 20 },
          content: `v${ver} 新增设定正文`,
        },
      },
    ],
    regexes: [
      {
        id: 'rx-open',
        name: '约战·显示开场建档页',
        hash: `hash-rx-${ver}`,
        data: {
          id: 'rx-open',
          script_name: '约战·显示开场建档页',
          enabled: true,
          find_regex: '/open/',
          replace_string: `v${ver}-html`,
          trim_strings: [],
          source: { ai_output: true },
          destination: { display: true },
        },
      },
    ],
    scripts: [
      {
        id: 'dal-panel-terminal-v2',
        name: '约会大作战 · 全息终端与正文演出面板',
        hash: `hash-sc-${ver}`,
        data: {
          id: 'dal-panel-terminal-v2',
          name: '约会大作战 · 全息终端与正文演出面板',
          enabled: true,
          content: `// panel v${ver}`,
          data: { officialKey: ver },
        },
      },
    ],
    cgs: [
      {
        id: `ota.${ver}.CG-01`,
        roleKey: 'tohka',
        roleName: '夜刀神十香',
        sceneId: 'CG-01',
        kind: 'cg',
        title: `插画-${ver}`,
        stageMin: '陌生',
        rating: 'safe',
        url: `https://birdimage.kdns.fr/PicGo/DateaLive/panel/cg/ota-${ver}.webp`,
      },
    ],
  };
}

test('OTA 事务一致性 1（中途写入失败）：先写 WAL 快照再改业务组件，任意阶段单点故障自动回滚零残留，持续双故障保留 WAL 可回退与可重试', async () => {
  // 1) 正常执行时，首条业务写入必须是备份世界书（WAL 快照），严禁先改主世界书或正则后写快照
  {
    const h = createFaultInjectableOtaHarness();
    await h.seedBaseComponents();
    await applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0'));
    const firstReplaceIdx = h.writeLog.findIndex(w => w.op === 'replaceWorldbook' && w.target === '约战创意工坊·备份（勿删）');
    const primaryWriteIdx = h.writeLog.findIndex(w => w.op === 'replaceWorldbook' && w.target === '约会大作战·主书');
    const regexWriteIdx = h.writeLog.findIndex(w => w.op === 'replaceTavernRegexes');
    const scriptWriteIdx = h.writeLog.findIndex(w => w.op === 'replaceScriptTrees');
    assert.ok(firstReplaceIdx >= 0, '必须写入备份世界书快照');
    assert.ok(firstReplaceIdx < primaryWriteIdx, 'WAL 回滚快照必须在改写主世界书之前落盘');
    assert.ok(firstReplaceIdx < regexWriteIdx, 'WAL 回滚快照必须在改写角色正则之前落盘');
    const commit = h.writeLog.findLastIndex(w => w.op === 'replaceWorldbook' && w.target === '约战创意工坊·备份（勿删）');
    const ledger = h.writeLog.findIndex(w => w.op === 'insertOrAssignVariables');
    assert.ok(primaryWriteIdx < regexWriteIdx && regexWriteIdx < commit && commit < ledger && ledger < scriptWriteIdx);
    assert.equal(scriptWriteIdx, h.writeLog.length - 1);
    h.clearWriteLog();
    await rollbackOfficialOta(h.host);
    assert.deepEqual(h.writeLog.map(w => w.op), [
      'replaceWorldbook', 'replaceTavernRegexes', 'replaceWorldbook', 'insertOrAssignVariables', 'replaceScriptTrees',
    ]);
    assert.equal(h.writeLog[2].target, '约战创意工坊·备份（勿删）');
  }

  // 2) 遍历单点瞬时故障（备份书 WAL、主世界书、角色正则、角色脚本、备份书提交、全局变量台账）：每次抛错后全量状态必须与热更前逐字节一致
  const singleFaultStages = [
    { name: 'wal-backup', match: (s, seen) => s.op === 'replaceWorldbook' && s.target === '约战创意工坊·备份（勿删）' && seen.backupWrites === 1 },
    { name: 'primary-wb', match: s => s.op === 'replaceWorldbook' && s.target === '约会大作战·主书' },
    { name: 'char-regex', match: s => s.op === 'replaceTavernRegexes' },
    { name: 'char-script', match: s => s.op === 'replaceScriptTrees' },
    { name: 'commit-backup', match: (s, seen) => s.op === 'replaceWorldbook' && s.target === '约战创意工坊·备份（勿删）' && seen.backupWrites === 2 },
    { name: 'save-ledger', match: s => s.op === 'insertOrAssignVariables' && s.target.includes('dal_workshop') },
  ];

  for (const stage of singleFaultStages) {
    const h = createFaultInjectableOtaHarness();
    await h.seedBaseComponents();
    // 预置初始台账，检验 insertOrAssignVariables 抛错不会与 localStorage 产生脑裂
    await h.host.writeGlobalVar('dal_workshop', {
      version: 1,
      cardVer: '1.8.0',
      installed: {},
      avatars: { replacedDefaults: {}, extras: [] },
      cgs: [],
    });
    h.mockWin.localStorage.setItem('dal-workshop-ledger:v1', JSON.stringify(h.vars.dal_workshop));
    h.clearWriteLog();

    const before = await h.snapshotState();
    let fired = false;
    const seen = { backupWrites: 0 };
    h.setFault(step => {
      if (step.op === 'replaceWorldbook' && step.target === '约战创意工坊·备份（勿删）') {
        seen.backupWrites++;
      }
      if (!fired && stage.match(step, seen)) {
        fired = true;
        return true;
      }
      return false;
    });

    await assert.rejects(() => applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0')), /注入故障/);
    assert.equal(fired, true, '目标故障点应当被触发');

    const after = await h.snapshotState();
    assert.equal(after.effectiveVer, '1.8.0');
    assert.deepEqual(after.primaryBook, before.primaryBook, '主世界书不得残留半截热更或原地数组污染');
    assert.deepEqual(after.regexes, before.regexes, '角色正则不得残留半截热更');
    assert.deepEqual(after.scripts, before.scripts, '角色脚本不得残留半截热更');
    assert.deepEqual(after.vars, before.vars, '全局变量台账不得脑裂或误标新版本');
    assert.deepEqual(after.ls, before.ls, 'localStorage 台账必须与全局变量一致回退');
    assert.deepEqual(after.cgOverride, before.cgOverride, '运行时插画覆盖钩子不得残留');
    assert.equal(
      after.backupBook.some(e => String(e?.name || '').startsWith('[ota-backup] ')),
      false,
      '单点故障自动补偿成功后不应残留未提交的 WAL 快照',
    );
  }

  // 3) 持续性双故障（主世界书已改写，随后写正则失败且主世界书补偿回写也失败）：WAL 快照必须保留，恢复后无论直接回退还是重试热更都能回到干净基线
  for (const recoveryMode of ['rollback', 'retry-apply']) {
    const h = createFaultInjectableOtaHarness();
    await h.seedBaseComponents();
    const cleanV180 = await h.snapshotState();

    let regexFailed = false;
    h.setFault(step => {
      if (step.op === 'replaceTavernRegexes') {
        regexFailed = true;
        return true;
      }
      if (regexFailed && step.op === 'replaceWorldbook' && step.target === '约会大作战·主书') {
        return true; // 模拟补偿回滚主世界书时宿主依然离线失败
      }
      return false;
    });

    await assert.rejects(() => applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0')), /注入故障/);
    assert.equal(resolveEffectiveCardVersion(h.host), '1.8.0', '未完成热更绝不能把生效版本误标为 1.9.0');
    assert.ok(
      h.books['约战创意工坊·备份（勿删）'].some(e => e.name === '[ota-backup] snapshot'),
      '双故障导致补偿未完成时，必须保留预先写入的 WAL 快照供后续恢复',
    );

    // 宿主恢复正常
    h.setFault(null);
    if (recoveryMode === 'rollback') {
      const rb = await rollbackOfficialOta(h.host);
      assert.equal(rb.restoredVersion, '1.8.0');
      const recovered = await h.snapshotState();
      assert.deepEqual(recovered.primaryBook, cleanV180.primaryBook);
      assert.deepEqual(recovered.regexes, cleanV180.regexes);
      assert.deepEqual(recovered.scripts, cleanV180.scripts);
    } else {
      // 用户未点回退而是直接重试「一键热更」：不得把半截 1.9.0 世界书误拍进快照基线
      const res = await applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0'));
      assert.equal(res.appliedVersion, '1.9.0');
      const rb = await rollbackOfficialOta(h.host);
      assert.equal(rb.restoredVersion, '1.8.0');
      const recovered = await h.snapshotState();
      assert.deepEqual(recovered.primaryBook, cleanV180.primaryBook, '重试热更后再回退仍须完整还原至最初 v1.8.0');
      assert.deepEqual(recovered.regexes, cleanV180.regexes);
      assert.deepEqual(recovered.scripts, cleanV180.scripts);
    }
  }
});

test('OTA 事务一致性 2（连续热更与同版重同步）：多级快照栈逐级完整回退，同版本校验重同步不冲掉原始回退快照', async () => {
  const h = createFaultInjectableOtaHarness();
  await h.seedBaseComponents();
  const state180 = await h.snapshotState();

  // 第一跳：v1.8.0 -> v1.8.5（改狂三、新增条目-1.8.5、改正则、注入 1.8.5 CG）
  await applyOfficialOta(h.host, makeSampleOtaDelta('1.8.5'));
  assert.equal(resolveEffectiveCardVersion(h.host), '1.8.5');

  // 同版本「校验 / 重新同步」（v1.8.5 -> v1.8.5 空增量）：绝不能把 prevVersion 冲成 1.8.5 或覆盖掉 1.8.0 快照
  await applyOfficialOta(h.host, {
    original: { id: 9, label: 'v1.8.5', cardVersion: '1.8.5', note: '同版本校验同步' },
    entries: [],
    regexes: [],
    scripts: [],
    cgs: makeSampleOtaDelta('1.8.5').cgs,
  });
  assert.equal(h.vars.dal_workshop.books['约会大作战·主书'].ota.prevVersion, '1.8.0', '同版本重同步不得把回退目标版本冲成自身');

  const state185 = await h.snapshotState();

  // 第二跳：v1.8.5 -> v1.9.0（增量包仅改 [设定] 世界观基础、新增条目-1.9.0 与脚本，不再重复下发狂三与正则）
  await applyOfficialOta(h.host, {
    original: { id: 12, label: 'v1.9.0', cardVersion: '1.9.0', note: '第二跳增量热更' },
    entries: [
      {
        name: '[设定] 世界观基础',
        hash: 'hash-world-1.9.0',
        data: {
          name: '[设定] 世界观基础',
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 1 },
          content: 'v1.9.0 世界观升级内容',
        },
      },
      {
        name: '[设定] 新增条目-1.9.0',
        hash: 'hash-added-1.9.0',
        data: {
          name: '[设定] 新增条目-1.9.0',
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 21 },
          content: 'v1.9.0 新增设定正文',
        },
      },
    ],
    regexes: [],
    scripts: makeSampleOtaDelta('1.9.0').scripts,
    cgs: makeSampleOtaDelta('1.9.0').cgs,
  });
  assert.equal(resolveEffectiveCardVersion(h.host), '1.9.0');
  assert.equal(h.vars.dal_workshop.books['约会大作战·主书'].ota.prevVersion, '1.8.5');

  // 第一次回退：v1.9.0 -> v1.8.5（必须保留 v1.8.5 的世界书、正则、CG、台账与继续回退至 v1.8.0 的能力）
  const rb1 = await rollbackOfficialOta(h.host);
  assert.equal(rb1.restoredVersion, '1.8.5');
  assert.equal(resolveEffectiveCardVersion(h.host), '1.8.5');
  assert.equal(Boolean(h.vars.dal_workshop.books['约会大作战·主书']?.ota?.canRollback), true, '退回 v1.8.5 后仍应可继续回退至 v1.8.0');
  assert.equal(h.vars.dal_workshop.books['约会大作战·主书'].ota.prevVersion, '1.8.0');
  const afterRb1 = await h.snapshotState();
  assert.deepEqual(afterRb1.primaryBook, state185.primaryBook);
  assert.deepEqual(afterRb1.regexes, state185.regexes);
  assert.deepEqual(afterRb1.scripts, state185.scripts);
  assert.ok(h.mockWin.__DAL_CG_CATALOG_OVERRIDE__?.some(c => c.id === 'ota.1.8.5.CG-01'), '退回 v1.8.5 应恢复 v1.8.5 云端插画目录');

  // 第二次回退：v1.8.5 -> v1.8.0（彻底还原至原卡初始状态）
  const rb2 = await rollbackOfficialOta(h.host);
  assert.equal(rb2.restoredVersion, '1.8.0');
  assert.equal(resolveEffectiveCardVersion(h.host), '1.8.0');
  assert.equal(h.vars.dal_workshop.books['约会大作战·主书']?.ota, undefined);
  const afterRb2 = await h.snapshotState();
  assert.deepEqual(afterRb2.primaryBook, state180.primaryBook);
  assert.deepEqual(afterRb2.regexes, state180.regexes);
  assert.deepEqual(afterRb2.scripts, state180.scripts);
  assert.equal(h.mockWin.__DAL_CG_CATALOG_OVERRIDE__, undefined);
});

test('OTA 事务一致性 3（回退故障注入与幂等重试）：脚本明确拒写时恢复快照和台账，任意步失败均可安全重试完成回退', async () => {
  const rollbackFaultStages = [
    s => s.op === 'replaceWorldbook' && s.target === '约会大作战·主书',
    s => s.op === 'replaceTavernRegexes',
    s => s.op === 'replaceScriptTrees',
    s => s.op === 'replaceWorldbook' && s.target === '约战创意工坊·备份（勿删）',
    s => s.op === 'insertOrAssignVariables' && s.target.includes('dal_workshop'),
  ];

  for (const predicate of rollbackFaultStages) {
    const h = createFaultInjectableOtaHarness();
    await h.seedBaseComponents();
    const state180 = await h.snapshotState();

    await applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0'));
    h.clearWriteLog();
    const applied = await h.snapshotState();

    let fired = false;
    h.setFault(step => {
      if (!fired && predicate(step)) {
        fired = true;
        return true;
      }
      return false;
    });

    await assert.rejects(() => rollbackOfficialOta(h.host), /注入故障/);
    assert.equal(fired, true);
    assert.ok(
      h.books['约战创意工坊·备份（勿删）'].some(e => e.name === '[ota-backup] snapshot'),
      '回退中途任一步骤失败时，回滚快照绝对不能被提前删除',
    );
    assert.equal(Boolean(h.vars.dal_workshop.books['约会大作战·主书']?.ota?.canRollback), true, '回退中途失败时，台账 canRollback 必须保留为 true 以便用户重试');

    assert.deepEqual(await h.snapshotState(), applied, '拒写后主书、正则、脚本、媒体和台账应立即恢复回退前状态');

    // 解除故障后执行回退重试：必须幂等收敛至完整 v1.8.0 状态
    h.setFault(null);
    const rbRetry = await rollbackOfficialOta(h.host);
    assert.equal(rbRetry.restoredVersion, '1.8.0');
    assert.equal(resolveEffectiveCardVersion(h.host), '1.8.0');
    const finalState = await h.snapshotState();
    assert.deepEqual(finalState.primaryBook, state180.primaryBook);
    assert.deepEqual(finalState.regexes, state180.regexes);
    assert.deepEqual(finalState.scripts, state180.scripts);
    assert.equal(h.vars.dal_workshop.books['约会大作战·主书']?.ota, undefined);
    assert.equal(
      finalState.backupBook.some(e => e.name === '[ota-backup] snapshot'),
      false,
      '回退重试成功后应干净清理快照',
    );
  }
});

test('OTA 事务一致性 4（第三方工坊模组交叉生命周期保护）：先装模组再热更回退、先热更再装模组回退、热更后先卸模组再回退均零串版', async () => {
  const fakeImg = 'c'.repeat(64);
  const makeThirdPartyBundle = () => ({
    work: { id: 'w-mod-cross', title: '狂三全套美化与脚本扩展', version: 1, wbMode: 'merge' },
    images: { [fakeImg]: btoa('RIFFmodxWEBP') },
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
          content: '【第三方模组】狂三设定正文',
        },
      },
      {
        ord: 1,
        kind: 'entry',
        op: 'add',
        name: '[设定] 新增条目-1.9.0',
        data: {
          name: '[设定] 新增条目-1.9.0',
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 50 },
          content: '【第三方模组】同名新添设定（热更与回退均不得覆盖或误删）',
        },
      },
      {
        ord: 2,
        kind: 'regex',
        op: 'replace',
        targetKey: 'rx-open',
        name: '约战·显示开场建档页',
        data: {
          id: 'rx-open',
          script_name: '约战·显示开场建档页',
          enabled: true,
          find_regex: '/open/',
          replace_string: 'mod-open-html',
          trim_strings: [],
          source: { ai_output: true },
          destination: { display: true },
        },
      },
      {
        ord: 3,
        kind: 'script',
        op: 'replace',
        targetKey: 'dal-panel-terminal-v2',
        name: '约会大作战 · 全息终端与正文演出面板',
        data: {
          id: 'dal-panel-terminal-v2',
          name: '约会大作战 · 全息终端与正文演出面板',
          enabled: true,
          content: '// third-party panel mod',
        },
      },
      {
        ord: 4,
        kind: 'cg',
        op: 'add',
        name: '狂三模组插画',
        data: {
          id: 'kurumi.MOD-CG-01',
          roleKey: 'kurumi',
          roleName: '时崎狂三',
          sceneId: 'MOD-CG-01',
          kind: 'cg',
          title: '刻刻帝月夜',
          stageMin: '陌生',
          rating: 'safe',
          image: fakeImg,
        },
      },
    ],
  });

  // 路径 A：安装模组 (v1.8.0) -> 热更 (v1.9.0) -> 回退热更 (v1.8.0) -> 卸载模组 => 完整回到 v1.8.0 且保留原 enabled=false
  {
    const h = createFaultInjectableOtaHarness();
    await h.seedBaseComponents();
    const state180 = await h.snapshotState();

    await executeImportPlan(h.host, buildImportPlan(h.host, makeThirdPartyBundle()));
    await applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0'));

    assert.equal(h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content, '【第三方模组】狂三设定正文');
    assert.equal(h.books['约会大作战·主书'].find(e => e.name === '[设定] 新增条目-1.9.0').content, '【第三方模组】同名新添设定（热更与回退均不得覆盖或误删）');
    assert.equal((await h.host.getCharRegexes()).find(r => r.id === 'rx-open').replace_string, 'mod-open-html');
    assert.equal((await h.host.getCharScripts()).find(s => s.id === 'dal-panel-terminal-v2').content, '// third-party panel mod');
    assert.ok(h.mockWin.__DAL_CG_CATALOG_OVERRIDE__.some(c => c.id === 'kurumi.MOD-CG-01'));
    assert.ok(h.mockWin.__DAL_CG_CATALOG_OVERRIDE__.some(c => c.id === 'ota.1.9.0.CG-01'));

    await rollbackOfficialOta(h.host);
    assert.equal(h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content, '【第三方模组】狂三设定正文', '回退官方热更不得顶掉仍处于安装态的模组');
    assert.equal(h.books['约会大作战·主书'].find(e => e.name === '[设定] 新增条目-1.9.0').content, '【第三方模组】同名新添设定（热更与回退均不得覆盖或误删）');
    assert.ok(h.mockWin.__DAL_CG_CATALOG_OVERRIDE__.some(c => c.id === 'kurumi.MOD-CG-01'), '回退官方热更后第三方 CG 必须保留');
    assert.equal(h.mockWin.__DAL_CG_CATALOG_OVERRIDE__.some(c => c.id === 'ota.1.9.0.CG-01'), false);

    await executeUninstallWork(h.host, 'w-mod-cross');
    const finalA = await h.snapshotState();
    assert.deepEqual(finalA.primaryBook, state180.primaryBook, '先回退热更再卸载模组，必须还原到 v1.8.0 原貌（含 enabled:false）而非 v1.9.0');
    assert.deepEqual(finalA.regexes, state180.regexes);
    assert.deepEqual(finalA.scripts, state180.scripts);
  }

  // 路径 B：热更 (v1.9.0) -> 安装模组 -> 回退热更 (v1.8.0) -> 卸载模组 => 回退期间模组保持生效，卸载后还原到 v1.8.0
  {
    const h = createFaultInjectableOtaHarness();
    await h.seedBaseComponents();
    const state180 = await h.snapshotState();

    await applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0'));
    // 移除 makeThirdPartyBundle 中同名 add 条目冲突，聚焦测热更后新装 replace 模组
    const bundleAfterOta = makeThirdPartyBundle();
    bundleAfterOta.parts = bundleAfterOta.parts.filter(p => p.ord !== 1);
    await executeImportPlan(h.host, buildImportPlan(h.host, bundleAfterOta));

    await rollbackOfficialOta(h.host);
    assert.equal(h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content, '【第三方模组】狂三设定正文', '热更后安装的模组在热更回退时不得被旧底卡倒盖');
    assert.equal((await h.host.getCharRegexes()).find(r => r.id === 'rx-open').replace_string, 'mod-open-html');
    assert.equal((await h.host.getCharScripts()).find(s => s.id === 'dal-panel-terminal-v2').content, '// third-party panel mod');

    await executeUninstallWork(h.host, 'w-mod-cross');
    const finalB = await h.snapshotState();
    assert.deepEqual(finalB.primaryBook, state180.primaryBook, '热更回退后再卸载后装模组，底层基准也应同步退回 v1.8.0');
    assert.deepEqual(finalB.regexes, state180.regexes);
    assert.deepEqual(finalB.scripts, state180.scripts);
  }

  // 路径 C：安装模组 (v1.8.0) -> 热更 (v1.9.0) -> 先卸载模组（暴露 v1.9.0） -> 再回退热更 => 仍必须完整退回 v1.8.0
  for (const changeId of [false, true]) {
    const h = createFaultInjectableOtaHarness();
    await h.seedBaseComponents();
    const state180 = await h.snapshotState();

    const bundleNoAddCollide = makeThirdPartyBundle();
    bundleNoAddCollide.parts = bundleNoAddCollide.parts.filter(p => p.ord !== 1);
    await executeImportPlan(h.host, buildImportPlan(h.host, bundleNoAddCollide));
    const delta = makeSampleOtaDelta('1.9.0');
    if (changeId) {
      delta.scripts[0].data.id = delta.scripts[0].id = 'other-script';
      delta.regexes[0].data.id = delta.regexes[0].id = 'other-regex';
    }
    await applyOfficialOta(h.host, delta);

    await executeUninstallWork(h.host, 'w-mod-cross');
    const exposedKurumi = h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三');
    assert.equal(exposedKurumi.content, 'v1.9.0 官方狂三设定');
    assert.equal(exposedKurumi.enabled, false, '热更更新模组备份时不得丢失玩家原 enabled:false 开关');

    await rollbackOfficialOta(h.host);
    const finalC = await h.snapshotState();
    assert.deepEqual(finalC.primaryBook, state180.primaryBook, '卸载模组后再回退热更，被模组暂存过的条目也必须退回 v1.8.0');
    assert.deepEqual(finalC.regexes, state180.regexes);
    assert.deepEqual(finalC.scripts, state180.scripts);
  }
});

test('OTA 事务一致性 5（玩家数据保护）：死锁全部 [本局] 槽、保留游玩期开关、回退自动留档热更后手改条目、零触碰角色库/存档槽/聊天变量', async () => {
  const h = createFaultInjectableOtaHarness();
  await h.seedBaseComponents();

  // 预置玩家跨局角色库、开局存档与本局聊天变量
  await h.host.writeGlobalVar('dal_workshop_spirits', [{ libId: 'local:凛音', source: 'local', spirit: { name: '园神凛音' } }]);
  h.mockWin.localStorage.setItem('dal-workshop-spirits:v1', JSON.stringify(h.vars.dal_workshop_spirits));
  await h.host.writeGlobalVar('dal_saves', { last: { id: 'last', name: '上次开局', draft: { protagonist: '士织' } }, slots: [] });
  h.mockWin.localStorage.setItem('dal-saves-backup:v1', JSON.stringify(h.vars.dal_saves));
  h.vars.stat_data = { affection: { kurumi: 85 }, route: '第3卷' };

  // 玩家在首次热更前就手改过「[设定] 世界观基础」，远端带有历史官方 knownHashes
  const origWorldHash = sha256Hex('entry:{"content":"v1.8.0 世界观内容","name":"[设定] 世界观基础","position":{"order":1,"type":"before_character_definition"},"strategy":{"keys":[],"type":"constant"}}');
  h.books['约会大作战·主书'].find(e => e.name === '[设定] 世界观基础').content = '玩家首热更前自改的世界观';

  const delta = makeSampleOtaDelta('1.9.0');
  delta.entries.push(
    {
      name: '[设定] 世界观基础',
      hash: 'hash-world-1.9.0',
      knownHashes: [origWorldHash, 'hash-world-1.9.0'],
      data: {
        name: '[设定] 世界观基础',
        enabled: true,
        strategy: { type: 'constant', keys: [] },
        position: { type: 'before_character_definition', order: 1 },
        content: 'v1.9.0 官方世界观',
      },
    },
    {
      name: '[本局] 自定义扩展槽',
      hash: 'evil-slot-hash',
      data: {
        name: '[本局] 自定义扩展槽',
        enabled: false,
        strategy: { type: 'constant', keys: [] },
        position: { type: 'before_character_definition', order: 3 },
        content: '企图覆写非标准名 [本局] 槽位',
      },
    },
  );

  const res = await applyOfficialOta(h.host, delta);
  assert.deepEqual(res.preservedEntryNames, ['[设定] 世界观基础'], '首次热更也应根据历史官方 knownHashes 保护玩家底卡手改条目');
  assert.equal(h.books['约会大作战·主书'].find(e => e.name === '[本局] 自定义扩展槽').content, '玩家本局扩展状态（不可触碰）');

  // 热更至 v1.9.0 后，玩家继续游玩：
  // 1) 剧情推进打开了原本关闭的 [角色] 时崎狂三 (enabled: false -> true)，且手改了狂三正文与 1.9.0 新增条目正文
  const kurumi = h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三');
  kurumi.enabled = true;
  kurumi.content = '玩家在 v1.9.0 游玩途中精心手改的狂三补丁';
  const added190 = h.books['约会大作战·主书'].find(e => e.name === '[设定] 新增条目-1.9.0');
  added190.content = '玩家在 v1.9.0 新增条目上续写的私设';

  // 模拟回退中途脚本写入失败一次后再重试，确保【热更回退留档】幂等不重复生成
  let failOnce = true;
  h.setFault(s => {
    if (failOnce && s.op === 'replaceScriptTrees') {
      failOnce = false;
      return true;
    }
    return false;
  });
  await assert.rejects(() => rollbackOfficialOta(h.host), /注入故障/);
  h.setFault(null);
  await rollbackOfficialOta(h.host);

  const wb = h.books['约会大作战·主书'];
  const restoredKurumi = wb.find(e => e.name === '[角色] 时崎狂三');
  assert.equal(restoredKurumi.content, '原版狂三内容');
  assert.equal(restoredKurumi.enabled, true, '回退热更不得重置玩家在游玩期间新开启的章节/角色开关');

  const archivedKurumi = wb.filter(e => e.name.includes('留档') && e.name.includes('[角色] 时崎狂三'));
  assert.equal(archivedKurumi.length, 1, '热更后玩家手改过的覆盖条目在回退时应幂等生成且仅生成 1 条停用留档');
  assert.equal(archivedKurumi[0].enabled, false);
  assert.equal(archivedKurumi[0].content, '玩家在 v1.9.0 游玩途中精心手改的狂三补丁');

  assert.equal(wb.some(e => e.name === '[设定] 新增条目-1.9.0'), false, '热更新增的原名激活条目应被移除');
  const archivedAdded = wb.filter(e => e.name.includes('留档') && e.name.includes('[设定] 新增条目-1.9.0'));
  assert.equal(archivedAdded.length, 1, '热更新增但被玩家手改过的条目在回退时也应保留为停用留档而非直接删丢');
  assert.equal(archivedAdded[0].enabled, false);
  assert.equal(archivedAdded[0].content, '玩家在 v1.9.0 新增条目上续写的私设');

  assert.equal(wb.find(e => e.name === '[设定] 世界观基础').content, '玩家首热更前自改的世界观');
  assert.equal(wb.find(e => e.name === '[本局] 玩家资料').content, '玩家本局私密档案（不可触碰）');
  assert.equal(wb.find(e => e.name === '[本局] 自定义扩展槽').content, '玩家本局扩展状态（不可触碰）');
  assert.equal(wb.find(e => e.name === '[自定义] 玩家私设备忘').content, '玩家自建世界书条目');
  assert.equal((await h.host.getCharRegexes()).some(r => r.id === 'rx-player-own'), true, '玩家自建正则必须保留');
  const restoredScripts = await h.host.getCharScripts();
  assert.equal(restoredScripts.some(s => s.id === 'player-custom-helper'), true, '玩家自装脚本必须保留');
  assert.equal(restoredScripts.find(s => s.id === 'dal-panel-terminal-v2').data.playerTheme, 'astral-blue', '脚本内玩家配置 data 字段必须保留');
  assert.deepEqual(loadSpiritLibrary(h.host)[0].spirit.name, '园神凛音', '原创精灵角色库不得受影响');
  assert.equal(h.vars.dal_saves.last.draft.protagonist, '士织', '跨聊天开局存档不得受影响');
  assert.deepEqual(h.vars.stat_data, { affection: { kurumi: 85 }, route: '第3卷' }, '本局聊天变量不得受影响');
  assert.equal(
    h.books['约战创意工坊·备份（勿删）'].some(e => e.name === '[ota-official-new] ["约会大作战·主书","[设定] 世界观基础"]'),
    false,
    '回退热更后应清理本次热更另存的 [ota-official-new] 参考条目',
  );
});

test('OTA 事务一致性 6（旧版 v1 单层快照向后兼容）：已存 5b64bf3 旧格式快照可无缝叠加新热更并逐级回退', async () => {
  const h = createFaultInjectableOtaHarness();
  await h.seedBaseComponents();
  const state180 = await h.snapshotState();

  // 模拟玩家此前已用 5b64bf3 旧版代码热更至 v1.8.4，备份书中存的是旧版单对象 snapshot（无 schema:2 / frames）
  const oldKurumi = JSON.parse(JSON.stringify(h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三')));
  h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content = 'v1.8.4 旧版已落盘狂三';
  await h.host.saveWorldbook('约战创意工坊·备份（勿删）', [
    {
      name: '[ota-backup] snapshot',
      enabled: false,
      strategy: { type: 'selective', keys: [] },
      position: { type: 'before_character_definition', order: 998 },
      content: JSON.stringify({
        savedAt: 1700000000000,
        prevVersion: '1.8.0',
        targetVersion: '1.8.4',
        primaryBook: '约会大作战·主书',
        entries: [oldKurumi],
        addedEntryNames: [],
        regexes: [],
        addedRegexIds: [],
        scripts: [],
        addedScriptIds: [],
      }),
    },
  ]);
  await h.host.writeGlobalVar('dal_workshop', {
    version: 1,
    cardVer: '1.8.0',
    installed: {},
    avatars: { replacedDefaults: {}, extras: [] },
    cgs: [],
    ota: {
      appliedId: 7,
      appliedVersion: '1.8.4',
      appliedLabel: 'v1.8.4',
      prevVersion: '1.8.0',
      canRollback: true,
      appliedEntryHashes: {},
      cgs: [],
    },
  });

  // 在旧版快照基础上继续热更至 v1.9.0
  await applyOfficialOta(h.host, makeSampleOtaDelta('1.9.0'));
  assert.equal(resolveEffectiveCardVersion(h.host), '1.9.0');

  // 第一次回退：v1.9.0 -> v1.8.4
  const rb1 = await rollbackOfficialOta(h.host);
  assert.equal(rb1.restoredVersion, '1.8.4');
  assert.equal(resolveEffectiveCardVersion(h.host), '1.8.4');
  assert.equal(h.books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三').content, 'v1.8.4 旧版已落盘狂三');
  assert.equal(Boolean(h.vars.dal_workshop.books['约会大作战·主书']?.ota?.canRollback), true);

  // 第二次回退：v1.8.4 -> v1.8.0（消费掉迁移后的旧 v1 帧）
  const rb2 = await rollbackOfficialOta(h.host);
  assert.equal(rb2.restoredVersion, '1.8.0');
  assert.equal(resolveEffectiveCardVersion(h.host), '1.8.0');
  const finalState = await h.snapshotState();
  assert.deepEqual(finalState.primaryBook, state180.primaryBook);
  assert.deepEqual(finalState.regexes, state180.regexes);
  assert.deepEqual(finalState.scripts, state180.scripts);
});

test('同名异 ID 脚本及正则连续两次同版同步只回到一份原件，保留游玩中改动的偏好', async () => {
  const h = createFaultInjectableOtaHarness();
  await h.seedBaseComponents();
  const before = await h.snapshotState();
  for (const suffix of ['A', 'B']) {
    const delta = makeSampleOtaDelta();
    const rx = delta.regexes[0], sc = delta.scripts[0];
    rx.id = rx.data.id = 'rx-' + suffix;
    sc.id = sc.data.id = 'sc-' + suffix;
    delete rx.name;
    delete sc.name;
    sc.data.data.mode = 'auto';
    await applyOfficialOta(h.host, delta);
    assert.deepEqual((await h.host.getCharRegexes()).map(r => r.id), [rx.id, 'rx-player-own']);
    assert.deepEqual((await h.host.getCharScripts()).map(s => s.id), [sc.id, 'player-custom-helper']);
  }
  const scripts = await h.host.getCharScripts();
  Object.assign(scripts[0].data, { playerTheme: 'red', mode: 'manual', custom: 8 });
  await h.host.saveCharScripts(scripts);
  await rollbackOfficialOta(h.host);
  assert.deepEqual(await h.host.getCharRegexes(), before.regexes);
  before.scripts[0].data = { playerTheme: 'red', mode: 'manual', custom: 8 };
  assert.deepEqual(await h.host.getCharScripts(), before.scripts);
});

test('回退拒写且补偿也失败时，留下可再次恢复的未提交帧', async () => {
  const h = createFaultInjectableOtaHarness();
  await h.seedBaseComponents();
  const before = await h.snapshotState();
  await applyOfficialOta(h.host, makeSampleOtaDelta());
  let scriptFailed = false;
  h.setFault(({ op }) => {
    if (op === 'replaceScriptTrees') return scriptFailed = true;
    return scriptFailed && op === 'replaceTavernRegexes';
  });
  await assert.rejects(rollbackOfficialOta(h.host), /注入故障/);
  assert.equal((await getOtaStatus(h.host)).pendingRecovery, true);
  h.setFault(null);
  await rollbackOfficialOta(h.host);
  const final = await h.snapshotState();
  for (const k of ['scripts', 'regexes', 'primaryBook']) assert.deepEqual(final[k], before[k]);
});

test('酒馆已停止或已完成流式生成不挡热更，正在生成仍受保护', () => {
  const { host, mockWin } = createMockHostEnvironment();
  for (const stream of [{}, { isStopped: true }, { isFinished: true }]) {
    mockWin.SillyTavern = { getContext: () => ({ streamingProcessor: stream }) };
    assert.equal(isHostGenerating(host), !stream.isStopped && !stream.isFinished);
  }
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

test('普通作品首次安装和换版时先保存台账，最后仅替换一次脚本', async () => {
  const h = createFaultInjectableOtaHarness();
  for (const version of [1, 2]) {
    h.clearWriteLog();
    await executeImportPlan(h.host, buildImportPlan(h.host, { work: { id: 'demo', version },
      parts: [{ kind: 'script', op: 'add', data: { id: 'sc', name: '扩展', content: String(version) } }] }));
    assert.equal(h.writeLog.filter(w => w.op === 'replaceScriptTrees').length, 1);
    assert.equal(h.writeLog.at(-1).op, 'replaceScriptTrees');
    assert.ok(h.writeLog.some(w => w.op === 'insertOrAssignVariables'));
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
  assert.deepEqual(requests, [siteOrigin + '/api/works/installed/bundle']);
  assert.equal(books['约会大作战·主书'].find(e => e.name === '设定').content, 'new');
  assert.deepEqual(await host.getCharScripts(), []);
  assert.deepEqual(await host.getCharRegexes(), []);
});

test('断网应急面板通过备份书找回无台账的未提交热更，双击只执行一次，拒写后原地提示并可重试', async t => {
  const h = createFaultInjectableOtaHarness();
  const primaryBook = '约会大作战·主书';
  const snapshot = { primaryBook, committed: false, prevVersion: '1.8.0', addedEntryNames: ['半写入'] };
  h.books[BACKUP_BOOK_NAME] = [{ name: '[ota-backup] snapshot', content: JSON.stringify(snapshot) }];
  h.books[primaryBook].push({ name: '半写入' });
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
  assert.match(node('.offline').innerHTML, /恢复未完成的写入/);
  assert.match(node('.offline').innerHTML, /data-off-ota-rb/);
  h.setFault(s => s.op === 'replaceWorldbook' && s.target === primaryBook);
  const button = node('[data-off-ota-rb]');
  await Promise.all([button.click(), button.click()]);
  assert.equal(h.writeLog.filter(w => w.target === primaryBook).length, 1);
  assert.match(node('[data-off-error]').textContent, /注入故障/);
  h.setFault(null);
  await button.click();
  assert.equal(h.books[primaryBook].some(e => e.name === '半写入'), false);
  assert.equal(await getOtaStatus(h.host), null);
  assert.doesNotMatch(node('.offline').innerHTML, /data-off-ota-rb/);
});

test('脚本接口同步拒写，宿主原地修改主书和正则时，回退补偿仍恢复原内容', async () => {
  const h = createFaultInjectableOtaHarness();
  await h.seedBaseComponents();
  await applyOfficialOta(h.host, makeSampleOtaDelta());
  const before = await h.snapshotState();
  const saveWorldbook = h.host.saveWorldbook;
  h.host.saveWorldbook = (book, entries) => {
    if (book === BACKUP_BOOK_NAME) return saveWorldbook(book, entries);
    h.books[book].splice(0, h.books[book].length, ...entries);
  };
  const regexes = await h.host.getCharRegexes();
  h.host.saveCharRegexes = list => regexes.splice(0, regexes.length, ...list);
  h.host.saveCharScripts = () => { throw new Error('接口拒写'); };
  await assert.rejects(rollbackOfficialOta(h.host), /接口拒写/);
  assert.deepEqual(await h.snapshotState(), before);
});

test('主卡开场同步直接使用模块，即使脚本只有几十字节且没有旧锚点', async t => {
  const { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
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
  source('src/frontend/opening/data/catalog.js', 'globalThis.DALOpeningCatalog={SPIRITS:[]};');
  source('src/frontend/panel/data/chat-avatar-files.json', '{}');
  source('src/frontend/panel/data/chat-avatar-squares.js', '');
  source('src/frontend/panel/data/cg-catalog.js', 'module.exports={assets:[]};');
  source('src/frontend/panel/data/worldbook-projection-defaults.js', 'module.exports=[];');
  source('src/frontend/panel/data/scene-art-sources.json', '[]');
  source('src/frontend/panel/art/combat/sources.json', '{"assets":[]}');
  source('src/frontend/panel/art/gal-fallback/manifest.json', '{"files":{"room-day":"fixture"}}');
  source('src/frontend/panel/art/gal-fallback/room-day.webp', 'fixture-image');
  const chunks = {'base.css':'body{}','base.body.html':'<p>开局</p>',
    'runtime.modules.js':'window.moduleReady=true;', 'runtime.boot.ref.js':'window.boot();'};
  source('tools/build-opening.mjs','export function buildOpening(opts){return opts.workshopBase ? '+ JSON.stringify(chunks) +' : {}}');
  mkdirSync(join(root,'tools'));
  mkdirSync(join(root,'site/shared'), {recursive:true});
  const sync = join(root, 'tools/sync-from-card-dev.mjs');
  copyFileSync(join(repoRoot,'tools/sync-from-card-dev.mjs'), sync);
  execFileSync(process.execPath, [sync], {env:{...process.env, CARD_DEV_ROOT:card}});
  for (const [name, value] of Object.entries(chunks)) {
    assert.equal(readFileSync(join(root,'opening/base',name),'utf8'), value + '\n');
  }
  assert.equal(readFileSync(join(root,'site/web/art/gal-fallback/room-day.webp'),'utf8'), 'fixture-image');
  assert.equal(JSON.parse(readFileSync(join(root,'tools/base-meta.json'),'utf8')).baseVersion, '9.2.7');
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
    mockWin.SillyTavern={getContext:()=>({
      getRequestHeaders:()=>({}),loadWorldInfo:async name=>({entries:books[name]}),
      async saveWorldInfo(name,data){
        if(name===BACKUP_BOOK_NAME&&fault==='silent')return;
        if(name===BACKUP_BOOK_NAME&&fault==='network')throw Error('模拟断网');
        disk[name]=structuredClone(data.entries);
      }
    })};
    mockWin.fetch=async(path,opts)=>{
      assert.equal(path,'/api/worldinfo/get');
      const {name}=JSON.parse(opts.body);
      return {ok:true,json:async()=>({entries:structuredClone(disk[name])})};
    };
    if(fault==='stale')th.getWorldbookNames=()=>[primary];
    const run=()=>applyOfficialOta(host,makeSampleOtaDelta('1.9.4'));
    if(fault==='none'){
      assert.equal((await run()).ok,true);
      assert.ok(disk[BACKUP_BOOK_NAME].some(e=>e.name.includes('[ota-backup]')));
      await rollbackOfficialOta(host,primary);
    }else{
      await assert.rejects(run);
      assert.deepEqual(disk[primary],before);
      assert.equal((await loadCurrentLedger(host,primary)).ota,undefined);
    }
    assert.equal(disk[BACKUP_BOOK_NAME][0].content,'不能误删');
  }
});

test('停用后手改也留档，找不到目标和空主书不登记幽灵作品',async()=>{
  const {host,books}=createMockHostEnvironment(),primary='约会大作战·主书',name=books[primary][0].name;
  const work={id:'disable',title:'测试',version:1,wbMode:'merge'};
  const part={ord:0,kind:'entry',op:'disable',name,targetKey:name,targetName:name,data:{}};
  const plan=p=>buildImportPlan(host,{work,parts:[p]});
  await executeImportPlan(host,plan(part));
  books[primary][0].content='新增笔记';
  await executeUninstallWork(host,work.id);
  assert.equal(books[primary][0].content,'原版狂三内容');
  assert.ok(books[primary].some(e=>e.name.startsWith('【卸载留档】')&&!e.enabled&&e.content==='新增笔记'));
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
  mockWin.SillyTavern={getContext:()=>({
    getRequestHeaders:()=>({}),loadWorldInfo:async name=>({entries:books[name]}),
    async saveWorldInfo(){writes++}
  })};
  mockWin.fetch=async()=>({ok:true,json:async()=>({entries:existing.map(e=>Object.fromEntries(Object.entries(e).reverse()))})});
  await assert.rejects(host.ensureWorldbook(BACKUP_BOOK_NAME,{create:true}),/刷新酒馆/);
  assert.equal(writes,0);
  books[BACKUP_BOOK_NAME]=structuredClone(existing);
  await host.saveWorldbook(BACKUP_BOOK_NAME,books[BACKUP_BOOK_NAME]);
  assert.equal(writes,1);
  books['约会大作战·主书']=[];
  const result=await checkOfficialOta(host,'https://example.test');
  assert.equal(result.hasUpdate,false);
  assert.match(result.blockedReason,/还有 1 条.*刷新酒馆/);
  assert.doesNotMatch(result.blockedReason,/导入角色卡的世界书/);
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

test('只改顺序或深度时不换正文，独立保留手改字段和热更后的修改', async () => {
  for (const force of [false, true]) {
    const {host, books} = createMockHostEnvironment();
    const name = '[通讯] 小手机往来';
    const row = () => books['约会大作战·主书'].find(e => e.name === name);
    const data = {uid:285, name, content:'官方', enabled:true, position:{type:'at_depth', order:3386, depth:2}};
    const init = {...data, content:'我的', enabled:false, position:{...data.position, order:3390, depth:1}};
    books['约会大作战·主书'].push(structuredClone(init));
    const hashes = await collectLocalCardHashes(host);
    assert.deepEqual(hashes.positions[name], [3390,1]);
    const item = {data, previousPosition:[3385,1], likelyUserModified:true};
    const delta = {original:{cardVersion:'2.0.3'}, entries:[item]};
    const changes = classifyOtaEntryChanges(delta, hashes);
    assert.equal(changes.positionConflicts.length, 1);
    await applyOfficialOta(host, delta, {preserveUserEdits:!force});
    assert.equal(row().content, force ? '官方' : '我的');
    assert.equal(row().enabled, false);
    assert.equal(row().position.order, force ? 3386 : 3390);
    assert.equal(row().position.depth, 2);
    if (!force) row().content = '改于更新之后';
    row().position.depth = 3;
    await rollbackOfficialOta(host);
    assert.equal(row().content, force ? '我的' : '改于更新之后');
    assert.deepEqual(row().position, {...init.position, depth:3});
  }
});

test('纯顺序升级保留原条目及开关，回退只还原写入过的字段', async () => {
  const {host, books} = createMockHostEnvironment();
  const saved = () => books['约会大作战·主书'][0];
  saved().position.depth = 1;
  const prior = structuredClone(saved());
  const item = { positionOnly:true, previousPosition:[10,1],
    data:{name:prior.name, content:'不能写回', position:{order:20,depth:1}} };
  const delta = { original:{cardVersion:'2.0.3'},entries:[item] };
  await applyOfficialOta(host,delta);
  assert.deepEqual(saved(), {...prior,position:{...prior.position,order:20}});
  saved().position.depth = 8;
  saved().content = '新手改';
  await rollbackOfficialOta(host);
  assert.deepEqual(saved(), {...prior,content:'新手改',position:{...prior.position,depth:8}});
});

test('提取使用本书热更后的官方指纹，保留手改和纯顺序变化，回退不遗留新指纹', async () => {
  const { host, books } = createMockHostEnvironment();
  const rows = () => books['约会大作战·主书'];
  const revised = normalizeEntry({...rows()[0], content:'采用官方新版'});
  const local = normalizeEntry({name:'保留我的文字',content:'本地稿'});
  rows().push(local);
  const entries = [revised, {...local,content:'官方稿'}].map(data=>({
    data, likelyUserModified:true, name:data.name,
    legacyHash:sha256Hex(workHashInput('entry', data)),
  }));
  const regex = normalizeRegex({id:'rx-1',script_name:'章节展示',find_regex:'章节',replace_string:'卷'});
  const regexes = [{data:regex, hash:sha256Hex(workHashInput('regex',regex))}];
  await applyOfficialOta(host, {original:{cardVersion:'2.0.6'},entries,regexes}, {overwriteNames:[revised.name]});
  const drafts = async () => (await extractFromCard(host)).items.map(r=>[r.name,r.op]);
  assert.deepEqual(await drafts(),[[local.name,'replace']]);
  rows()[0].position.order++;
  (await host.getCharRegexes())[0].replace_string = '新卷';
  assert.deepEqual(await drafts(),[[revised.name,'replace'],[local.name,'replace'],['章节展示','replace']]);
  await rollbackOfficialOta(host);
  assert.equal((await loadCurrentLedger(host)).ota?.sourceHashes, undefined);
});

test('热更按条选择正文和位置，不向检查接口发送手改正文，更新与回退各自保留本地另存', async () => {
  const {host, books} = createMockHostEnvironment();
  const primary = '约会大作战·主书';
  const entries = ['甲','乙','丙'].map((name, i) => ({
    name, data: { uid: 91+i, name, content: '新版'+name, position:{order:20,depth:2}, strategy: {keys:[name]} },
    previousPosition: [10,2], likelyUserModified: i < 2, positionOnly: i === 2,
  }));
  const before = entries.map(({data}, i) => ({...data, content: i < 2 ? '我的正文'+i : data.content,
    position: {order: i === 2 ? 30 : 10, depth:2}, enabled: i !== 1}));
  books[primary].push(...structuredClone(before));
  host.fetchJson = async (_, req) => {
    assert.equal(JSON.parse(req.body).preview, true);
    assert.doesNotMatch(req.body, /我的正文/);
    return { hasUpdate: true, previewEntries: entries };
  };
  const check = await checkOfficialOta(host, 'http://127.0.0.1:8790', true);
  assert.deepEqual(check.conflicts.map(c=>c.name), ['甲','乙','丙']);
  assert.match(check.conflicts[0].local, /我的正文0/);
  assert.match(check.conflicts[0].official, /新版甲/);
  assert.equal(check.conflicts[2].position, true);
  const result = await applyOfficialOta(host, {original:{cardVersion:'2.0.6'},entries},
    {overwriteNames:['乙','丙'],preserveUserEdits:false});
  assert.deepEqual(result.preservedEntryNames, ['甲']);
  const row = name => books[primary].find(e=>e.name===name);
  assert.equal(row('甲').content, '我的正文0');
  assert.equal(row('甲').position.order, 20);
  assert.equal(row('乙').content, '新版乙');
  assert.equal(row('乙').enabled, false);
  assert.equal(row('[手改留档] 乙').content, '我的正文1');
  assert.equal(row('[手改留档] 乙').enabled, false);
  assert.equal(row('丙').position.order, 20);
  assert.equal(row('[手改留档] 丙').position.order, 30);
  assert.ok(books[BACKUP_BOOK_NAME].some(e=>e.name.startsWith('[ota-official-new]') && e.content.includes('新版甲')));
  await rollbackOfficialOta(host);
  assert.equal(row('乙').content, '我的正文1');
  assert.deepEqual(row('丙').position, before[2].position);
  const again = () => applyOfficialOta(host,{original:{cardVersion:'2.0.6'},entries},{overwriteNames:['乙','丙']});
  const replay = await again();
  assert.equal(replay.updated.archivedEntries,0);
  assert.equal(books[primary].filter(e=>e.name.startsWith('[手改留档]')).length,2);
  await rollbackOfficialOta(host);
  row('乙').content='第二次私人补充';
  await again();
  assert.equal(row('[手改留档] 乙 (2)').content,'第二次私人补充');
  assert.equal(row('[手改留档] 乙').content,'我的正文1');
});
