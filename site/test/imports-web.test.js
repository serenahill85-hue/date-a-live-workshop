import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

globalThis.window = { parent: {}, addEventListener() {} };
globalThis.document = { addEventListener() {}, querySelector() {} };
globalThis.location = new URL('https://workshop.example/imports?embed=1&st=http://localhost:8000');

const {renderImports} = await import('../web/js/views/imports.js');
const before = {bookName:'主书 A',cardVer:'2.1.0'};

// 模拟已导入页真正渲染出的控件、点击与端口，不绕开网页端桥接。
async function page(status, handle) {
  const controls = new Map();
  const container = {
    set innerHTML(html) {
      this.html = html;
      controls.clear();
      for (const [,clearWork] of html.matchAll(/data-clear-work="([^"]+)"/g)){
        controls.set('[data-clear-work]',{dataset:{clearWork}});
      }
      for (const [, id] of html.matchAll(/id="(\w+)"/g)) {
        controls.set('#' + id, { id, addEventListener(event, fn) { this[event] = fn; },
          dataset: id === 'localBundleFile' ? { book: html.match(/data-book="([^"]+)"/)?.[1] } : {},
          replaceWith(node) { controls.set('#' + id, node); },
        });
      }
    },
    querySelector(key) { return controls.get(key); },
    querySelectorAll(keys) {
      return keys.split(',').map(k => controls.get(k)).filter(Boolean); },
  };
  const app = {
    hostStatus: status, async refreshHostStatus() {},
  };
  window.parent.postMessage = (msg, origin, [port]) => {
    const result = handle(msg, app);
    if (result) port.postMessage({ ns: 'dal-workshop', dir: 'res', id: msg.id, ok: true, result });
    port.close();
  };
  await renderImports(container, app);
  return container;
}

test('刷新本书时保持文件读取和勾选，主书切换时丢弃待导入内容', async () => {
  const status = { ...before, capabilities: { local:true } };
  const view = await page(status, () => ({ok:true}));
  const file = view.querySelector('#localBundleFile');
  const preview = view.querySelector('#localBundlePreview');
  const app = { hostStatus:status, async refreshHostStatus() {} };
  await renderImports(view, app);
  assert.equal(view.querySelector('#localBundleFile'), file);
  assert.equal(view.querySelector('#localBundlePreview'), preview);
  app.hostStatus = { ...status, bookName:'主书 B' };
  await renderImports(view, app);
  assert.notEqual(view.querySelector('#localBundleFile'), file);
  assert.notEqual(view.querySelector('#localBundlePreview'), preview);
});


test('P21 已导入页送出跨版来源与当前书名，逐件显示失败原因，缺备份时可仅清记录',async()=>{
  const calls = [];
  const status = {...before,management:{migration:{source:'主书旧版',count:2},missingBackups:['custom']},
    installed:{custom:{workId:'custom',title:'组合作品',local:true}}};
  const view = await page(status, ({action,payload})=>{
    calls.push({action,payload});
    return action==='migrateWorks' ? {count:1,failures:['额外设定 · 同名手改']} : {cancelled:true};
  });
  assert.match(view.html,/一键迁移同步上一版作品/);
  assert.match(view.html,/仅清记录/);
  await view.querySelector('#btnMigrateWorks').click();
  assert.match(view.html,/额外设定 · 同名手改/);
  await view.querySelector('[data-clear-work]').onclick();
  assert.deepEqual(calls,[
    {action:'migrateWorks',payload:{bookName:'主书 A',source:'主书旧版'}},
    {action:'clearRecord',payload:{bookName:'主书 A',workId:'custom'}},
  ]);
});

test('P21 作品查新在首页展示后启动，慢回信不挡浏览，切页后不通知旧宿主',async()=>{
  const { showHome } = await import('../web/js/lib/work-updates.js');
  const calls = [];
  let ready,resolveWork,stale=false;
  const ctx = {
    async refreshHostStatus(){calls.push('read');return {installed:{
      x:{workId:'x',version:4},local:{workId:'local:mine',version:1,local:true},
    }};},
    isRouteStale:()=>stale, onUpdates:()=>calls.push('updates'),
  };
  const draw = () => new Promise(resolve=>{ready=()=>{calls.push('rendered');resolve();};});
  const job = showHome(ctx,draw,async (path,{body})=>{
    calls.push('check');
    assert.equal(path,'/api/works/check-updates');
    assert.deepEqual(body.items,[{workId:'x',version:4}]);
    return new Promise(resolve=>{resolveWork=resolve;});
  });
  assert.deepEqual(calls,[]);
  ready();
  await job;
  await setImmediate();
  assert.deepEqual(calls,['rendered','read','check']);
  stale=true;
  resolveWork({updates:[{workId:'x',latestVersion:5}]});
  await setImmediate();
  assert.deepEqual(calls,['rendered','read','check']);
});

test('我的作品和管理页分别显示作者撤回与管理员下架，更新、恢复入口不混用',async t=>{
 const {authState}=await import('../web/js/lib/auth.js');
 const works=['published','withdrawn','removed'].map(status=>({id:status,status,title:'作品',removedReason:'<重审>',downloads:0,version:1}));
 authState.user={role:'user'};t.after(()=>{authState.user=null;authState.works=[];authState.likes=[]});
 t.mock.method(globalThis,'fetch',async url=>Response.json(String(url).includes('overview') ?
  {works,users:[],reports:[],maxUploadCeilingMb:10,defaultMaxUploadMb:1}:{user:authState.user,works,likes:[]}));
 const view=await page(null,()=>({}));
  await setImmediate();
  const published=view.querySelector('#myPublished').innerHTML;
  assert.match(published,/作者撤回/);assert.match(published,/管理员下架/);assert.match(published,/&lt;重审&gt;/);
  assert.doesNotMatch(published,/removed\/edit/);assert.match(published,/withdrawn\/edit/);
 const {renderAdmin}=await import('../web/js/views/admin.js');
 await renderAdmin(view);
 assert.match(view.html,/作者撤回/);assert.match(view.html,/管理员下架/);
 assert.match(view.html,/data-restore-work="removed"/);assert.doesNotMatch(view.html,/data-restore-work="withdrawn"/);
});

test('创作者资料读取尚未返回时，已导入页仍能立即展示本机管理入口',async t=>{
  const {authState}=await import('../web/js/lib/auth.js'), me=Promise.withResolvers();
  authState.user={role:'user'};t.after(()=>{authState.user=null});
  t.mock.method(globalThis,'fetch',async url=>url==='/api/me'?me.promise:Response.json({updates:[]}));
  let visible;
  const rendering=page({...before,installed:{one:{title:'离线作品',workId:'one',local:true}}},()=>({}))
    .then(v=>{visible=v.html});
  await setImmediate();
  me.resolve(Response.json({user:authState.user,works:[],likes:[]}));
  assert.match(visible,/离线作品/);
  await rendering;
});

test('工坊帮助区分本局专属词条与跨存档原生世界书',async()=>{
 const text=await (await import('node:fs/promises')).readFile(new URL('../web/js/views/guide.js',import.meta.url),'utf8');
 assert.match(text,/本局专属词条.*当前聊天/);assert.doesNotMatch(text,/新建的世界书条目会写入共享主书/);
 assert.match(text,/开局模板/);assert.doesNotMatch(text,/读取存档|约战开局备份/);
});

test('已导入页批量同步遇到卡死也在 15 秒内归还控制权',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({updates:[]}));
  const v=await page({...before,installed:{one:{workId:'one',title:'演示'}}},()=>({cancelled:true}));
  const timers=[],old=setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{timers.push(ms);return old(fn,ms,...args)});
  await v.querySelector('#btnReinstallAll').click();
  assert.ok(timers.includes(15_000));assert.ok(timers.every(ms=>ms<=15_000));
});
