// 创意工坊后端、部件守卫、免登录导入、PKCE 鉴权与两级上传配额集成测试。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { BUILTIN_AVATARS, BUILTIN_SPIRITS } from '../shared/card-catalog.js';
import { PartError, checkTargetGuard, normalizeSpirit, sanitizeDraftForPublish } from '../shared/parts.js';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { importOriginal } from '../server/original.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');

function makeMiniOriginalCard() {
  return {
    name: '约会大作战',
    data: {
      name: '约会大作战',
      character_book: {
        name: '约会大作战世界书',
        entries: [
          { uid: 1, comment: '[角色] 时崎狂三', key: ['狂三'], content: '原版狂三设定', disable: false },
          { uid: 2, comment: '[剧情] 第1卷：末路人十香', key: ['十香'], content: '原版第一卷', disable: true },
          { uid: 265, comment: '[本局] 玩家资料', key: [], content: '', disable: false },
          { uid: 220, comment: '[演出] 正文插画演出', key: [], content: '原版插画规则', disable: false },
        ],
      },
      extensions: {
        regex_scripts: [
          { id: 'rx-1', scriptName: '原版正文美化', findRegex: '/foo/g', replaceString: 'bar', disabled: false },
        ],
        tavern_helper: {
          scripts: [
            { id: 'dal-panel-terminal-v2', name: '约会大作战 · 全息终端与正文演出面板', content: '// core', enabled: true, data: {} },
          ],
        },
      },
    },
  };
}

test('部件保护守卫：禁止触碰 [本局] 5 槽、入口脚本自身、原作精灵重名与路线禁停用条目', () => {
  assert.throws(() => checkTargetGuard('entry', 'replace', '[本局] 玩家资料'), PartError);
  assert.throws(() => checkTargetGuard('entry', 'add', '[本局] 原创NPC 1'), PartError);
  assert.throws(() => checkTargetGuard('entry', 'disable', '[剧情] 第1卷：末路人十香'), PartError);
  assert.doesNotThrow(() => checkTargetGuard('entry', 'replace', '[剧情] 第1卷：末路人十香'));
  assert.throws(() => checkTargetGuard('script', 'replace', 'dal-workshop-v1'), PartError);
  assert.throws(() => normalizeSpirit({ name: '时崎狂三', ability: '刻刻帝' }), PartError);

  const sanitized = sanitizeDraftForPublish({
    playerKind: 'existing',
    identity: 'classmate',
    name: '我的真实酒馆昵称',
    nameOverride: '',
    gender: '男',
    world: 'shido-in',
    playerAvatar: 'avatar:r-private123',
  });
  assert.equal(sanitized.name, '{{user}}');
  assert.equal(sanitized.playerAvatar, '');
});

test('工坊全链路 API：免登录浏览/短中文搜索/拉取导入包 + 登录后发布/乐观锁/两级配额/PKCE 校验', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'dal-ws-test-'));
  const config = loadConfig({ devLogin: true, dataDir: tmp, cwebp: null });
  const { server, db } = createApp(config);

  importOriginal(db, {
    cardId: config.cardId,
    cardName: '约会大作战',
    label: 'v1.6.0-test',
    card: makeMiniOriginalCard(),
    dataDir: tmp,
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(r => server.close(r));
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  // 1. 开发登录获取创作者与站长会话
  const creatorLogin = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '测试创作者' }),
  }).then(r => r.json());
  assert.ok(creatorLogin.token);

  const adminLogin = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '测试站长', role: 'admin' }),
  }).then(r => r.json());
  assert.equal(adminLogin.user.role, 'admin');

  // 2. 上传内置方形 WebP 头像并发布原创精灵
  const sampleWebp = readFileSync(join(siteRoot, 'web', BUILTIN_AVATARS[0].artPath.replace(/^\//, '')));
  const imgUp = await fetch(`${base}/api/images?kind=avatar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'image/webp' },
    body: sampleWebp,
  }).then(r => r.json());
  assert.match(imgUp.hash, /^[0-9a-f]{64}$/);

  const pubRes = await fetch(`${base}/api/works`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '夜雾观测者 · 星野纱雾',
      summary: '显现天使天球仪',
      parts: [
        {
          kind: 'spirit',
          op: 'add',
          data: {
            name: '星野纱雾',
            codename: 'Stargazer',
            angel: '天球仪',
            demon: '晦星', demonAbility: '遮断星光', inverseDress: '暗色星纱',
            startForm: 'inverse', inversePowerTier: 'SS',
            avatar: imgUp.hash,
            ability: '引力折射',
          },
        },
      ],
    }),
  }).then(r => r.json());
  assert.ok(pubRes.id);

  // 3. 免登录浏览、2 字短词搜索（「纱雾」）与免登录拉取完整导入包（含图片 base64）
  const search2Char = await fetch(`${base}/api/works?q=${encodeURIComponent('纱雾')}`).then(r => r.json());
  assert.equal(search2Char.total, 1);
  assert.equal(search2Char.items[0].id, pubRes.id);

  const bundle = await fetch(`${base}/api/works/${pubRes.id}/bundle`).then(r => r.json());
  assert.equal(bundle.work.id, pubRes.id);
  assert.ok(bundle.images[imgUp.hash]?.length > 100);
  const sp = bundle.parts.find(p => p.kind === 'spirit').data;
  assert.equal(sp.angel, '天球仪');
  assert.equal(sp.demon, '晦星');
  assert.equal(sp.demonAbility, '遮断星光');
  assert.equal(sp.inverseDress, '暗色星纱');
  assert.equal(sp.startForm, 'inverse');
  assert.equal(sp.inversePowerTier, 'SS');

  // 4. 乐观锁：旧 revision 更新应返回 409
  const verOk = await fetch(`${base}/api/works/${pubRes.id}/versions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      revision: 1,
      changelog: '增强能力描述',
      parts: [{ kind: 'spirit', op: 'add', data: { name: '星野纱雾', avatar: imgUp.hash, ability: '引力折射 v2' } }],
    }),
  });
  assert.equal(verOk.status, 200);

  const verConflict = await fetch(`${base}/api/works/${pubRes.id}/versions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      revision: 1,
      parts: [{ kind: 'spirit', op: 'add', data: { name: '星野纱雾', avatar: imgUp.hash, ability: '旧锁冲突' } }],
    }),
  });
  assert.equal(verConflict.status, 409);

  // 5. 站长两级上传配额：修改全站默认 30MB + 给指定创作者单独提额至 120MB
  const defRes = await fetch(`${base}/api/admin/settings/upload-limit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mb: 30 }),
  }).then(r => r.json());
  assert.equal(defRes.defaultMaxUploadMb, 30);

  const userLim = await fetch(`${base}/api/admin/users/${creatorLogin.user.id}/upload-limit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mb: 120 }),
  }).then(r => r.json());
  assert.equal(userLim.effectiveUploadMb, 120);

  // 6. PKCE 登录交接握手（pending -> 202）
  const verifier = 'a'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const hid = 'handoff_test_123456789012';
  const ho = await fetch(`${base}/api/auth/handoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: hid, challenge }),
  });
  assert.equal(ho.status, 200);
  const redeemPending = await fetch(`${base}/api/auth/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: hid, verifier }),
  });
  assert.equal(redeemPending.status, 202);

  // 7. 单条目世界书 JSON 解析（覆盖酒馆导出的 {"entries":{"0":{...}}} 与裸单条目对象两种格式，同时返回 items 与 parts）
  const singleEntryDictJson = JSON.stringify({
    entries: {
      0: {
        uid: 0,
        key: [],
        keysecondary: [],
        comment: '流萤',
        content: '<流萤>\n姓名: 流萤（识别代号：Molten Knight · 熔火骑士）\n外貌: 银灰色及腰渐变长发。\n</流萤>',
        constant: true,
        selective: true,
        order: 100,
        position: 0,
        disable: false,
      },
    },
  });
  const parseDictRes = await fetch(`${base}/api/parse`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creatorLogin.token}`,
      'Content-Type': 'application/octet-stream',
      'X-Filename': encodeURIComponent('流萤.json'),
    },
    body: Buffer.from(singleEntryDictJson, 'utf8'),
  }).then(r => r.json());
  assert.equal(parseDictRes.type, 'worldbook');
  assert.equal(parseDictRes.items.length, 1);
  assert.equal(parseDictRes.parts.length, 1, '必须同时返回 parts 字段供前端工作台读取');
  assert.equal(parseDictRes.parts[0].kind, 'entry');
  assert.equal(parseDictRes.parts[0].op, 'add');
  assert.equal(parseDictRes.parts[0].name, '流萤');
  assert.equal(parseDictRes.parts[0].data.strategy.type, 'constant');

  const bareSingleEntryJson = JSON.stringify({
    uid: 0,
    key: ['流萤', '萨姆'],
    comment: '[角色] 流萤',
    content: '流萤单对象世界书条目正文',
    constant: false,
    selective: true,
  });
  const parseBareRes = await fetch(`${base}/api/parse`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creatorLogin.token}`,
      'Content-Type': 'application/octet-stream',
      'X-Filename': encodeURIComponent('upload.json'),
    },
    body: Buffer.from(bareSingleEntryJson, 'utf8'),
  }).then(r => r.json());
  assert.equal(parseBareRes.parts.length, 1);
  assert.equal(parseBareRes.suggestedTitle, '[角色] 流萤');

  // 8. 角色随附世界书条目 + 独立高清封面海报联合发布与版本换封面
  const hiResSampleWebp = readFileSync(join(siteRoot, 'web', BUILTIN_SPIRITS[3].previewArt.replace(/^\//, '')));
  const coverUp = await fetch(`${base}/api/images?kind=cover`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'image/webp' },
    body: hiResSampleWebp,
  }).then(r => r.json());
  assert.match(coverUp.hash, /^[0-9a-f]{64}$/);
  assert.notEqual(coverUp.hash, imgUp.hash);

  const fireflyPub = await fetch(`${base}/api/works`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '流萤 〈Molten Knight〉',
      summary: '焚天炽铠 · 附完整四声部角色世界书',
      cover: coverUp.url,
      wbMode: 'merge',
      parts: [
        {
          kind: 'spirit',
          op: 'add',
          data: {
            name: '流萤',
            codename: 'Molten Knight',
            angel: '焚天炽铠（萨姆）',
            dress: '神威灵装·十一番',
            avatar: imgUp.hash,
            appearance: '银灰色渐变长发，粉紫青蓝双眸。',
          },
        },
        {
          kind: 'entry',
          op: 'add',
          data: parseDictRes.parts[0].data,
        },
      ],
    }),
  }).then(r => r.json());
  assert.ok(fireflyPub.id);

  const fireflyDetail = await fetch(`${base}/api/works/${fireflyPub.id}`).then(r => r.json());
  assert.equal(fireflyDetail.section, 'spirit', '带世界书的角色作品主分区仍应归属「角色」');
  assert.deepEqual(fireflyDetail.sections, ['spirit', 'worldbook']);
  assert.deepEqual(fireflyDetail.kinds, ['spirit', 'entry']);
  assert.equal(fireflyDetail.cover, `/api/images/${coverUp.hash}.webp`, '作品封面应采用独立高清海报而非 256×256 头像');

  const fireflyBundle = await fetch(`${base}/api/works/${fireflyPub.id}/bundle`).then(r => r.json());
  assert.equal(fireflyBundle.parts.length, 2);
  assert.ok(fireflyBundle.images[imgUp.hash], '导入包应携带角色方形头像供酒馆落盘');
  assert.equal(fireflyBundle.images[coverUp.hash], undefined, '纯展示用的大尺寸封面海报不应塞入酒馆聊天缓存');

  // 9. 官方主卡 OTA 热更检测与增量差分计算
  const otaSame = await fetch(`${base}/api/originals/ota-check?cardVer=1.6.0-test`).then(r => r.json());
  assert.equal(otaSame.hasUpdate, false, '同版本客户端不应误报有热更');

  const fullInitialOta = await fetch(`${base}/api/originals/ota-bundle`).then(r => r.json());
  const clientHashes = {
    entries: Object.fromEntries(fullInitialOta.entries.map(e => [e.name, e.hash])),
    regexes: Object.fromEntries(fullInitialOta.regexes.map(r => [r.id, r.hash])),
    scripts: Object.fromEntries(fullInitialOta.scripts.map(s => [s.id, s.hash])),
  };

  // 站长上传 v1.9.0 原版卡（仅修改 1 条世界书、1 条脚本，并附带全部 4 条脚本含 dal-workshop-v1）
  const nextCard = makeMiniOriginalCard();
  nextCard.data.character_version = '1.9.0';
  nextCard.data.name = '已改名的测试卡';
  nextCard.data.character_book.name = '已改名的测试世界书';
  nextCard.data.extensions.world = nextCard.data.character_book.name;
  nextCard.data.character_book.entries[0].content = 'v1.9.0 狂三精修设定';
  nextCard.data.extensions.tavern_helper.scripts[0].content = '// core v1.9.0';
  nextCard.data.extensions.tavern_helper.scripts.push({
    id: 'dal-workshop-v1',
    name: '约会大作战 · 创意工坊',
    content: '// workshop v1.9.0',
    enabled: true,
    button: { enabled: true, buttons: [{ name: '创意工坊', visible: true }] },
    data: {},
  });

  const adminUpRes = await fetch(`${base}/api/admin/originals`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminLogin.token}`,
      'Content-Type': 'application/octet-stream',
      'X-Note': encodeURIComponent('新增十香插画与面板热修'),
    },
    body: Buffer.from(JSON.stringify(nextCard), 'utf8'),
  }).then(r => r.json());
  assert.equal(adminUpRes.otaVersion, '1.9.0');
  assert.equal(adminUpRes.label, 'v1.9.0');
  assert.ok(adminUpRes.partCount > 0);

  const otaNew = await fetch(`${base}/api/originals/ota-check?cardVer=1.8.0`).then(r => r.json());
  assert.equal(otaNew.hasUpdate, true);
  assert.equal(otaNew.current.label, 'v1.9.0');
  assert.equal(otaNew.current.cardName, nextCard.data.name);
  assert.equal(otaNew.current.worldName, nextCard.data.extensions.world);
  assert.equal(otaNew.current.note, '新增十香插画与面板热修');

  const deltaRes = await fetch(`${base}/api/originals/ota-bundle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hashes: clientHashes }),
  }).then(r => r.json());
  assert.equal(deltaRes.deltaCounts.entries, 1, '未改动的另外 2 条世界书不应重复下发');
  assert.equal(deltaRes.deltaCounts.regexes, 0, '未改动的局部正则不应下发');
  assert.equal(deltaRes.deltaCounts.scripts, 2, '应精准下发改动的面板脚本与新增/更新的工坊脚本');
  assert.equal(deltaRes.entries[0].name, '[角色] 时崎狂三');
  assert.equal(deltaRes.entries.some(e => e.name === '[本局] 玩家资料'), false, '绝不下发 [本局] 存档槽');

  // 10. 玩家曾热更到 1.9.0 后手动还原旧世界书（clientHashes 仍为 1.6.0-test 官方哈希）→ POST ota-check 必须检测并解锁重新同步
  const restoreCheck = await fetch(`${base}/api/originals/ota-check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardVer: '1.9.0', hashes: clientHashes }),
  }).then(r => r.json());
  assert.equal(restoreCheck.hasUpdate, true, '手动还原旧世界书后，即使台账版本为 1.9.0 也应重新解锁热更');
  assert.equal(restoreCheck.manualRestoreDetected, true);

  // 11. 玩家在 1.9.0 最新世界书基础上自行手改了 1 条条目 → 不应误报版本回退，且差分包应标记 likelyUserModified
  const latestBundle = await fetch(`${base}/api/originals/ota-bundle`).then(r => r.json());
  const handEditedHashes = {
    entries: Object.fromEntries(latestBundle.entries.map(e => [e.name, e.hash])),
    regexes: Object.fromEntries(latestBundle.regexes.map(r => [r.id, r.hash])),
    scripts: Object.fromEntries(latestBundle.scripts.map(s => [s.id, s.hash])),
  };
  handEditedHashes.entries['[角色] 时崎狂三'] = 'f'.repeat(64);
  const editedCheck = await fetch(`${base}/api/originals/ota-check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardVer: '1.9.0', hashes: handEditedHashes }),
  }).then(r => r.json());
  assert.equal(editedCheck.hasUpdate, false, '仅手改条目不应误报发现新版本');
  assert.equal(editedCheck.driftCounts?.userModifiedEntries, 1);

  const editedDelta = await fetch(`${base}/api/originals/ota-bundle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardVer: '1.9.0', hashes: handEditedHashes }),
  }).then(r => r.json());
  assert.equal(editedDelta.entries[0]?.likelyUserModified, true);
});

test('工坊发布只带当前选择，私用昵称与弃稿留在本机，显式起名与选中正文保留',()=>{
  const draft={playerKind:'custom',identity:'spirit-custom',name:'本机昵称',playerSpirit:{name:'本机昵称',ability:'风'},
    npcEditor:{text:'未完草稿'},existingPlayer:{background:'闲置身份'},historyText:'不用的前史',customHistory:false,
    scene:'s1',freeText:'备用正文',openingOutline:'未选大纲',background:'旧身世'};
  const clean=sanitizeDraftForPublish(draft);
  assert.doesNotMatch(JSON.stringify(clean),/本机昵称|未完草稿|闲置身份|不用的前史|备用正文|未选大纲|旧身世/);
  assert.equal(clean.playerSpirit.ability,'风');
  assert.equal(draft.name,'本机昵称');
  const selected=sanitizeDraftForPublish({...draft,scene:'free',freeMode:'body',nameOverride:'本局化名',name:'本局化名'});
  assert.equal(selected.name,'本局化名');assert.equal(selected.freeText,'备用正文');
  assert.equal(selected.playerSpirit.name,'本局化名');
});

test('内置头像目录每个预览都能读取，文件指纹与主卡标识一致',()=>{
  const bad=[];
  for(const avatar of BUILTIN_AVATARS){
    const file=join(siteRoot,'web',avatar.artPath);
    try{
      const image=readFileSync(file);
      const stamp=createHash('sha256').update(image).digest('hex').slice(0,10);
      if(image.toString('ascii',8,12)!=='WEBP'||!avatar.relFile.endsWith('-'+stamp+'.webp')||
        avatar.artPath!=='/art/'+avatar.relFile)bad.push(avatar.key);
    }catch{bad.push(avatar.key)}
  }
  assert.deepEqual(bad,[]);
});
