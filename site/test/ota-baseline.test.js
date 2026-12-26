import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEntry, normalizeSave, normalizeSpirit } from '../shared/parts.js';
import { buildAiPrompt } from '../shared/ai-protocol.js';
import { parseUpload } from '../server/formats.js';
import { openDb } from '../server/db.js';
import {
  buildOriginalOtaDelta, checkOriginalOta, forgetOriginalCache, importOriginal,
  partHash, updaterOnly, workPartHash,
} from '../server/original.js';

const cardId = 'date-a-live';
const name = '[地点] 五河家';
const id = 'dal-workshop-v1';
const entryHash = e => partHash('entry', e);
const card = (version, content) => ({
  data: {
    name: '改过名的角色卡',
    character_version: version,
    character_book: { entries: [
      { id: 92, comment: name, content, keys: ['五河家'], secondary_keys: ['琴里'],
        extensions: { dal: { book_id: 'dal-card-worldbook', entry_id: 'HOME' } } },
      { id: 265, comment: '[本局] 玩家资料', content: '随存档变化' },
    ] },
    extensions: { tavern_helper: { scripts: [{ id, name: '工坊', content: '// ' + version }] } },
  },
});
function database(t) {
  const db = openDb(':memory:');
  t.after(() => { db.close(); forgetOriginalCache(); });
  return db;
}

test('OTA 核心指纹只看换行归一后的正文和主副触发词，模组投稿仍识别元数据', () => {
  const e = normalizeEntry({ name, content: '一\n二', key: ['五河家'], keysecondary: ['琴里'] });
  const local = { ...e, uid: 120, enabled: false, groupWeight: 23, triggers: ['normal'], caseSensitive: true,
    strategy: { ...e.strategy, scan_depth: 3 }, position: { ...e.position, depth: 6, order: 22 }, content: '一\r\n二\r\n\n' };
  assert.equal(entryHash(local), entryHash(e));
  assert.equal(entryHash({ content: '一\n二', keys: ['五河家'], secondary_keys: ['琴里'] }), entryHash(e));
  assert.notEqual(workPartHash('entry', e), workPartHash('entry', { ...e, groupWeight: 23 }));
  for (const edit of [
    { content: '一\n二 ' }, { content: '一\n\n二' },
    { strategy: { ...e.strategy, keys: ['学校'] } },
    { strategy: { ...e.strategy, keys_secondary: { keys: [] } } },
  ]) assert.notEqual(entryHash({ ...e, ...edit }), entryHash(e));
});

test('旧库全字段快照按正文重新比对，保留 v1.8.4 实卡和旧指纹识别', t => {
  const db = database(t);
  for (const [version, content] of [['1.9', '旧正文'], ['1.9.1', '新正文']]) {
    const { originalId } = importOriginal(db, { cardId, card: card(version, content) });
    const snap = JSON.parse(db.prepare('SELECT ota_json FROM originals WHERE id=?').get(originalId).ota_json);
    delete snap.edition;
    for (const e of snap.entries) e.hash = workPartHash('entry', e.data);
    db.prepare('UPDATE originals SET ota_json=? WHERE id=?').run(JSON.stringify(snap), originalId);
  }
  const hashes = hash => ({ entries: { [name]: hash } });
  const current = buildOriginalOtaDelta(db, cardId);
  const e = current.entries[0];
  assert.equal(current.entries.length, 1);
  assert.equal(e.hash, entryHash(e.data));
  assert.equal(current.original.edition, 'standard');
  for (const hash of [e.hash, workPartHash('entry', e.data)]) {
    assert.equal(buildOriginalOtaDelta(db, cardId, hashes(hash)).entries.length, 0);
  }
  const previous = { ...e.data, content: '旧正文\r\n', groupWeight: 42 };
  // v1.8.4 普通版主书 UID 92，未作为原版登记进此临时数据库。
  const historical = '0da908ae50e69d91b8b2e8b5ce0a6466ad8ffbb2db6c12f74eb03e93414190e2';
  for (const hash of [entryHash(previous), historical]) {
    const report = checkOriginalOta(db, cardId, { cardVer: '1.9.1', hashes: hashes(hash) });
    assert.equal(report.driftCounts.outdatedOfficialEntries, 1);
    assert.equal(report.driftCounts.userModifiedEntries, 0);
    const delta = buildOriginalOtaDelta(db, cardId, hashes(hash));
    assert.equal(delta.entries[0].likelyUserModified, false);
    assert.ok(delta.entries[0].knownHashes.includes(hash));
  }
  const edited = buildOriginalOtaDelta(db, cardId, hashes(entryHash({ ...previous, content: '自己写的' })));
  assert.equal(edited.entries[0].likelyUserModified, true);
});

test('旧入口明确上报零条时先引导恢复，未附带世界书指纹时仍可查版本和下载完整包', t => {
  const db = database(t);
  importOriginal(db, {cardId,card:card('1.9.4','普通版')});
  const cardVer = '1.9.3';
  const hashes = {layoutVersion:1, layoutPatch:1, entryHashVersion:2, entries:{},scripts:{[id]:'old'}};
  const blocked = checkOriginalOta(db,cardId,{cardVer,hashes});
  assert.equal(blocked.hasUpdate,false);
  assert.equal(blocked.bookUnavailable,true);
  assert.match(blocked.blockedReason,/0 条.*备份.*导入角色卡的世界书/);
  assert.throws(()=>buildOriginalOtaDelta(db,cardId,{...hashes,cardVer}),/导入角色卡的世界书/);
  assert.equal(checkOriginalOta(db,cardId,{cardVer}).hasUpdate,true);
  assert.ok(buildOriginalOtaDelta(db,cardId,{}).entries.length);
  hashes.entries[name]='old-entry';
  assert.equal(checkOriginalOta(db,cardId,{cardVer,hashes}).hasUpdate,true);
  assert.equal(buildOriginalOtaDelta(db,cardId,{...hashes,cardVer}).original.cardVersion,'1.9.4');
});

test('1.9.1 旧入口先收更新器，普通版包保护 Gal 试玩，2.0 合流包允许两边升级', t => {
  const db = database(t);
  importOriginal(db, { cardId, card: card('1.9.3', '普通版') });
  const delta = buildOriginalOtaDelta(db, cardId);
  const old = { cardVer: '1.9.1', layoutVersion: 1, layoutPatch: 1 };
  const panelOnly = { scripts: { 'dal-panel-terminal-v2': '6d249391eab398afcf316425e47fefc949073a21946332565dceac406b861a7a' } };
  assert.equal(updaterOnly(delta, panelOnly).original.cardVersion, '1.8.6');
  const step = updaterOnly(delta, old);
  assert.equal(step.updaterOnly, true);
  assert.equal(step.targetVersion, '1.9.3');
  assert.equal(step.original.cardVersion, '1.9.1');
  assert.deepEqual(step.scripts.map(s => s.id), [id]);
  assert.deepEqual(step.entries, []);
  assert.equal(updaterOnly(delta, { ...old, entryHashVersion: 2 }), delta);
  const clients = [
    { cardVer: '1.8.1-gal' },
    { edition: 'gal-trial' },
    // 旧试玩入口只上报哈希，不含版本。
    { scripts: { 'dal-panel-terminal-v2': 'aeaeeca37afd168b6f5083c3ce0d35cd69ac48181af0dc11dc9d2a2e63464d13' } },
  ];
  for (const client of clients) {
    const status = checkOriginalOta(db, cardId, { cardVer: client.cardVer, hashes: client });
    assert.equal(status.hasUpdate, false);
    assert.match(status.blockedReason, /v2\.0/);
    assert.throws(() => buildOriginalOtaDelta(db, cardId, client), /v2\.0/);
  }
  const unified = card('2.0', '合流版');
  unified.data.character_book.entries.push({ id: 291, comment: '[演出] Gal剧场演出', content: '保留',
    extensions: { dal: { book_id: 'dal-card-worldbook', entry_id: 'GAL-ACT-PROTOCOL' } } });
  importOriginal(db, { cardId, card: unified });
  for (const client of [old, ...clients]) {
    const bundle = buildOriginalOtaDelta(db, cardId, client);
    assert.equal(bundle.original.edition, 'unified');
    assert.ok(!bundle.retired.some(e => e.uid === 291));
  }
});

test('原创精灵包和开局允许酒馆称呼，保留危险脚本与其他模板指令拦截', () => {
  const background = '{{user}} 和 {{char}} 分别记作 <user> 和 <char>。';
  const spirit = { name: '晴音', background, inverseTrigger: '与 {{user}} 重逢' };
  const parsed = parseUpload(Buffer.from(JSON.stringify({ format: '约战精灵包', spirits: [spirit] })), 'test.json');
  assert.equal(parsed.spirits[0].background, background);
  const save = normalizeSave({ name: '午后', draft: { gender: '女', world: 'none', customSpirits: [spirit] } });
  assert.equal(save.draft.customSpirits[0].inverseTrigger, spirit.inverseTrigger);
  assert.match(buildAiPrompt('spirit'), /\{\{user\}\}/);
  for (const extra of ['<script>1</script>', '<img onerror="x()">', '<% x %>', '{{setvar::a::b}}']) {
    assert.throws(() => normalizeSpirit({ ...spirit, background: background + extra }), /脚本|模板/);
  }
});

test('顺序或深度单独变化也能升级，旧入口先收脚本，已到目标值不重发', t => {
  const db = database(t);
  const phone = '[通讯] 小手机往来';
  const add = (version, order, depth) => {
    const c = card(version, '不变的正文');
    const row = c.data.character_book.entries[0];
    Object.assign(row, { id: 285, comment: phone, insertion_order: order });
    Object.assign(row.extensions, { position: 4, depth });
    importOriginal(db, { cardId, card: c });
  };
  add('2.0.2', 3385, 1);
  const entry = buildOriginalOtaDelta(db, cardId).entries[0];
  const old = { layoutVersion: 1, layoutPatch: 2, entryHashVersion: 2, entries: { [phone]: entry.hash } };
  for (const [version, order, depth] of [['2.0.3',3386,1], ['2.0.4',3385,2]]) {
    add(version, order, depth);
    const cardVer = '2.0.2';
    const delta = hashes => buildOriginalOtaDelta(db, cardId, { ...hashes, cardVer });
    assert.equal(updaterOnly(delta(old), old).updaterOnly, true);
    const hashes = { ...old, positions: { [phone]: [3385,1] } };
    const bundle = delta(hashes);
    assert.equal(updaterOnly(bundle, hashes), bundle);
    assert.equal(bundle.entries.length, 1);
    assert.equal(bundle.entries[0].positionOnly, true);
    assert.deepEqual(bundle.entries[0].previousPosition, [3385,1]);
    assert.equal(checkOriginalOta(db,cardId,{cardVer,hashes}).driftCounts.outdatedOfficialEntries, 1);
    hashes.positions[phone] = [order,depth];
    assert.equal(delta(hashes).entries.length, 0);
    assert.equal(checkOriginalOta(db,cardId,{cardVer:version,hashes}).hasUpdate, false);
    assert.equal(buildOriginalOtaDelta(db,cardId,{...hashes,cardVer:'1.8.9'}).entries.length, 0);
  }
});

test('热更后 MVU 自行登记快捷按钮或玩家隐藏按钮，不会反复提示重新同步', t => {
  const db = database(t);
  const scriptId = 'dal-mvu-loader-v1';
  const make = version => {
    const c = card(version,'正文');
    c.data.extensions.tavern_helper.scripts.push({id:scriptId, name:'MVU',content:'// '+version,
      button:{enabled:true,buttons:['重新处理变量','重试额外模型解析'].map(name=>({name,visible:true}))}});
    importOriginal(db, {cardId,card:c});
    return buildOriginalOtaDelta(db,cardId);
  };
  const before = make('2.0.2'), after = make('2.0.3');
  const entry = before.entries[0], old=before.scripts.find(s=>s.id===scriptId);
  const local = structuredClone(old.data);
  local.enabled=false;
  local.button.buttons[0].visible=false;
  local.button.buttons.push({name:'增量校正额外模型解析',visible:false},{name:'自定义按钮',visible:true});
  assert.equal(partHash('script',local),old.hash);
  const hashes = {entries:{[name]:entry.hash},scripts:{[scriptId]:old.hash}};
  const update = buildOriginalOtaDelta(db,cardId,{...hashes,cardVer:'2.0.2'});
  const patch = update.scripts.find(s=>s.id===scriptId);
  const installed = {...local,...patch.data};
  assert.equal(installed.enabled,false);
  assert.deepEqual(installed.button,local.button);
  assert.equal(installed.content,after.scripts.find(s=>s.id===scriptId).data.content);
  hashes.scripts[id]=after.scripts.find(s=>s.id===id).hash;
  hashes.scripts[scriptId]=partHash('script',installed);
  assert.equal(checkOriginalOta(db,cardId,{cardVer:'2.0.3',hashes}).hasUpdate,false);
  assert.equal(buildOriginalOtaDelta(db,cardId,{...hashes,cardVer:'2.0.3'}).scripts.length,0);
  assert.notEqual(partHash('script',{...installed,content:'旧正文'}),patch.hash);
});

test('只升级脚本且全书编号不变时不触发整书重写，移号、缺失和老入口仍带目录', t => {
  const db = database(t);
  for (const version of ['2.0.2','2.0.3']) importOriginal(db,{cardId,card:card(version,'同一正文')});
  const full = buildOriginalOtaDelta(db,cardId);
  const client = {cardVer:'2.0.2',layoutVersion:1,layoutPatch:2,entryHashVersion:2,
    entries:{[name]:full.entries[0].hash},uidByName:{[name]:92},scripts:{[id]:'old'}};
  const small = buildOriginalOtaDelta(db,cardId,client);
  assert.equal(small.layout,undefined);
  assert.equal(small.retired,undefined);
  assert.equal(small.scripts.length,1);
  for(const changes of [{uidByName:{[name]:111}},{uidByName:{}},{layoutPatch:1},{entries:{[name]:'changed'}}]) {
    const delta = buildOriginalOtaDelta(db,cardId,{...client,...changes});
    assert.deepEqual(delta.layout,full.layout);
  }
});
