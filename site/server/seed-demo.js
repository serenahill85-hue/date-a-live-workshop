// 本地预览种子脚本：自动导入《约会大作战P-v1.6.json》原版基准，并预置 8 件精选样板作品（全部采用卡内内置高清精灵立绘与原画）。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_AVATARS, BUILTIN_MAP_COVERS, BUILTIN_SPIRITS } from '../shared/card-catalog.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { storeWebpSync } from './images.js';
import { currentOriginal, importOriginal } from './original.js';
import { now, randomId } from './util.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');
const repoRoot = resolve(siteRoot, '..');

async function main() {
  const forceReseed = process.argv.includes('--force');
  const config = loadConfig({ devLogin: true, dataDir: process.env.DATA_DIR || join(siteRoot, 'data') });
  const db = openDb(join(config.dataDir, 'dalcygf.db'));

  const v17Path = join(repoRoot, '完整卡', '约会大作战P-v1.7 (1).json');
  const baseCardPath = existsSync(v17Path) ? v17Path : join(repoRoot, '约会大作战P-v1.6.json');
  if (!currentOriginal(db, config.cardId) && existsSync(baseCardPath)) {
    const card = JSON.parse(readFileSync(baseCardPath, 'utf8'));
    const label = existsSync(v17Path) ? 'v1.7.0' : 'v1.6.0';
    const res = importOriginal(db, {
      cardId: config.cardId,
      cardName: config.cardName,
      label,
      note: '原版基准卡',
      card,
      dataDir: config.dataDir,
    });
    console.log(`[seed] 已导入原版基准 ${label}：`, res.counts);
  }

  const existingCount = db.prepare('SELECT COUNT(*) AS n FROM works WHERE card_id = ?').get(config.cardId).n;
  if (existingCount > 0 && !forceReseed) {
    console.log(`[seed] 数据库已有 ${existingCount} 件作品，跳过重复注入（可加 --force 重置样板）。`);
    db.close();
    return;
  }
  if (forceReseed && existingCount > 0) {
    db.exec('DELETE FROM parts; DELETE FROM work_versions; DELETE FROM likes; DELETE FROM download_dedup; DELETE FROM reports; DELETE FROM works_fts; DELETE FROM works;');
  }

  const pickArtBuf = relWebp => readFileSync(join(siteRoot, 'web', relWebp.replace(/^\//, '')));
  const findAvatar = roleName => BUILTIN_AVATARS.find(a => a.roleName === roleName)?.artPath || BUILTIN_AVATARS[0].artPath;
  const findPortrait = roleName => BUILTIN_SPIRITS.find(s => s.name === roleName)?.previewArt || BUILTIN_MAP_COVERS[0];

  const avKurumi = storeWebpSync(config.dataDir, pickArtBuf(findAvatar('时崎狂三')));
  const avYoshino = storeWebpSync(config.dataDir, pickArtBuf(findAvatar('冰芽川四糸乃')));
  const avTohka = storeWebpSync(config.dataDir, pickArtBuf(findAvatar('夜刀神十香')));
  const cgKurumi = storeWebpSync(config.dataDir, pickArtBuf(findPortrait('时崎狂三')));
  const cgTohka = storeWebpSync(config.dataDir, pickArtBuf(findPortrait('夜刀神十香')));

  const { server } = createApp(config, db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const loginRes = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '拉塔托斯克档案馆' }),
  }).then(r => r.json());
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${loginRes.token}` };

  db.prepare("UPDATE users SET role = 'admin' WHERE name = '拉塔托斯克档案馆'").run();

  const samples = [
    {
      title: '时崎狂三 · 魔术侦探与私服约会图集',
      summary: '收录灵装、侦探风衣与午后约会插画，导入后双写酒馆磁盘与小手机相册缓存，随好感阶段自动演出。',
      cover: findPortrait('时崎狂三'),
      intro: '演示零侵入双写图片桥接：导入后同时落盘至酒馆本地图片目录与浏览器 IndexedDB 缓存，无需改核心脚本即可在正文插画与小手机朋友圈相册查看。',
      dl: 342, lk: 128,
      parts: [
        { kind: 'avatar', op: 'add', data: { roleName: '时崎狂三', variant: '魔术侦探', image: avKurumi.hash } },
        {
          kind: 'cg', op: 'add',
          data: {
            roleName: '时崎狂三', title: '午后咖啡馆对坐', kind: 'cg', stageMin: '熟络', rating: 'safe',
            cue: '与时崎狂三在天宫市复古咖啡馆靠窗座位共度午后', image: cgKurumi.hash, width: 1280, height: 720,
          },
        },
        {
          kind: 'cg', op: 'add',
          data: {
            roleName: '夜刀神十香', title: '商店街黄豆粉面包巡礼', kind: 'sp', stageMin: '相识', rating: 'safe',
            cue: '十香在商店街买到刚出炉黄豆粉面包时发来的自拍动态', image: cgTohka.hash, width: 960, height: 1280,
          },
        },
      ],
    },
    {
      title: '星野纱雾 〈Stargazer〉',
      summary: '显现天使「天球仪」· 观测天宫市空间震余波的夜行精灵，导入后直入开场建档左栏角色库。',
      cover: findPortrait('园神凛祢'),
      intro: '常在夜晚的天宫塔顶独自记录星轨的少女精灵。导入后可在【约战·开场建档】左侧角色库中一键加入本局参战、设为初始相遇精灵或直接扮演她。',
      dl: 205, lk: 88,
      parts: [
        {
          kind: 'spirit', op: 'add',
          data: {
            name: '星野纱雾', codename: 'Stargazer', angel: '天球仪（Astrolabe）',
            dress: '神威灵装·十一番（星纱披肩与深蓝夜礼裙）', powerTier: 'AA-AAA', encounter: 's1', aliases: '夜塔观星人',
            avatar: avKurumi.hash,
            appearance: '银蓝色及腰长发，发梢带有微弱星尘光泽；瞳色如黎明前的深海，常服为宽松针织开衫配百褶裙。',
            personality: '安静慢热，习惯把一切情绪记在随身携带的星历手账里；一旦认定某个人值得信赖，会笨拙地提前为对方预测每日运势。',
            background: '在三年前一次微型空间震边缘苏醒，因灵波极其内敛而长期未被 AST 锁定，常在天宫市立图书馆与展望台徘徊。',
            ability: '展开「天球仪」重构半径百米内的引力方向与折射星幕，可偏转魔术师炮击并短暂滞空。',
            limit: '连续改写引力超过五分钟会导致自身灵力过热与短暂失重眩晕。',
          },
        },
      ],
    },
    {
      title: '夜刀神十香 · 鏖杀公与日常私服头像包',
      summary: '包含十香灵装与反转双形态高清方形头像，小手机通讯录与正文立绘框同步焕新。',
      cover: findPortrait('夜刀神十香'),
      intro: '精选十香日常与灵装头像组合，导入后直接出现在开场建档与小手机候选头像库中。',
      dl: 289, lk: 112,
      parts: [
        { kind: 'avatar', op: 'add', data: { roleName: '夜刀神十香', variant: '工坊灵装', image: avTohka.hash } },
        {
          kind: 'cg', op: 'add',
          data: {
            roleName: '夜刀神十香', title: '夕阳校舍剑影', kind: 'cg', stageMin: '心动', rating: 'safe',
            cue: '黄昏来禅高校天台与十香并肩眺望天宫市', image: cgTohka.hash, width: 1280, height: 720,
          },
        },
      ],
    },
    {
      title: '佛拉克西纳斯副司令 · 五河琴里双精灵开局档',
      summary: '无原主角（独挑大梁）· 空中舰指挥室开局 · 随档自带原创精灵星野纱雾与亲友通讯录。',
      cover: findPortrait('五河琴里'),
      intro: '导入后打开开场封面「读取存档」即可一键载入整套世界线与随档精灵，直接跳转命运之页开局。',
      dl: 215, lk: 79,
      parts: [
        {
          kind: 'save', op: 'add',
          data: {
            name: '佛拉克西纳斯副司令开局',
            draft: {
              schemaVersion: 8, playerKind: 'existing', identity: 'substitute', name: '{{user}}', nameOverride: '',
              gender: '男', world: 'none', stage: '天宫市', startPoint: '4月10日·新学期清晨',
              customSpirits: [
                {
                  id: 'oc-1', name: '星野纱雾', codename: 'Stargazer', angel: '天球仪（Astrolabe）',
                  dress: '神威灵装·十一番', powerTier: 'AA-AAA', encounter: 's1', avatar: `avatar:${avKurumi.hash}`,
                  appearance: '银蓝色及腰长发，瞳色深邃如夜海。', personality: '安静慢热，习惯在手账记录星轨。',
                  background: '常在天宫塔顶观测空间震余波的夜行精灵。', ability: '重构局部引力方向与折射星幕。',
                  limit: '连续展开超过五分钟会短暂失重眩晕。',
                },
              ],
            },
          },
        },
      ],
    },
    {
      title: '白羽铃音 〈Snowbell〉',
      summary: '显现天使「霜音钟」· 以静默结界守护旧城区花店的温和精灵，与冰芽川四糸乃天然契合。',
      cover: findPortrait('冰芽川四糸乃'),
      intro: '适合日常慢节奏治愈约会路线的原创精灵，与四糸乃、琴里均有自然的街区交集。',
      dl: 176, lk: 68,
      parts: [
        {
          kind: 'spirit', op: 'add',
          data: {
            name: '白羽铃音', codename: 'Snowbell', angel: '霜音钟（Campanula）',
            dress: '纯白斗篷与银铃束腰礼装', powerTier: 'B-A', encounter: 's1', avatar: avYoshino.hash,
            appearance: '浅雪色短发配淡青发带，怀中总抱着一只修剪整齐的铃兰花篮。',
            personality: '礼貌温柔但对机械噪音高度敏感，受到惊吓时身周会飘落不会融化的细雪。',
            background: '隐居在天宫市商店街尽头的温室花房打工，努力学习普通高中生的生活常识。',
            ability: '敲响「霜音钟」吸收周围的冲击波与爆音，将其凝结为无害的冰晶花瓣。',
            limit: '结界承受上限取决于自身心境稳定度，情绪剧烈波动时结界会自行碎裂。',
          },
        },
      ],
    },
    {
      title: '天宫市夜间约会动线 · 展望台与水族馆夜场（诱宵美九推荐）',
      summary: '新增天宫塔星空展望台、水母幕墙夜场与旧书街茶屋地点条目，并入主世界书零冲突。',
      cover: BUILTIN_MAP_COVERS[0],
      wbMode: 'merge',
      dl: 248, lk: 92,
      parts: [
        {
          kind: 'entry', op: 'add',
          data: {
            name: '[地点] 天宫塔星空展望台与夜场水族馆',
            enabled: true,
            strategy: { type: 'selective', keys: ['展望台', '水族馆', '夜场', '观星', '旧书街'], scan_depth: 4 },
            position: { type: 'before_character_definition', order: 135 },
            content:
              '【天宫市夜间约会动线补充】\n1. 天宫塔顶层星空展望台：每晚 19:30 后熄灭主照明，仅保留地面微光导引带，适合安静倾听精灵心事。\n2. 临海水族馆周末夜场：巨型水母幕墙映出幽蓝光影，冷气充足，可触发并肩避开人流的亲近细节。\n3. 站前旧书街茶屋：雨天提供热焙茶与借伞服务，适合与二亚、狂三或美九深入交谈。',
          },
        },
      ],
    },
    {
      title: '鸢一折纸 · 空间震警报与 AST 通讯横幅正则',
      summary: '纯显示层正则，将正文中的【空间震警报】渲染为与开场建档同源的暗金战术横幅。',
      cover: findPortrait('鸢一折纸'),
      dl: 191, lk: 64,
      parts: [
        {
          kind: 'regex', op: 'add',
          data: {
            id: `dal-ws-demo-alert-${randomId(6)}`,
            script_name: '工坊·空间震警报横幅美化',
            enabled: true,
            find_regex: '/【空间震警报[：:]([^】\\n]{1,80})】/g',
            replace_string:
              '<div style="margin:8px 0;padding:8px 12px;border-left:3px solid #9d8041;background:rgba(157,128,65,0.1);border-radius:4px;font-size:13px;"><strong>空间震警报</strong> · $1</div>',
            source: { ai_output: true, user_input: false, slash_command: false, world_info: false },
            destination: { display: true, prompt: false },
            run_on_edit: true,
          },
        },
      ],
    },
    {
      title: '星宫六喰 · 封解主星空茶会支线扩展',
      summary: '独立世界书挂载，补充六喰封解日常后的古风对话韵味与山顶公园观星夜谈三幕事件。',
      cover: findPortrait('星宫六喰'),
      wbMode: 'separate',
      bookName: '约战工坊·星宫茶会',
      dl: 162, lk: 73,
      parts: [
        {
          kind: 'entry', op: 'add',
          data: {
            name: '[剧情] 星宫六喰·山顶公园星空茶会',
            enabled: true,
            strategy: { type: 'selective', keys: ['六喰', '茶会', '山顶公园', '星空'], scan_depth: 4 },
            position: { type: 'before_character_definition', order: 140 },
            content: '【星宫六喰 · 星空茶会支线】\n秋夜的天宫山顶公园石阶尽头，六喰携着古风茶具与手绘星图邀约同行。可围绕解封后的日常习得与信任羁绊展开三幕慢热互动。',
          },
        },
      ],
    },
  ];

  const t = now();
  for (let i = 0; i < samples.length; i++) {
    const item = samples[i];
    const r = await fetch(`${base}/api/works`, {
      method: 'POST',
      headers,
      body: JSON.stringify(item),
    });
    if (!r.ok) throw new Error(`注入样板「${item.title}」失败: ${await r.text()}`);
    const saved = await r.json();
    db.prepare('UPDATE works SET download_count = ?, like_count = ?, updated_at = ? WHERE id = ?').run(
      item.dl,
      item.lk,
      t - i * 180,
      saved.id,
    );
  }

  await new Promise(r => server.close(r));
  db.close();
  console.log(`[seed] 已注入 ${samples.length} 件方案二灵装画廊样板作品。`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
