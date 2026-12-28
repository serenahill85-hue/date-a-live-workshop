import assert from 'node:assert/strict';
import test from 'node:test';
import { buildImportPlan, executeImportPlan, executeUninstallWork, planForBundle, setWorkPaused } from '../entry/src/core.js';
import { exportWork } from '../entry/src/bundle.js';
import { createHash } from 'node:crypto';
import { BACKUP_BOOK_NAME, loadCurrentLedger, loadLedger, saveLedger } from '../entry/src/store.js';
import { applyOfficialOta, rollbackOfficialOta } from '../entry/src/ota.js';
import { loadSpiritLibrary } from '../entry/src/spirits.js';

function fixture() {
  let primary = '甲';
  const vars = {};
  const books = {
    甲: [{ uid: 42, name: '人物目录', content: '甲原版', enabled: true }],
    乙: [{ uid: 42, name: '人物目录', content: '乙原版', enabled: true }],
  };
  let regexes = [{ id: 'rx', script_name: '正则', replace_string: '原版' }];
  let scripts = [{ id: 'sc', name: '脚本', type: 'script', content: '原版', data: { player: 1 } }];
  const host = {
    win: { DALCgCatalog: { assets: [] } },
    currentCardVersion: () => '1.8',
    readGlobalVar: (key, fallback) => vars[key] ?? fallback,
    writeGlobalVar: async (key, data) => { vars[key] = structuredClone(data); return true; },
    getCharBookNames: async () => ({ primary }),
    ensureWorldbook: async name => structuredClone(books[name] || []),
    saveWorldbook: async (name, data) => { books[name] = structuredClone(data); },
    getCharRegexes: async () => structuredClone(regexes),
    saveCharRegexes: async list => { regexes = list; },
    getCharScripts: async () => structuredClone(scripts),
    saveCharScripts: async list => { scripts = list; },
    notifyCardChanged() {},
  };
  return {
    host, vars, books,
    change: name => { primary = name; },
    install: (id, parts) => executeImportPlan(host, buildImportPlan(host, { work: { id, title: id, version: 1 }, parts })),
    remove: id => executeUninstallWork(host, id),
  };
}

const entry = content => ({ kind: 'entry', op: 'replace', targetKey: '人物目录', data: { name: '人物目录', content } });
const partsOf = id => [
  entry(id),
  { kind: 'entry', op: 'add', data: { name: '额外设定', content: id } },
  { kind: 'regex', op: 'replace', targetKey: 'rx', data: { id: 'rx', script_name: '正则', replace_string: id } },
  { kind: 'script', op: 'replace', targetKey: 'sc', data: { id: 'sc', name: '脚本', content: id, data: { [id]: true } } },
  { kind: 'cg', op: 'add', data: { id: '同一插画', image: id, title: id } },
  { kind: 'avatar', op: 'replace', data: { roleName: '十香', image: id } },
];

test('同名模组在两本主书分别安装、独立备份和卸载，共用角色库只在最后一次卸载清理', async () => {
  const h = fixture();
  const spirit = { kind: 'spirit', op: 'add', data: { name: '星', background: '与{{user}}相识' } };
  await h.install('同一作品', [entry('甲内容'), spirit]);
  const first = await loadCurrentLedger(h.host);
  await saveLedger(h.host, { ...first, ota: { appliedVersion: '1.9.1' } });
  h.change('乙');
  const second = await loadCurrentLedger(h.host);
  assert.deepEqual(second.installed, {});
  assert.equal(second.ota, undefined);
  await h.install('同一作品', [entry('乙内容'), spirit]);
  const stored = h.books[BACKUP_BOOK_NAME];
  assert.equal(stored.filter(e=>e.name.startsWith('[backup] entry:')).length, 2);
  assert.equal(stored.filter(e=>e.name.startsWith('[backup] package:') && !e.enabled).length, 2);
  assert.equal(stored.length, 4);
  h.change('甲');
  await h.remove('同一作品');
  assert.equal(h.books.甲[0].content, '甲原版');
  assert.equal(h.books.乙[0].content, '乙内容');
  assert.equal(loadSpiritLibrary(h.host)[0].spirit.background, '与{{user}}相识');
  assert.equal(loadLedger(h.host).ota.appliedVersion, '1.9.1');
  h.change('乙');
  await h.remove('同一作品');
  assert.equal(h.books.乙[0].content, '乙原版');
  assert.equal(loadSpiritLibrary(h.host).length, 0);
  assert.equal(h.books[BACKUP_BOOK_NAME].length, 0);
  assert.equal(h.vars.dal_workshop.books.乙.ota, undefined);
});

test('扁平旧台账仅由记录的主书或唯一旧快照认领，先写另一张卡不能抢走旧数据', async () => {
  for (const source of ['bookName', 'record', 'snapshot', 'ambiguous', 'unknown']) {
    const h = fixture();
    const legacy = { installed: {}, ota: { appliedVersion: '1.9.1' } };
    if (source === 'bookName') legacy.bookName = '甲';
    if (source === 'record') legacy.installed.x = { records: [{ kind: 'entry', book: '甲' }] };
    if (source === 'snapshot' || source === 'ambiguous') {
      const names = source === 'snapshot' ? ['甲'] : ['甲', '乙'];
      h.books[BACKUP_BOOK_NAME] = [{ name: '[ota-backup] snapshot', content: JSON.stringify({ frames: names.map(primaryBook => ({ primaryBook })) }) }];
    }
    h.vars.dal_workshop = legacy;
    h.change('乙');
    const second = await loadCurrentLedger(h.host);
    assert.equal(second.ota, undefined);
    h.books[BACKUP_BOOK_NAME] = [{ name: '[ota-backup] snapshot', content: JSON.stringify({ primaryBook: '乙' }) }];
    await saveLedger(h.host, second);
    h.change('甲');
    const first = await loadCurrentLedger(h.host);
    if (source === 'unknown' || source === 'ambiguous') {
      assert.equal(first.ota, undefined);
      assert.deepEqual(h.vars.dal_workshop.unassigned, legacy);
    } else assert.equal(first.ota.appliedVersion, '1.9.1', source);
    assert.equal(h.vars.dal_workshop.books.乙.ota, undefined);
  }
});

test('台账的两种存储均不可用时，不能报写入成功', async () => {
  const h = fixture();
  h.host.writeGlobalVar = async () => false;
  await assert.rejects(saveLedger(h.host, await loadCurrentLedger(h.host)), /台账保存失败/);
});

test('三层模组覆盖同一条目、同名新增项、正则、脚本配置和头像，六种卸载次序均还原原版', async () => {
  for (const order of ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA']) {
    const h = fixture();
    const original = structuredClone(h.books.甲);
    const originalRx = await h.host.getCharRegexes();
    const originalSc = await h.host.getCharScripts();
    let installed = [...'ABC'];
    for (const id of installed) await h.install(id, partsOf(id));
    for (const id of order) {
      await h.remove(id);
      installed = installed.filter(x => x !== id);
      if (!installed.length) break;
      const active = installed.at(-1);
      assert.deepEqual(h.books.甲.map(e => e.content), [active, active], order);
      assert.equal((await h.host.getCharRegexes())[0].replace_string, active, order);
      const script = (await h.host.getCharScripts())[0];
      assert.equal(script.content, active, order);
      assert.deepEqual(script.data, { player: 1, ...Object.fromEntries(installed.map(key => [key, true])) }, order);
      assert.ok(loadLedger(h.host).avatars.replacedDefaults.十香.endsWith(active + '.webp'));
      assert.equal(h.host.win.__DAL_CG_CATALOG_OVERRIDE__[0].title, active);
    }
    assert.deepEqual(h.books.甲, original, order);
    assert.deepEqual(await h.host.getCharRegexes(), originalRx);
    assert.deepEqual(await h.host.getCharScripts(), originalSc);
    assert.deepEqual(loadLedger(h.host).avatars.replacedDefaults, {});
    assert.equal(h.books[BACKUP_BOOK_NAME].length, 0);
  }
});

test('上层只停用条目时，先卸载下层应恢复原文并保留停用状态', async () => {
  const h = fixture();
  await h.install('A', [entry('A 内容')]);
  await h.install('B', [{ kind: 'entry', op: 'disable', targetKey: '人物目录' }]);
  await h.remove('A');
  assert.equal(h.books.甲[0].content, '甲原版');
  assert.equal(h.books.甲[0].enabled, false);
  await h.remove('B');
  assert.equal(h.books.甲[0].enabled, true);
});

test('多层模组同时遇到官方更新与回退，只替换最底层基线', async () => {
  for (const rollback of [false, true]) {
    const h = fixture();
    await h.install('A', [entry('A 内容')]);
    await h.install('B', [entry('B 内容')]);
    await applyOfficialOta(h.host, {
      original: { cardVersion: '1.9.3', label: '新版' },
      entries: [{ name: '人物目录', data: entry('新版正文').data }],
    });
    await h.remove('A');
    assert.equal(h.books.甲[0].content, 'B 内容');
    if (rollback) await rollbackOfficialOta(h.host);
    assert.equal(h.books.甲[0].content, 'B 内容');
    await h.remove('B');
    assert.equal(h.books.甲[0].content, rollback ? '甲原版' : '新版正文');
  }
});

test('老版模组使用原名称备份，后来安装同一目标的模组仍能还原旧基线', async () => {
  const h = fixture();
  h.vars.dal_workshop = { installed: { A: { records: [{ kind: 'entry', op: 'replace', book: '甲', targetKey: '人物目录', name: '人物目录' }] } } };
  h.books[BACKUP_BOOK_NAME] = [{ name: '[backup] entry:人物目录', content: JSON.stringify({ payload: h.books.甲[0] }) }];
  h.books.甲[0].content = 'A 内容';
  await h.install('B', [entry('B 内容')]);
  await h.remove('A');
  assert.equal(h.books.甲[0].content, 'B 内容');
  await h.remove('B');
  assert.equal(h.books.甲[0].content, '甲原版');
  assert.equal(h.books[BACKUP_BOOK_NAME].length, 0);
});

test('暂停下层后重启不抢上层，暂停顶层露出下层，暂停中卸载不会重复写回', async () => {
  const h = fixture();
  const original = structuredClone(h.books.甲);
  for (const source of ['A', 'B']) await h.install(source, partsOf(source));
  const pause = (id,on) => setWorkPaused(h.host,id,on);
  const check = async id => {
    assert.equal(h.books.甲[0].content,id);
    assert.equal(h.books.甲[1].content,id);
    assert.equal((await h.host.getCharScripts())[0].content,id);
    assert.equal((await h.host.getCharRegexes())[0].replace_string,id);
    assert.equal(h.host.win.__DAL_CG_CATALOG_OVERRIDE__[0].title,id);
    assert.ok(loadLedger(h.host).avatars.replacedDefaults.十香.endsWith(id+'.webp'));
  };
  await pause('A',true);
  await check('B');
  await pause('A',false);
  await check('B');
  await pause('B',true);
  await check('A');
  await pause('A',true);
  assert.deepEqual(h.books.甲,original);
  await h.remove('B');
  assert.deepEqual(h.books.甲,original);
  await pause('A',false);
  await check('A');
  await h.remove('A');
  assert.deepEqual(h.books.甲,original);
  assert.deepEqual(h.books[BACKUP_BOOK_NAME],[]);
});

test('已暂停的作品不遮挡官方改动，启用并卸载后恢复最新原件', async () => {
  const h=fixture();
  await h.install('A',[entry('A')]);
  await setWorkPaused(h.host,'A',true);
  await applyOfficialOta(h.host,{original:{cardVersion:'1.9.3'}, entries:[{data:entry('新版原件').data}]});
  assert.equal(h.books.甲[0].content,'新版原件');
  await setWorkPaused(h.host,'A',false);
  assert.equal(h.books.甲[0].content,'A');
  await h.remove('A');
  assert.equal(h.books.甲[0].content,'新版原件');
});

test('离线 JSON 七类部件仅写入被选素材，暂停、导出、离线启用和卸载都沿用同一份缓存', async () => {
  const h=fixture(), {host}=h;
  const saved = new Map();
  const webp=Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64');
  const sound=Buffer.alloc(417);sound.set([255,251,144,100]);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const image=hash(webp), audio=hash(sound);
  host.uploadUserImage = async (id, b64) => {
    const url='/user/images/dal-workshop/'+id+'.webp';
    saved.set(url,b64);
    return url;
  };
  host.uploadUserAudio = async (id, ext,b64) => saved.set('/user/files/dal-workshop-'+id+'.'+ext,b64);
  host.win.fetch = async url => {
    assert.ok(saved.has(url), '不应联网或读取未选素材');
    return new Response(Buffer.from(saved.get(url),'base64'));
  };
  const data = {
    standee:{character:'书音',images:{normal:image},anchors:{head:[110,56],facePx:55}},
    scene:{name:'展馆',day:image}, audio:{id:'quiet',hash:audio,ext:'mp3'},
    phone_preset:{name:'晴天',preset:{sourceName:'晴天',prompts:[{content:'语气',apiKey:'redact'}],url:'redact'}},
    sticker:{id:'go',name:'出发',meaning:'同行',image}, theme:{name:'雪',home:image,style:'redact'},
    story_pack:{title:'书展',character:'书音',location:'展馆',setting:'一起寻找书店。'},
  };
  const initial = {
    work:{id:'book',title:'出发'}, parts:Object.entries(data).map(([kind,data])=>({kind,data})),
    images:{[image]:webp.toString('base64'), unselected:'redact'}, audio:{[audio]:sound.toString('base64')},
  };
  const trial=await planForBundle(host,initial,null,true);
  await executeImportPlan(host,trial);
  const id = 'local:book';
  assert.equal(h.books.甲.at(-1).name,'[奇遇] 书展');
  assert.equal(host.win.__DAL_WORKSHOP_STICKERS__[0].id,'go');
  assert.ok(saved.has(host.win.__DAL_GAL_MEDIA_OVERRIDE__.standee[0].images.normal));
  assert.ok(saved.has(host.win.__DAL_GAL_MEDIA_OVERRIDE__.scene[0].day));
  assert.ok(saved.has(host.win.__DAL_GAL_MEDIA_OVERRIDE__.audio[0].url));
  assert.ok(saved.has(host.win.__DAL_WORKSHOP_THEMES__[0].home));
  assert.doesNotMatch(JSON.stringify(h.vars),/redact|UklGRi/);
  const mod = await planForBundle(host,{work:{id:'two'},parts:[initial.parts[4]],images:initial.images});
  assert.ok(mod.conflicts.length);
  await setWorkPaused(host,id,true);
  assert.equal(h.books.甲.length,1);
  assert.equal(host.win.__DAL_GAL_MEDIA_OVERRIDE__.standee.length,0);
  assert.equal(host.win.__DAL_WORKSHOP_PRESETS__.length,0);
  const file=await exportWork(host,id);
  assert.equal(file.parts.length,7);
  assert.doesNotMatch(JSON.stringify(file),/redact/);
  assert.equal(file.images[image],webp.toString('base64'));
  assert.deepEqual(file.audio,initial.audio);
  host.uploadUserImage = host.uploadUserAudio = async ()=>assert.fail('重新启用不应重复上传');
  await setWorkPaused(host,id,false);
  assert.equal(host.win.__DAL_WORKSHOP_PRESETS__[0].name,'晴天');
  await h.remove(id);
  assert.deepEqual(h.books[BACKUP_BOOK_NAME],[]);
  assert.equal(host.win.__DAL_WORKSHOP_STICKERS__.length,0);
  assert.equal(saved.size,2);
  assert.deepEqual((await planForBundle(host,file,[3])).images,{});
});

test('高风险由本地重新判断，保护本局槽、入口、URL 和文件内容，未选条目不妨碍导入', async () => {
  const h=fixture();
  const plan = (parts,options={})=>planForBundle(h.host,{work:{id:'safe'},parts,...options});
  for (const part of [
    {kind:'entry',data:{uid:267,name:'普通标题'}},
    {kind:'entry',op:'replace',targetKey:'人物目录',targetAlt:'[本局] 原创NPC 2',data:{name:'某人'}},
    {kind:'script',op:'replace',targetKey:'sc',data:{id:'dal-workshop-v1',name:'替换'}},
    {kind:'script',op:'disable',targetKey:'dal-workshop-v1'},
    {kind:'audio',data:{url:'javascript:bad'}},
    {kind:'audio',data:{hash:'a'.repeat(64),ext:'ogg'}},
  ]) await assert.rejects(plan([part],{audio:{['a'.repeat(64)]:'QUFB'}}));
  const remote=await plan([{kind:'audio',data:{url:'https://example.org/sfx.ogg'}}]);
  assert.equal(remote.needsArmConfirm,true);
  assert.deepEqual(remote.remoteUrls,['example.org']);
  assert.equal((await plan([{kind:'regex',codeFlag:'none',data:{script_name:'测试',replace_string:'<script>test()</script>'}}])).hasCode,true);
  const target=h.books.甲[0];
  target.uid=267; // 玩家改过标题，仍不能借同名替换碰到保留槽
  await assert.rejects(executeImportPlan(h.host,await plan([entry('替换')])),/预留槽/);
  assert.equal(target.content,'甲原版');
});

test('同包两则同名奇遇和同一原件的重复修改都可完整卸载',async()=>{
  const h=fixture();
  const pack={work:{id:'same'},parts:[
    {kind:'story_pack',data:{title:'雨',setting:'第一幕'}},
    {kind:'story_pack',data:{title:'雨',setting:'第二幕'}},
    entry('首改'),entry('后改')
  ]};
  await executeImportPlan(h.host,await planForBundle(h.host,pack));
  assert.equal(h.books.甲[0].content,'后改');
  assert.deepEqual(h.books.甲.slice(1).map(row=>row.name),['[奇遇] 雨','[奇遇] 雨（2）']);
  await setWorkPaused(h.host,'same',true);
  assert.equal(h.books.甲.length,1);
  assert.equal(h.books.甲[0].content,'甲原版');
  await setWorkPaused(h.host,'same',false);
  await h.remove('same');
  assert.equal(h.books.甲[0].content,'甲原版');
  assert.equal(h.books.甲.length,1);
  assert.deepEqual(h.books[BACKUP_BOOK_NAME],[]);
});

test('暂停和启用下层保留用户手改的顶层；暂停顶层时手改随本机归还且不随包发送',async()=>{
  const h=fixture();
  await h.install('A',[entry('楼下')]);
  await h.install('B',[entry('楼上')]);
  h.books.甲[0].content='本机笔记';
  await setWorkPaused(h.host,'A',true);
  assert.equal(h.books.甲[0].content,'本机笔记');
  await setWorkPaused(h.host,'A',false);
  assert.equal(h.books.甲[0].content,'本机笔记');
  await setWorkPaused(h.host,'B',true);
  assert.equal(h.books.甲[0].content,'楼下');
  assert.equal((await exportWork(h.host,'B')).parts[0].data.content,'楼上');
  await setWorkPaused(h.host,'B',false);
  assert.equal(h.books.甲[0].content,'本机笔记');
  await h.remove('B');
  assert.equal(h.books.甲[0].content,'楼下');
  assert.equal(h.books.甲[1].content,'本机笔记');
  assert.equal(h.books.甲[1].enabled,false);
  await h.remove('A');
  assert.equal(h.books.甲[0].content,'甲原版');
});

test('暂停保留新增脚本的本机设置及正则手改，导出只发送原稿',async()=>{
  const h=fixture();
  const parts=[
    {kind:'regex',op:'add',data:{id:'mine-rx',script_name:'试验',find_regex:'/x/',replace_string:'原稿'}},
    {kind:'script',op:'add',data:{id:'mine-sc',name:'试验',content:'// 按钮',data:{mode:'day'}}}
  ];
  await executeImportPlan(h.host,await planForBundle(h.host,{work:{id:'mine'},parts}));
  const scripts=await h.host.getCharScripts(),regex=await h.host.getCharRegexes();
  scripts.at(-1).data={mode:'night',memo:'个人笔记'};
  regex.at(-1).replace_string='私有设定';
  await h.host.saveCharScripts(scripts);
  await h.host.saveCharRegexes(regex);
  for(let round=0;round<2;round++){
    await setWorkPaused(h.host,'mine',true);
    assert.equal((await h.host.getCharScripts()).length,1);
    assert.doesNotMatch(JSON.stringify(await exportWork(h.host,'mine')),/个人笔记|私有设定|night/);
    await setWorkPaused(h.host,'mine',false);
    assert.deepEqual((await h.host.getCharScripts()).at(-1).data,scripts.at(-1).data);
    assert.equal((await h.host.getCharRegexes()).at(-1).replace_string,'私有设定');
    assert.doesNotMatch(JSON.stringify(await exportWork(h.host,'mine')),/个人笔记|私有设定|night/);
  }
  await h.remove('mine');
  assert.equal((await h.host.getCharScripts()).length,1);
});
