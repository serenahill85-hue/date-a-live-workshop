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
    history:{pushState(){}},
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
