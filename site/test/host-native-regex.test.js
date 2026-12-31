import assert from 'node:assert/strict';
import test from 'node:test';
import { createStHost } from '../entry/src/host.js';
import { regexFromTavern } from '../shared/formats.js';

function setup() {
  const row = (id, mode) => ({
    id, scriptName:'同名', disabled:false, findRegex:'/x/', replaceString:'保留', trimStrings:['!'],
    placement:[2,1,5,9], substituteRegex:mode, runOnEdit:true, markdownOnly:false, promptOnly:true,
    minDepth:0, maxDepth:3, extension:{custom:id},
  });
  const original = [row('one',2), row('two',1), row('changed',0)];
  const char = {avatar:'约战.png',data:{extensions:{regex_scripts:structuredClone(original)}}};
  const ctx = {characterId:0,characters:[char],groupId:null,
    writeExtensionFieldBulk:()=>assert.fail('不调用无时限的批量写入接口')};
  const fetch=async (url,init)=>{
    assert.equal(url,'/api/characters/merge-attributes');
    const {avatar,data:{extensions}}=JSON.parse(init.body);
    assert.equal(avatar,'约战.png');assert.ok(init.signal);
    assert.deepEqual(Object.keys(extensions),['regex_scripts']);
    return {ok:true};
  };
  const current = () => char.data.extensions.regex_scripts;
  const helper = {
    getTavernRegexes:() => current().map(regexFromTavern),
    async replaceTavernRegexes(list) {
      // 酒馆助手 4.13.1 的 from_tavern_regex 总是设置 substituteRegex=0，无法回传扩展字段。
      await ctx.writeExtensionField(0,'regex_scripts', list.map(item=>({
        id:item.id,scriptName:item.script_name,replaceString:item.replace_string,disabled:!item.enabled,
        placement:[1,2,5],substituteRegex:0,
      })));
    },
  };
  return {host:createStHost({SillyTavern:{getContext:()=>ctx},TavernHelper:helper,fetch}),current,original,ctx,helper};
}

test('P21 按 ID 调序和新增正则时保留原生字段，只停用的行只改 disabled', async () => {
  const {host,current,original} = setup();
  const [one,two,changed] = await host.getCharRegexes();
  await host.saveCharRegexes([{...two,enabled:false},one,{...changed,replace_string:'新内容'},
    {...one,id:'new',source:{reasoning:true,slash_command:true},destination:{prompt:true,display:true}}]);
  const saved = current();
  assert.deepEqual(saved[0],{...original[1],disabled:true});
  assert.deepEqual(saved[1],original[0]);
  assert.equal(saved[2].replaceString,'新内容');
  assert.deepEqual(saved[3].placement,[3,6]);
  assert.equal(saved[3].substituteRegex,0);
  assert.equal(saved[3].markdownOnly,true);
  assert.equal(saved[3].promptOnly,true);
});

test('P21 正则写入拒绝群聊和切卡后残留的旧脚本', async () => {
  for (const mode of ['group','avatar']) {
    const {host,current,original,ctx} = setup();
    const rows = await host.getCharRegexes();
    if (mode === 'group') ctx.groupId = 0;
    else ctx.characters[0].avatar = '别的角色.png';
    await assert.rejects(host.saveCharRegexes(rows.slice(1)),/角色|群聊/);
    assert.deepEqual(current(),original);
  }
});

test('P21 切卡后原工坊不能给新角色写世界书、绑定或脚本', async () => {
  const {host,ctx,helper} = setup();
  const writes = [];
  helper.replaceWorldbook = (...args)=>writes.push(args);
  helper.getCharacterWorldbookNames = ()=>({primary:'乙',additional:['原绑定']});
  helper.rebindCharacterWorldbooks = (...args)=>writes.push(args);
  helper.replaceScriptTrees = (...args)=>writes.push(args);
  ctx.characters[0].avatar = '另一个角色.png';
  await assert.rejects(host.saveWorldbook('乙',[]), /角色/);
  await assert.rejects(host.bindAdditionalBook('新书'), /角色/);
  await assert.rejects(host.unbindAdditionalBook('原绑定'), /角色/);
  await assert.rejects(host.saveCharScripts([]), /角色/);
  assert.deepEqual(writes,[]);
});

test('P21 宿主取回未改行时若已经切卡，不把原卡正则写入新角色', async () => {
  const {host,ctx,helper,current,original} = setup();
  const rows = await host.getCharRegexes();
  helper.getTavernRegexes = async () => {
    ctx.characters[0].avatar = '另一张卡.png';
    return rows;
  };
  await assert.rejects(host.saveCharRegexes(rows.slice(1)),/角色/);
  assert.deepEqual(current(),original);
});
