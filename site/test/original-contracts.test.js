import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEntry, normalizeSave, normalizeSpirit } from '../shared/parts.js';
import { buildAiPrompt } from '../shared/ai-protocol.js';
import { parseUpload } from '../server/formats.js';
import { workPartHash } from '../server/original.js';
import { MEDIA_ORIGINS } from '../shared/media-origins.js';
import { REPLACE_ONLY_ENTRY_NAMES } from '../shared/card-catalog.js';
import { BUILTIN_CGS } from '../shared/cg-catalog.js';

test('原件比对区分元数据、正文和主副触发词的修改', () => {
  const name = '[地点] 五河家';
  const entryHash = e => workPartHash('entry', e);
  const e = normalizeEntry({ name, content: '一\n二', key: ['五河家'], keysecondary: ['琴里'] });
  assert.notEqual(workPartHash('entry', e), workPartHash('entry', { ...e, groupWeight: 23 }));
  for (const edit of [
    { content: '一\n二 ' }, { content: '一\n\n二' },
    { strategy: { ...e.strategy, keys: ['学校'] } },
    { strategy: { ...e.strategy, keys_secondary: { keys: [] } } },
  ]) assert.notEqual(entryHash({ ...e, ...edit }), entryHash(e));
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

test('v1.9 四糸乃常规图与 SP 均能从目录取到地址，拆开的侦探社条目受保护',()=>{
  const rows=BUILTIN_CGS.filter(e=>e.roleKey==='yoshino');
  assert.equal(rows.filter(e=>e.kind==='cg').length,22);
  assert.equal(rows.filter(e=>e.kind==='sp').length,8);
  assert.equal(new Set(rows.map(e=>e.url)).size,30);
  assert.ok(rows.every(e=>e.url.startsWith(MEDIA_ORIGINS.cdn + 'panel/cg/yoshino-')));
  assert.ok(!REPLACE_ONLY_ENTRY_NAMES.has('[角色][魔术侦探·时崎狂三] 侦探社相关人物'));
  for(const name of ['栖空边茉莉花','亚矢','永劫寺玲门','永劫寺弥宽','抚原杀月','黑乃']){
    assert.ok(REPLACE_ONLY_ENTRY_NAMES.has('[角色][魔术侦探·时崎狂三] '+name));
  }
});
