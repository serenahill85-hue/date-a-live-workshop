import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, lineDiff } from '../web/js/lib/line-diff.js';
import { selectBundle } from '../web/js/lib/bundle.js';

test('下载在传入宿主文档挂载后点击，移除锚点、延后释放网址',async()=>{
  const {downloadBlob}=await import('../web/js/lib/download.js');
  const events=[];let later;
  const host={
    document:{
      createElement:tag=>({click(){events.push(['click',tag,this.href,this.download])},remove(){events.push('remove')}}),
      body:{appendChild:()=>events.push('append')},
    },
    URL:{createObjectURL:()=> 'blob:test',revokeObjectURL:u=>events.push(u)},
    setTimeout(fn,ms){assert.ok(ms>=1500);later=fn},
  };
  downloadBlob(new Blob([]),'作品.json',host);
  assert.deepEqual(events,['append',['click','a','blob:test','作品.json'],'remove']);
  later();assert.equal(events.at(-1),'blob:test');
});

test('网页比对逐行标出增删，并能按原顺序恢复新旧正文', () => {
  assert.deepEqual(diffLines('a\r\nb\nc', 'a\r\nd\nc'), [[' ', 'a'], ['-', 'b'], ['+', 'd'], [' ', 'c']]);
  for (const [a, b] of [
    ['', '新条目'], ['a\nb', 'a'], ['a\nb', 'b\na\nb\n'], ['x\n'.repeat(1200), 'y\n'.repeat(1200)],
  ]) {
    const rows = diffLines(a, b);
    assert.equal(rows.filter(([op]) => op !== '+').map(r => r[1]).join('\n'), a);
    assert.equal(rows.filter(([op]) => op !== '-').map(r => r[1]).join('\n'), b);
  }
  const shared = '相同\n'.repeat(40);
  const html = lineDiff(shared + '<img>', shared + '<iframe>');
  assert.match(html, /展开 38 行相同内容/);
  assert.match(html, /&lt;img&gt;/);
  assert.doesNotMatch(html, /<img>|<iframe>/);
  assert.match(html, /ws-change del/);
  assert.match(html, /ws-change add/);
});

test('勾选下载的自包含包不夹带未选部件的图音，完整下载保留原包', () => {
  const bundle = {
    work: { id: 'example', cover: 'i2' },
    parts: [
      { ord: 3, kind: 'standee', data: { images: { normal: 'i1', smile: 'i3' } } },
      { ord: 7, kind: 'scene', data: { day: 'i2' } },
      { ord: 8, kind: 'audio', data: { hash: 'a1' } },
    ],
    images: { i1: 'one', i2: 'two', i3: 'three' }, audio: { a1: 'audio' },
  };
  const subset = selectBundle(bundle, [3, 8], (_, data) => Object.values(data.images || {}));
  assert.deepEqual(subset.images, { i1: 'one', i3: 'three' });
  assert.deepEqual(subset.audio, { a1: 'audio' });
  assert.equal(subset.work.cover, undefined);
  assert.equal(selectBundle(bundle, [3, 7, 8]), bundle);
});

test('发布台处理手机预设时，解析、草稿部件与试装包都只保留白名单', async t => {
  // Node 测试将网页的 /shared/ 静态根映射到真实源码，复用实际上传模块。
  const { registerHooks } = await import('node:module');
  const resolveShared = registerHooks({ resolve(specifier, context, next) {
    return next(specifier.startsWith('/shared/') ? new URL('..' + specifier, import.meta.url).href : specifier, context);
  } });
  t.after(() => resolveShared.deregister());
  const { localFileParser } = await import('../web/js/lib/studio-file.js');
  const { studioMedia, normalizeSubmission } = await import('../web/js/lib/studio-media.js');
  const media = studioMedia();
  const parse = localFileParser(media);
  await assert.rejects(media.hydrate({
    parts:[{kind:'sticker',data:{image:'1'.repeat(64)}}],
  }, {fromCard:true}), /没有读到所选素材/);
  const raw = {
    name: '聊天预设',
    prompts: [{ id:'main', role:'system', content:'自然聊天', apiKey:'private-value' }],
    baseUrl:'https://private.invalid', serviceAccount:{ private_key:'private-value' },
  };
  for (const doc of [raw, { parts:[{ kind:'phone_preset', data:{ name:'我的预设', preset:raw } }] }]) {
    const result = await parse(new File([JSON.stringify(doc)],'phone.json'));
    assert.equal(result.items[0].kind,'phone_preset');
    const bundle = await media.bundleForTrial(normalizeSubmission({title:'一份预设', parts:result.items}), 'local:sample');
    assert.equal(bundle.parts[0].data.preset.prompts[0].content,'自然聊天');
    assert.doesNotMatch(JSON.stringify([result,bundle]), /private-value|private\.invalid|serviceAccount|apiKey/);
    assert.equal(bundle.work.id, 'local:sample');
  }
});

test('离开发布台会立即保存文字与配置，更新旧作与全新草稿互不覆盖，并可清空', async t => {
  const { studioDrafts } = await import('../web/js/lib/studio-draft.js');
  const values = new Map();
  const old = new Map();
  for (const [key, value] of Object.entries({
    localStorage: {setItem:(k,v) => values.set(k,v), removeItem:k => values.delete(k),
      getItem:k => values.get(k), key:i => [...values.keys()][i], get length() { return values.size; }},
    window: new EventTarget(), document: new EventTarget(),
  })) {
    old.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{value,configurable:true});
  }
  t.after(() => {
    for (const [k,descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis,k,descriptor);
      else delete globalThis[k];
    }
  });
  const el = Object.assign(new EventTarget(),{ isConnected:true, querySelector:()=>null });
  const current = { trialId:'local:trial', activeTab:'spirit', spiritForm:{ name:'甲' }, tags:['奇遇'] };
  const media = {files:new Map(),clear(){}};
  const draft = studioDrafts(el,null,media,()=>current);
  const edit = studioDrafts(el,'work',media,()=>current);
  draft.queue();
  current.spiritForm.name = '甲改';
  el.dispatchEvent(new Event('ws-leave'));
  const [saved] = draft.list();
  assert.deepEqual(await draft.restore(saved),current);
  assert.equal(edit.list().length,0);
  draft.clear(current.trialId);
  assert.equal(draft.list().length,0);
});
