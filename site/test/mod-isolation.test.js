import assert from 'node:assert/strict';
import test from 'node:test';
import { buildImportPlan, executeImportPlan, executeUninstallWork, planForBundle, setWorkPaused } from '../entry/src/core.js';
import { exportWork } from '../entry/src/bundle.js';
import { preparePublishDraft } from '../entry/src/extract.js';
import { createHash } from 'node:crypto';
import { BACKUP_BOOK_NAME, loadCurrentLedger, loadLedger, saveLedger } from '../entry/src/store.js';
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

test('D-17 曲目从发布草稿到安装、暂停、恢复和卸载，按类别区分覆盖槽和新增音轨', async () => {
  const h = fixture(), { host } = h;
  const audio = () => host.win.__DAL_GAL_MEDIA_OVERRIDE__.audio;
  const save = host.saveWorldbook;
  host.saveWorldbook = (book, rows) => { assert.notEqual(book, '甲'); return save(book, rows); };
  const url = 'https://example.org/quiet.ogg';
  const data = [
    {kind:'bgm', id:'daily_warm', name:'替换日常', url},
    {kind:'se', id:'heartbeat', name:'替换心跳', url, usage:'    '},
    {kind:'bgm', id:'heartbeat', name:'钟楼', url, usage:'  天台 \n 独白  '},
    {kind:'se', id:'bell', name:'回声', url, usage:'声'.repeat(170)},
  ];
  const draft = await preparePublishDraft(host,{type:'parts',parts:data.map(data=>({kind:'audio',data}))});
  assert.deepEqual(draft.parts[0].data, data[0], '无说明的旧作品字段和指纹不变');
  assert.deepEqual(draft.parts.map(p=>p.data.usage),[undefined,undefined,'天台 独白','声'.repeat(120)]);
  await h.install('音轨',draft.parts);
  assert.deepEqual(audio().map(a=>[a.kind,a.name,a.replacesBuiltin]),[
    ['bgm','替换日常',true],['se','替换心跳',true],['bgm','钟楼',false],['se','回声',false],
  ]);
  const active = structuredClone(audio());
  await setWorkPaused(host,'音轨',true);
  assert.deepEqual(audio(),[]);
  const exported = await exportWork(host,'音轨');
  assert.deepEqual(exported.parts.map(p=>p.data),draft.parts.map(p=>p.data));
  await setWorkPaused(host,'音轨',false);
  assert.deepEqual(audio(),active);
  await h.remove('音轨');
  assert.deepEqual(audio(),[]);
});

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
  await saveLedger(h.host, { ...first, keep: '甲的设置' });
  h.change('乙');
  const second = await loadCurrentLedger(h.host);
  assert.deepEqual(second.installed, {});
  assert.equal(second.keep, undefined);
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
  assert.equal(loadLedger(h.host).keep, '甲的设置');
  h.change('乙');
  await h.remove('同一作品');
  assert.equal(h.books.乙[0].content, '乙原版');
  assert.equal(loadSpiritLibrary(h.host).length, 0);
  assert.equal(h.books[BACKUP_BOOK_NAME].length, 0);
  assert.equal(h.vars.dal_workshop.books.乙.keep, undefined);
});

test('扁平旧台账只按主书记录认领，其他卡不能抢走数据，未知归属原样保存',async()=>{
  for(const source of ['bookName','record','ambiguous','unknown']){
    const h=fixture();
    const legacy={installed:{x:{records:[]}},keep:'旧设置'};
    if (source==='bookName') legacy.bookName='甲';
    if (source==='record') legacy.installed.x.records=[{kind:'entry',book:'甲'}];
    if (source==='ambiguous') legacy.installed.x.records=['甲','乙'].map(book=>({kind:'entry',book}));
    h.vars.dal_workshop=legacy;
    h.change('乙');
    const second=await loadCurrentLedger(h.host);
    assert.deepEqual(second.installed,{});
    await saveLedger(h.host,second);
    h.change('甲');
    const first=await loadCurrentLedger(h.host);
    if (source==='unknown'||source==='ambiguous'){
      assert.deepEqual(first.installed,{});
      assert.deepEqual(h.vars.dal_workshop.unassigned,legacy);
    } else assert.equal(first.keep,'旧设置');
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
  h.books.甲[0].content='新版原件'; // 由工坊之外的更新器写入。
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

test('3.3 递归定位原脚本，优先 ID，更新、暂停、重启和卸载都在旧文件夹原位',async()=>{
  for(const key of ['scripts','value']){
    const h=fixture();
    const tree=[
      {type:'script',id:'same-name',name:'旧按钮',content:'不要改'},
      {type:'folder',name:'目录',[key]:[
        {type:'folder',name:'次级',scripts:[
          {type:'script',id:'target',name:'旧按钮',content:'旧',data:{level:2},enabled:true},
        ]},
      ]},
    ];
    await h.host.saveCharScripts(structuredClone(tree));
    const live=async()=>{const scripts=await h.host.getCharScripts();
      assert.equal(scripts.length,2);assert.deepEqual(scripts[0],tree[0]);
      return scripts[1][key][0].scripts[0]};
    const item=v=>({kind:'script',op:'replace',targetName:'旧按钮',targetKey:'target',data:{id:'target',name:'按钮',content:v}});
    await h.install('w',[item('第一版')]);assert.equal((await live()).content,'第一版');
    await h.install('w',[item('第二版')]);assert.equal((await live()).content,'第二版');
    await setWorkPaused(h.host,'w',true);assert.deepEqual(await h.host.getCharScripts(),tree);
    await setWorkPaused(h.host,'w',false);assert.equal((await live()).content,'第二版');
    await h.remove('w');assert.deepEqual(await h.host.getCharScripts(),tree);
    await h.install('switch',[{kind:'script',op:'disable',targetKey:'target'}]);
    assert.equal((await live()).enabled,false);
    await h.remove('switch');assert.deepEqual(await h.host.getCharScripts(),tree);
  }
});

test('3.3 脚本名称作为目标时，先找作者给的精确 ID。替换稿没有 ID 时沿用原件 ID',async()=>{
  const h=fixture();
  const tree=[{type:'script',id:'other',name:'同名',content:'不要改'},
    {type:'folder',name:'书架',value:[{type:'script',id:'exact',name:'同名',content:'原文'}]}];
  await h.host.saveCharScripts(structuredClone(tree));
  await h.install('旧件',[{kind:'script',op:'replace',targetKey:'同名',data:{id:'exact',name:'同名',content:'替换'}}]);
  let live=await h.host.getCharScripts();
  assert.deepEqual(live[0],tree[0]);assert.equal(live[1].value[0].content,'替换');
  await h.remove('旧件');
  await h.install('遗留稿',[{kind:'script',op:'replace',targetKey:'exact',data:{id:null,name:'替换',content:'无 ID 的旧稿'}}]);
  live=await h.host.getCharScripts();
  assert.equal(live[1].value[0].id,'exact');
  await h.remove('遗留稿');
  assert.deepEqual(await h.host.getCharScripts(),tree);
});

test('3.3 同一件作品的多条脚本移入同一文件夹，暂停重启不打乱玩家安排的顺序',async()=>{
  const h=fixture();
  const parts=['one','two','three'].map(id=>({kind:'script',op:'add',data:{id,name:id,content:id}}));
  await h.install('顺序',parts);
  const [keep,one,two,three]=await h.host.getCharScripts();
  const tree=[{type:'folder',name:'脚本',value:[three,one,two,keep]}];
  await h.host.saveCharScripts(structuredClone(tree));
  await setWorkPaused(h.host,'顺序',true);
  await setWorkPaused(h.host,'顺序',false);
  assert.deepEqual(await h.host.getCharScripts(),tree);
});

test('3.3 新增脚本被玩家收进目录后更新和暂停重启仍在原处，旧清单也可还原',async()=>{
  const h=fixture();
  const part={kind:'script',op:'add',data:{name:'新增',id:'new-s',content:'// 1'}};
  await h.install('收藏',[part]);
  const rows=await h.host.getCharScripts(),other={id:'keep',name:'后项',type:'script',content:'保留'};
  const folder={type:'folder',id:'my-folder',name:'收藏夹',value:[rows.pop(),other]};
  await h.host.saveCharScripts([...rows,folder]);
  const check=async text=>{
    const scripts=await h.host.getCharScripts();
    assert.equal(scripts.length,2);
    assert.equal(scripts[1].value[0].content,text);
    assert.deepEqual(scripts[1].value[1],other);
  };
  await h.install('收藏',[{...part,data:{...part.data,content:'// 2'}}]);
  await check('// 2');
  const ledger=await loadCurrentLedger(h.host);
  delete ledger.installed['收藏'].parts;
  await saveLedger(h.host,ledger);
  await setWorkPaused(h.host,'收藏',true);
  assert.deepEqual((await h.host.getCharScripts())[1].value,[other]);
  await setWorkPaused(h.host,'收藏',false);
  await check('// 2');
  await h.remove('收藏');
  assert.deepEqual((await h.host.getCharScripts())[1].value,[other]);
});

test('3.3 暂停凭稳定部件键恢复本机脚本设置，旧版按记录位置的备份也不串位',async()=>{
  for(const old of [false,true]) {
    const h=fixture();
    const parts=['sa','sb'].map(id=>({kind:'script',op:'add',data:{id,name:id,content:'// '+id}}));
    await h.install('修正',[...parts,{kind:'entry',op:'add',data:{name:'伴随条目',content:'正文'}}]);
    const live=await h.host.getCharScripts();
    for (const row of live.slice(1)) row.data={private:row.id};
    await h.host.saveCharScripts(live);
    await setWorkPaused(h.host,'修正',true);
    const ledger=await loadCurrentLedger(h.host), inst=ledger.installed['修正'];
    const stash=h.books[BACKUP_BOOK_NAME].find(row=>row.name.startsWith('[backup] paused:'));
    const raw=JSON.parse(stash.content);
    if(old){
      raw.payload=Object.fromEntries(Object.values(raw.payload).map(v=>[v.settings.private==='sa'?0:1,v]));
      stash.content=JSON.stringify(raw);
    } else assert.ok(Object.keys(raw.payload).every(key=>!/^\d+$/.test(key)));
    inst.parts.reverse();
    await saveLedger(h.host,ledger);
    await setWorkPaused(h.host,'修正',false);
    assert.deepEqual((await h.host.getCharScripts()).slice(1).map(r=>[r.id,r.data.private]),[['sb','sb'],['sa','sa']]);
    assert.doesNotMatch(JSON.stringify(await exportWork(h.host,'修正')),/private/);
  }
});

test('3.4 手改脚本配置再升级、暂停、启用仍保留本地值，新版只补新字段',async()=>{
  const h=fixture();
  const part=(content,data)=>({kind:'script',op:'add',data:{id:'私设',name:'助手',content,data}});
  await h.install('升级',[part('旧',{mode:'作者'})]);
  const scripts=await h.host.getCharScripts();
  scripts.at(-1).data={mode:'自选',volume:3};
  await h.host.saveCharScripts(scripts);
  await h.install('升级',[part('新',{mode:'新版',newKey:2})]);
  await setWorkPaused(h.host,'升级',true);await setWorkPaused(h.host,'升级',false);
  const updated=(await h.host.getCharScripts()).at(-1);
  assert.equal(updated.content,'新');
  assert.deepEqual(updated.data,{mode:'自选',volume:3,newKey:2});
});

test('旧脚本空 ID 在非安全上下文仍分配唯一标识，按原件替换不改变原 ID',async t=>{
  t.mock.method(crypto,'randomUUID',()=>{throw Error('局域网不可用')});
  const {normalizeScript}=await import('../shared/parts.js');
  const h=fixture(),name='两个同名按钮';
  const ids=new Set([undefined,'',' ',null,'null'].map(id=>normalizeScript({id,name,content:'// ...'}).id));
  assert.equal(ids.size,5);
  assert.ok([...ids].every(id=>id && id!=='null'));
  await h.install('旧稿',[{kind:'script',op:'add',data:{id:null,name,content:'//ok'}}]);
  const id=(await h.host.getCharScripts()).at(-1).id;
  assert.ok(id && id!=='null');
  await setWorkPaused(h.host,'旧稿',true);await setWorkPaused(h.host,'旧稿',false);
  assert.equal((await h.host.getCharScripts()).at(-1).id,id);
  await h.remove('旧稿');
  assert.equal((await h.host.getCharScripts()).length,1);
});

test('覆盖脚本、正则换版和停启保留个人设置、运行时按钮、开关，卸载只去掉未改作者默认值',async()=>{
  const h=fixture();
  await h.host.saveCharScripts([{type:'script',id:'sc',name:'按钮',content:'原件',enabled:true,
    data:{旧设定:1},button:{enabled:true,buttons:[{name:'原件',visible:true}]}}]);
  const make=v=>[
    {kind:'script',op:'replace',targetKey:'sc',data:{id:'sc',name:'按钮',enabled:true,content:v,
      data:{字号:12,版本:v},button:{enabled:true,buttons:[{name:v,visible:true}]}}},
    {kind:'regex',op:'replace',targetKey:'rx',data:{id:'rx',script_name:'正则',enabled:true,find_regex:'/a/',replace_string:v}},
  ];
  const install=v=>h.install('组合',make(v));
  await install('旧版');
  const scripts=await h.host.getCharScripts(),regex=await h.host.getCharRegexes();
  Object.assign(scripts[0].data,{字号:19,新设定:'本机私有'});
  scripts[0].button.buttons.push({name:'临时按钮',visible:false});
  scripts[0].enabled=regex[0].enabled=false;
  await h.host.saveCharScripts(scripts);await h.host.saveCharRegexes(regex);
  const check=async content=>{
    const [s]=await h.host.getCharScripts(),[r]=await h.host.getCharRegexes(),base=content==='原件';
    assert.equal(s.content,content);
    assert.equal(s.enabled,false);assert.equal(r.enabled,false);
    assert.equal(r.replace_string,base?'原版':content);
    assert.deepEqual(s.data,{旧设定:1,字号:19,新设定:'本机私有',...(!base && {版本:content})});
    assert.deepEqual(s.button.buttons,[{name:content,visible:true},{name:'临时按钮',visible:false}]);
    if(!base)assert.doesNotMatch(JSON.stringify(await exportWork(h.host,'组合')),/临时按钮|本机私有/);
  };
  await install('新版');
  await check('新版');
  await setWorkPaused(h.host,'组合',true);await check('原件');
  await setWorkPaused(h.host,'组合',false);await check('新版');
  await h.remove('组合');await check('原件');
});

test('新增部件暂停时换版仍记得个人修改，作品包仍为作者公开设置',async()=>{
  const h=fixture(),sc=v=>({kind:'script',op:'add',data:{id:'addon',enabled:true,name:'助手',content:v,data:{作者:v}}});
  await h.install('扩展',[sc('旧')]);
  const scripts=await h.host.getCharScripts();
  scripts.at(-1).data.私设=9;scripts.at(-1).enabled=false;
  await h.host.saveCharScripts(scripts);await setWorkPaused(h.host,'扩展',true);
  await h.install('扩展',[sc('新')]);
  const updated=(await h.host.getCharScripts()).at(-1);
  assert.equal(updated.enabled,false);
  assert.deepEqual(updated.data,{作者:'新',私设:9});
  assert.doesNotMatch(JSON.stringify(await exportWork(h.host,'扩展')),/私设/);
  await h.remove('扩展');
  assert.ok(JSON.stringify(h.books[BACKUP_BOOK_NAME]).includes('私设'));
});

test('3.4 暂停再启用不点亮手动关闭的新增条目，手改覆盖项改名后卸载按 UID 留档',async()=>{
  const h=fixture();
  await h.install('混合',[
    {kind:'entry',op:'replace',targetKey:'人物目录',data:{name:'人物目录',content:'替换'}},
    {kind:'entry',op:'add',data:{name:'扩展',content:'新',enabled:true}},
  ]);
  h.books.甲[1].enabled=false;
  await setWorkPaused(h.host,'混合',true);await setWorkPaused(h.host,'混合',false);
  assert.equal(h.books.甲[1].enabled,false);
  assert.equal(loadLedger(h.host).installed.混合.records[0].uid,42);
  Object.assign(h.books.甲[0],{name:'玩家更名',content:'手改的正文'});
  await h.remove('混合');
  assert.deepEqual(h.books.甲.map(({name,enabled,content,uid})=>[name,enabled,content,uid]),
    [['人物目录',true,'甲原版',42],['【卸载留档】玩家更名',false,'手改的正文',undefined]]);
});

test('3.3 宿主共享脚本树时嵌套更新失败不会提前改坏回滚基线',async()=>{
  const h=fixture(),tree=[{type:'folder',scripts:[{id:'nested',type:'script',name:'按钮',content:'未变'}]}];
  const original=structuredClone(tree);
  h.host.getCharScripts=()=>tree;
  h.host.saveCharScripts=async items=>{tree.splice(0,tree.length,...items);if(tree[0].scripts[0].content==='变更')throw Error('落盘失败')};
  await assert.rejects(h.install('按钮',[{kind:'script',op:'replace',targetKey:'nested',data:{id:'nested',name:'按钮',content:'变更'}}]),/落盘失败/);
  assert.deepEqual(tree,original);
});

for (const [kind, get, save, part] of [
  ['regex','getCharRegexes','saveCharRegexes',{id:'new-rx',script_name:'正则',find_regex:'/x/',replace_string:'新正则'}],
  ['script','getCharScripts','saveCharScripts',{id:'new-sc',name:'脚本',content:'// 新脚本'}],
]) {
  test('P21 卸载按整表 ID 匹配，不误删前面的同名原件 ' + kind, async () => {
    const h = fixture();
    const original = await h.host[get]();
    await h.install('plus', [{kind,op:'add',data:part}]);
    assert.equal((await h.host[get]()).length, 2);
    await h.remove('plus');
    assert.deepEqual(await h.host[get](), original);
  });

  test('P21 已被玩家移除的新增项不按同名回退 ' + kind, async () => {
    const h = fixture();
    const original = await h.host[get]();
    await h.install('plus', [{kind,op:'add',data:part}]);
    await h.host[save](structuredClone(original));
    await h.remove('plus');
    assert.deepEqual(await h.host[get](), original);
  });
}

test('P21 只停用的条目、正则与脚本在暂停和卸载时只还原开关，保留手改和本机配置', async () => {
  const h = fixture();
  await h.host.saveCharRegexes((await h.host.getCharRegexes()).map(row=>({...row,enabled:true})));
  await h.host.saveCharScripts((await h.host.getCharScripts()).map(row=>({...row,enabled:true})));
  const parts = [['entry','人物目录'],['regex','rx'],['script','sc']]
    .map(([kind,targetKey])=>({kind,targetKey,op:'disable'}));
  await h.install('switch', parts);
  const assertRestored = async (value) => {
    const rx = (await h.host.getCharRegexes())[0], sc = (await h.host.getCharScripts())[0];
    assert.deepEqual(h.books.甲, [{uid:42,name:'人物目录',content:value,enabled:true}]);
    assert.deepEqual([rx.enabled, rx.replace_string, sc.enabled, sc.content, sc.data.player], [true,value,true,value,value]);
  };
  for (const mode of ['暂停','卸载']) {
    const [rx] = await h.host.getCharRegexes(), [sc] = await h.host.getCharScripts();
    assert.deepEqual([h.books.甲[0].enabled,rx.enabled,sc.enabled],[false,false,false]);
    h.books.甲[0].content = rx.replace_string = sc.content = sc.data.player = mode;
    await h.host.saveCharRegexes([rx]);
    await h.host.saveCharScripts([sc]);
    if (mode === '暂停') {
      await setWorkPaused(h.host, 'switch', true);
      await assertRestored(mode);
      await setWorkPaused(h.host, 'switch', false);
    } else {
      await h.remove('switch');
      await assertRestored(mode);
    }
  }
});

function separateFixture() {
  const h = fixture();
  const additional = { 甲:new Set(), 乙:new Set() };
  const current = async () => additional[(await names()).primary];
  const names = h.host.getCharBookNames;
  h.host.getCharBookNames = async () => ({...await names(),additional:[...await current()]});
  h.host.bindAdditionalBook = async name => (await current()).add(name);
  h.host.unbindAdditionalBook = async name => (await current()).delete(name);
  h.host.api = name => name === 'getWorldbookNames' ? () => Object.keys(h.books) : null;
  const install = (id, content, name = '同名条目', bookName = '扩展书') => executeImportPlan(h.host, buildImportPlan(h.host, {
    work:{id, title:id, wbMode:'separate', bookName},
    parts:[{kind:'entry',op:'add',data:{name,content,enabled:true}}],
  }));
  return {...h, additional, install};
}

test('P21 两张卡各装同名独立扩展书，不改对方的同名条目，卸载仅解绑本卡', async () => {
  const h = separateFixture();
  await h.install('demo','甲稿');
  const [a] = h.additional.甲;
  h.change('乙');
  await h.install('demo','乙稿');
  const [b] = h.additional.乙;
  assert.equal(h.books[a][0].content,'甲稿');
  assert.equal(h.books[b][0].content,'乙稿');
  assert.notEqual(a,b);
  h.change('甲');
  await h.remove('demo');
  assert.deepEqual([...h.additional.甲],[]);
  assert.deepEqual([...h.additional.乙],[b]);
  assert.equal(h.books[b][0].content,'乙稿');
  h.change('乙');
  await h.remove('demo');
  assert.equal(h.books[b].length,0);
});

test('P21 现有绑定不是工坊的，最后一件作品卸载也不解除原有绑定', async () => {
  const h = separateFixture();
  h.additional.甲.add('扩展书');
  h.books.扩展书 = [{name:'手工条目',content:'保留这行'}];
  await h.install('A','甲','第一条');
  await h.install('B','乙','第二条');
  await h.remove('A');
  await h.remove('B');
  assert.deepEqual([...h.additional.甲],['扩展书']);
  assert.deepEqual(h.books.扩展书,[{name:'手工条目',content:'保留这行'}]);
});

test('P21 老版共用同一物理扩展书或手动解绑后，卸载不再写这本书', async () => {
  for (const shared of [true,false]) {
    const h = separateFixture();
    await h.install('old','初稿');
    if (shared) {
      h.vars.dal_workshop.books.乙 = structuredClone(h.vars.dal_workshop.books.甲);
      h.vars.dal_workshop.books.乙.bookName = '乙';
      h.additional.乙.add('扩展书');
    } else h.additional.甲.delete('扩展书');
    h.books.扩展书[0].content = '后来改的';
    const before = structuredClone(h.books.扩展书);
    await h.remove('old');
    assert.deepEqual(h.books.扩展书,before);
    if (shared) assert.ok(h.additional.乙.has('扩展书'));
  }
});

test('P21 停用按指定 ID 选择同名脚本，卸载不重建手工删除项，不开启原本已关的正则',async()=>{
  const h = fixture();
  const original = (await h.host.getCharScripts())[0];
  await h.host.saveCharScripts([original, {...original,id:'target',enabled:true}]);
  await h.host.saveCharRegexes([{id:'rx',enabled:false,script_name:'正则',replace_string:'原版'}]);
  await h.install('switch',[
    {kind:'script',op:'disable',targetKey:'target',targetName:'脚本'},
    {kind:'regex',op:'disable',targetKey:'rx'},
  ]);
  const scripts = await h.host.getCharScripts();
  assert.deepEqual(scripts[0],original);
  assert.equal(scripts[1].enabled,false);
  await h.host.saveCharScripts([original]);
  await h.remove('switch');
  assert.deepEqual(await h.host.getCharScripts(),[original]);
  assert.equal((await h.host.getCharRegexes())[0].enabled,false);
});

test('P21 仅改主书的独立包不会解绑任何现有扩展书，要求独立时也不能把新增内容混入主书',async()=>{
  const h = separateFixture();
  h.additional.甲.add('原有扩展');
  await executeImportPlan(h.host, buildImportPlan(h.host, {
    work:{id:'main',title:'甲',wbMode:'separate',bookName:'原有扩展'},parts:[entry('改主书')],
  }));
  await h.remove('main');
  assert.deepEqual([...h.additional.甲],['原有扩展']);
  const before = structuredClone(h.books.甲);
  await h.install('same','我的内容','另一条','甲');
  assert.deepEqual(h.books.甲,before);
  assert.notEqual((await loadCurrentLedger(h.host)).installed.same.bookName,'甲');
});

test('P21 单件更新按原勾选匹配调序部件，显式改选仍生效，无匹配时保留旧安装', async () => {
  const h = fixture();
  const {attachHostBridge} = await import('../entry/src/bridge.js');
  const siteOrigin = 'https://example.invalid';
  const bundle = {work:{id:'demo',title:'我的作品',version:1},parts:[
    {kind:'entry',op:'add',ord:0,name:'取这条',data:{name:'取这条',content:'第一稿'}},
    {kind:'script',op:'add',ord:1,name:'不默认接收',data:{id:'sc-extra',name:'不默认接收',content:'// 测试'}},
  ]};
  await executeImportPlan(h.host, await planForBundle(h.host,bundle,[0]));
  bundle.work.version = 2;
  bundle.parts[0].data.content = '第二稿';
  bundle.parts[0].ord = 1;
  bundle.parts[1].ord = 0;
  bundle.parts.reverse();
  let onMessage, response;
  const frame = {postMessage:msg=>{response=msg;}};
  h.host.fetchJson = async () => structuredClone(bundle);
  h.host.win.addEventListener = (type, fn)=>{onMessage=fn;};
  attachHostBridge(h.host, {contentWindow:frame, confirmArmed:async()=>true}, {siteOrigin});
  const update = async selectedOrds => {
    await onMessage({origin:siteOrigin,source:frame,data:{ns:'dal-workshop',dir:'req',id:'update',action:'importWork',
      payload:{workId:'demo',selectedOrds}}});
    return response;
  };
  assert.equal((await update()).ok,true);
  assert.equal(h.books.甲.at(-1).content,'第二稿');
  assert.deepEqual((await h.host.getCharScripts()).map(s=>s.id),['sc']);
  bundle.parts.pop();
  assert.equal((await update()).ok,false);
  assert.equal(h.books.甲.at(-1).content,'第二稿');
  assert.equal((await update([0])).ok,true);
  assert.deepEqual((await h.host.getCharScripts()).map(s=>s.id),['sc','sc-extra']);
  assert.equal(h.books.甲.length,1);
});

function remoteSelection() {
  const h = fixture(), requests = [];
  const siteOrigin = 'https://example.invalid';
  const bundle = {work:{id:'mix',title:'新月',version:1,revision:1},parts:[
    {kind:'script',name:'未选脚本',data:{id:'never',name:'未选脚本',content:'// 新脚本'}},
    {kind:'entry',name:'夜谈',data:{name:'夜谈',content:'初稿'}},
    {kind:'avatar',name:'不应取图',data:{roleName:'月见',image:'a'.repeat(64)}},
    {kind:'story_pack',name:'夜雨',data:{title:'夜雨',setting:'毕业前夜'}},
  ].map((p,ord)=>({...p,ord,op:'add'}))};
  h.host.fetchJson = async url => {
    const u = new URL(url);
    assert.equal(u.origin + u.pathname, siteOrigin+'/api/works/mix/bundle');
    requests.push(u.search);
    const chosen = u.searchParams.get('ords')?.split(',').map(Number);
    return structuredClone({...bundle,parts:bundle.parts.filter(p=>!chosen || chosen.includes(p.ord))});
  };
  let onMessage, reply;
  h.host.win.addEventListener = (_,fn)=>{onMessage=fn;};
  const frame = {postMessage:msg=>{reply=msg;}};
  const attach = async () => {
    const {attachHostBridge} = await import('../entry/src/bridge.js');
    attachHostBridge(h.host,{contentWindow:frame,confirmArmed:async()=>true},{siteOrigin});
  };
  const call = async (action, payload = {}) => {
    if (!onMessage) await attach();
    await onMessage({origin:siteOrigin,source:frame,data:{ns:'dal-workshop',dir:'req',id:'mix',action,
      payload:{workId:'mix',...payload}}});
    return reply;
  };
  return {...h,requests,bundle,call,record:()=>loadLedger(h.host).installed.mix};
}

test('3.4 批量同步有作品已下架时汇报失败列表，后续正常项继续更新',async()=>{
  const {host,install,call,bundle,books}=remoteSelection();
  await install('下架',[{kind:'entry',op:'add',data:{name:'旧件',content:'保留'}}]);
  await call('importWork',{selectedOrds:[1]});
  const fetch=host.fetchJson;
  host.fetchJson=url=>{
    if(decodeURIComponent(url).includes('/下架/'))throw Error('已下架');
    return fetch(url);
  };
  bundle.work.version++;
  bundle.parts[1].data.content='第二版';
  const result=await call('importBatch',{workIds:['下架','mix']});
  assert.equal(result.ok,true);
  assert.equal(result.result.count,1);
  assert.match(result.result.failures.join(),/下架/);
  assert.equal(books.甲.find(r=>r.name==='夜谈').content,'第二版');
});

test('D20 详情页按真实序号取两件，更新、暂停恢复和批量同步沿用勾选，卸载不串件', async () => {
  const {host,books,requests,bundle,call,record} = remoteSelection();
  const original = structuredClone(books.甲);
  const installed = await call('importWork',{selectedOrds:[3,'1',3],revision:1});
  assert.equal(installed.ok,true,installed.error);
  assert.deepEqual(requests,['?ords=1,3']);
  assert.deepEqual(record().parts.map(p=>p.ord),[1,3]);
  assert.deepEqual(record().records.map(p=>p.ord),[1,3]);
  assert.deepEqual((await exportWork(host,'mix')).parts.map(p=>p.ord),[1,3]);
  await setWorkPaused(host,'mix',true);
  await setWorkPaused(host,'mix',false);
  bundle.work.version++;
  bundle.parts[1].data.content = '第二稿';
  assert.equal((await call('importWork')).ok,true);
  assert.equal(books.甲[1].content,'第二稿');
  bundle.parts[3].data.setting = '雨过天晴';
  assert.equal((await call('importBatch',{workIds:['mix','其他','mix']})).result.count,1);
  assert.match(books.甲[2].content,/雨过天晴/);
  assert.deepEqual(requests,Array(3).fill('?ords=1,3'));
  assert.deepEqual(record().records.map(p=>p.ord),[1,3]);
  assert.deepEqual((await host.getCharScripts()).map(s=>s.id),['sc']);
  assert.equal((await call('uninstallWork')).ok,true);
  assert.equal(record(),undefined);
  assert.deepEqual(books.甲,original);
});

test('D20 作者调序后按原身份重算再记住新序号，已下架的选项不被同序号新项顶替', async () => {
  const {host,books,requests,bundle,call,record} = remoteSelection();
  await call('importWork',{selectedOrds:[1]});
  bundle.work.version++;
  bundle.parts[1].ord = 0;
  bundle.parts[1].data.content = '调序稿';
  bundle.parts[0].ord = 1;
  const batch = await call('importBatch',{workIds:['mix']});
  assert.equal(batch.result.count,1);
  assert.equal(books.甲[1].content,'调序稿');
  assert.equal(record().records[0].ord,0);
  assert.equal((await call('importWork')).ok,true);
  assert.deepEqual(requests,['?ords=1','?ords=1','','?ords=0']);
  bundle.parts.splice(1,1);
  assert.equal((await call('importWork')).ok,false);
  assert.equal(books.甲[1].content,'调序稿');
  assert.deepEqual((await host.getCharScripts()).map(s=>s.id),['sc']);
});

test('D20 旧账本没有完整序号时用全包找回原选项，局部缺件或详情页过期不覆盖现有安装', async () => {
  const {host,books,requests,call,record} = remoteSelection();
  await call('importWork',{selectedOrds:[1,3]});
  const old = await loadCurrentLedger(host);
  delete old.installed.mix.parts[1].ord;
  await saveLedger(host,old);
  assert.equal((await call('importWork')).ok,true);
  assert.deepEqual(requests,['?ords=1,3','?ords=1,3']);
  delete old.installed.mix.records[1].ord;
  await saveLedger(host,old);
  assert.equal((await call('importWork')).ok,true);
  assert.deepEqual(requests,['?ords=1,3','?ords=1,3','']);
  const before = record();
  for (const payload of [{selectedOrds:[1,5]}, {selectedOrds:[0],revision:0}, {selectedOrds:['']}, {selectedOrds:[]}]) {
    assert.equal((await call('importWork',payload)).ok,false);
    assert.deepEqual(record(),before);
  }
  assert.deepEqual(requests.slice(3),['?ords=1,5','?ords=0']);
  assert.equal(books.甲.length,3);
});

test('D20 只剩 records 时仍可按需更新，子集响应缺 ord 则用完整清单原位置找回', async () => {
  const {host,requests,call,record} = remoteSelection();
  await call('importWork',{selectedOrds:[1]});
  const old = await loadCurrentLedger(host);
  delete old.installed.mix.parts;
  delete old.installed.mix.selectedParts;
  await saveLedger(host,old);
  const fetchBundle = host.fetchJson;
  host.fetchJson = async url => {
    const response = await fetchBundle(url);
    response.parts.forEach(p=>{ delete p.ord; });
    return response;
  };
  const reply = await call('importWork');
  assert.equal(reply.ok,true,reply.error);
  assert.deepEqual(requests,['?ords=1','?ords=1','']);
  assert.equal(record().records[0].ord,1);
});

test('D20 无显式 ord 的旧整包先标原序号再过滤，离线清单不得从零重排', async () => {
  const {host,bundle} = remoteSelection();
  bundle.parts.forEach(p=>{ delete p.ord; });
  assert.deepEqual(buildImportPlan(host,bundle,[1,3]).parts.map(p=>p.ord),[1,3]);
  assert.deepEqual((await planForBundle(host,bundle,[1,3])).parts.map(p=>p.ord),[1,3]);
});

test('P21 宿主确认等待和结束各通知一次，用户取消或异常不留悬挂计时器', async () => {
  const {attachHostBridge} = await import('../entry/src/bridge.js');
  for (const failed of [false,true]) {
    const h = fixture();
    await h.install('test',[entry('保留')]);
    const messages = [];
    const frame = {postMessage:msg=>messages.push(msg)};
    const siteOrigin = 'https://example.invalid';
    let onMessage;
    h.host.win.addEventListener = (_,fn)=>{onMessage=fn;};
    attachHostBridge(h.host,{contentWindow:frame,confirmArmed:async()=>{
      assert.equal(messages.at(-1)?.waiting,true);
      if (failed) throw Error('弹窗已关闭');
      return false;
    }},{siteOrigin});
    await onMessage({origin:siteOrigin,source:frame,data:{ns:'dal-workshop',dir:'req',id:'demo',action:'uninstallWork',
      pauseForConfirmation:true,payload:{workId:'test'}}});
    assert.deepEqual(messages.map(m=>[m.dir,m.id,m.waiting]),
      [['confirm','demo',true],['confirm','demo',false],['res','demo',undefined]]);
    assert.equal(messages.at(-1).ok,!failed);
    assert.equal(h.books.甲[0].content,'保留');
  }
});

test('P21 卸载确认期间切换主书，不动新书上的同一件作品', async () => {
  const {attachHostBridge} = await import('../entry/src/bridge.js');
  const h = fixture();
  await h.install('demo',[entry('甲稿')]);
  h.change('乙');
  await h.install('demo',[entry('乙稿')]);
  h.change('甲');
  let onMessage, response;
  const frame = {postMessage:msg=>{response=msg;}};
  const siteOrigin = 'https://example.invalid';
  h.host.win.addEventListener = (_,fn)=>{onMessage=fn;};
  attachHostBridge(h.host,{contentWindow:frame,confirmArmed:async()=>{h.change('乙');return true;}},{siteOrigin});
  await onMessage({origin:siteOrigin,source:frame,data:{ns:'dal-workshop',dir:'req',id:'one',action:'uninstallWork',
    payload:{workId:'demo'}}});
  assert.equal(response.ok,false);
  assert.equal(h.books.甲[0].content,'甲稿');
  assert.equal(h.books.乙[0].content,'乙稿');
  assert.ok((await loadCurrentLedger(h.host)).installed.demo);
});

test('P21 同名扩展在另一张卡落地、暂停、恢复和导出时不暴露主书私名',async()=>{
  const h = separateFixture();
  await h.install('A','甲稿');
  h.change('乙');
  await h.install('B','第二稿');
  const [book] = h.additional.乙;
  await setWorkPaused(h.host,'B',true);
  assert.equal(h.additional.乙.size,0);
  await setWorkPaused(h.host,'B',false);
  assert.deepEqual([...h.additional.乙],[book]);
  assert.equal(h.books[book][0].content,'第二稿');
  const exported = await exportWork(h.host,'B');
  assert.ok(!exported.work.bookName.includes('乙'),exported.work.bookName);
});

test('P21 玩家已绑定的现有书未经工坊认领，用同名扩展也不能替换其中的同名原文',async()=>{
  const h = separateFixture();
  h.additional.甲.add('扩展书');
  const own = [{name:'同名条目',content:'玩家原文'}];
  h.books.扩展书 = structuredClone(own);
  await h.install('A','模组');
  assert.deepEqual(h.books.扩展书,own);
  const local = [...h.additional.甲].find(name=>name!=='扩展书');
  assert.equal(h.books[local][0].content,'模组');
  await h.install('B','另一件','不同条目');
  await h.remove('A');
  assert.equal(h.books[local][0].content,'另一件');
  assert.equal(h.additional.甲.has(local),true);
  await h.remove('B');
  assert.deepEqual([...h.additional.甲],['扩展书']);
  assert.deepEqual(h.books.扩展书,own);
});

const previous = '约会大作战P-v2.0.6-Gal', current = '约会大作战P-v2.1.0-Gal';
function newEdition() {
  const h = fixture();
  h.books[previous] = structuredClone(h.books.甲);
  h.books[current] = structuredClone(h.books.甲);
  h.change(previous);
  return h;
}
const extraEntry = name => ({ kind:'entry', op:'add', data:{name,content:name+'的正文'} });

test('P21 跨版只迁移同系列最近旧版的原勾选，离线包可用，不动旧书、同 ID 和同名手改',async()=>{
  const h = newEdition();
  for (const other of ['其他卡P-v2.0.9','约会大作战P-v2.10.0','约会大作战P-v2.0.1']) {
    h.change(other);
    h.books[other] = structuredClone(h.books.甲);
    await h.install('其他'+other, [extraEntry('勿迁')]);
  }
  h.change(previous);
  const mixed = buildImportPlan(h.host, {work:{id:'local:one',version:1,title:'本机故事'},
    parts:[extraEntry('本机故事'), {kind:'script',op:'add',data:{name:'未选脚本',id:'xx',content:'1'}}]}, [0]);
  await executeImportPlan(h.host, {...mixed,local:true});
  await h.install('已装',[extraEntry('已装旧版')]);
  await h.install('冲突',[extraEntry('同名')]);
  await h.install('原件不同',[entry('旧版改写')]);
  h.change(current);
  await h.install('已装',[extraEntry('已装当前版')]);
  h.books[current][0].content = '新版自改';
  h.books[current].push({name:'同名',content:'当前手改'});
  const before = structuredClone(h.vars.dal_workshop.books[previous]), original = structuredClone(h.books[previous]);
  const { managementInfo, migrateWorks } = await import('../entry/src/management.js');
  const { migration } = await managementInfo(h.host, await loadCurrentLedger(h.host));
  assert.deepEqual(migration,{source:previous,count:3});
  const confirmations = [];
  const result = await migrateWorks(h.host,{confirmArmed:opts=>{confirmations.push(opts); return true;}},current,previous);
  assert.equal(result.count,1);
  assert.equal(result.failures.length,2);
  assert.equal(confirmations.length,1);
  assert.deepEqual(h.vars.dal_workshop.books[previous],before);
  assert.deepEqual(h.books[previous],original);
  assert.equal(loadLedger(h.host).installed['local:one'].local,true);
  assert.deepEqual(h.books[current].map(row=>row.content),['新版自改','已装当前版的正文','当前手改','本机故事的正文']);
  assert.deepEqual((await h.host.getCharScripts()).map(row=>row.id),['sc']);
  await h.remove('local:one');
  assert.deepEqual(h.books[previous],original);
});

test('P21 跨版沿用旧勾选且不占用旧扩展书，取消或确认时切卡均无写入', async()=>{
  const h = newEdition();
  h.host.bindAdditionalBook = async () => {};
  const work = {id:'outside',version:1,title:'扩展',wbMode:'separate',bookName:'外置'};
  await executeImportPlan(h.host,buildImportPlan(h.host,{work,parts:[extraEntry('外置设定')]}));
  const original = structuredClone(h.books);
  h.change(current);
  const { migrateWorks } = await import('../entry/src/management.js');
  const migrate = confirmArmed => migrateWorks(h.host,{confirmArmed},current,previous);
  assert.equal((await migrate(()=>false)).cancelled,true);
  await assert.rejects(migrate(()=>{h.change('甲');return true;}),/切换|已变化/);
  assert.deepEqual(h.books,original);
  h.change(current);
  assert.equal((await migrate(()=>true)).count,1);
  assert.deepEqual(h.books.外置,original.外置);
  assert.notEqual(loadLedger(h.host).installed.outside.bookName,'外置');
});

test('P21 缺原件备份才可仅清记录，取消或操作后书、正则、脚本和其他已装均保留',async()=>{
  const h=fixture();
  await h.install('缺备份',partsOf('混合'));
  await h.install('保留',[extraEntry('保留')]);
  const { managementInfo, clearRecord } = await import('../entry/src/management.js');
  const clear = yes => clearRecord(h.host,{confirmArmed:opts=>{assert.match(opts.actionLabel,/仅清记录/);return yes;}},'甲','缺备份');
  await assert.rejects(clear(true),/备份完好|没有缺失/);
  h.books[BACKUP_BOOK_NAME] = h.books[BACKUP_BOOK_NAME].filter(e=>!e.name.startsWith('[backup] entry:'));
  const snapshot = async()=>structuredClone([h.books,await h.host.getCharRegexes(),await h.host.getCharScripts()]);
  const before=await snapshot();
  assert.deepEqual((await managementInfo(h.host,await loadCurrentLedger(h.host))).missingBackups,['缺备份']);
  await assert.rejects(h.remove('缺备份'),/原件备份/);
  assert.equal((await clear(false)).cancelled,true);
  assert.ok(loadLedger(h.host).installed.缺备份);
  assert.equal((await clear(true)).ok,true);
  assert.deepEqual(Object.keys(loadLedger(h.host).installed),['保留']);
  assert.deepEqual(await snapshot(),before);
});

test('P21 作品事务和官方更新互斥，排队时已切书则中止，不把旧计划装到新卡',async()=>{
  const h=fixture();
  const {withCardWriteLock}=await import('../shared/card-write-lock.js');
  let release;
  const pending = withCardWriteLock(h.host.win,()=>new Promise(resolve=>{release=resolve;}));
  const importJob = h.install('排队',[extraEntry('延后')]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(h.vars,{});
  h.change('乙');
  release();
  await pending;
  await assert.rejects(importJob,/切换|已变化/);
  assert.deepEqual(h.vars,{});
  await h.install('正常',[extraEntry('正常')]);
  assert.equal(h.books.乙.at(-1).name,'正常');
});

test('P21 上版公开作品包丢失时重取只传作品 ID，按原勾选重排，找不到同一选项不扩大导入', async()=>{
  const {migrateWorks}=await import('../entry/src/management.js');
  const h=newEdition();
  await h.install('first',[extraEntry('原勾选')]);
  await h.install('second',[extraEntry('消失的选项')]);
  h.books[BACKUP_BOOK_NAME]=[];
  h.change(current);
  const requests=[];
  h.host.fetchJson=async (...args)=>{
    requests.push(args);
    const id=args[0].split('/').at(-2);
    return {work:{id,title:id,version:2},parts:[
      {kind:'script',op:'add',data:{id:'new',name:'意外脚本',content:'code'}},extraEntry('原勾选'),
    ]};
  };
  const result=await migrateWorks(h.host,{confirmArmed:()=>true},current,previous,'https://workshop.example');
  assert.equal(result.count,1);
  assert.equal(result.failures.length,1);
  assert.deepEqual(requests,['first','second'].map(id=>['https://workshop.example/api/works/'+id+'/bundle']));
  assert.equal(loadLedger(h.host).installed.first.version,'2');
  assert.equal(h.books[current].at(-1).name,'原勾选');
  assert.equal((await h.host.getCharScripts()).some(row=>row.id==='new'),false);
});

test('P21 迁移不在当前脚本文件夹外另建同 ID 副本，已有个人设置与通讯录不被旧模板重置',async()=>{
  const h=newEdition();
  const {migrateWorks}=await import('../entry/src/management.js');
  const spirit={kind:'spirit',op:'add',data:{name:'日向',background:'未经修改'}};
  await h.install('star',[spirit]);
  await h.install('scripts',[{kind:'script',op:'add',data:{id:'collision',name:'扩展',content:'上一版'}}]);
  const folder=[{type:'folder',name:'本机脚本',scripts:[{type:'script',id:'collision',name:'扩展',content:'本机',data:{mine:true}}]}];
  await h.host.saveCharScripts(structuredClone(folder));
  h.vars.dal_workshop_spirits[0].spirit.background='手改简介';
  h.change(current);
  const result=await migrateWorks(h.host,{confirmArmed:()=>true},current,previous);
  assert.equal(result.count,1);
  assert.equal(result.failures.length,1);
  assert.deepEqual(await h.host.getCharScripts(),folder);
  assert.equal(loadSpiritLibrary(h.host)[0].spirit.background,'手改简介');
});

test('迁移能读 Gal、补丁、预览和预发布后缀，按数字顺序选最近上一版',async()=>{
 const {managementInfo}=await import('../entry/src/management.js');
 const label=v=>'约会大作战P-v'+v;
 for(const [target,older] of [['2.1.1-Gal','2.1.0-p10-Gal'],['2.1.0-p2','2.1.0-Gal-p1'],
    ['2.1.0-Gal','2.1.0-rc.2-Gal'],['2.1.0-rc.1','2.1.0-Gal预览版'],['2.1.0预览版','2.1.0-beta.11-Gal'],
    ['2.1.0-beta.2-Gal','2.1.0-beta-Gal'],['2.1.0-rc','2.1.0-beta1']]){
   const h=fixture();
   for(const v of ['2.0.6-Gal',older,'2.1.0-Gal-假存档','2.2.0-beta.1','2.1.0-p11']){
     h.change(label(v));h.books[label(v)]=structuredClone(h.books.甲);await h.install('已有',[extraEntry('其他')]);
   }
   h.change(label(target));h.books[label(target)]=structuredClone(h.books.甲);
   const info=await managementInfo(h.host,await loadCurrentLedger(h.host));
   assert.equal(info.migration.source,label(target==='2.1.1-Gal'?'2.1.0-p11':older),target);
 }
});

test('P22 D20 旧台账仅剩 records 时，同名 SE 与 BGM 调序也要认回原曲目标识', async()=>{
  const {host,requests,bundle,call,record}=remoteSelection();
  const audio=(ord,kind)=>({kind:'audio',name:'月光',ord,op:'add',data:{kind,id:'moon',name:'月光',url:'https://example.invalid/moon.ogg'}});
  bundle.parts[1]=audio(1,'bgm');
  bundle.parts[3]=audio(3,'se');
  const result=await call('importWork',{selectedOrds:[1]});
  assert.equal(result.ok,true,result.error);
  const old=await loadCurrentLedger(host);
  delete old.installed.mix.parts;delete old.installed.mix.selectedParts;
  await saveLedger(host,old);
  bundle.parts[1]=audio(1,'se');
  bundle.parts[3]=audio(3,'bgm');
  bundle.work.version++;
  const reply=await call('importWork');
  assert.equal(reply.ok,true,reply.error);
  assert.equal(record().records[0].targetKey,'bgm:moon');
  assert.equal(record().records[0].ord,3);
  assert.deepEqual(requests,['?ords=1','?ords=1','']);
});
