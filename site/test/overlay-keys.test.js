import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkshopOverlay} from '../entry/src/ui.js';

function overlay(t) {
  const listeners = new Map(), elements = [];
  function element() {
    const node = {
      style:{setProperty(){}}, setAttribute(){}, classList:{add(){},remove(){},contains(){return false;}},
      addEventListener(){}, remove(){}, attachShadow(){return {append(){}};}, querySelector: element
    };
    elements.push(node);return node;
  }
  const document = {
    body:{appendChild(){}}, createElement:element, querySelectorAll:()=>[],
    addEventListener(name,f){listeners.set(name,f);},
    removeEventListener(name,f){if(listeners.get(name)===f) listeners.delete(name);}
  };
  const view=createWorkshopOverlay({win:{document}},{siteOrigin:'https://workshop.invalid'});
  t.after(()=>view.destroy());
  view.open();view.markConnected();
  return {view,listeners,elements};
}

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
