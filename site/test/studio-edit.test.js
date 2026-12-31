import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { normalizePart } from '../shared/parts.js';

const image = 'a'.repeat(64);
const second = 'b'.repeat(64);
const spirit = {kind:'spirit',op:'add',data:normalizePart('spirit',{name:'流云',ability:'记录气温',avatar:image})};
const entry = {kind:'entry',op:'add',name:'[角色] 流云',data:normalizePart('entry',{
  name:'[角色] 流云',content:'天使：旧资料\n短文',enabled:false,
  strategy:{type:'selective',keys:['带，逗号','/a,b/'],keys_secondary:{logic:'not_any',keys:['雨天']}},
  position:{type:'at_depth',role:'assistant',depth:7,order:67},probability:32,recursion:{prevent_incoming:true},
})};
const avatar = {kind:'avatar',op:'add',name:'头像',data:{roleName:'流云',variant:'默认',image}};
const target = {op:'replace',targetKey:'指定目标',targetName:'原名',targetAlt:'备用索引',targetHash:'原指纹'};

// 调用真实发布台和部件清洗。仅替代浏览器节点、网络与本地存储，截取最后实际送出的 JSON。
class Element extends EventTarget {
  isConnected = true;
  fields = new Map();
  value = '';
  set innerHTML(html) { this.html = html; this.fields.clear(); }
  querySelector(key) {
    if (['#btnExtractCard','#draftChoice'].includes(key)) return null;
    if (!this.fields.has(key)) this.fields.set(key,new Element());
    return this.fields.get(key);
  }
  querySelectorAll(key) {
    if (key === '[data-art-idx]') {
      return [Object.assign(this.querySelector('title'),{dataset:{artIdx:'0',artF:'title'}})];
    }
    return [];
  }
  fire(type) { this.dispatchEvent(new Event(type,{cancelable:true})); }
}
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fixture(t, parts, tab = '') {
  const hooks = registerHooks({resolve(specifier,ctx,next) {
    return next(specifier.startsWith('/shared/') ? new URL('..' + specifier, import.meta.url).href : specifier,ctx);
  }});
  t.after(()=>hooks.deregister());
  const work = {id:'prev',revision:4,version:2,title:'旧作标题',intro:'作者原说明',summary:'原简介',
    tags:['设定'],cover:'/art/test.webp',parts};
  const posts = [], store = new Map();
  for (const [name,value] of Object.entries({
    document:Object.assign(new EventTarget(),{querySelector:()=>null}),
    window:Object.assign(new EventTarget(),{scrollTo(){}}),
    location:new URL('https://workshop.example/studio'),
    history:{pushState(){},replaceState(){}},
    localStorage:{getItem:key=>store.get(key),setItem:(key,v)=>store.set(key,v),removeItem:key=>store.delete(key),
      key:i=>[...store.keys()][i], get length(){return store.size;}},
    fetch:async (url,{method,body})=>{
      if (method === 'GET') return Response.json(work);
      assert.equal(url,'/api/works/prev/versions');
      posts.push(JSON.parse(body));
      return Response.json({id:'prev'});
    },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>old ? Object.defineProperty(globalThis,name,old) : delete globalThis[name]);
  }
  const {renderStudio} = await import('../web/js/views/studio.js');
  const {authState} = await import('../web/js/lib/auth.js');
  authState.user = {name:'编辑者'};
  async function render() {
    const root = new Element();
    await renderStudio(root,{editWorkId:'prev',query:new URLSearchParams({tab})});
    const active = () => root.html.match(/data-st-tab="(.*?)" class="is-active"/)?.[1];
    const body = () => root.querySelector('#studioBody');
    return {root,body,active,
      async publish() {
        if (active() === 'spirit') body().querySelector('#spiritFormEl').fire('submit');
        else root.querySelector(active() === 'art' ? '#btnPublishArt' : '#btnPublishFile').fire('click');
        await tick();
        return posts.at(-1);
      },
      save() {
        const field = root.querySelector('#customTag');
        field.value = '新标签';
        root.querySelector('#btnAddTag').fire('click');
        root.fire('ws-leave');
        return JSON.parse([...store.values()].at(-1));
      },
      async restore() { root.querySelector('#btnRestoreDraft').fire('click'); await tick(); },
    };
  }
  return {...await render(),render,work,posts,store};
}

test('D-17 发布台可编辑配乐与音效的选填说明，重存时既保留新增字段又兼容旧作品',async t=>{
  const tracks = [
    {kind:'audio',op:'add',data:{kind:'bgm',id:'morning',name:'晨',hash:image,ext:'mp3'}},
    {kind:'audio',op:'add',data:{kind:'se',id:'wind',name:'风',hash:second,ext:'ogg',usage:' 天台\n起风 '}},
  ];
  const h = await fixture(t,tracks);
  const {partEditor} = await import('../web/js/views/part-editor.js');
  for (const [i,p] of tracks.entries()) {
    const html = partEditor({...p,expanded:true},i,{files:new Map()});
    assert.match(html, /data-field="usage"[^>]*maxlength="120"/);
  }
  const posted = await h.publish();
  assert.deepEqual(posted.parts[0].data,tracks[0].data);
  assert.equal(posted.parts[1].data.usage,'天台 起风');
});

test('P21 图包改标题保留 CG 身份、公开开关、替换定位和封面', async t => {
  const cg = {kind:'cg',...target,data:normalizePart('cg',{id:'custom.frame',sceneId:'旧景007',roleKey:'guest',
    roleName:'流云',kind:'sp',title:'原题',publicSocial:false,cue:'',image,width:800,height:842})};
  const av = {...avatar,...target};
  const h = await fixture(t,[cg,av]);
  assert.equal(h.active(),'art');
  const input = h.body().querySelector('title');
  input.value='新题';
  input.oninput();
  const result = await h.publish();
  assert.deepEqual(result.parts[0].data,{...cg.data,title:'新题'});
  for (const p of result.parts) for (const [key,val] of Object.entries(target)) assert.equal(p[key],val,key);
  assert.deepEqual(result.parts[1].data,av.data);
  assert.equal(result.cover,h.work.cover);
});

test('P21 原角色和世界书条目重存不改开关、带逗号的键、正文、角色空白项或作者标题',async t=>{
  const h = await fixture(t,[spirit,avatar,entry]);
  assert.equal(h.active(),'spirit');
  const result = await h.publish();
  assert.deepEqual(result.parts.map(p=>p.data),[spirit.data,avatar.data,entry.data]);
  assert.equal(result.title,h.work.title);
  assert.equal(result.cover,h.work.cover);
});

test('P21 旧角色只有头像引用，更新不静默加装独立头像部件',async t=>{
  const h = await fixture(t,[spirit]);
  assert.equal((await h.publish()).parts.length,1);
});

test('P21 角色混装替换头像、停用项或不同角色头像自动使用组合页，保留原目标和顺序',async t=>{
  const disabled = {kind:'entry',...target,op:'disable',name:'目标',data:null};
  const h = await fixture(t,[spirit,disabled,{...avatar,...target}],'spirit');
  assert.equal(h.active(),'file');
  const saved = await h.publish();
  assert.deepEqual(saved.parts.map(p=>[p.kind,p.op,p.targetKey,p.data]),[
    ['spirit','add',null,spirit.data],['entry','disable',target.targetKey,null],['avatar','replace',target.targetKey,avatar.data],
  ]);
  h.work.parts = [spirit,{...avatar,data:{...avatar.data,roleName:'另一位',image:second}}];
  assert.equal((await h.render()).active(),'file');
  h.work.parts = [spirit,{...entry,data:{...entry.data,strategy:{type:'vectorized',keys:[]}}}];
  assert.equal((await h.render()).active(),'file');
});

test('P21 组合编辑不把替换头像误配为新增，不折叠同图不同变体',async t=>{
  const first = {...avatar,...target};
  const other = {...avatar,data:{...avatar.data,variant:'另一个变体'}};
  const h = await fixture(t,[entry,first,other]);
  assert.equal(h.active(),'file');
  const result = await h.publish();
  assert.deepEqual(result.parts.map(p=>[p.kind,p.op,p.data]),[
    ['entry','add',entry.data],['avatar','replace',first.data],['avatar','add',other.data],
  ]);
  assert.equal(result.parts[1].targetKey,first.targetKey);
  assert.equal(result.parts[1].targetHash,first.targetHash);
});

test('P21 草稿记住开始编辑时的版本，恢复过期草稿不上传、不借用新版 revision',async t=>{
  const h = await fixture(t,[entry]);
  const doc = h.save();
  assert.equal(doc.state.baseRevision,4);
  h.work.revision = 5;
  const stale = await h.render();
  await stale.restore();
  await stale.publish();
  assert.deepEqual(h.posts,[]);
  assert.equal(stale.save().state.baseRevision,4);
});

test('3.4 旧草稿冲突提供加载最新版入口，只在玩家点击时清除当前旧草稿',async t=>{
  const h=await fixture(t,[entry]);
  h.save();h.work.revision++;
  const stale=await h.render();
  await stale.restore();
  assert.match(stale.root.html,/加载线上最新版（放弃本地旧草稿）/);
  assert.equal(h.store.size,1);assert.deepEqual(h.posts,[]);
  let next;
  history.replaceState=(_,__,url)=>{next=url};
  stale.root.querySelector('#btnLoadLatest').fire('click');await tick();
  assert.equal(next,'/w/prev/edit');assert.equal(h.store.size,0);
  assert.deepEqual(h.posts,[]);
});

test('3.4 发布时收到线上版本冲突，也提供同一加载入口并保留旧稿',async t=>{
  const h=await fixture(t,[entry]);
  globalThis.fetch=async()=>Response.json({error:'package-conflict',message:'版本冲突'},{status:409});
  await h.publish();
  assert.match(h.root.html,/加载线上最新版（放弃本地旧草稿）/);
  assert.deepEqual(h.posts,[]);
});

test('发布中继续写入新字，回执只确认已送出的版本，当前编辑继续保留',async t=>{
  const h=await fixture(t,[entry]),slow=Promise.withResolvers();
  let navigated;
  history.pushState=(_,__,url)=>{navigated=url};
  globalThis.fetch=async()=>slow.promise;
  await h.publish();
  const field=h.root.querySelector('#customTag');
  field.value='发布中补写的新标签';
  h.root.querySelector('#btnAddTag').fire('click');
  slow.resolve(Response.json({id:'prev',version:3,revision:5}));
  await tick();
  assert.equal(navigated,undefined);
  const latest=JSON.parse([...h.store.values()].at(-1));
  assert.ok(latest.state.tags.includes('发布中补写的新标签'));
  assert.equal(latest.state.baseRevision,5);
  let next;
  globalThis.fetch=async (_,{body})=>{next=JSON.parse(body);return Response.json({id:'prev',version:4,revision:6})};
  await h.publish();
  assert.equal(next.revision,5);
  assert.equal(h.store.size,0);
  assert.equal(navigated,'/w/prev');
});

test('发布收到 HTML、缺作品 ID 或不同作品 ID 均保留当前稿',async t=>{
  const h=await fixture(t,[entry]);
  for(const raw of ['<html>登录页面</html>',{}, {id:'other'},{id:' '}]){
    globalThis.fetch=async()=>typeof raw==='string'?new Response(raw):Response.json(raw);
    await h.publish();
    assert.equal(h.store.size,1);
  }
});

test('网页请求卡在连接或读取正文均能在 15 秒内退出，200 错页不当成成功',async t=>{
  await fixture(t,[entry]);
  const {api}=await import('../web/js/lib/api.js');
  globalThis.fetch=async()=>new Response('<html>错误页面</html>');
  await assert.rejects(api('/api/me'),/JSON/);
  let expire,signal;
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{assert.ok(ms>=12000 && ms<=15000);expire=fn;return 0});
  for (const stage of ['fetch','body']){
    const late=Promise.withResolvers();
    globalThis.fetch=async(_,opts)=>{signal=opts.signal;return stage==='fetch'?late.promise:{ok:true,json:()=>late.promise}};
    const result=api('/api/me');
    await tick();
    expire();await assert.rejects(result,/超时/);
    assert.equal(signal.aborted,true);
    late.resolve(Response.json({}));
  }
});

test('3.4 站内对话框支持多行粘贴、明确提交和取消，框外返回保持未确认',async t=>{
  await fixture(t,[entry]);
  const {actionDialog}=await import('../web/js/lib/dom.js');
  const dlg=new Element();
  dlg.showModal=()=>{dlg.open=true};dlg.close=()=>{dlg.open=false;dlg.fire('close')};
  dlg.replaceChildren=()=>{dlg.innerHTML=''};dlg.setAttribute=()=>{};
  document.querySelector=selector=>selector==='#loginDialog'?dlg:null;
  const pending=actionDialog({title:'举报作品',input:'原因',action:'举报'});
  assert.equal(dlg.open,true);assert.match(dlg.html,/<textarea/);
  dlg.querySelector('textarea').value='第一行\n第二行';
  dlg.querySelector('form').fire('submit');
  assert.equal(await pending,'第一行\n第二行');assert.equal(dlg.open,false);
  for(const close of [()=>dlg.querySelector('[data-cancel]').onclick(),()=>dlg.close()]){
    const cancel=actionDialog({title:'撤回作品',message:'<作者标题>',action:'撤回'});
    assert.match(dlg.html,/&lt;作者标题&gt;/);
    close();assert.equal(await cancel,null);
  }
});

test('P21 无版本号的旧本机草稿不能悄悄覆盖新稿，当前版本草稿仍可正常更新',async t=>{
  const h = await fixture(t,[entry]);
  const doc = h.save();
  const key = [...h.store.keys()][0];
  delete doc.state.baseRevision;
  h.store.set(key,JSON.stringify(doc));
  const old = await h.render();
  await old.restore();
  await old.publish();
  assert.deepEqual(h.posts,[]);
  doc.state.baseRevision = h.work.revision;
  h.store.set(key,JSON.stringify(doc));
  const current = await h.render();
  await current.restore();
  assert.equal((await current.publish()).revision,4);
});

test('P22 收尾 详情显示随档词条数和音轨用途，旧作品仍可预览', async t => {
  const {work} = await fixture(t, [entry]);
  work.parts = [
    {ord:3,kind:'save',data:{draft:{extraLore:[{title:'社团'},{enabled:false}]}}},
    {ord:4,kind:'save',data:{draft:{}}},
    {ord:6,kind:'audio',data:{kind:'bgm',name:'窗边',id:'window',usage:'雨后 <黄昏>',hash:image,ext:'mp3'}},
    {ord:9,kind:'audio',data:{kind:'se',name:'风声',id:'wind',hash:image,ext:'mp3'}},
  ];
  const {renderWork} = await import('../web/js/views/work.js');
  const root = new Element();
  const buttons = ['6','9'].map(toggleCode => ({dataset:{toggleCode}}));
  root.querySelectorAll = k => k === '[data-toggle-code]' ? buttons : [];
  document.getElementById = k => Object.assign(root.querySelector(k), {hasChildNodes:()=>false});
  await renderWork(root,work.id,{});
  assert.ok(root.html.includes('2 条'));
  for (const b of buttons) b.onclick();
  assert.match(root.querySelector('partCode_6').html,/雨后 &lt;黄昏&gt;/);
  assert.doesNotMatch(root.querySelector('partCode_9').html,/undefined|适用场景/);
});

test('作品下载完成后立即解锁，计数接口等待中也能继续操作',async t=>{
  const {work}=await fixture(t,[{...entry,ord:0}]);
  const {renderWork}=await import('../web/js/views/work.js');
  const root=new Element(), stats=Promise.withResolvers(),fetch=globalThis.fetch;
  let count=0;
  globalThis.fetch=async(url,init)=>{
    if(url.endsWith('/bundle'))return Response.json({work,parts:work.parts});
    if(url.endsWith('/downloaded')){count++;return stats.promise}
    return fetch(url,init);
  };
  document.createElement=()=>({click(){},remove(){}});
  document.body={appendChild(){}};
  await renderWork(root,work.id,{});
  const direct=root.querySelector('#btnDownloadWork');
  direct.fire('click');await tick();
  stats.resolve(Response.json({}));
  assert.equal(count,1);
  assert.equal(direct.disabled,false);
});
