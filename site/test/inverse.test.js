import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUpload } from '../server/formats.js';
import {
  normalizeSpirit, normalizeSave, partBrief, workHashInput, INVERSE_FIELDS, INVERSE_TIERS, POWER_TIERS,
} from '../shared/parts.js';
import { buildAiPrompt, WORKSHOP_SCHEMA } from '../shared/ai-protocol.js';
import { upsertLibrarySpirit, loadSpiritLibrary } from '../entry/src/spirits.js';

const shadow = {
  demon: '暮钟', demonAbility: '让声音消失', inverseDress: '黑纱',
  inversePersonality: '沉默寡言', inverseTrigger: '最后一段录音被抹去', demonLimit: '遗失一段记忆',
  startForm: 'inverse', inversePowerTier: 'SSS',
};
const profile = { name: '朝雾', ability: '保存旋律', angel: '回声钟', dress: '白裙', powerTier: 'S', ...shadow };
const check = s => { for (const [k,v] of Object.entries(shadow)) assert.equal(s[k],v,k); };
const upload = data => parseUpload(Buffer.from(JSON.stringify(data)),'sample.json');

test('精灵包、单角色 JSON 与发布档案保留两种形态，单填任一项反转设定也可导入', () => {
  for (const payload of [profile, [profile], {format:'约战精灵包',version:1,spirits:[profile]}]) {
    const [p] = upload(payload).spirits;
    check(p);
    assert.equal(p.angel,profile.angel);
    assert.equal(p.powerTier,'S');
    assert.equal(p.dress,'白裙');
    assert.equal(partBrief('spirit',p).demon,shadow.demon);
    assert.equal(partBrief('spirit',p).startForm,'inverse');
    assert.deepEqual(normalizeSpirit(p),p);
  }
  for (const [key,label] of Object.entries(INVERSE_FIELDS)) {
    assert.equal(upload({name:'晚晴',[key]:shadow[key]}).spirits[0][key],shadow[key]);
    assert.equal(upload({姓名:'晚晴',[label]:shadow[key]}).spirits[0][key],shadow[key]);
  }
  const chinese = upload({姓名:'晚晴',魔王:'暮钟',开局形态:'反转状态',反转战力:'SS'}).spirits[0];
  assert.equal(chinese.startForm,'inverse');
  assert.equal(chinese.inversePowerTier,'SS');
  assert.equal(chinese.demon,'暮钟');
});

test('工作台旧值无需重写，E 至 S 仍属常态，反转只接受 SS 和 SSS', () => {
  const legacy = normalizeSpirit({name:'晚晴',ability:'转录',angel:'回声钟 / 魔王〈暮钟〉'});
  assert.equal(legacy.angel,'回声钟 / 魔王〈暮钟〉');
  for (const k of [...Object.keys(INVERSE_FIELDS),'inversePowerTier','startForm']) assert.ok(!Object.hasOwn(legacy,k));
  const invalid = normalizeSpirit({...legacy,startForm:'unknown',powerTier:'SSS',inversePowerTier:'S'});
  assert.deepEqual(invalid,legacy);
  assert.equal(workHashInput('spirit',legacy),workHashInput('spirit',invalid));
  assert.equal(POWER_TIERS.includes('SSS'),false);
  assert.deepEqual(INVERSE_TIERS,['','SS','SSS']);
  const latent = normalizeSpirit({...profile,startForm:'normal'});
  assert.equal(latent.demon,shadow.demon);
  assert.equal(latent.startForm,undefined);
  assert.notEqual(workHashInput('spirit',latent), workHashInput('spirit',normalizeSpirit(profile)));
});

test('开局存档保留玩家和三名 NPC 的独立设定，禁止反转字段中的模板指令', () => {
  const draft = {schemaVersion:8,gender:'女',world:'shido-in',playerKind:'custom',
    playerSpirit:{...profile,name:'{{user}}'},customSpirits:[1,2,3].map(i=>({...profile,name:'旅人'+i,id:'oc-'+i}))};
  const source = structuredClone(draft);
  const save = normalizeSave({name:'夜路',draft});
  const reloaded = upload({format:'约战开局存档',saves:[save]}).saves[0];
  assert.equal(reloaded.draft.playerSpirit.name,'{{user}}');
  check(reloaded.draft.playerSpirit);
  assert.equal(reloaded.draft.customSpirits.length,3);
  reloaded.draft.customSpirits.forEach(check);
  assert.deepEqual(source,draft);
  for (const k of Object.keys(INVERSE_FIELDS)) {
    assert.throws(()=>normalizeSpirit({...profile,[k]:'{{bad}}'}),/模板/);
    assert.throws(()=>normalizeSave({draft:{...draft,playerSpirit:{...profile,[k]:'<%bad'}}}),/模板/);
    assert.throws(()=>normalizeSpirit({...profile,[k]:{bad:true}}),/文字/);
  }
  assert.throws(()=>normalizeSpirit({...profile,demon:'名'.repeat(49)}),/上限/);
  assert.throws(()=>normalizeSpirit({...profile,demonAbility:'声'.repeat(4001)}),/上限/);
});

test('工坊安装和本地角色库更新都保留反转字段，改回常态再保存不会残留旧值',async()=>{
  const store=new Map();
  const host={win:{},readGlobalVar:key=>store.get(key),writeGlobalVar:async(key,v)=>store.set(key,v),notifyCardChanged(){}};
  const item = upload(profile).spirits[0];
  await upsertLibrarySpirit(host,item,{workId:'sample',workVersion:1});
  await upsertLibrarySpirit(host,item);
  assert.equal(loadSpiritLibrary(host).length,2);
  for (const entry of loadSpiritLibrary(host)) check(entry.spirit);
  await upsertLibrarySpirit(host,{name:profile.name,angel:'金钟',ability:'报时'});
  const list=loadSpiritLibrary(host);
  assert.equal(list.length,2);
  check(list.find(s=>s.source==='workshop').spirit);
  const local=list.find(s=>s.source==='local').spirit;
  assert.equal(local.demon,undefined);
  assert.equal(local.startForm,undefined);
});

test('工坊 AI 生成协议公开可选字段并声明常态默认值',()=>{
  const prompt=buildAiPrompt('spirit');
  for (const k of Object.keys(shadow)) {
    assert.ok(Object.hasOwn(WORKSHOP_SCHEMA.spiritPack.spirits[0],k));
    assert.ok(prompt.includes(k));
  }
  assert.match(prompt,/默认为 "normal"/);
});

test('动态席位开局模板完整往返，第四位以后的敏感字段和重复 ID 仍受检查',()=>{
  const draft={gender:'女',world:'shido-in',playerKind:'existing',openingSpirit:'oc-13',
    customSpirits:Array.from({length:7},(_,i)=>({...profile,id:'oc-'+(i*2+1),name:'朝雾'+i}))};
  const save=normalizeSave({name:'远行',draft});
  const reloaded=upload({format:'约战开局存档',saves:[save]}).saves[0].draft;
  assert.deepEqual(reloaded.customSpirits.map(p=>p.id),draft.customSpirits.map(p=>p.id));
  assert.equal(reloaded.openingSpirit,'oc-13');
  reloaded.customSpirits.forEach(check);
  const duplicate=structuredClone(draft);duplicate.customSpirits[6].id='oc-1';
  assert.throws(()=>normalizeSave({draft:duplicate}),/标识重复/);
  const malformed=structuredClone(draft);malformed.customSpirits[6].demon='{{bad}}';
  assert.throws(()=>normalizeSave({draft:malformed}),/模板/);
  const missing=structuredClone(draft);delete missing.customSpirits[4].id;
  const preserved=normalizeSave({draft:missing}).draft;
  assert.equal(new Set(preserved.customSpirits.map(x=>x.id)).size,7);
  assert.equal(preserved.customSpirits[2].id,'oc-5');
  assert.equal(preserved.customSpirits[6].id,'oc-13');
});

test('P22 开局作品保留玩家和世界补充原文，发布时沿用本局词条的脚本限制',()=>{
  const draft={world:'none',gender:'男',playerSupplement:'{{user}} 在海边长大。\n',worldSupplement:'小镇空置多年。'};
  const saved=normalizeSave({name:'小镇',draft});
  const actual=upload({format:'约战开局存档',saves:[saved]}).saves[0].draft;
  for (const key of ['playerSupplement','worldSupplement']) {
    assert.equal(actual[key],draft[key]);
    assert.throws(()=>normalizeSave({draft:{...draft,[key]:'<% bad %>'}}),/模板|脚本/);
  }
});

test('P22 发布、下载和再导入开局作品保留本局词条，不带编辑器私有字段，旧模板仍能读取',()=>{
  const lore={uid:1100000012,slot:12,title:'渡口',keys:['渡口','/舟{1,3}/i'],content:'  {{user}} 留下了纸条。\n',constant:false,enabled:false};
  const draft={world:'none',gender:'女',extraLore:[{...lore,localId:'不要分享'}, {title:'雾',content:'山里起雾了',constant:true}]};
  const save=normalizeSave({name:'渡口',draft});
  const copy=upload({format:'约战开局存档',saves:[save]}).saves[0].draft;
  assert.deepEqual(copy.extraLore[0],lore);
  assert.equal(copy.extraLore[1].enabled,true);
  assert.equal(copy.extraLore[1].uid,1100000001);
  assert.deepEqual(copy.extraLore[1].keys,[]);
  assert.ok(draft.extraLore[0].localId);
  assert.deepEqual(normalizeSave({draft:{world:'none',gender:'女'}}).draft.extraLore,[]);
  for(const unsafe of [{title:'<% bad %>'},{keys:['{{setvar::x::1}}']},{content:'<script>void 0</script>'}])
    assert.throws(()=>normalizeSave({draft:{...draft,extraLore:[{...lore,...unsafe}]}}),/模板|脚本/);
});
