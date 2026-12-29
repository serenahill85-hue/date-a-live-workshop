import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCode } from '../shared/codeflags.js';
import { workshop } from './server-fixture.js';

test('P21 已声明跨域的公共接口失败时仍可在卡内读取错误，私人接口不放行', async t => {
  const {base} = await workshop(t);
  for (const [path, method, status] of [
    ['/api/works/check-updates','POST',400],
  ]) {
    const res = await fetch(base + path, {method, body:method === 'POST' ? '{' : undefined});
    assert.equal(res.status,status,path);
    assert.equal(res.headers.get('access-control-allow-origin'),'*',path);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.ok((await res.json()).message);
  }
  const denied = await fetch(base + '/api/admin/overview');
  assert.equal(denied.status,403);
  assert.equal(denied.headers.get('access-control-allow-origin'),null);
});

test('P21 缺失的作品、图片、音频在返回 404 前即声明公共跨域', async t => {
  const {base} = await workshop(t);
  for (const path of ['/api/works/none/bundle','/api/images/bad.webp','/api/audio/bad.mp3',
    '/api/images/'+'a'.repeat(64)+'.webp','/api/audio/'+'b'.repeat(64)+'.ogg']) {
    const res = await fetch(base + path);
    assert.equal(res.status,404,path);
    assert.equal(res.headers.get('access-control-allow-origin'),'*',path);
    assert.ok((await res.json()).message);
  }
});

test('P21 下架再恢复按当前版本重建全文检索，作品标题、作者、介绍和部件名可搜且不重复',async t=>{
  const {api,db} = await workshop(t);
  const {token} = await api('/api/auth/dev-login',{body:{name:'测试管理员', role:'admin'}});
  const {id} = await api('/api/works',{token,body:{
    title:'一场樱花雨',summary:'短介绍',intro:'这里有详细背景',
    parts:[{kind:'entry',op:'add',data:{name:'特殊地点名',content:'正文'}}],
  }});
  const set = status => api('/api/admin/works/'+id+'/status',{token,body:{status}});
  const count = async text => (await api('/api/works?q='+encodeURIComponent(text))).total;
  assert.equal(await count('樱花雨'),1);
  await set('removed');
  assert.equal(await count('樱花雨'),0);
  await set('published');
  await set('published');
  for (const term of ['樱花雨','短介绍','详细背景','特殊地点名','管理员']) assert.equal(await count(term),1,term);
  assert.equal(db.prepare('SELECT count(*) AS n FROM works_fts WHERE work_id=?').get(id).n,1);
});

test('P21 英文键值和属性值中的文本不算代码，标签内事件及可执行载荷仍告警',()=>{
  for (const kind of ['entry','regex']) {
    const scan = text => analyzeCode(kind,{content:text,replace_string:text}).flag;
    for (const text of ['only=first, online=1','once = twice', 'other < 5, only=true',
      '<p>onclick=test</p>', '<div data-onclick="foo" title="onclick=hint">', '中文 onload = literal']) {
      assert.equal(scan(text),'none',text);
    }
    for (const text of ['<img onerror = "x()">','<b\nONCLICK=run()>','<svg/onload=run()>',
      '<div title="> 2" onwebkitanimationiteration="go()">','<iframe srcdoc="">','javascript:run()','<% test %>']) {
      assert.equal(scan(text),'code',text);
    }
  }
});

test('P21 原件索引保留，旧版官方检查和下载接口全部退役，服务端不再生成主卡快照', async t=>{
  const {base, db} = await workshop(t);
  for(const method of ['GET','POST']) for(const route of ['ota-check','ota-bundle']){
    const res=await fetch(base+'/api/originals/'+route,{method});
    assert.equal(res.status,404);
    assert.equal(res.headers.get('access-control-allow-origin'),null);
  }
  const current=await fetch(base+'/api/originals/current');
  assert.equal(current.headers.get('access-control-allow-origin'),'*');
  assert.ok(!db.prepare('PRAGMA table_info(originals)').all().some(col=>col.name==='ota_json'));
});

test('管理员下架不能由作者重新发布或先撤回再重发，恢复后作者仍可维护',async t=>{
 const {api,db,base}=await workshop(t);
 const {token}=await api('/api/auth/dev-login',{body:{name:'本地作者'}});
 const {token:admin}=await api('/api/auth/dev-login',{body:{name:'审核员',role:'admin'}});
 const body={title:'车站',parts:[{kind:'entry',op:'add',data:{name:'街角',content:'原文'}}]};
 const {id}=await api('/api/works',{token,body});
 const work='/api/works/'+id,manage=(status,expected=200)=>api('/api/admin/works/'+id+'/status',
  {token:admin,body:{status,reason:'待核对'},status:expected});
 const withdraw=()=>fetch(base+work,{method:'DELETE',headers:{Authorization:'Bearer '+token}});
 await manage('removed');
 const original=db.prepare('SELECT * FROM works WHERE id=?').get(id);
 for (const next of [body,{...body,revision:original.revision}]){
   const error=await api(work+'/versions',{token,body:next,status:403});
   assert.match(error.message,/管理员.*下架/);
 }
 assert.equal((await withdraw()).status,403);
 assert.deepEqual(db.prepare('SELECT * FROM works WHERE id=?').get(id),original);
 assert.equal(db.prepare('SELECT count(*) AS n FROM work_versions WHERE work_id=?').get(id).n,1);
 assert.equal((await api(work,{token})).canEdit,false);
 assert.equal((await api('/api/me',{token})).works[0].removedReason,'待核对');
 assert.equal((await api(work,{token:admin})).canEdit,true);
 await manage('published');
 assert.equal((await api(work,{token})).canEdit,true);
 assert.equal((await withdraw()).status,200);
 const mine=await api(work,{token});assert.equal(mine.status,'withdrawn');assert.equal(mine.canEdit,true);
 await manage('published',409);
 const result=await api(work+'/versions',{token,body:{...body,revision:mine.revision}});
 assert.equal(result.version,2);assert.equal((await api(work,{token})).status,'published');
});
