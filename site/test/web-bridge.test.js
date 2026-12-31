import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

const tavernOrigin = 'http://127.0.0.1:8000';

async function loadBridge(t, origin = tavernOrigin) {
  const requests = [];
  let onMessage;
  const parent = {
    postMessage(message, target, ports) { requests.push({ message, target, ports }); },
  };
  const frame = {
    parent,
    addEventListener(type, listener) { if (type === 'message') onMessage = listener; else if(type==='keydown') this.keydown = listener; },
  };
  // Each import captures a fresh embed URL and its own request table.
  const previousWindow = globalThis.window;
  const previousLocation = globalThis.location;
  globalThis.window = frame;
  globalThis.location = new URL('https://workshop.example/?embed=1&st=' + encodeURIComponent(origin));
  t.after(() => {
    globalThis.window = previousWindow;
    globalThis.location = previousLocation;
    for (const request of requests) request.ports[0]?.close();
  });
  const { callHost } = await import('../web/js/lib/bridge.js?' + crypto.randomUUID());
  const emit = (source, senderOrigin, data) => onMessage({ source, origin: senderOrigin, data });
  return { parent, frame, emit, requests, callHost };
}

function response(request, result) {
  return { ns: 'dal-workshop', dir: 'res', id: request.message.id, ok: true, result };
}

test('每个请求在自己的回信端口接收一次，且仍使用精确宿主地址', async t => {
  const { callHost, requests } = await loadBridge(t);
  const first = callHost('status', {}, 1000);
  const second = callHost('status', {}, 1000);
  const [a, b] = requests;
  assert.equal(a.target, tavernOrigin);
  assert.equal(a.message.action, 'status');
  assert.notEqual(a.message.id, b.message.id);
  assert.equal(a.ports.length, 1);
  const closed = once(a.ports[0], 'close');
  a.ports[0].postMessage(response(b, '另一个请求'));
  a.ports[0].postMessage({ ...response(a, '格式错误'), ok: 'true' });
  b.ports[0].postMessage(response(b, 'second'));
  a.ports[0].postMessage(response(a, 'first'));
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second']);
  await closed;
});

test('旧卡兼容同源宿主或其直属脚本窗口的正常回信，拒绝其他来源', async t => {
  const { callHost, parent, frame, emit, requests } = await loadBridge(t);
  const pending = callHost('status', {}, 1000);
  const request = requests[0];
  const otherParent = {};
  const scriptWindow = { parent };
  const invalid = response(request, 'invalid');
  emit(scriptWindow, 'https://unrelated.example', invalid);
  emit({ parent: otherParent }, tavernOrigin, invalid);
  emit({ parent: scriptWindow }, tavernOrigin, invalid);
  emit(frame, tavernOrigin, invalid);
  emit(null, tavernOrigin, invalid);
  emit(scriptWindow, tavernOrigin, { ...invalid, id: 'unknown' });
  emit(scriptWindow, tavernOrigin, response(request, '1.8.0'));
  emit(scriptWindow, tavernOrigin, invalid);
  assert.equal(await pending, '1.8.0');
  const next = callHost('status', {}, 1000);
  emit(parent, tavernOrigin, response(requests[1], 'parent'));
  assert.equal(await next, 'parent');
});

test('超时后回收独立端口，旧回信不会落入重试请求', async t => {
  const { callHost, parent, emit, requests } = await loadBridge(t);
  const pending = callHost('status', {}, 10);
  const closed = once(requests[0].ports[0], 'close');
  await assert.rejects(pending, /等待酒馆响应超时/);
  await closed;
  const retry = callHost('status', {}, 1000);
  emit(parent, tavernOrigin, response(requests[0], 'late'));
  emit(parent, tavernOrigin, { ...response(requests[1], ''), ok: false, error: '读取失败' });
  await assert.rejects(retry, /读取失败/);
});

test('自定义协议通过独立端口接收兄弟沙箱回执，不能以空来源伪造', async t => {
  const { callHost, parent, emit, requests } = await loadBridge(t, 'tauri://localhost');
  const pending = callHost('status', {}, 1000);
  const request = requests[0];
  assert.equal(request.target, '*');
  assert.equal(request.ports.length,1);
  emit({ parent }, 'null', response(request, 'wrong sibling'));
  emit({ parent }, 'tauri://localhost', response(request, 'wrong sibling'));
  emit(parent, 'https://unrelated.example', response(request, 'wrong origin'));
  request.ports[0].postMessage(response(request,'tauri'));
  assert.equal(await pending, 'tauri');
});

test('原生壳的返回键通过弹窗专用回信端口到达，普通空来源消息没有权限关窗', async t=>{
  let closed=0;
  const old=globalThis.document;
  globalThis.document={querySelector:()=>({requestClose(){closed++}})};
  t.after(()=>{globalThis.document=old});
  const {callHost,requests}=await loadBridge(t,'tauri://localhost');
  const ready=callHost('dialogState',{open:true});
  const [req]=requests;
  req.ports[0].postMessage(response(req,true));
  await ready;
  const back=req.ports[1];
  assert.ok(back);
  const done=once(back,'close');
  back.postMessage({ns:'dal-workshop',dir:'back'});
  await done;
  assert.equal(closed,1);
});

test('返回只认父窗口及其来源匹配的直属脚本，原生壳的空来源仍限父窗口', async t => {
  let closed = 0;
  const original = globalThis.document;
  globalThis.document = { querySelector: () => ({ requestClose() { closed++; } }) };
  t.after(() => { globalThis.document = original; });
  const message = { ns: 'dal-workshop', dir: 'back' };
  const web = await loadBridge(t);
  const script = { parent:web.parent };
  web.emit(script, 'https://other.example', message);
  web.emit({parent:script}, tavernOrigin, message);
  assert.equal(closed, 0);
  web.emit(script, tavernOrigin, message);
  web.emit(web.parent, tavernOrigin, message);
  assert.equal(closed, 2);
  const native = await loadBridge(t, 'tauri://localhost');
  native.emit({parent:native.parent}, 'null', message);
  assert.equal(closed, 2);
  native.emit(native.parent, 'null', message);
  assert.equal(closed, 3);
});

test('P21 只暂停同来源同请求的计时，确认结束后继续用剩余时长', async t => {
  const { callHost, parent, emit, requests } = await loadBridge(t);
  const timers = new Map();
  let now = 0, serial = 0;
  t.mock.method(Date, 'now', ()=>now);
  t.mock.method(globalThis,'setTimeout',(fn, ms) => {
    timers.set(++serial,{fn,ms});
    return serial;
  });
  t.mock.method(globalThis,'clearTimeout', id => timers.delete(id));
  const action = callHost('migrateWorks',{},5000);
  const [req] = requests;
  const signal = {ns:'dal-workshop',dir:'confirm',id:req.message.id,waiting:true};
  const delays = () => [...timers.values()].map(x=>x.ms).sort((a,b)=>a-b);
  now = 1250;
  emit(parent,'https://example.invalid',signal);
  emit(parent,tavernOrigin,{...signal,id:'other'});
  assert.deepEqual(delays(),[5000]);
  emit(parent,tavernOrigin,signal);
  assert.deepEqual(delays(),[]);
  assert.equal(req.message.pauseForConfirmation,true);
  now += 120000;
  emit(parent,tavernOrigin,signal);
  emit(parent,tavernOrigin,{...signal,waiting:false});
  assert.deepEqual(delays(),[3750]);
  emit(parent,tavernOrigin,response(req,'已取消'));
  assert.equal(await action,'已取消');
  assert.deepEqual(delays(),[]);
});

test('P21 独立回信端口在确认等待期间收到取消也立即结束', async t => {
  const {callHost,requests} = await loadBridge(t);
  const action = callHost('uninstallWork',{},1000);
  const [req] = requests;
  const port = req.ports[0];
  port.postMessage({ns:'dal-workshop',dir:'confirm',id:req.message.id,waiting:true});
  port.postMessage(response(req,{cancelled:true}));
  assert.deepEqual(await action,{cancelled:true});
  assert.equal(req.message.pauseForConfirmation,true);
});

test('工坊嵌入页只响应单独的 Esc，带修饰键时不请求关闭',async t=>{
  const original={document:globalThis.document,MutationObserver:globalThis.MutationObserver};
  globalThis.document={getElementById:()=>null};
  globalThis.MutationObserver=class {};
  t.after(()=>Object.assign(globalThis,original));
  const {frame,requests}=await loadBridge(t);
  for (const mod of ['altKey','ctrlKey','metaKey']) {
    frame.keydown({key:'Escape',[mod]:true,preventDefault(){assert.fail(mod);}});
  }
  assert.equal(requests.length,0);
  frame.keydown({key:'Escape',preventDefault(){}});
  assert.equal(requests[0].message.action,'close');
  requests[0].ports[0].postMessage(response(requests[0],true));
  await once(requests[0].ports[0],'close');
});
