import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkshopOverlay} from '../entry/src/ui.js';

function overlay(t,onOfflineAction) {
  const listeners = new Map(), elements = [];
  function element() {
    const node = {
      style:{setProperty(){}}, setAttribute(){}, classList:{add(){},remove(){},contains(){return false;}},
      addEventListener(){}, remove(){}, attachShadow(){return {append(){}};}, querySelector: element,querySelectorAll:()=>[]
    };
    elements.push(node);return node;
  }
  const document = {
    body:{appendChild(){}}, createElement:element, querySelectorAll:()=>[],
    addEventListener(name,f){listeners.set(name,f);},
    removeEventListener(name,f){if(listeners.get(name)===f) listeners.delete(name);}
  };
  const view=createWorkshopOverlay({win:{document}},{siteOrigin:'https://workshop.invalid',onOfflineAction});
  t.after(()=>view.destroy());
  view.open();view.markConnected();
  return {view,listeners,elements};
}

test('本地应急管理在读取主书挂起时 15 秒解锁，允许再次点击',async t=>{
  const later=setTimeout;let alarm,calls=0;
  const {view}=overlay(t,async()=>{if(++calls===1)return new Promise(()=>{})});
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(ms===15_000){alarm=fn;return 0}
    return later(fn,ms,...args);
  });
  view.open({offline:true});
  assert.equal(calls,1);
  assert.ok(alarm);alarm();await new Promise(setImmediate);
  view.open({offline:true});assert.equal(calls,2);
});

test('原生壳覆盖层收到返回键后只向弹窗端口通知一次',t=>{
  const {view}=overlay(t),messages=[];
  view.setDialogOpen(true,{postMessage:x=>messages.push(x),close(){messages.push('close')}});
  assert.equal(view.back(),true);assert.equal(view.isOpen(),true);
  assert.deepEqual(messages,[{ns:'dal-workshop',dir:'back'},'close']);
  assert.equal(view.back(),true);assert.equal(view.isOpen(),false);
});

test('工坊浮层在普通面板之上，给酒馆原生弹窗留出空间',t=>{
  const {elements}=overlay(t);
  const levels = [...(elements[0].style.cssText+elements[1].textContent).matchAll(/z-index:\s*(\d+)/g)].map(m=>+m[1]);
  assert.ok(levels.length>=2 && levels[0]>5200 && Math.max(...levels)<9999);
});

test('工坊文档快捷键让出组合键和已处理的 Esc，关闭后解绑',t=>{
  const {listeners,view}=overlay(t);
  for (const flag of ['altKey','ctrlKey','metaKey','defaultPrevented']) {
    listeners.get('keydown')({key:'Escape',[flag]:true,stopImmediatePropagation(){assert.fail(flag);},preventDefault(){assert.fail(flag);}});
    assert.equal(view.isOpen(),true);
  }
  listeners.get('keydown')({key:'Escape',stopImmediatePropagation(){},preventDefault(){}});
  assert.equal(view.isOpen(),false);
  view.destroy();assert.equal(listeners.size,0);
});
