import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStHost } from '../entry/src/host.js';
import { attachHostBridge } from '../entry/src/bridge.js';
import { buildImportPlan, executeImportPlan, executeUninstallWork, setWorkPaused } from '../entry/src/core.js';
import { BACKUP_BOOK_NAME, loadCurrentLedger } from '../entry/src/store.js';
import { entryFromWorldInfo, regexFromTavern } from '../shared/formats.js';

test('3.3 原生主书加载瞬时失败时不回写尚未动过的主书',async()=>{
  const h=nativeFixture(), load=h.ctx.loadWorldInfo;
  let failed=false;
  h.ctx.loadWorldInfo=name=>{
    if(name==='主书' && !failed){failed=true;throw Error('加载主书失败')}
    return load(name);
  };
  await assert.rejects(h.install('临时',[{kind:'entry',op:'disable',targetKey:'人物'}]),/加载主书失败/);
  assert.equal(h.writes.includes('主书'),false);
  assert.deepEqual(h.books.主书,h.original);
});

function nativeFixture() {
  const native = (uid,comment) => ({
    uid,comment,content:'旧' + comment,key:['/灯/u'],keysecondary:['月亮'],position:1,
    order:201,displayIndex:uid+44,disable:false,depth:4,role:null,probability:35,useProbability:false,
    extensions:{dal:{entry_id:'official-'+uid},third:{revision:6}},extra:{local:uid},unknown:[uid,'私有'],
  });
  const original = {
    entries:{10:native(10,'人物'),17:native(17,'配件'),265:native(265,'[本局] 玩家资料')},
    originalData:{entries:[{id:10,extensions:{dal:{slot:10}}}],note:'原样保留'},
    foreign:{keep:true},
  };
  const books = {主书:structuredClone(original),[BACKUP_BOOK_NAME]:{entries:{}}};
  const writes=[],reloads=[],vars={},scripts=[];
  const ctx = {
    characterId:0,characters:[{avatar:'甲.png',data:{extensions:{tavern_helper:{scripts:[],variables:{}}}}}],currentUser:{handle:'sample'},
    writeExtensionFieldBulk:()=>assert.fail('不可使用无时限的整批接口'),
    loadWorldInfo:name=>books[name],
    async saveWorldInfo(name,book,immediate) {
      assert.equal(immediate,true);
      writes.push(name);
      books[name]=structuredClone(book);
    },
    reloadWorldInfoEditor(name){reloads.push(name)},
  };
  const helper={
    getVariables:()=>vars,
    insertOrAssignVariables:v=>Object.assign(vars,v),
    getCharWorldbookNames:()=>({primary:'主书'}),
    getWorldbookNames:()=>Object.keys(books),
    getWorldbook:name=>Object.values(books[name].entries).map(row=>({
      ...entryFromWorldInfo(row),uid:row.uid,extra:structuredClone(row.extra),
    })),
    replaceWorldbook:()=>{throw new Error('禁止整本转写助手格式')},
    getScriptTrees:()=>scripts,
    replaceScriptTrees:rows=>scripts.splice(0,scripts.length,...rows),
  };
  const disk=structuredClone(ctx.characters[0]);
  const win={SillyTavern:{getContext:()=>ctx},TavernHelper:helper,fetch:async(path,init)=>{
    if(path==='/api/characters/get'){
      assert.equal(JSON.parse(init.body).avatar_url,'甲.png');
      return {ok:true,json:()=>structuredClone(disk)};
    }
    assert.equal(path,'/api/characters/merge-attributes');
    assert.ok(init.signal);
    Object.assign(disk.data.extensions,JSON.parse(init.body).data.extensions);
    return {ok:true};
  }};
  const host=createStHost(win);
  const install=(id,parts)=>executeImportPlan(host,buildImportPlan(host,{work:{id,title:id},parts}));
  return {ctx,host,helper,original,books,writes,reloads,win,install,scripts,disk};
}

test('3.3 主书差量保留插件和 originalData，停用只动开关，新增、还原和删除保持字段映射',async()=>{
  const h=nativeFixture(), rows=()=>h.books.主书.entries;
  const part={kind:'entry',op:'add',data:{
    name:'潮声',content:'正文',strategy:{type:'selective',keys:['潮'],keys_secondary:{logic:'and_all',keys:['夜']},scan_depth:9},
    position:{type:'at_depth',role:'assistant',order:234,depth:7},
    recursion:{prevent_incoming:true,delay_until:2},effect:{sticky:5},group:'海',
  }};
  await h.install('海',[{kind:'entry',op:'disable',targetKey:'人物'},part]);
  assert.equal(h.writes.filter(n=>n==='主书').length,1);
  assert.ok(h.reloads.includes('主书'));
  assert.deepEqual(h.books.主书.originalData,h.original.originalData);
  assert.deepEqual(h.books.主书.foreign,h.original.foreign);
  assert.deepEqual(rows()[10],{...h.original.entries[10],disable:true});
  assert.deepEqual(rows()[265],h.original.entries[265]);
  assert.deepEqual(rows()[17],h.original.entries[17]);
  const added=Object.values(rows()).find(e=>e.comment==='潮声');
  assert.ok(Number.isSafeInteger(added.uid) && ![265,266,267,268,269].includes(added.uid));
  assert.equal(added.position,4);
  assert.equal(added.role,2);
  assert.equal(added.selectiveLogic,3);
  assert.equal(added.delayUntilRecursion,2);
  assert.equal(added.sticky,5);
  assert.equal(added.group,'海');
  assert.equal(added.scanDepth,9);
  assert.deepEqual(added.keysecondary,['夜']);
  assert.deepEqual(added.key,['潮']);
  await executeUninstallWork(h.host,'海');
  assert.deepEqual(h.books.主书,h.original);
  const [data]=await h.host.ensureWorldbook('主书');
  await h.install('人',[{kind:'entry',op:'replace',targetKey:'人物',data:{...data,content:'新正文'}}]);
  assert.deepEqual(rows()[10],{...h.original.entries[10],content:'新正文'});
  await executeUninstallWork(h.host,'人');
  assert.deepEqual(h.books.主书,h.original);
});

test('3.3 移除工坊新增条目后若脚本写入失败，连同该条原生扩展、备份书和台账一起恢复',async()=>{
  const h=nativeFixture();
  await h.install('混装',[
    {kind:'entry',op:'add',data:{name:'补充',content:'正文'}},
    {kind:'script',op:'add',data:{name:'按钮',id:'addon',content:'//ok'}},
  ]);
  Object.values(h.books.主书.entries).find(r=>r.comment==='补充').extensions={playerTag:'玩家后加'};
  const before=structuredClone(h.books),ledger=structuredClone(await loadCurrentLedger(h.host));
  h.helper.replaceScriptTrees=()=>{throw Error('模拟脚本拒写')};
  await assert.rejects(executeUninstallWork(h.host,'混装'),/模拟脚本拒写/);
  assert.deepEqual(await loadCurrentLedger(h.host),ledger);
  assert.deepEqual(h.books,before);
});

test('3.3 切卡发生在原生世界书加载期间时停写，不降级为助手替换',async()=>{
  const h=nativeFixture(),list=await h.host.ensureWorldbook('主书');
  h.ctx.loadWorldInfo=async()=>{h.ctx.characters[0].avatar='乙.png';return h.books.主书};
  await assert.rejects(h.host.saveWorldbook('主书',list),/角色/);
  assert.deepEqual(h.writes,[]);
});

test('3.3 更新后同账号同角色的旧实例在动台账前阻止脚本写入，不拦其他卡、账号或纯条目',async()=>{
  const h=nativeFixture(),part={kind:'script',op:'add',data:{name:'按钮',id:'addon',content:'//ok'}};
  const key=Symbol.for('date-a-live.update.pending-refresh');
  h.win[key]={avatar:'甲.png',profile:'user:other'};
  await h.install('按钮',[part]);
  h.win[key]={avatar:'乙.png',profile:'user:sample'};
  await h.install('按钮',[part]);
  h.win[key]={avatar:'甲.png',profile:'user:sample',bookName:'旧书'};
  const before=structuredClone(h.books),writes=h.writes.length;
  await assert.rejects(h.host.saveCharScripts([]),/刷新/);
  await assert.rejects(h.install('新件',[part]),/刷新/);
  await assert.rejects(setWorkPaused(h.host,'按钮',true),/刷新/);
  await assert.rejects(executeUninstallWork(h.host,'按钮'),/刷新/);
  assert.deepEqual(h.books,before);
  assert.equal(h.writes.length,writes);
  assert.equal(h.scripts.length,1);
  await h.install('条目',[{kind:'entry',op:'add',data:{name:'可以写',content:'ok'}}]);
  delete h.win[key];
  await executeUninstallWork(h.host,'按钮');
  assert.equal(h.scripts.length,0);
});

test('3.3 请求和读取正文均有时限，断网结束后同一工坊写锁能再用',async t=>{
  const h=nativeFixture(), origin='https://example.invalid';
  let pending,fire,signal,onMessage,reply;
  const real=setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(ms===15_000){fire=fn;return 0}
    return real(fn,ms,...args);
  });
  h.win.addEventListener=(_,fn)=>{onMessage=fn};
  const frame={postMessage:m=>{reply=m}};
  attachHostBridge(h.host,{contentWindow:frame},{siteOrigin:origin});
  const call=()=>onMessage({source:frame,origin,data:{ns:'dal-workshop',dir:'req',id:'01',action:'importWork',payload:{workId:'w'}}});
  for (const mode of ['fetch','body']){
    fire=null;
    h.win.fetch=async (url,init)=>{
      signal=init?.signal;
      const hang=new Promise(()=>{});
      return mode==='fetch'?hang:{ok:true,text:()=>hang};
    };
    pending=call();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(typeof fire,'function');
    fire();await pending;
    assert.equal(signal.aborted,true);
    assert.match(reply.error,/超时/);
  }
  h.win.fetch=async()=>{throw Error('已重试')};
  await call();assert.equal(reply.error,'已重试');
});

test('3.4 工坊只在抽屉打开时、首次写书前礼让一次防抖，超时只通知前台，后继写入不插队',async t=>{
  const later=setTimeout, waits=[],timers=new Map();
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(ms===1100){waits.push(ms);queueMicrotask(fn);return 0}
    if(ms===15_000){const id=Symbol();timers.set(id,fn);return id}
    return later(fn,ms,...args);
  });
  const cancel=clearTimeout;
  t.mock.method(globalThis,'clearTimeout',id=>timers.delete(id)||cancel(id));
  const h=nativeFixture(), write=h.ctx.saveWorldInfo, disk=Promise.withResolvers();
  const add=name=>h.install(name,[{kind:'entry',op:'add',data:{name,content:'内容'}}]);
  await add('关闭');
  assert.deepEqual(waits,[]);
  h.win.document={getElementById:id=>id==='WorldInfo'?{classList:{contains:k=>k==='openDrawer'}}:null};
  await add('打开');
  assert.deepEqual(waits,[1100]);
  h.ctx.saveWorldInfo=async(...args)=>{await disk.promise;return write(...args)};
  const pending=add('慢存');
  await new Promise(setImmediate);
  assert.equal(timers.size,1);
  const error=assert.rejects(pending,/保存世界书.*暂停.*刷新/);
  [...timers.values()][0]();await error;
  assert.ok(h.win[Symbol.for('date-a-live.card-write-lock')]);
  const size=h.writes.length,next=add('后续');
  await new Promise(setImmediate);
  assert.equal(h.writes.length,size);
  disk.resolve();await next;
  assert.deepEqual(Object.values(h.books.主书.entries).filter(r=>['后续','慢存'].includes(r.comment)).map(r=>r.comment),['后续']);
  assert.equal((await loadCurrentLedger(h.host)).installed.慢存,undefined);
  assert.equal(timers.size,0);
});

test('3.4 绑定时仅在新书已就绪且助手报告旧书失联时重试，主书不交给助手重写',async()=>{
  for(const ready of [true,false]){
    const h=nativeFixture(), calls=[];
    h.helper.getCharWorldbookNames=()=>({primary:'主书',additional:['有效','失联']});
    h.helper.getWorldbookNames=()=>ready?['主书','有效','目标']:['主书'];
    h.helper.rebindCharWorldbooks=(which,names)=>{
      assert.equal(which,'current');
      calls.push(structuredClone(names));
      if(names.additional.includes('失联'))throw Error('未找到以下世界书: 失联');
    };
    if(ready)await h.host.bindAdditionalBook('目标');
    else await assert.rejects(h.host.bindAdditionalBook('目标'),/未找到/);
    assert.deepEqual(calls[0],{additional:['有效','失联','目标']});
    assert.equal(calls.length,ready?2:1);
    if(ready)assert.deepEqual(calls[1],{additional:['有效','目标']});
  }
});

test('工坊主书读取超时即清除忙碌，迟到的主书读取不再写书、脚本或台账',async t=>{
  const h=nativeFixture(),later=setTimeout,alarms=new Map(),clear=clearTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(ms>=10000){assert.ok(ms<=15000);const id=Symbol();alarms.set(id,fn);return id}
    return later(fn,ms,...args);
  });
  t.mock.method(globalThis,'clearTimeout',id=>alarms.delete(id)||clear(id));
  const original=h.ctx.loadWorldInfo,origin='https://example.invalid',replies=[],late=Promise.withResolvers();
  let receive;
  h.win.addEventListener=(event,cb)=>{if(event==='message')receive=cb};
  const frame={postMessage:m=>replies.push(m)};
  attachHostBridge(h.host,{contentWindow:frame,confirmArmed:async()=>true},{siteOrigin:origin});
  const call=id=>receive({origin,source:frame,data:{id,ns:'dal-workshop',dir:'req',action:'importBundle',
    payload:{bundle:{work:{id},parts:[{kind:'entry',op:'disable',targetKey:'人物'},
      {kind:'script',op:'add',data:{id:'fixture-'+id,name:'示例',content:'//ok'}}]}}}});
  h.ctx.loadWorldInfo=name=>name==='主书'?late.promise:original(name);
  const pending=call('缓慢');await new Promise(setImmediate);
  for(const fire of [...alarms.values()])fire();
  await pending;
  assert.match(replies[0].error,/超时/);
  const written=h.writes.length;
  h.ctx.loadWorldInfo=original;
  await call('重试');
  assert.equal(replies[1].ok,true);
  assert.ok(h.writes.length>written);
  const count=h.writes.length;
  late.resolve(h.books.主书);
  await new Promise(setImmediate);
  assert.equal(h.writes.length,count);
  assert.equal(h.scripts.length,1);
  assert.equal((await loadCurrentLedger(h.host)).installed.缓慢,undefined);
});

test('仅暴露 TauriTavern 标志的 WebView 也能识别为原生宿主',()=>{
  assert.equal(createStHost({__TAURITAVERN__:{}}).isTauri,true);
  assert.equal(createStHost({}).isTauri,false);
});

test('直接保存助手脚本树也给嵌套旧脚本生成非空 ID，原树不被预改',async()=>{
  const h=nativeFixture();
  const tree=[{type:'folder',id:'folder',name:'文件夹',value:[{type:'script',id:null,name:'甲'},{type:'script',id:'null',name:'乙'}]}];
  await h.host.saveCharScripts(tree);
  const saved=h.disk.data.extensions.tavern_helper.scripts[0].value.map(row=>row.id);
  assert.equal(new Set(saved).size,2);
  assert.ok(saved.every(id=>id && id!=='null'));
  assert.deepEqual(tree[0].value.map(r=>r.id),[null,'null']);
});

test('写入成功但两次收据均失联，F5 后主动重试安装或卸载不认领自身，也不丢个人差量',async()=>{
  for(const kind of ['script','regex'])for(const retry of ['install','remove'])for(const op of ['replace','add']){
    const h=nativeFixture(),win=h.win,get=()=>h.ctx.characters[0].data.extensions,session=new Map();
    win.sessionStorage={setItem:(k,v)=>session.set(k,v),getItem:k=>session.get(k),removeItem:k=>session.delete(k)};
    const raw=kind==='script'?{type:'script',id:'addon',name:'助手',content:'旧',enabled:true,data:{原件:1},button:{enabled:true,buttons:[]}}:
      {id:'addon',scriptName:'示例',findRegex:'/s/',replaceString:'旧',disabled:false,placement:[2]};
    if(op==='replace' && kind==='script'){get().tavern_helper.scripts.push(raw);h.scripts.push(structuredClone(raw))}
    get().regex_scripts=kind==='regex'&&op==='replace'?[raw]:[];
    h.helper.getTavernRegexes=()=>get().regex_scripts.map(regexFromTavern);
    h.disk.data.extensions=structuredClone(get());
    const data=kind==='script'?{...raw,content:'新版代码',data:{偏好:'作者默认'}}:{...regexFromTavern(raw),replace_string:'新版正则'};
    const install=()=>executeImportPlan(h.host,buildImportPlan(h.host,{work:{id:'作品',title:'作品'},
      parts:[{kind,op,targetKey:op==='add'?undefined:'addon',data}]}));
    const remove=()=>executeUninstallWork(h.host,'作品');
    if(retry==='remove'){
      await install();
      if(kind==='script'){
        h.scripts[0].data.私设=4;get().tavern_helper.scripts[0].data.私设=4;
        h.disk.data.extensions.tavern_helper.scripts[0].data.私设=4;
      } else {get().regex_scripts[0].disabled=true;h.disk.data.extensions.regex_scripts[0].disabled=true}
    }
    const fetch=win.fetch;
    win.fetch=async(path,init)=>{
      if(path==='/api/characters/get')throw Error('离线');
      await fetch(path,init);throw Error('回执丢失');
    };
    await assert.rejects(retry==='install'?install():remove(),/回执丢失/);
    assert.doesNotMatch(JSON.stringify([...session]),/作品|addon|新版|偏好|私设|脚本|助手|正则/);
    const written=h.writes.length;
    win.fetch=fetch;
    delete win[Symbol.for('date-a-live.workshop.pending-extension')];
    h.ctx.characters[0]=structuredClone(h.disk);
    h.scripts.splice(0,h.scripts.length,...structuredClone(get().tavern_helper.scripts));
    h.host=createStHost(win);
    assert.equal(h.writes.length,written);
    assert.equal(Boolean((await loadCurrentLedger(h.host)).installed.作品),retry==='remove');
    if(retry==='install')await install();
    assert.equal((await loadCurrentLedger(h.host)).installed.作品.records[0].op,op);
    await remove();
    const final=kind==='script'?get().tavern_helper.scripts:get().regex_scripts;
    if(op==='add') {
      assert.deepEqual(final,[]);
      if(retry==='remove'){
        const archive=Object.values(h.books[BACKUP_BOOK_NAME].entries).filter(row=>row.comment.includes('手改留档'));
        assert.equal(archive.length,1);
        const [saved]=Object.values(JSON.parse(archive[0].content).payload);
        if(kind==='script')assert.deepEqual(saved.settings,{私设:4});else assert.equal(saved.enabled,false);
      }
    } else {
      assert.equal(final[0].content||final[0].replaceString,'旧');
      if(retry==='remove' && kind==='script')assert.deepEqual(final[0].data,{原件:1,私设:4});
    }
    assert.deepEqual((await loadCurrentLedger(h.host)).installed,{});
    assert.equal(session.size,0);
  }
});

test('F5 后不认领其他账号、角色或作品的同名项，也不吞玩家已改过的正文',async()=>{
  for(const change of ['account','avatar','work','content']){
    const h=nativeFixture(),win=h.win,records=new Map(),fetch=win.fetch;
    win.sessionStorage={setItem:(k,v)=>records.set(k,v),getItem:k=>records.get(k),removeItem:k=>records.delete(k)};
    const install=id=>executeImportPlan(h.host,buildImportPlan(h.host,{work:{id,title:id},
      parts:[{kind:'script',op:'add',data:{id:'addon',name:'外套',content:'新稿'}}]}));
    win.fetch=async(path,init)=>{
      if(path==='/api/characters/get')throw Error('离线');
      await fetch(path,init);throw Error('回执丢失');
    };
    await assert.rejects(install('当初'),/回执丢失/);
    assert.equal(records.size,1);
    win.fetch=fetch;delete win[Symbol.for('date-a-live.workshop.pending-extension')];
    if(change==='account')h.ctx.currentUser.handle='另一位';
    if(change==='avatar')h.disk.avatar='乙.png';
    if(change==='content')h.disk.data.extensions.tavern_helper.scripts[0].content='另改';
    const workId=change==='work'?'另一件':'当初';
    h.ctx.characters[0]=structuredClone(h.disk);
    h.scripts.splice(0,h.scripts.length,...structuredClone(h.disk.data.extensions.tavern_helper.scripts));
    h.host=createStHost(win);
    await install(workId);
    assert.equal((await loadCurrentLedger(h.host)).installed[workId].records[0].op,'replace');
    await executeUninstallWork(h.host,workId);
    assert.equal(h.scripts[0].content,change==='content'?'另改':'新稿');
  }
});

test('工坊卸载扩展超时后迟到的失败不启动补偿写入或删除备份，下一次主动操作才复核',async t=>{
  for (const kind of ['script','regex']) {
    const h=nativeFixture(),ext=h.ctx.characters[0].data.extensions;
    const raw={id:'rx',scriptName:'已有',findRegex:'/s/',replaceString:'旧',disabled:false,placement:[2]};
    ext.regex_scripts=[raw];h.disk.data.extensions.regex_scripts=[structuredClone(raw)];
    h.helper.getTavernRegexes=()=>ext.regex_scripts.map(regexFromTavern);
    const p=kind==='script'?{kind,op:'add',data:{id:'addon',name:'按钮',content:'// ok'}}
      :{kind,op:'replace',targetKey:'rx',data:{...regexFromTavern(raw),replace_string:'改'}};
    await h.install('慢写',[p]);
    const saved=()=>structuredClone([h.books,h.scripts,ext,h.writes,h.helper.getVariables()]);
    const before=saved(),fetch=h.win.fetch,late=Promise.withResolvers(),requests=[],alarms=[];
    let signal;
    const sleep=setTimeout;
    const timers=t.mock.method(globalThis,'setTimeout',(fn,ms,...rest)=>{
      if(ms>=10000){assert.ok(ms<=15000);alarms.push(fn);return 0}
      return sleep(fn,ms,...rest);
    });
    h.win.fetch=(path,opts)=>{requests.push(path);signal=opts.signal;return late.promise};
    const pending=executeUninstallWork(h.host,'慢写');
    await new Promise(setImmediate);
    assert.ok(alarms.length);alarms[0]();
    await assert.rejects(pending,/超时/);
    timers.mock.restore();
    assert.ok(signal.aborted);
    late.reject(new Error('迟到的拒写'));
    await new Promise(setImmediate);
    assert.deepEqual(requests,['/api/characters/merge-attributes']);
    assert.deepEqual(saved(),before);
    assert.equal(h.win[Symbol.for('date-a-live.card-write-lock')],undefined);
    h.win.fetch=(...args)=>{requests.push(args[0]);return fetch(...args)};
    await executeUninstallWork(h.host,'慢写');
    assert.deepEqual(requests.slice(1),['/api/characters/get','/api/characters/merge-attributes']);
    assert.equal((await loadCurrentLedger(h.host)).installed.慢写,undefined);
  }
});

test('混装失败仅还原本次仍未被改动的字段，保留安装期间玩家新增 OC、改写正文及扩展',async()=>{
  const h=nativeFixture();
  h.helper.replaceScriptTrees=()=>{
    const rows=h.books.主书.entries;
    rows[10].content='刚补的玩家正文';
    rows[10].extra.手改=true;
    rows[37]={uid:37,comment:'玩家 OC',content:'独立资料'};
    throw Error('助手拒绝写入');
  };
  await assert.rejects(h.install('失联',[
    {kind:'entry',op:'replace',targetKey:'人物',data:{name:'改过的标题',content:'作品原文'}},
    {kind:'script',op:'add',data:{id:'small-addon',name:'扩展',content:'//ok'}},
  ]),/助手拒绝写入/);
  const rows=h.books.主书.entries;
  assert.equal(rows[10].content,'刚补的玩家正文');
  assert.equal(rows[10].comment,'人物');
  assert.equal(rows[10].extra.手改,true);
  assert.equal(rows[37].content,'独立资料');
  assert.deepEqual(rows[17],h.original.entries[17]);
});

test('脚本和正则落盘后丢回包按原头像核对一次，不能确认时先留备份，重试时恢复',async()=>{
  for (const kind of ['script','regex']) for(const offline of [false,true]) {
    const h=nativeFixture(),fetch=h.win.fetch,ext=h.ctx.characters[0].data.extensions;
    const old=kind==='script'?{type:'script',name:'脚本',id:'addon',content:'旧',enabled:true,data:{私人:1}}
      :{id:'addon',scriptName:'正则',findRegex:'/s/',replaceString:'旧',placement:[2],disabled:false};
    if(kind==='script'){
      ext.tavern_helper.scripts.push(old);h.scripts.push(structuredClone(old));
    } else {
      ext.regex_scripts=[old];
      h.helper.getTavernRegexes=()=>ext.regex_scripts.map(regexFromTavern);
    }
    const original=h.disk.data.extensions=structuredClone(ext),before=structuredClone(ext);
    let reads=0,writes=0;
    h.win.fetch=async(path,init)=>{
      if(path==='/api/characters/get'){
        assert.equal(JSON.parse(init.body).avatar_url,'甲.png');
        if(++reads===1 && offline)throw Error('断开连接');
      }
      const res=await fetch(path,init);
      if(path==='/api/characters/merge-attributes' && ++writes===1)throw Error('回执丢失');
      return res;
    };
    const data=kind==='script'?{...old,content:'新'}:{...regexFromTavern(old),replace_string:'新'};
    const install=()=>h.install('作品',[{kind,op:'replace',targetKey:'addon',data}]);
    await assert.rejects(install(),/回执丢失/);
    assert.equal(reads,1);
    if(offline){
      assert.ok(Object.values(h.books[BACKUP_BOOK_NAME].entries).some(r=>r.comment.startsWith('[backup] '+kind+':')));
      await install();
      assert.equal(reads,2);
      await executeUninstallWork(h.host,'作品');
    }
    assert.deepEqual(original,before);
    assert.deepEqual(ext,before);
  }
});

test('3.4 宿主原生附加书接口只更新当前卡的有效书名，不经助手整卡重存',async()=>{
  const h=nativeFixture(), calls=[];
  h.ctx.characters[0].avatar='甲.png';
  h.helper.getCharWorldbookNames=()=>({primary:'主书',additional:['有效','失联']});
  h.helper.getWorldbookNames=()=>['主书','有效','目标'];
  h.helper.rebindCharWorldbooks=()=>assert.fail('不经过会触发整卡写入的助手接口');
  h.ctx.charSetAuxWorlds=(...args)=>calls.push(args);
  await h.host.bindAdditionalBook('目标');
  await h.host.unbindAdditionalBook('有效');
  assert.deepEqual(calls,[['甲',['有效','目标']],['甲',[]]]);
});

test('3.4 新增条目的默认数组相互独立，编辑第一项不修改第二项或后续默认值',async()=>{
  const h=nativeFixture();
  h.ctx.saveWorldInfo=async(name,book)=>{h.books[name]=book};
  await h.install('两条',['甲','乙'].map(name=>({kind:'entry',op:'add',data:{name,content:'内容'}})));
  const [a,b]=Object.values(h.books.主书.entries).filter(r=>r.content==='内容');
  assert.notEqual(a.characterFilter,b.characterFilter);
  assert.notEqual(a.characterFilter.names,b.characterFilter.names);
});

test('局部写盘拒绝时不调用 bulk，脚本和正则卸载保留备份、台账与原脚本树',async()=>{
  for(const fallback of [true,false])for(const kind of ['script','regex']){
    const h=nativeFixture(),card=h.ctx.characters[0],ext=card.data.extensions;
    const advanced={system_prompt:'自写系统',post_history_instructions:'历史后置',group_only_greetings:['开场']};
    Object.assign(card.data,advanced);
    const sc={id:'sc',name:'个人助手',type:'script',content:'原件',enabled:true,data:{foo:7}};
    h.scripts.push(sc);
    ext.tavern_helper={variables:{爱好:'摄影'},scripts:[structuredClone(sc)]};
    ext.regex_scripts=[{id:'rx',scriptName:'正则',findRegex:'/x/',replaceString:'原件',placement:[2],substituteRegex:2}];
    h.helper.getTavernRegexes=()=>ext.regex_scripts.map(regexFromTavern);
    h.helper.replaceTavernRegexes=()=>assert.fail('不得调用吞错的旧接口');
    const data=kind==='script'?{...sc,content:'改装'}:{...regexFromTavern(ext.regex_scripts[0]),replace_string:'改装'};
    const field=kind==='script'?'tavern_helper':'regex_scripts';
    const disk=structuredClone(ext),editor={};
    editor.value=card.json_data=JSON.stringify(card);
    h.win.document={getElementById:id=>id==='character_json_data'?editor:null};
    let refused=false,uninstalling=false,edits=0,sync=0;
    h.helper.replaceScriptTrees=rows=>{
      sync++;
      h.scripts.splice(0,h.scripts.length,...structuredClone(rows));
      h.scripts[0].info??='';
      queueMicrotask(()=>{
        try {assert.deepEqual(ext.tavern_helper,{scripts:h.scripts,variables:{爱好:'摄影'}})} catch {edits++}
      });
    };
    const post=(k,v)=>{
      assert.equal(k,field);
      if(uninstalling){
        assert.ok(h.books[BACKUP_BOOK_NAME].entries[0],'回执前不得清理原件备份');
        assert.ok(h.helper.getVariables().dal_workshop.books.主书.installed.作品);
      }
      if(!refused)disk[k]=structuredClone(v);
    };
    {
      if(fallback)h.ctx.getRequestHeaders=()=>({});
      h.win.fetch=(url,init)=>{
        const body=JSON.parse(init.body);
        if(url==='/api/worldinfo/get')return {ok:true,json:()=>structuredClone(h.books[body.name])};
        if(url==='/api/characters/get')return {ok:true,json:()=>({avatar:'甲.png',data:{extensions:structuredClone(disk)}})};
        assert.equal(url,'/api/characters/merge-attributes');
        assert.equal(body.avatar,'甲.png');assert.ok(init.signal);
        assert.deepEqual(Object.keys(body.data.extensions),[field]);
        post(field,body.data.extensions[field]);return {ok:!refused,status:refused?500:200};
      };
    }
    await h.install('作品',[{kind,op:'replace',targetKey:data.id,data}]);
    const snapshot=async()=>structuredClone([disk,ext,h.scripts,h.books,await loadCurrentLedger(h.host)]);
    const before=await snapshot();
    uninstalling=refused=true;
    await assert.rejects(executeUninstallWork(h.host,'作品'),/未确认/);
    assert.deepEqual(await snapshot(),before);
    refused=false;
    await executeUninstallWork(h.host,'作品');
    assert.equal(sync,kind==='script'?2:0);
    assert.equal(edits,0);
    assert.equal(kind==='script'?disk.tavern_helper.scripts[0].content:disk.regex_scripts[0].replaceString,'原件');
    for(const {data} of [card,JSON.parse(card.json_data),JSON.parse(editor.value)]){
      for(const [key,value] of Object.entries(advanced))assert.deepEqual(data[key],value);
      assert.deepEqual(data.extensions,ext);
    }
  }
});
