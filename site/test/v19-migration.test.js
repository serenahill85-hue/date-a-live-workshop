import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOtaSnapshot, partHash, updaterOnly } from '../server/original.js';
import { normalizeEntry } from '../shared/parts.js';
import { applyOfficialOta, collectLocalCardHashes, rollbackOfficialOta, classifyOtaEntryChanges, getOtaStatus, hasOtaRollbackSnapshot } from '../entry/src/ota.js';
import { BACKUP_BOOK_NAME } from '../entry/src/store.js';
import { BUILTIN_CGS, REPLACE_ONLY_ENTRY_NAMES, PROTECTED_OPENING_ENTRY_NAMES } from '../shared/card-catalog.js';

const title = '约会大作战P-v1.9';
const oldName = '[角色] AST天宫分队成员';
const scriptId = 'dal-workshop-v1';
const nameAt = i => i === 228 ? '[角色] 冈峰美纪惠' : '条目' + i;
const item = (uid, name = nameAt(uid), content = '旧正文') => ({
  uid, ...normalizeEntry({name, content}), extra:{dal:{book_id:'dal-card-worldbook',entry_id:'ID'+uid}}
});
function fixture() {
  const slots = [...PROTECTED_OPENING_ENTRY_NAMES].map((name,i) => item(265+i,name,'玩家设定'+i));
  const row = item(228,oldName,'旧档手改');
  const list = Array.from({length:254},(_,i)=>item(i));
  list[228] = row;
  list[7].content = '玩家手改内容';
  list[8].enabled = false;
  const pristine = partHash('entry',item(7));
  const ledger = {installed:{},ota:{appliedVersion:'1.8.4',appliedLabel:'工坊入口更新（第 1/2 步）',appliedEntryHashes:{条目7:partHash('entry',list[7])}}};
  const vars = {dal_workshop:ledger};
  const books = {test:[...list,...slots,item(500,'我的附加条目','保留') ]};
  const regex = [{id:'094c9621-62b8-4f5a-87e0-5e46f60eacc8',script_name:'旧楼场记'}];
  const host = {
    win:{},currentCardVersion:()=> '1.8.4', readGlobalVar:(key,fallback)=>vars[key]??fallback,
    writeGlobalVar:async (key,data)=>{vars[key]=structuredClone(data);return true;},
    ensureWorldbook:async name=>books[name] || [], saveWorldbook:async(name,rows)=>{books[name]=structuredClone(rows);},
    getCharBookNames:async()=>({primary:'test',additional:[]}),getCharScripts:async()=>[],
    getCharRegexes:async()=>regex, saveCharRegexes:async rows=>regex.splice(0,regex.length,...rows), notifyCardChanged(){},
  };
  const delta = {
    original:{cardName:title,cardVersion:'1.9',label:'v1.9'},
    layout:list.map((e,i)=>[i,nameAt(i),'ID'+i]),
    entries:[7,8,228].map(i=>{
      const data=normalizeEntry({name:nameAt(i),content:'新版正文'});
      return {name:data.name,hash:partHash('entry',data),data,likelyUserModified:i===7,knownHashes:[i===7?pristine:partHash('entry',item(i))]};
    }),
    retired:[{name:oldName,uid:228,id:'ID228',hashes:[]}],
    scripts:[],regexes:[],
  };
  return {host,books,regex,ledger,delta};
}

test('v1.9 只比较实际条目内容，忽略本地编号，保留手改和开关，拆档与回退不动本局资料',async()=>{
  const {host,books,ledger,delta,regex}=fixture();
  const before=structuredClone(books.test),rxBefore=structuredClone(regex);
  const hashes=await collectLocalCardHashes(host);
  assert.equal(hashes.layoutVersion,1);
  assert.equal(hashes.entries.条目8,partHash('entry',normalizeEntry({name:'条目8',content:'旧正文'})));
  assert.deepEqual(classifyOtaEntryChanges(delta,hashes,ledger).userModifiedEntries,['条目7']);
  const report=await applyOfficialOta(host,delta);
  assert.equal(report.updated.preservedEntries,2);
  assert.equal(books.test.find(e=>e.uid===228).name,nameAt(228));
  assert.equal(books.test.find(e=>e.uid===7).content,'玩家手改内容');
  assert.equal(books.test[8].enabled,false);
  assert.equal(books.test[8].content,'新版正文');
  assert.equal(books.test.some(e=>e.name===oldName),false);
  assert.ok(books[BACKUP_BOOK_NAME].some(e=>e.content==='旧档手改'&&!e.enabled));
  assert.equal(regex.length,0);
  assert.equal(books.test.length,before.length);
  assert.deepEqual(books.test.filter(e=>e.uid>=265),before.filter(e=>e.uid>=265));
  await rollbackOfficialOta(host);
  assert.deepEqual(books.test,before);
  assert.deepEqual(regex,rxBefore);
});

test('v1.9 只允许历史群体档迁移，禁止未知退役和侵占本局槽，写入失败恢复原书',async()=>{
  for(const mode of ['foreign','slots','readback','lostSlot']){
    const {host,books,delta}=fixture();
    if(mode==='foreign')delta.retired[0].name='我的附加条目';
    if(mode==='slots')delta.layout[1][0]=266;
    if(mode==='readback'||mode==='lostSlot'){
      const save=host.saveWorldbook;
      let once=true;
      host.saveWorldbook=async(n,v)=>{await save(n,v);if(n==='test'&&once){once=false;if(mode==='lostSlot')books[n]=books[n].filter(e=>e.uid!==267);else books[n].find(e=>e.uid===228).content='';}};
    }
    const before=structuredClone(books.test);
    await assert.rejects(applyOfficialOta(host,delta));
    assert.deepEqual(books.test,before,mode);
  }
});

test('v1.9 老入口第一步仅刷新工坊脚本，表明支持拆档的入口才收到主卡',()=>{
  const {delta}=fixture();
  delta.scripts=[{id:scriptId},{id:'dal-panel-terminal-v2'}];
  const partial=updaterOnly(delta,{cardVer:'1.8.4'});
  assert.equal(partial.original.cardVersion,'1.8.4');
  assert.deepEqual(partial.scripts.map(s=>s.id),[scriptId]);
  assert.deepEqual(partial.entries,[]);
  assert.equal(partial.layout,undefined);
  assert.equal(updaterOnly(delta,{layoutVersion:1}),delta);
  assert.throws(()=>buildOtaSnapshot({data:{name:title,character_version:'1.9',character_book:{entries:[]}}}),/不完整/);
});

test('v1.9.1 旧入口先升级，刷新后保留编号应用普通版补丁，不能用公开旧版覆盖本地新版', async () => {
  const {host,delta,books}=fixture();
  delta.original = {cardName:title+'.1',cardVersion:'1.9.1',label:'v1.9.1'};
  delta.scripts=[{id:scriptId}];
  const legacy=updaterOnly(delta,{cardVer:'1.9',layoutVersion:1});
  assert.equal(legacy.bootstrap,true);
  assert.equal(legacy.original.cardVersion,'1.9');
  assert.match(legacy.original.note,/v1\.9\.1/);
  const current=await collectLocalCardHashes(host);
  assert.equal(updaterOnly(delta,current),delta);
  delta.scripts=[];
  await applyOfficialOta(host,delta);
  assert.equal(books.test.find(x=>x.uid===228).name,nameAt(228));
  await assert.rejects(()=>applyOfficialOta(host,{...delta,original:{cardName:title,cardVersion:'1.9'}}),/工坊版本新/);
});

test('v1.9 四糸乃常规图与 SP 均能从目录取到地址，拆开的侦探社条目受保护',()=>{
  const rows=BUILTIN_CGS.filter(e=>e.roleKey==='yoshino');
  assert.equal(rows.filter(e=>e.kind==='cg').length,22);
  assert.equal(rows.filter(e=>e.kind==='sp').length,8);
  assert.equal(new Set(rows.map(e=>e.url)).size,30);
  assert.ok(rows.every(e=>/^https:\/\/birdimage\.kdns\.fr\/PicGo\/DateaLive\/panel\/cg\/yoshino-/.test(e.url)));
  assert.ok(!REPLACE_ONLY_ENTRY_NAMES.has('[角色][魔术侦探·时崎狂三] 侦探社相关人物'));
  for(const name of ['栖空边茉莉花','亚矢','永劫寺玲门','永劫寺弥宽','抚原杀月','黑乃']){
    assert.ok(REPLACE_ONLY_ENTRY_NAMES.has('[角色][魔术侦探·时崎狂三] '+name));
  }
});

test('动态目录允许改卡名，撞号备忘完整顺延，同名停用副本和宿主默认值不影响回读', async () => {
  const { host, books, delta } = fixture();
  delta.original.cardName = '我改过的卡名';
  delta.original.cardVersion = '1.9.3';
  const memo = { uid: 254, name: '备忘', comment: '备忘', content: '下周去海边', key: ['海边'], disable: false, order: 93, other: { a: 1 } };
  const copy = { ...item(501, nameAt(228), '停用备份'), enabled: false, disable: true };
  books.test.push(memo, copy);
  delta.layout.push([254, '新增官方条目', 'NEW']);
  delta.entries.push({ data: { name: '新增官方条目', content: '正式正文' } });
  const write = host.saveWorldbook;
  host.saveWorldbook = async (book, entries) => {
    await write(book, entries);
    if (book === 'test') {
      for (const e of books.test.filter(e => e.name.startsWith('[本局]'))) {
        delete e.strategy.keys;
        e.enabled ??= true;
      }
    }
  };
  const res = await applyOfficialOta(host, delta);
  assert.equal(res.updated.relocatedEntries, 1);
  assert.deepEqual(books.test.find(e => e.uid === 502), { ...memo, uid: 502 });
  assert.equal(books.test.find(e => e.uid === 254).content, '正式正文');
  assert.deepEqual(books.test.find(e => e.uid === 501), copy);
  assert.equal(books.test.find(e => e.uid === 228).content, '新版正文');
  await rollbackOfficialOta(host);
  assert.deepEqual(books.test.find(e => e.uid === 254), memo);
  assert.deepEqual(books.test.find(e => e.uid === 501), copy);
});

test('只改宿主元数据不留档，强制重同步留档真正手改的官方正文，保留本局 5 槽', async () => {
  const { host, books, delta } = fixture();
  const slots = structuredClone(books.test.filter(e => e.name.startsWith('[本局]')));
  const original = books.test[7];
  Object.assign(books.test[8], { groupWeight: 22, triggers: ['normal'], content: '旧正文\r\n\n' });
  books.test[8].position.order = 777;
  delta.entries.find(e => e.name === '条目8').likelyUserModified = true;
  await applyOfficialOta(host, delta);
  assert.equal(books.test[8].content, '新版正文');
  assert.equal(books.test[7].content, original.content);
  const res = await applyOfficialOta(host, delta, { preserveUserEdits: false });
  assert.equal(res.updated.archivedEntries, 1);
  assert.equal(books.test[7].content, '新版正文');
  const archive = books.test.find(e => e.name === '[手改留档] 条目7');
  assert.equal(archive.comment, archive.name);
  assert.equal(archive.content, original.content);
  assert.equal(archive.disable, true);
  assert.equal(archive.enabled, false);
  assert.ok(archive.uid > 500);
  assert.deepEqual(books.test.filter(e => e.name.startsWith('[本局]')), slots);
  await rollbackOfficialOta(host);
  assert.equal(books.test[7].content, original.content);
});

test('Gal 试玩版拒绝普通版，合流包允许承接且保留剧场正则', async () => {
  const { host, books, delta, regex } = fixture();
  host.currentCardVersion = () => '1.8.1-gal';
  assert.equal((await collectLocalCardHashes(host)).edition, 'gal-trial');
  const before = structuredClone(books);
  delta.original.edition = 'standard';
  await assert.rejects(applyOfficialOta(host, delta), /v2\.0/);
  assert.deepEqual(books, before);
  Object.assign(delta.original, { cardVersion: '2.0', edition: 'unified' });
  assert.equal((await applyOfficialOta(host, delta)).appliedVersion, '2.0');
  assert.equal(regex.length, 1);
});

function readFrames(books) {
  const row = books[BACKUP_BOOK_NAME]?.find(e => e.name === '[ota-backup] snapshot');
  return row ? JSON.parse(row.content).frames : [];
}

test('两步升级含旧沙箱截断的第一步，共用升级前的世界书、正则和脚本回退起点', async () => {
  for (const interrupted of [false, true]) {
    const { host, books, delta, regex } = fixture();
    const scripts = [{ id: scriptId, type: 'script', content: '旧入口', data: { a: 1 } }];
    host.getCharScripts = async () => scripts;
    const before = structuredClone([books.test, regex, scripts]);
    let writes = 0;
    host.saveCharScripts = async list => {
      const state = await getOtaStatus(host);
      if (writes++ === 0) {
        assert.equal(state.updaterOnly, true);
        assert.equal(state.pendingRecovery, false);
        assert.equal(state.appliedVersion, '1.8.4');
        assert.equal(readFrames(books)[0].committed, true);
      } else {
        assert.equal(state, null);
        assert.deepEqual(readFrames(books), []);
      }
      scripts.splice(0, scripts.length, ...list);
    };
    delta.scripts = [{ id: scriptId, data: { id: scriptId, type: 'script', content: '新入口' } }];
    const step = updaterOnly(delta, { cardVer: '1.8.4' });
    const result = await applyOfficialOta(host, step);
    assert.ok(result.updaterOnly);
    assert.deepEqual([books.test, regex], before.slice(0, 2));
    if (interrupted) {
      const [old] = readFrames(books);
      delete old.updaterOnly;
      old.committed = false;
      books[BACKUP_BOOK_NAME][0].content = JSON.stringify({ schema: 2, frames: [old] });
      await host.writeGlobalVar('dal_workshop', { installed: {} });
      assert.equal((await getOtaStatus(host)).updaterOnly, true);
    }
    await applyOfficialOta(host, delta);
    assert.equal(writes, 1, '重复下发相同脚本不重载');
    assert.equal(readFrames(books).length, 1);
    assert.equal((await getOtaStatus(host)).updaterOnly, false);
    await rollbackOfficialOta(host);
    assert.equal(writes, 2);
    assert.deepEqual([books.test, regex, scripts], before);
  }
});

test('按主书选择快照，跨卡交错回退不消费另一张卡的未提交帧，损坏备份可见', async () => {
  const { host, books } = fixture();
  let primary = '甲书';
  host.getCharBookNames = async () => ({ primary });
  books.甲书 = [item(3, '正文', '甲旧')];
  books.乙书 = [item(3, '正文', '乙旧')];
  const update = (cardVersion, content) => applyOfficialOta(host, {
    original: { cardVersion }, entries: [{ data: { name: '正文', content } }],
  });
  await update('1.9.3', '甲新');
  const frame = readFrames(books)[0];
  frame.committed = false;
  books[BACKUP_BOOK_NAME][0].content = JSON.stringify({ schema: 2, frames: [frame] });
  primary = '乙书';
  assert.equal(await getOtaStatus(host), null);
  await assert.rejects(rollbackOfficialOta(host), /当前主世界书/);
  await update('1.9.1', '乙新');
  assert.equal((await getOtaStatus(host)).appliedVersion, '1.9.1');
  assert.equal(books.甲书[0].content, '甲新');
  primary = '甲书';
  assert.equal((await getOtaStatus(host)).pendingRecovery, true);
  await rollbackOfficialOta(host);
  assert.equal(books.甲书[0].content, '甲旧');
  assert.equal(books.乙书[0].content, '乙新');
  assert.equal(await hasOtaRollbackSnapshot(host), false);
  primary = '乙书';
  assert.equal((await getOtaStatus(host)).appliedVersion, '1.9.1');
  await rollbackOfficialOta(host);
  assert.equal(books.乙书[0].content, '乙旧');
  books[BACKUP_BOOK_NAME] = [{ name: '[ota-backup] snapshot', content: '{broken' }];
  assert.match((await getOtaStatus(host)).backupWarning, /备份书.*损坏/);
  await assert.rejects(hasOtaRollbackSnapshot(host), /损坏/);
});

test('入口替换后永不返回，升级、回退和中断恢复均已完成持久写入，下次重试不会循环', async () => {
  const { host, books, delta, regex } = fixture();
  let scripts = [{ id: scriptId, type: 'script', content: '旧入口', data: {} }];
  const before = structuredClone([books.test, regex, scripts]);
  host.getCharScripts = async () => scripts;
  let writes = 0;
  async function interrupt(operation) {
    const killed = Promise.withResolvers();
    host.saveCharScripts = list => {
      scripts = structuredClone(list);
      writes++;
      killed.resolve('入口销毁');
      return new Promise(() => {});
    };
    assert.equal(await Promise.race([operation(), killed.promise]), '入口销毁');
  }
  delta.scripts = [{ id: scriptId, data: { id: scriptId, content: '新入口' } }];
  await interrupt(() => applyOfficialOta(host, delta));
  assert.equal((await getOtaStatus(host)).appliedVersion, '1.9');
  assert.equal(readFrames(books)[0].committed, true);
  assert.equal(host.win.__DAL_OTA_RESUME__.result.appliedVersion, '1.9');
  await interrupt(() => rollbackOfficialOta(host));
  assert.equal(await getOtaStatus(host), null);
  assert.deepEqual([books.test, regex, scripts], before);
  assert.equal(host.win.__DAL_OTA_RESUME__.result.restoredVersion, '1.8.4');

  // 构造旧版整包已经写了脚本，尚未来得及提交快照和台账的存档。
  await interrupt(() => applyOfficialOta(host, delta));
  const row = books[BACKUP_BOOK_NAME].find(e => e.name === '[ota-backup] snapshot');
  const saved = JSON.parse(row.content);
  saved.frames[0].committed = false;
  delete saved.frames[0].updaterOnly;
  row.content = JSON.stringify(saved);
  await host.writeGlobalVar('dal_workshop', { installed: {} });
  await interrupt(() => applyOfficialOta(host, delta));
  assert.equal(await getOtaStatus(host), null);
  assert.deepEqual([books.test, regex, scripts], before);
  assert.equal(writes, 4);
  host.saveCharScripts = async list => { scripts = list; };
  assert.equal((await applyOfficialOta(host, delta)).appliedVersion, '1.9');
  assert.deepEqual(readFrames(books).map(f => f.committed), [true]);
});

test('只有增量包也能避开玩家编号，不同主书原有的快照字段保持不变', async () => {
  const { host, books } = fixture();
  const memo = { uid: 224, comment: '原生备注', key: ['保留'], content: '原文', disable: false, order: 14 };
  books.test = [memo];
  const foreign = { primaryBook: '旧档', committed: false, future: { val: 1 } };
  books[BACKUP_BOOK_NAME] = [{ name: '[ota-backup] snapshot', content: JSON.stringify({ schema: 2, frames: [foreign] }) }];
  const res = await applyOfficialOta(host, {
    original: { cardVersion: '1.9.3' },
    entries: [{ data: { name: '新角色', uid: 224, content: '新正文' } }],
  });
  assert.equal(res.updated.relocatedEntries, 1);
  assert.deepEqual(books.test[0], { ...memo, uid: 225 });
  await rollbackOfficialOta(host);
  assert.deepEqual(books.test, [memo]);
  assert.deepEqual(readFrames(books), [foreign]);
});

test('移号的停用正本和玩家备忘一起迁移，开关与回退前编号不丢', async () => {
  const {host,books,delta}=fixture();
  const shifted=books.test[9];
  delete shifted.extra;
  Object.assign(shifted,{enabled:false,uid:510});
  const memo={uid:9,name:'我的日记',content:'周五探店',enabled:true};
  books.test.push(memo);
  const hashes=await collectLocalCardHashes(host);
  const upgrade={...delta,original:{cardVersion:'1.9.4'},scripts:[{id:scriptId}]};
  const old={...hashes,layoutPatch:1,cardVer:'1.9.3'};
  assert.equal(updaterOnly(upgrade,{...old,uidByName:{条目9:9}}),upgrade);
  assert.equal(updaterOnly(upgrade,old).updaterOnly,true);
  assert.equal(updaterOnly(upgrade,hashes),upgrade);
  await applyOfficialOta(host,delta);
  const slots=books.test.filter(r=>r.name==='条目9');
  assert.equal(slots.length,1);
  assert.equal(slots[0].enabled,false);
  assert.equal(slots[0].uid,9);
  assert.equal((await collectLocalCardHashes(host)).uidByName.条目9,9);
  assert.deepEqual(books.test.find(e=>e.name===memo.name),{...memo,uid:501});
  await rollbackOfficialOta(host);
  assert.deepEqual(books.test.find(e=>e.name===memo.name),memo);
  assert.deepEqual(books.test.find(e=>e.name==='条目9'),shifted);
});

test('本局资料同名但已移动时，热更开始前说明原编号，不改手动排列',async()=>{
  const {host,books,delta}=fixture();
  const slot=books.test.find(e=>e.uid===265);
  slot.uid=980;
  const snapshot=structuredClone(books.test);
  await assert.rejects(applyOfficialOta(host,delta),/本局.*265/);
  assert.deepEqual(books.test,snapshot);
  assert.equal(books[BACKUP_BOOK_NAME],undefined);
});
