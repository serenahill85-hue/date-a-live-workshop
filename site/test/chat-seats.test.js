import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getSeats,changeSeat} from '../entry/src/seats.js';

// Simulate the panel's public API. No worldbook IO (even on failed writes).
function fixture() {
  const chat=[{}, {is_user:true,extra:{dal_opening:{id:'A',variableContext:{player:{name:'安'}}}}}];
  const ctx={characters:[{avatar:'约战.png'}],characterId:0,chatId:'A',chat,name1:'安'};
  const projection={primary:'主书',openingId:'A',seats:{},opening:[{uid:268,enabled:true,keys:['原有角色']}]};
  const calls=[];
  const state={角色:{}};
  const phone={getWorldbookProjection:()=>projection,beginVariableEdit:()=>({
    data: structuredClone(state), prepare(){calls.push('preflight');},
    async save(next,seats){
      calls.push('save');if(ctx.refuse) throw Error('聊天保存失败');
      state.角色=structuredClone(next.角色);projection.seats=structuredClone(seats);
    }
  })};
  const api={withBook(){assert.fail('不得打开共享世界书');},
    npcSlots(plan){
      return [267,268,269].map((uid,i)=>{
        const current=plan.seats[uid],slot=current||plan.opening.find(r=>r.uid===uid);
        return {slot:i+1,uid,current,name:slot?.enabled?slot.keys[0]:''};
      });
    }};
  ctx.saveWorldInfo=()=>assert.fail('不得写共享书或备份');
  ctx.POPUP_TYPE={CONFIRM:2};ctx.POPUP_RESULT={AFFIRMATIVE:1};
  ctx.callGenericPopup=async (content,type)=>{assert.equal(type,2);assert.match(content.textContent,/本局|移出/);return 1};
  const win={DALOpeningWorldbook:api,__DAL_PHONE_WORKSHOP__:phone,SillyTavern:{getContext:()=>ctx},
    document:{createElement:()=>({})},confirm:()=>assert.fail('沙箱内不可用')};
  const host={win,notifyCardChanged(){calls.push('notify');},
    readGlobalVar(){return [{libId:'local:澄',spirit:{name:'澄',aliases:'小澄',personality:'喜欢旧书'}}];}};
  return {host,ctx,phone,state,projection,calls};
}

test('工坊增减席位只随候选变量保存，不读取主书，不覆盖原有或已手改人物',async()=>{
  for(const primary of ['主书',null]){
    const {host,projection,state,calls}=fixture();projection.primary=primary;
    assert.deepEqual((await getSeats(host)).map(s=>s.name),['','原有角色','']);
    await assert.rejects(changeSeat(host,2,'local:澄'),/有人/);
    await assert.rejects(changeSeat(host,2,null),/只可/);
    await changeSeat(host,1,'local:澄');
    assert.equal(state.角色.澄.联系方式,true);
    assert.deepEqual(projection.seats[267].keys,['澄','小澄']);
    assert.equal((await getSeats(host))[0].removable,true);
    Object.assign(projection.seats[267],{content:'本局自定义设定',edited:{content:'本局自定义设定',keys:['澄','小澄']}});
    await changeSeat(host,1,null);
    assert.equal(state.角色.澄,undefined);assert.equal(projection.seats[267].enabled,false);
    await changeSeat(host,3,'local:澄');
    assert.equal(projection.seats[269].content,'本局自定义设定');
    assert.deepEqual(calls,Array(3).fill(['preflight','save','notify']).flat());
  }
});

test('换席取消、保存失败、确认时切聊天或切卡均不通知成功，拒绝群聊',async()=>{
  for(const kind of ['cancel','fail','chat','avatar','group','other page']) {
    const {host,ctx,state,projection,calls}=fixture();
    ctx.callGenericPopup=async()=>{
      if(kind==='chat') ctx.chatId='新聊天';
      if(kind==='avatar') ctx.characters[0].avatar='别的卡.png';
      if(kind==='group') ctx.groupId=0;
      if(kind==='other page') projection.openingId='新开局';
      return kind!=='cancel'?1:0;
    };
    ctx.refuse=kind==='fail';
    const result=changeSeat(host,1,'local:澄');
    if(kind==='cancel') assert.equal((await result).cancelled,true);
    else await assert.rejects(result,/保存失败|切换|已变化|群聊/);
    assert.deepEqual(state.角色,{});assert.deepEqual(projection.seats,{});
    assert.ok(!calls.includes('notify'));
  }
  const {ctx,host}=fixture();ctx.groupId=0;
  await assert.rejects(getSeats(host),/单人|群聊|切换/);
});

test('3.4 通讯录等待页内确认，取消和返回不写入，不调用 WebView 原生确认',async()=>{
  const {host,ctx,calls}=fixture(),decision=Promise.withResolvers();
  ctx.callGenericPopup=()=>decision.promise;
  const pending=changeSeat(host,1,'local:澄');
  await new Promise(setImmediate);assert.deepEqual(calls,[]);
  decision.resolve(null);
  assert.deepEqual(await pending,{cancelled:true});assert.deepEqual(calls,[]);
});

test('从角色库继续加入第四席并移出，保留当前聊天的高位席号，拒绝伪造席号',async()=>{
  const {host,projection,calls}=fixture();
  host.win.DALOpeningWorldbook.npcSlots=plan=>[
    {slot:1,uid:267,name:'第一位'},{slot:2,uid:268,name:'第二位'},{slot:3,uid:269,name:'第三位'},
    {slot:4,uid:1000000004,name:plan.seats[1000000004]?.enabled?'澄':'',current:plan.seats[1000000004]}];
  await changeSeat(host,4,'local:澄');
  const row=projection.seats[1000000004];
  assert.equal(row.enabled,true);assert.equal(row.slot,4);assert.equal(row.name,'澄');
  await changeSeat(host,4,null);
  assert.equal(projection.seats[1000000004].enabled,false);
  assert.equal(projection.seats[1000000004].slot,4);
  await assert.rejects(changeSeat(host,9999999,'local:澄'),/选择.*可用|席位.*变化/);
  assert.equal(calls.filter(x=>x==='save').length,2);
});
