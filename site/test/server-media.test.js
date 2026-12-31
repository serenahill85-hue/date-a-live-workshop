import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { WORKSHOP_SCHEMA } from '../shared/ai-protocol.js';
import { MAX_AUDIO_BYTES, isAudioFile } from '../shared/audio.js';
import { MEDIA_ORIGINS } from '../shared/media-origins.js';
import { BUILTIN_AVATARS } from '../shared/card-catalog.js';
import { analyzeCode } from '../shared/codeflags.js';
import { compareParsedUpload, originalPartsIndex } from '../shared/compare.js';
import { parseJsonUpload } from '../shared/formats.js';
import { GAL_AUDIO_SLOTS, GAL_LOCATIONS } from '../shared/gal-catalog.js';
import {
  compileStoryEntry, formatRegexDiff, KINDS, normalizePart, partImageHashes, PartError, resolveWorkSections,
} from '../shared/parts.js';
import { parseUpload } from '../server/formats.js';
import { importOriginal } from '../server/original.js';
import { sha256 } from '../server/util.js';
import { workshop } from './server-fixture.js';

// 只构造容器识别头，不分发任何歌曲。
function oggHeader(codec) {
  const isOpus = codec === 'opus';
  const size = isOpus ? 19 : 30;
  const bytes = Buffer.alloc(28 + size);
  bytes.write('OggS');
  bytes[26] = 1;
  bytes[27] = size;
  bytes.write(isOpus ? 'OpusHead' : '\x01vorbis', 28, 'latin1');
  bytes[37] = 2;
  return bytes;
}

function mp3Header(size = 417) {
  const bytes = Buffer.alloc(size);
  bytes.set([0xff, 0xfb, 0x90, 0xc4]);
  return bytes;
}

const rawPreset = () => ({
  name: '轻便私聊', baseUrl: 'omit-me',
  preset: {
    prompts: [{ id: 'main', content: '可自由选择。', headers: { secret: 'omit-me' }, position: { type: 'relative', user: 'omit-me' },
      material: { mode: 'custom', messages: [{ role: 'user', content: '示例', endpoint: 'omit-me' }] } }],
    prompts_unused: [{ id: 'test', apiKey: 'omit-me' }], nativePromptSettings: { apiBase: 'omit-me' },
    nativePrompts: [{ apiKey: 'omit-me' }], google_service_account: { private_key: 'omit-me' },
  },
});

test('14 类同源契约、预设白名单、主题数据与奇遇编译在浏览器及服务端一致', () => {
  assert.equal(KINDS.length, 14);
  assert.deepEqual(Object.keys(WORKSHOP_SCHEMA.kindOps), KINDS);
  assert.equal(resolveWorkSections(KINDS.map(kind => ({ kind }))).sections.length, 6);
  assert.ok(GAL_AUDIO_SLOTS.some(row => row.kind === 'se' && row.id === 'heartbeat'));
  assert.ok(GAL_AUDIO_SLOTS.some(row => row.kind === 'bgm' && row.id === 'daily_warm'));
  assert.ok(GAL_LOCATIONS.some(row => row.id === 'raizen-2-4'));
  const data = normalizePart('phone_preset', rawPreset());
  assert.ok(!JSON.stringify(data).includes('omit-me'));
  assert.equal(data.preset.prompts[0].material.messages[0].content, '示例');
  assert.deepEqual(normalizePart('phone_preset', data), data);
  assert.deepEqual(parseJsonUpload(rawPreset()).extras[0].data, data);
  const secret = rawPreset();
  secret.preset.prompts[0].content = 'baseURL=https://example.org/private';
  assert.throws(() => normalizePart('phone_preset', secret), PartError);
  const theme = normalizePart('theme', {
    name: '晚风', css: 'url(no)', mode: '???', accent: 'red; background:url(no)', mask: 0,
  });
  assert.equal(theme.mode, 'auto');
  assert.equal(theme.mask, 0);
  assert.equal('css' in theme, false);
  assert.match(theme.accent, /^#[a-f0-9]{6}$/i);
  assert.throws(() => normalizePart('theme', { chat: 'https://example.org/image.webp' }), PartError);
  const story = { title: '雨伞', location: '学校、后门', character: '十香', stage: '熟络', time: '傍晚', weather: '雨天', setting: '临时下雨', choices: '借伞\n等雨停' };
  const entry = compileStoryEntry(story);
  assert.deepEqual(entry.strategy.keys, ['学校', '后门']);
  assert.deepEqual(entry.strategy.keys_secondary.keys, ['十香']);
  assert.equal(entry.name, '[奇遇] 雨伞');
  assert.match(entry.content, /熟络.*傍晚.*雨天/);
  assert.equal(compileStoryEntry({ title: '随缘' }).strategy.keys[0], '随缘');
  assert.throws(() => compileStoryEntry({ ...story, choices: '<script>bad()</script>' }), PartError);
  assert.throws(() => normalizePart('scene', { name: '见面地点', day: 'a'.repeat(64), atmosphere: '{{setvar::a::b}}' }), PartError);
  const save = normalizePart('save', { name: '初见', draft: {
    gender: '男', world: 'none', customSpirits: [{ name: '云城', ability: '风', avatar: 'avatar:' + 'a'.repeat(64) }],
  } });
  assert.deepEqual(partImageHashes('save', save), ['a'.repeat(64)]);
  const pack = { parts: [{ kind: 'story_pack', data: story }, { kind: 'phone_preset', data: rawPreset() }] };
  const parsed = parseUpload(Buffer.from(JSON.stringify(pack)));
  assert.deepEqual(parsed, parseJsonUpload(pack));
  assert.deepEqual(compareParsedUpload(null, parsed).items.map(p => p.kind), ['story_pack', 'phone_preset']);
});

test('开局模板只随剧情模式发布所选章节与具体事件',()=>{
  const draft={gender:'男',world:'shido-in',routeStart:'main:m_v1',routeEvent:'m_v1:2:2'};
  const copy=anchor=>normalizePart('save',{name:'约会',draft:{...draft,anchor}}).draft;
  assert.equal(copy(true).routeEvent,draft.routeEvent);
  assert.equal(copy(false).routeEvent,undefined);
  assert.equal(copy(false).routeStart,undefined);
});

test('音频识别区分 Ogg Opus、Vorbis、MP3 和仅改名的文件，外链只允许 HTTPS', () => {
  assert.ok(isAudioFile(oggHeader('opus'), 'opus'));
  assert.ok(isAudioFile(oggHeader('opus'), 'ogg'));
  assert.ok(isAudioFile(oggHeader('vorbis'), 'ogg'));
  assert.ok(!isAudioFile(oggHeader('vorbis'), 'opus'));
  assert.ok(isAudioFile(mp3Header(), 'mp3'));
  const id3 = Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 0]);
  assert.ok(!isAudioFile(id3, 'mp3'));
  assert.ok(isAudioFile(Buffer.concat([id3, mp3Header()]), 'mp3'));
  assert.ok(!isAudioFile(mp3Header(MAX_AUDIO_BYTES + 1), 'mp3'));
  assert.ok(!isAudioFile(Buffer.from('OggS' + 'a'.repeat(50)), 'ogg'));
  const remote = normalizePart('audio', { url: 'https://example.org/a.ogg', id: 'daily_warm' });
  assert.equal(analyzeCode('audio', remote).flag, 'remote');
  for (const url of ['http://example.org/a.ogg', 'javascript:alert(1)', 'https://name:pass@example.org/path', 'https://example.org/file?key=private']) {
    assert.throws(() => normalizePart('audio', { url }), PartError);
  }
});

async function studio(t) {
  const context = await workshop(t);
  const { config, db, api } = context;
  const regex = { id: 'demo-rx', scriptName: '示例正则', findRegex: '/原文/g', replaceString: '替换文本', placement: [2] };
  importOriginal(db, {
    cardId: config.cardId, cardName: config.cardName, label: 'v2.0.5',
    card: { name: '工坊演练', data: {
      name: '工坊演练', first_mes: '', character_book: { entries: [
        { id: 265, comment: '[本局] 玩家资料', content: '保留' },
        { id: 11, comment: '原条目', content: '一行\n二行' },
      ] },
      extensions: { regex_scripts: [regex], tavern_helper: { scripts: [
        { id: 'sample', name: '一般脚本', content: '' }, { id: 'dal-workshop-v1', name: '工坊', content: '' },
      ] } },
    } },
  });
  const admin = await api('/api/auth/dev-login', { body: { name: '本机站长', role: 'admin' } });
  const { token, user } = await api('/api/auth/dev-login', { body: { name: '测试作者' } });
  const post = (path, body, status = 200) => api(path, { token, body, status });
  const image = async i => {
    const buf = readFileSync(join(config.staticRoot, BUILTIN_AVATARS[i].artPath));
    const { hash } = await post('/api/images?kind=standee', buf);
    return hash;
  };
  return { ...context, regex, admin, token, user, post, image };
}

test('七类作品上传、预设脱敏与自包含下载。按选项收集立绘差分、昼夜背景、壁纸与音频', async t => {
  const { api, post, base, image, db, config } = await studio(t);
  const [a, b, c, d] = await Promise.all([0, 1, 2, 3].map(image));
  const audio = await post('/api/audio?ext=opus', oggHeader('opus'));
  assert.equal(audio.hash, sha256(oggHeader('opus')));
  assert.deepEqual(readdirSync(join(config.dataDir, 'audio')), [audio.hash + '.opus']);
  const playback = await fetch(base + audio.url);
  assert.equal(playback.headers.get('content-type'), 'audio/ogg');
  assert.deepEqual(Buffer.from(await playback.arrayBuffer()), oggHeader('opus'));
  const parts = [
    { kind: 'standee', data: { character: '新月', images: { normal: a, shy: b }, anchors: { head: [34, 50], facePx: 26 } } },
    { kind: 'standee', data: { character: '新月', image: b, mode: 'cutin', triggers: ['降雪'], layout: 'banner' } },
    { kind: 'scene', data: { name: '中庭', day: a, dusk: c, night: d, aliases: '内院、庭院' } },
    { kind: 'audio', data: { id: 'abc', kind: 'se', hash: audio.hash, ext: 'opus' } },
    { kind: 'phone_preset', data: rawPreset() },
    { kind: 'sticker', data: { name: '围观', image: a, meaning: '期待' } },
    { kind: 'theme', data: { home: a, chat: b, accent: '#123456', css: 'omit-me' } },
    { kind: 'story_pack', data: { title: '奇遇一则', character: '新月', setting: '雨天偶遇' } },
    { kind: 'audio', data: { id: 'daily_warm', kind: 'bgm', url: 'https://example.org/song.ogg' } },
  ];
  const result = await post('/api/works', { title: '七部件联调', parts });
  const detail = await api('/api/works/' + result.id);
  assert.equal(detail.codeFlag, 'remote');
  assert.deepEqual(detail.sections, ['art', 'media', 'phone', 'save']);
  assert.deepEqual(detail.parts[8].remoteUrls, [parts[8].data.url]);
  assert.equal(detail.parts[0].data.anchors.facePx, 26);
  assert.equal(detail.parts[1].data.layout, 'banner');
  const bundle = await api(`/api/works/${result.id}/bundle`);
  assert.equal(bundle.parts.length, parts.length);
  assert.deepEqual(new Set(Object.keys(bundle.images)), new Set([a, b, c, d]));
  for (const [hash, data] of Object.entries({ ...bundle.images, ...bundle.audio })) {
    assert.equal(hash, sha256(Buffer.from(data, 'base64')));
  }
  assert.deepEqual(Object.keys(bundle.audio), [audio.hash]);
  for (const value of [detail, bundle, db.prepare('SELECT data FROM parts').all()]) {
    assert.ok(!JSON.stringify(value).includes('omit-me'));
  }
  const selected = await api(`/api/works/${result.id}/bundle?ords=0,4`);
  assert.deepEqual(selected.parts.map(p => p.kind), ['standee', 'phone_preset']);
  assert.deepEqual(selected.parts.map(p => p.ord), [0, 4]);
  assert.deepEqual(Object.keys(selected.images), [a, b]);
  assert.deepEqual(selected.audio, {});
  const sparse = await api(`/api/works/${result.id}/bundle?ords=7,3,3,,`);
  assert.deepEqual(sparse.parts, [bundle.parts[3], bundle.parts[7]]);
  assert.deepEqual(sparse.audio, bundle.audio);
  assert.deepEqual(sparse.images, {});
  const uploaded = await post('/api/parse', Buffer.from(JSON.stringify(bundle)));
  assert.deepEqual(uploaded.items.map(p => p.kind), parts.map(p => p.kind));
  const bad = data => post('/api/works', { title: '缺图', parts: [{ kind: 'standee', data }] }, 400);
  assert.equal((await bad({ character: '新月', images: { normal: a, rage: '9'.repeat(64) } })).error, 'missing-image');
});

test('音频限额覆盖文件体积与同一作品去重后的实际音频总量', async t => {
  const { api, post, user, admin } = await studio(t);
  await post('/api/audio?ext=mp3', Buffer.from('invalid-audio'), 400);
  await post('/api/audio?ext=wav', mp3Header(), 400);
  await post('/api/audio?ext=mp3', mp3Header(MAX_AUDIO_BYTES + 1), 413);
  await api(`/api/admin/users/${user.id}/upload-limit`, { token: admin.token, body: { mb: 1 } });
  await post('/api/audio?ext=mp3', mp3Header(1_100_000), 413);
  const first = await post('/api/audio?ext=mp3', mp3Header(580_000));
  const second = await post('/api/audio?ext=mp3', mp3Header(610_000));
  const track = (id, hash) => ({ kind: 'audio', data: { kind: 'se', id, hash, ext: 'mp3' } });
  await post('/api/works', { title: '重复使用', parts: [track('one', first.hash), track('two', first.hash)] });
  await post('/api/works', { title: '超出上限', parts: [track('one', first.hash), track('two', second.hash)] }, 413);
  await post('/api/works', { title: '缺音频', parts: [track('one', '0'.repeat(64))] }, 400);
});

test('精选不会被普通更新顶替。跨分区按作者、标签、类型和完整分级筛选，版本记录倒序可见', async t => {
  const { api, post, admin, user, image } = await studio(t);
  const part = { kind: 'story_pack', data: { title: '约会', location: '学校' } };
  const first = await post('/api/works', { title: '精选奇遇', tags: ['奇遇', '奇遇', '#雨天'], parts: [part] });
  const url = `/api/admin/works/${first.id}/featured`;
  await post(url, { featured: true }, 403);
  await api(url, { token: admin.token, body: { featured: true } });
  const parts = Array(6).fill(part).concat({ kind: 'cg', data: { roleName: '角色', title: '插画', rating: 'ecchi', image: await image(1) } });
  const second = await post('/api/works', { title: '混装', parts, tags: ['奇遇'], changelog: '首次' });
  await post(`/api/works/${second.id}/versions`, { revision: 1, parts, changelog: '第二版' });
  const works = await api('/api/works');
  assert.equal(works.items[0].id, first.id);
  assert.equal(works.items[0].featured, true);
  assert.deepEqual(works.items[0].tags, ['奇遇', '雨天']);
  assert.equal((await api('/api/works?tag=雨天&section=save')).total, 1);
  assert.equal((await api('/api/works?section=art&kind=story_pack')).total, 1);
  assert.equal((await api('/api/works?kind=story_pack&hideIntimate=1')).total, 1);
  const author = await api(`/api/users/${user.id}?tag=奇遇&hideIntimate=1`);
  assert.deepEqual(author.items.map(w => w.id), [first.id]);
  assert.equal((await api('/api/works?author=' + user.id)).total, 2);
  const history = await api('/api/works/' + second.id);
  assert.deepEqual(history.versions.map(v => [v.version, v.changelog]), [[2, '第二版'], [1, '首次']]);
  assert.deepEqual(history.tags, ['奇遇']);
  assert.equal(history.rating, 'ecchi');
  const managed = await api('/api/admin/overview', { token: admin.token });
  assert.equal(managed.works.find(w => w.id === first.id).featured, true);
  await api(url, { token: admin.token, body: { featured: false } });
  assert.equal((await api('/api/works?featured=1')).total, 0);
});

test('本地 JSON 比对与远端一致，保留正则行级原文且拒绝伪装成本局或工坊入口的替换', async t => {
  const { api, post, regex } = await studio(t);
  const index = originalPartsIndex((await api('/api/originals/current')).parts);
  const parse = raw => compareParsedUpload(index, parseJsonUpload(raw));
  assert.equal(parse(regex).unchangedSkipped, 1);
  const changed = { ...regex, replaceString: '改动' };
  const remote = await post('/api/parse', Buffer.from(JSON.stringify(changed)));
  assert.deepEqual(remote.items, parse(changed).items);
  const rx = { kind: 'regex', op: 'replace', targetKey: 'obsolete-id', targetAlt: regex.scriptName, data: remote.items[0].data };
  const pub = await post('/api/works', { title: '修订正则', parts: [rx] });
  const details = await api('/api/works/' + pub.id);
  assert.equal(details.parts[0].originalContent, formatRegexDiff(parseJsonUpload(regex).regexes[0]));
  const bad = part => post('/api/works', { title: '拦截', parts: [part] }, 400);
  await bad({ kind: 'entry', op: 'replace', targetKey: '原条目', data: { name: '[本局] 原创NPC 2' } });
  await bad({ kind: 'script', op: 'replace', targetKey: 'sample', data: { id: 'dal-workshop-v1', name: '普通脚本' } });
  assert.throws(() => parseJsonUpload({ entries: [{ uid: 269, comment: '改过名字', content: '玩家内容' }] }), PartError);
});

test('工坊和开场预览的图片与音频 CSP 均只使用同步来源，不放行全部 HTTPS',async t=>{
  const {mkdtempSync,rmSync,writeFileSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const staticRoot=mkdtempSync(join(tmpdir(),'dal-media-csp-'));
  t.after(()=>rmSync(staticRoot,{recursive:true,force:true}));
  for (const file of ['index.html','opening-preview.html']) writeFileSync(join(staticRoot,file),'test');
  const {base}=await workshop(t,{staticRoot});
  const origins=[...new Set(Object.values(MEDIA_ORIGINS).map(url=>new URL(url).origin))];
  for (const route of ['/','/opening-preview.html']) {
    const res=await fetch(base+route,{headers:{connection:'close'}});
    assert.equal(await res.text(),'test');
    const csp=res.headers.get('content-security-policy').split(';').map(s=>s.trim());
    for(const kind of ['img-src','media-src']) {
      const values=csp.find(s=>s.startsWith(kind+' ')).split(/\s+/).slice(1);
      assert.deepEqual(values.filter(s=>!["'self'",'blob:','data:'].includes(s)),origins);
    }
    assert.equal(csp.find(s=>s.startsWith('script-src ')).includes("'unsafe-inline'"), route!=='/');
  }
});
