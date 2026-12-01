// 由 tools/sync-from-card-dev.mjs 从主卡工程源码确定性生成，请勿手改。
export const CARD_ID = 'date-a-live';
export const ENTRY_SCRIPT_ID = 'dal-workshop-v1';
export const ENTRY_SCRIPT_NAME = '约会大作战 · 创意工坊';
export const OPENING_REGEX_ID = "ec7aca68-1cf0-4c4e-ba2d-51431c4e0869";
export const OPENING_REGEX_NAME = "约战·显示开场建档页";

export const CORE_SCRIPT_IDS = new Set(["dal-mvu-loader-v1","dal-mvu-zod-core-v1","dal-panel-terminal-v2"]);
export const CORE_SCRIPT_NAMES = new Set(["约会大作战 · MVU 运行时加载器","约会大作战 · MVU Zod 变量与定幕守卫","约会大作战 · 全息终端与正文演出面板"]);

export const PROTECTED_OPENING_ENTRY_NAMES = new Set(["[本局] 玩家资料","[本局] 世界设定","[本局] 原创NPC 1","[本局] 原创NPC 2","[本局] 原创NPC 3"]);
export const PROTECTED_OPENING_UIDS = new Set([265,266,267,268,269]);
export const REPLACE_ONLY_ENTRY_NAMES = new Set(["[剧情] 前史1：始源精灵“澪”","[剧情] 前史2：五河家往事与美九往事","[剧情] 第1卷：末路人十香","[剧情] 第2卷：手偶女四糸乃","[剧情] 第3卷：狂三·琴里","[剧情] 第4卷：暴风者八舞","[剧情] 第5卷：百合偶像美九","[剧情] 第6卷：魔女七罪","[剧情] 第7卷：天使与恶魔折纸","[剧情] 第8卷：灾祸五河","[剧情] 第9卷：创作者二亚","[剧情] 第10卷：星空六喰","[剧情] 第11卷：再遇狂三","[剧情] 第12卷：澪·真实结局","[剧情] 第13卷：十香·创世","[剧情] 第14卷：十香·美好结局","[剧情] 夜刀神十香·事件细纲","[剧情] 冰芽川四糸乃·事件细纲","[剧情] 时崎狂三·事件细纲","[剧情] 五河琴里·事件细纲","[剧情] 八舞姐妹·事件细纲","[剧情] 诱宵美九·事件细纲","[剧情] 镜野七罪·事件细纲","[剧情] 鸢一折纸·事件细纲","[剧情] 本条二亚·事件细纲","[剧情] 星宫六喰·事件细纲","[剧情] 崇宫澪·事件细纲","[地点][魔术侦探·时崎狂三] 时崎侦探社","[设定][魔术侦探·时崎狂三] 魔术工艺品","[剧情][凛祢乌托邦] 共通篇·上","[剧情][凛祢乌托邦] 共通篇·下","[剧情][凛祢乌托邦] 十香线","[剧情][凛祢乌托邦] 四糸乃线","[剧情][凛祢乌托邦] 琴里线","[剧情][凛祢乌托邦] 凛祢线","[剧情][或守Install] 共通篇·上","[剧情][或守Install] 共通篇·中","[剧情][或守Install] 共通篇·下","[剧情][或守Install] 鞠亚线·前篇","[剧情][或守Install] 鞠亚线·后篇","[剧情][凛绪轮回] 第一章 重逢","[剧情][凛绪轮回] 第二章 相伴","[剧情][莲反乌托邦] 共通篇","[剧情][莲反乌托邦] 折纸线","[剧情][莲反乌托邦] 琴里线","[剧情][莲反乌托邦] 耶俱矢线","[剧情][莲反乌托邦] 美九线","[剧情][莲反乌托邦] 莲线·前篇","[剧情][莲反乌托邦] 莲线·通常篇","[剧情][莲反乌托邦] 莲线·EX上篇","[剧情][莲反乌托邦] 莲线·EX下篇","[剧情][赤黑新章] 第一章 邂逅","[剧情][赤黑新章] 第二章 歌声","[剧情][赤黑新章] 第三章 盛夏","[剧情][赤黑新章] 第四章 不夜城","[剧情][赤黑新章] 第五章 地下城","[剧情][赤黑新章] 第六章 书海","[剧情][赤黑新章] 第七章 黄昏","[剧情][魔术侦探·时崎狂三] 第一案 魔弹射手","[剧情][魔术侦探·时崎狂三] 第六案 歌姬失声","[剧情][魔术侦探·时崎狂三] 第十一案 匿名怀表","[剧情][万由里裁决] 万由里裁决","[剧情][魔术侦探·时崎狂三] 第二案 人偶之家","[剧情][魔术侦探·时崎狂三] 第三案 高级餐厅","[剧情][魔术侦探·时崎狂三] 第四案 秘密花园","[剧情][魔术侦探·时崎狂三] 第五案 拍卖会","[剧情][魔术侦探·时崎狂三] 第七案 漫画新稿","[剧情][魔术侦探·时崎狂三] 第八案 校园怪谈","[剧情][魔术侦探·时崎狂三] 第九案 白句村祭典","[剧情][魔术侦探·时崎狂三] 第十案 商场昏睡","[剧情][魔术侦探·时崎狂三] 第十二案 警署调查","[剧情][魔术侦探·时崎狂三] 第十三案 荣部夜访","[剧情][魔术侦探·时崎狂三] 第十四案 红镜会","[剧情][魔术侦探·时崎狂三] 第十五案 时钟之仪","[剧情][凛祢乌托邦] 折纸线","[剧情][凛祢乌托邦] 狂三线","[剧情][或守Install] 十香支线","[剧情][或守Install] 折纸支线","[剧情][或守Install] 四糸乃支线","[剧情][或守Install] 狂三支线","[剧情][或守Install] 琴里支线","[剧情][或守Install] 八舞支线","[剧情][或守Install] 美九支线","[剧情][莲反乌托邦] 十香线","[剧情][莲反乌托邦] 四糸乃线","[剧情][莲反乌托邦] 狂三线","[剧情][莲反乌托邦] 夕弦线","[剧情][莲反乌托邦] 七罪线","[剧情][莲反乌托邦] 附篇","[剧情][凛绪轮回] 结局·放任日常","[剧情][凛绪轮回] 结局·告别乐园","[剧情][凛绪轮回] 结局·凛祢与凛绪","[剧情][凛绪轮回] 结局·或守姐妹","[剧情][凛绪轮回] 结局·鞠奈","[角色][性转IF] 五河士织","[角色][魔术侦探·时崎狂三] 侦探社相关人物","[角色] 五河士道","[设定][赤黑新章] 登场角色速览","[设定][魔术侦探·时崎狂三] 登场角色速览"]);
export const CORE_RULE_ENTRY_NAMES = new Set(["[InitVar]","变量列表","[mvu_update]变量更新规则","[mvu_update]变量输出格式","[通讯] 小手机往来","[演出] 正文能力演出","[演出] 正文对话演出","[演出] 正文插画演出"]);

export const BUILTIN_SPIRITS = [
  {
    "index": 0,
    "name": "崇宫澪",
    "sigil": "DEUS",
    "rank": "零番",
    "color": "#899caf",
    "previewArt": "/art/opening-preview/mio.webp",
    "previewFocus": "72% 28%",
    "angelName": "万象圣堂",
    "angelLatin": "AIN SOPH AUR"
  },
  {
    "index": 1,
    "name": "鸢一折纸",
    "sigil": "ANGEL",
    "rank": "一番",
    "color": "#718cab",
    "previewArt": "/art/opening-preview/origami.webp",
    "previewFocus": "72% 28%",
    "angelName": "灭绝天使",
    "angelLatin": "METATRON"
  },
  {
    "index": 2,
    "name": "本条二亚",
    "sigil": "SISTER",
    "rank": "二番",
    "color": "#63878e",
    "previewArt": "/art/opening-preview/nia.webp",
    "previewFocus": "72% 28%",
    "angelName": "嗫告篇帙",
    "angelLatin": "RATZIEL"
  },
  {
    "index": 3,
    "name": "时崎狂三",
    "sigil": "NIGHTMARE",
    "rank": "三番",
    "color": "#963e4a",
    "previewArt": "/art/opening-preview/kurumi.webp",
    "previewFocus": "69% 28%",
    "angelName": "刻刻帝",
    "angelLatin": "ZAFKIEL"
  },
  {
    "index": 4,
    "name": "冰芽川四糸乃",
    "sigil": "HERMIT",
    "rank": "四番",
    "color": "#56a0b5",
    "previewArt": "/art/opening-preview/yoshino.webp",
    "previewFocus": "72% 28%",
    "angelName": "冰结傀儡",
    "angelLatin": "ZADKIEL"
  },
  {
    "index": 5,
    "name": "五河琴里",
    "sigil": "EFREET",
    "rank": "五番",
    "color": "#b94b3e",
    "previewArt": "/art/opening-preview/kotori.webp",
    "previewFocus": "72% 28%",
    "angelName": "灼烂歼鬼",
    "angelLatin": "CAMAEL"
  },
  {
    "index": 6,
    "name": "星宫六喰",
    "sigil": "ZODIAC",
    "rank": "六番",
    "color": "#b39755",
    "previewArt": "/art/opening-preview/mukuro.webp",
    "previewFocus": "59% 28%",
    "angelName": "封解主",
    "angelLatin": "MICHAEL"
  },
  {
    "index": 7,
    "name": "镜野七罪",
    "sigil": "WITCH",
    "rank": "七番",
    "color": "#4c936c",
    "previewArt": "/art/opening-preview/natsumi.webp",
    "previewFocus": "72% 28%",
    "angelName": "赝造魔女",
    "angelLatin": "HANIEL"
  },
  {
    "index": 8,
    "name": "八舞耶俱矢",
    "sigil": "BERSERK",
    "rank": "八番",
    "color": "#be7c42",
    "previewArt": "/art/opening-preview/yamai-sisters.webp",
    "previewFocus": "38% 27%",
    "angelName": "飓风骑士",
    "angelLatin": "RAPHAEL"
  },
  {
    "index": 9,
    "name": "八舞夕弦",
    "sigil": "BERSERK",
    "rank": "八番",
    "color": "#b48954",
    "previewArt": "/art/opening-preview/yamai-sisters.webp",
    "previewFocus": "68% 27%",
    "angelName": "飓风骑士",
    "angelLatin": "RAPHAEL"
  },
  {
    "index": 10,
    "name": "诱宵美九",
    "sigil": "DIVA",
    "rank": "九番",
    "color": "#8e83bf",
    "previewArt": "/art/opening-preview/miku.webp",
    "previewFocus": "64% 28%",
    "angelName": "破军歌姬",
    "angelLatin": "GABRIEL"
  },
  {
    "index": 11,
    "name": "夜刀神十香",
    "sigil": "PRINCESS",
    "rank": "十番",
    "color": "#7560b6",
    "previewArt": "/art/opening-preview/tohka.webp",
    "previewFocus": "72% 28%",
    "angelName": "鏖杀公",
    "angelLatin": "SANDALPHON"
  },
  {
    "index": 12,
    "name": "园神凛祢",
    "sigil": "RULER",
    "rank": "S",
    "color": "#bf819d",
    "previewArt": "/art/opening-preview/rinne.webp",
    "previewFocus": "72% 28%",
    "angelName": null,
    "angelLatin": null
  },
  {
    "index": 13,
    "name": "园神凛绪",
    "sigil": "EDEN",
    "rank": "",
    "color": "#c45b91",
    "previewArt": "/art/opening-preview/rio.webp",
    "previewFocus": "70% 28%",
    "angelName": null,
    "angelLatin": null
  },
  {
    "index": 14,
    "name": "莲",
    "sigil": "SAMAEL",
    "rank": "",
    "color": "#815c9e",
    "previewArt": "/art/opening-preview/ren.webp",
    "previewFocus": "72% 28%",
    "angelName": null,
    "angelLatin": null
  },
  {
    "index": 15,
    "name": "或守鞠亚",
    "sigil": "MARIA",
    "rank": "",
    "color": "#8ba9b4",
    "previewArt": "/art/opening-preview/maria.webp",
    "previewFocus": "71% 28%",
    "angelName": null,
    "angelLatin": null
  },
  {
    "index": 16,
    "name": "或守鞠奈",
    "sigil": "MARINA",
    "rank": "",
    "color": "#646675",
    "previewArt": "/art/opening-preview/marina.webp",
    "previewFocus": "66% 28%",
    "angelName": null,
    "angelLatin": null
  },
  {
    "index": 17,
    "name": "万由里",
    "sigil": "KERUBIEL",
    "rank": "",
    "color": "#b2955e",
    "previewArt": "/art/opening-preview/mayuri.webp",
    "previewFocus": "72% 28%",
    "angelName": null,
    "angelLatin": null
  }
];
export const BUILTIN_CANON_NAMES = new Set([
  ...BUILTIN_SPIRITS.map(s => s.name),
  '五河士道',
  '五河士织',
  '八舞姐妹',
]);

export const BUILTIN_AVATARS = [
  {
    "key": "mio_astral",
    "roleName": "崇宫澪",
    "variant": "零番灵装",
    "relFile": "chat-avatars/compact/mio_astral-fe4603b855.webp",
    "artPath": "/art/chat-avatars/compact/mio_astral-fe4603b855.webp"
  },
  {
    "key": "origami_winter",
    "roleName": "鸢一折纸",
    "variant": "来禅冬服",
    "relFile": "chat-avatars/compact/origami_winter-4f3d245260.webp",
    "artPath": "/art/chat-avatars/compact/origami_winter-4f3d245260.webp"
  },
  {
    "key": "origami_long_winter",
    "roleName": "鸢一折纸",
    "variant": "长发冬制服",
    "relFile": "chat-avatars/compact/origami_long_winter-ea0f9fcac1.webp",
    "artPath": "/art/chat-avatars/compact/origami_long_winter-ea0f9fcac1.webp"
  },
  {
    "key": "origami_summer",
    "roleName": "鸢一折纸",
    "variant": "来禅夏服",
    "relFile": "chat-avatars/compact/origami_summer-84717ebb63.webp",
    "artPath": "/art/chat-avatars/compact/origami_summer-84717ebb63.webp"
  },
  {
    "key": "origami_jacket",
    "roleName": "鸢一折纸",
    "variant": "日常外套",
    "relFile": "chat-avatars/compact/origami_jacket-edcf8f37bf.webp",
    "artPath": "/art/chat-avatars/compact/origami_jacket-edcf8f37bf.webp"
  },
  {
    "key": "origami_casual",
    "roleName": "鸢一折纸",
    "variant": "假日私服",
    "relFile": "chat-avatars/compact/origami_casual-08fb730f12.webp",
    "artPath": "/art/chat-avatars/compact/origami_casual-08fb730f12.webp"
  },
  {
    "key": "origami_ast",
    "roleName": "鸢一折纸",
    "variant": "AST兵装",
    "relFile": "chat-avatars/compact/origami_ast-55111c526e.webp",
    "artPath": "/art/chat-avatars/compact/origami_ast-55111c526e.webp"
  },
  {
    "key": "origami_rindo",
    "roleName": "鸢一折纸",
    "variant": "龙胆兵装",
    "relFile": "chat-avatars/compact/origami_rindo-c3397dd177.webp",
    "artPath": "/art/chat-avatars/compact/origami_rindo-c3397dd177.webp"
  },
  {
    "key": "origami_mordred",
    "roleName": "鸢一折纸",
    "variant": "莫德雷德",
    "relFile": "chat-avatars/compact/origami_mordred-13ff704742.webp",
    "artPath": "/art/chat-avatars/compact/origami_mordred-13ff704742.webp"
  },
  {
    "key": "origami_spirit",
    "roleName": "鸢一折纸",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/origami_spirit-cd9a5c1b33.webp",
    "artPath": "/art/chat-avatars/compact/origami_spirit-cd9a5c1b33.webp"
  },
  {
    "key": "origami_inverse",
    "roleName": "鸢一折纸",
    "variant": "反转灵装",
    "relFile": "chat-avatars/compact/origami_inverse-cca39c57d4.webp",
    "artPath": "/art/chat-avatars/compact/origami_inverse-cca39c57d4.webp"
  },
  {
    "key": "nia_casual",
    "roleName": "本条二亚",
    "variant": "红框眼镜·紫针织衫",
    "relFile": "chat-avatars/compact/nia_casual-b71ef8d4ce.webp",
    "artPath": "/art/chat-avatars/compact/nia_casual-b71ef8d4ce.webp"
  },
  {
    "key": "nia_daily_face",
    "roleName": "本条二亚",
    "variant": "日常近照",
    "relFile": "chat-avatars/compact/nia_daily_face-da15fa7e3e.webp",
    "artPath": "/art/chat-avatars/compact/nia_daily_face-da15fa7e3e.webp"
  },
  {
    "key": "nia_astral",
    "roleName": "本条二亚",
    "variant": "修女灵装",
    "relFile": "chat-avatars/compact/nia_astral-b978b589e2.webp",
    "artPath": "/art/chat-avatars/compact/nia_astral-b978b589e2.webp"
  },
  {
    "key": "nia_partial_inverse",
    "roleName": "本条二亚",
    "variant": "半反转灵装",
    "relFile": "chat-avatars/compact/nia_partial_inverse-f5080a24f9.webp",
    "artPath": "/art/chat-avatars/compact/nia_partial_inverse-f5080a24f9.webp"
  },
  {
    "key": "kurumi_winter",
    "roleName": "时崎狂三",
    "variant": "来禅冬服",
    "relFile": "chat-avatars/compact/kurumi_winter-54a854e798.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_winter-54a854e798.webp"
  },
  {
    "key": "kurumi_detective",
    "roleName": "时崎狂三",
    "variant": "侦探黑风衣",
    "relFile": "chat-avatars/compact/kurumi_detective-adc28bdbcf.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_detective-adc28bdbcf.webp"
  },
  {
    "key": "kurumi_campus",
    "roleName": "时崎狂三",
    "variant": "大学生日常衬衫",
    "relFile": "chat-avatars/compact/kurumi_campus-ff6c6657e4.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_campus-ff6c6657e4.webp"
  },
  {
    "key": "kurumi_gothic",
    "roleName": "时崎狂三",
    "variant": "哥特私服",
    "relFile": "chat-avatars/compact/kurumi_gothic-d4a9a58e86.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_gothic-d4a9a58e86.webp"
  },
  {
    "key": "kurumi_rose",
    "roleName": "时崎狂三",
    "variant": "绯花洋装",
    "relFile": "chat-avatars/compact/kurumi_rose-98e93d2e8e.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_rose-98e93d2e8e.webp"
  },
  {
    "key": "kurumi_astral",
    "roleName": "时崎狂三",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/kurumi_astral-17b3db0818.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_astral-17b3db0818.webp"
  },
  {
    "key": "kurumi_rasiel",
    "roleName": "时崎狂三",
    "variant": "修女灵装",
    "relFile": "chat-avatars/compact/kurumi_rasiel-9008ae0499.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_rasiel-9008ae0499.webp"
  },
  {
    "key": "kurumi_crimson",
    "roleName": "时崎狂三",
    "variant": "绯衣梦魇",
    "relFile": "chat-avatars/compact/kurumi_crimson-5bf2deac15.webp",
    "artPath": "/art/chat-avatars/compact/kurumi_crimson-5bf2deac15.webp"
  },
  {
    "key": "yoshino_casual",
    "roleName": "冰芽川四糸乃",
    "variant": "蓝帽私服",
    "relFile": "chat-avatars/compact/yoshino_casual-7f7e2c954a.webp",
    "artPath": "/art/chat-avatars/compact/yoshino_casual-7f7e2c954a.webp"
  },
  {
    "key": "yoshino_sunhat",
    "roleName": "冰芽川四糸乃",
    "variant": "夏日草帽",
    "relFile": "chat-avatars/compact/yoshino_sunhat-fbf6bf5321.webp",
    "artPath": "/art/chat-avatars/compact/yoshino_sunhat-fbf6bf5321.webp"
  },
  {
    "key": "yoshino_astral",
    "roleName": "冰芽川四糸乃",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/yoshino_astral-c444f6e1c1.webp",
    "artPath": "/art/chat-avatars/compact/yoshino_astral-c444f6e1c1.webp"
  },
  {
    "key": "yoshino_siryon",
    "roleName": "冰芽川四糸乃",
    "variant": "冰结冻铠",
    "relFile": "chat-avatars/compact/yoshino_siryon-0498b693f9.webp",
    "artPath": "/art/chat-avatars/compact/yoshino_siryon-0498b693f9.webp"
  },
  {
    "key": "kotori_white",
    "roleName": "五河琴里",
    "variant": "白发带私服",
    "relFile": "chat-avatars/compact/kotori_white-1bb3983e65.webp",
    "artPath": "/art/chat-avatars/compact/kotori_white-1bb3983e65.webp"
  },
  {
    "key": "kotori_school",
    "roleName": "五河琴里",
    "variant": "国中冬服",
    "relFile": "chat-avatars/compact/kotori_school-e70ab3f825.webp",
    "artPath": "/art/chat-avatars/compact/kotori_school-e70ab3f825.webp"
  },
  {
    "key": "kotori_summer",
    "roleName": "五河琴里",
    "variant": "国中夏服",
    "relFile": "chat-avatars/compact/kotori_summer-0f3647b61b.webp",
    "artPath": "/art/chat-avatars/compact/kotori_summer-0f3647b61b.webp"
  },
  {
    "key": "kotori_casual",
    "roleName": "五河琴里",
    "variant": "缎带私服",
    "relFile": "chat-avatars/compact/kotori_casual-01d88a621c.webp",
    "artPath": "/art/chat-avatars/compact/kotori_casual-01d88a621c.webp"
  },
  {
    "key": "kotori_commander",
    "roleName": "五河琴里",
    "variant": "司令官装",
    "relFile": "chat-avatars/compact/kotori_commander-f54ce552a9.webp",
    "artPath": "/art/chat-avatars/compact/kotori_commander-f54ce552a9.webp"
  },
  {
    "key": "kotori_astral",
    "roleName": "五河琴里",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/kotori_astral-aacb452999.webp",
    "artPath": "/art/chat-avatars/compact/kotori_astral-aacb452999.webp"
  },
  {
    "key": "mukuro_school",
    "roleName": "星宫六喰",
    "variant": "深色校园外套",
    "relFile": "chat-avatars/compact/mukuro_school-df445287b0.webp",
    "artPath": "/art/chat-avatars/compact/mukuro_school-df445287b0.webp"
  },
  {
    "key": "mukuro_astral",
    "roleName": "星宫六喰",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/mukuro_astral-954f4c948b.webp",
    "artPath": "/art/chat-avatars/compact/mukuro_astral-954f4c948b.webp"
  },
  {
    "key": "mukuro_released",
    "roleName": "星宫六喰",
    "variant": "解放灵装",
    "relFile": "chat-avatars/compact/mukuro_released-bea67863e5.webp",
    "artPath": "/art/chat-avatars/compact/mukuro_released-bea67863e5.webp"
  },
  {
    "key": "natsumi_casual",
    "roleName": "镜野七罪",
    "variant": "日常私服",
    "relFile": "chat-avatars/compact/natsumi_casual-6f219827e0.webp",
    "artPath": "/art/chat-avatars/compact/natsumi_casual-6f219827e0.webp"
  },
  {
    "key": "natsumi_adult",
    "roleName": "镜野七罪",
    "variant": "成人伪装",
    "relFile": "chat-avatars/compact/natsumi_adult-0175327949.webp",
    "artPath": "/art/chat-avatars/compact/natsumi_adult-0175327949.webp"
  },
  {
    "key": "natsumi_child",
    "roleName": "镜野七罪",
    "variant": "本相灵装",
    "relFile": "chat-avatars/compact/natsumi_child-05987b67e2.webp",
    "artPath": "/art/chat-avatars/compact/natsumi_child-05987b67e2.webp"
  },
  {
    "key": "kaguya_school",
    "roleName": "八舞耶俱矢",
    "variant": "来禅校服",
    "relFile": "chat-avatars/compact/kaguya_school-3fa6da7647.webp",
    "artPath": "/art/chat-avatars/compact/kaguya_school-3fa6da7647.webp"
  },
  {
    "key": "kaguya_casual",
    "roleName": "八舞耶俱矢",
    "variant": "日常私服",
    "relFile": "chat-avatars/compact/kaguya_casual-5cda661e4b.webp",
    "artPath": "/art/chat-avatars/compact/kaguya_casual-5cda661e4b.webp"
  },
  {
    "key": "kaguya_astral",
    "roleName": "八舞耶俱矢",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/kaguya_astral-358978e331.webp",
    "artPath": "/art/chat-avatars/compact/kaguya_astral-358978e331.webp"
  },
  {
    "key": "kazamachi_yamai",
    "roleName": "八舞姐妹",
    "variant": "风待八舞",
    "relFile": "chat-avatars/compact/kazamachi_yamai-66ac312b03.webp",
    "artPath": "/art/chat-avatars/compact/kazamachi_yamai-66ac312b03.webp"
  },
  {
    "key": "yuzuru_school",
    "roleName": "八舞夕弦",
    "variant": "来禅校服",
    "relFile": "chat-avatars/compact/yuzuru_school-fd137427ae.webp",
    "artPath": "/art/chat-avatars/compact/yuzuru_school-fd137427ae.webp"
  },
  {
    "key": "yuzuru_casual",
    "roleName": "八舞夕弦",
    "variant": "日常私服",
    "relFile": "chat-avatars/compact/yuzuru_casual-137a48a2ac.webp",
    "artPath": "/art/chat-avatars/compact/yuzuru_casual-137a48a2ac.webp"
  },
  {
    "key": "yuzuru_astral",
    "roleName": "八舞夕弦",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/yuzuru_astral-4c0bc0f4e3.webp",
    "artPath": "/art/chat-avatars/compact/yuzuru_astral-4c0bc0f4e3.webp"
  },
  {
    "key": "miku_school",
    "roleName": "诱宵美九",
    "variant": "龙胆寺校服",
    "relFile": "chat-avatars/compact/miku_school-0072a051ad.webp",
    "artPath": "/art/chat-avatars/compact/miku_school-0072a051ad.webp"
  },
  {
    "key": "miku_casual",
    "roleName": "诱宵美九",
    "variant": "针织私服",
    "relFile": "chat-avatars/compact/miku_casual-32023a6576.webp",
    "artPath": "/art/chat-avatars/compact/miku_casual-32023a6576.webp"
  },
  {
    "key": "miku_astral",
    "roleName": "诱宵美九",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/miku_astral-984a378a4a.webp",
    "artPath": "/art/chat-avatars/compact/miku_astral-984a378a4a.webp"
  },
  {
    "key": "tohka_winter",
    "roleName": "夜刀神十香",
    "variant": "来禅冬服",
    "relFile": "chat-avatars/compact/tohka_winter-1d9c51426e.webp",
    "artPath": "/art/chat-avatars/compact/tohka_winter-1d9c51426e.webp"
  },
  {
    "key": "tohka_summer",
    "roleName": "夜刀神十香",
    "variant": "来禅夏服",
    "relFile": "chat-avatars/compact/tohka_summer-89a4a67f56.webp",
    "artPath": "/art/chat-avatars/compact/tohka_summer-89a4a67f56.webp"
  },
  {
    "key": "tohka_casual",
    "roleName": "夜刀神十香",
    "variant": "日常私服",
    "relFile": "chat-avatars/compact/tohka_casual-019d49acdb.webp",
    "artPath": "/art/chat-avatars/compact/tohka_casual-019d49acdb.webp"
  },
  {
    "key": "tohka_pink",
    "roleName": "夜刀神十香",
    "variant": "夏季粉色私服",
    "relFile": "chat-avatars/compact/tohka_pink-38daed67a8.webp",
    "artPath": "/art/chat-avatars/compact/tohka_pink-38daed67a8.webp"
  },
  {
    "key": "tohka_school_sword",
    "roleName": "夜刀神十香",
    "variant": "冬服执剑",
    "relFile": "chat-avatars/compact/tohka_school_sword-63dbf7f242.webp",
    "artPath": "/art/chat-avatars/compact/tohka_school_sword-63dbf7f242.webp"
  },
  {
    "key": "tohka_limited",
    "roleName": "夜刀神十香",
    "variant": "制服外限定灵装",
    "relFile": "chat-avatars/compact/tohka_limited-ed48904d39.webp",
    "artPath": "/art/chat-avatars/compact/tohka_limited-ed48904d39.webp"
  },
  {
    "key": "tohka_dual",
    "roleName": "夜刀神十香",
    "variant": "双人格融合·双剑",
    "relFile": "chat-avatars/compact/tohka_dual-1d8dace052.webp",
    "artPath": "/art/chat-avatars/compact/tohka_dual-1d8dace052.webp"
  },
  {
    "key": "tohka_fused_sword",
    "roleName": "夜刀神十香",
    "variant": "合成创世之剑",
    "relFile": "chat-avatars/compact/tohka_fused_sword-fa0a2cd08c.webp",
    "artPath": "/art/chat-avatars/compact/tohka_fused_sword-fa0a2cd08c.webp"
  },
  {
    "key": "tohka_astral",
    "roleName": "夜刀神十香",
    "variant": "神威灵装",
    "relFile": "chat-avatars/compact/tohka_astral-003347e331.webp",
    "artPath": "/art/chat-avatars/compact/tohka_astral-003347e331.webp"
  },
  {
    "key": "tohka_halvanhelev",
    "roleName": "夜刀神十香",
    "variant": "灭杀皇",
    "relFile": "chat-avatars/compact/tohka_halvanhelev-dd080e15bc.webp",
    "artPath": "/art/chat-avatars/compact/tohka_halvanhelev-dd080e15bc.webp"
  },
  {
    "key": "tohka_inverse",
    "roleName": "夜刀神十香",
    "variant": "反转灵装",
    "relFile": "chat-avatars/compact/tohka_inverse-82c5980879.webp",
    "artPath": "/art/chat-avatars/compact/tohka_inverse-82c5980879.webp"
  },
  {
    "key": "tenka_inverse",
    "roleName": "夜刀神十香",
    "variant": "夜刀神天香",
    "relFile": "chat-avatars/compact/tenka_inverse-d46e926e3a.webp",
    "artPath": "/art/chat-avatars/compact/tenka_inverse-d46e926e3a.webp"
  },
  {
    "key": "tohka_dea",
    "roleName": "夜刀神十香",
    "variant": "创世灵装",
    "relFile": "chat-avatars/compact/tohka_dea-880d5ec2d6.webp",
    "artPath": "/art/chat-avatars/compact/tohka_dea-880d5ec2d6.webp"
  },
  {
    "key": "tohka_beast",
    "roleName": "夜刀神十香",
    "variant": "野兽态",
    "relFile": "chat-avatars/compact/tohka_beast-6c2f405b12.webp",
    "artPath": "/art/chat-avatars/compact/tohka_beast-6c2f405b12.webp"
  },
  {
    "key": "rinne_winter",
    "roleName": "园神凛祢",
    "variant": "来禅冬服",
    "relFile": "chat-avatars/compact/rinne_winter-a3a3f59208.webp",
    "artPath": "/art/chat-avatars/compact/rinne_winter-a3a3f59208.webp"
  },
  {
    "key": "rinne_summer",
    "roleName": "园神凛祢",
    "variant": "来禅夏服",
    "relFile": "chat-avatars/compact/rinne_summer-96ecd2f735.webp",
    "artPath": "/art/chat-avatars/compact/rinne_summer-96ecd2f735.webp"
  },
  {
    "key": "rinne_casual",
    "roleName": "园神凛祢",
    "variant": "居家开衫",
    "relFile": "chat-avatars/compact/rinne_casual-2720c73614.webp",
    "artPath": "/art/chat-avatars/compact/rinne_casual-2720c73614.webp"
  },
  {
    "key": "rinne_astral",
    "roleName": "园神凛祢",
    "variant": "支配者灵装",
    "relFile": "chat-avatars/compact/rinne_astral-ad218c5695.webp",
    "artPath": "/art/chat-avatars/compact/rinne_astral-ad218c5695.webp"
  },
  {
    "key": "rio_astral",
    "roleName": "园神凛绪",
    "variant": "乐园继承态",
    "relFile": "chat-avatars/compact/rio_astral-86f1cf168d.webp",
    "artPath": "/art/chat-avatars/compact/rio_astral-86f1cf168d.webp"
  },
  {
    "key": "ren_astral",
    "roleName": "莲",
    "variant": "瘴毒净土",
    "relFile": "chat-avatars/compact/ren_astral-569e9d8fd5.webp",
    "artPath": "/art/chat-avatars/compact/ren_astral-569e9d8fd5.webp"
  },
  {
    "key": "maria_school",
    "roleName": "或守鞠亚",
    "variant": "来禅冬服",
    "relFile": "chat-avatars/compact/maria_school-f3c011e4fc.webp",
    "artPath": "/art/chat-avatars/compact/maria_school-f3c011e4fc.webp"
  },
  {
    "key": "maria_casual",
    "roleName": "或守鞠亚",
    "variant": "粉色假日私服",
    "relFile": "chat-avatars/compact/maria_casual-3604c076fb.webp",
    "artPath": "/art/chat-avatars/compact/maria_casual-3604c076fb.webp"
  },
  {
    "key": "maria_astral",
    "roleName": "或守鞠亚",
    "variant": "人工白灵装",
    "relFile": "chat-avatars/compact/maria_astral-64de11ba76.webp",
    "artPath": "/art/chat-avatars/compact/maria_astral-64de11ba76.webp"
  },
  {
    "key": "marina_casual",
    "roleName": "或守鞠奈",
    "variant": "黑色洋装",
    "relFile": "chat-avatars/compact/marina_casual-b536bc69ff.webp",
    "artPath": "/art/chat-avatars/compact/marina_casual-b536bc69ff.webp"
  },
  {
    "key": "marina_astral",
    "roleName": "或守鞠奈",
    "variant": "人工黑灵装",
    "relFile": "chat-avatars/compact/marina_astral-14803a25c5.webp",
    "artPath": "/art/chat-avatars/compact/marina_astral-14803a25c5.webp"
  },
  {
    "key": "mayuri_astral",
    "roleName": "万由里",
    "variant": "雷霆圣堂",
    "relFile": "chat-avatars/compact/mayuri_astral-0d514d1d4f.webp",
    "artPath": "/art/chat-avatars/compact/mayuri_astral-0d514d1d4f.webp"
  },
  {
    "key": "sq_shido_summer",
    "roleName": "五河士道",
    "variant": "夏服",
    "relFile": "dialogue/squares/sq-shido-summer-d8f5627754.webp",
    "artPath": "/art/dialogue/squares/sq-shido-summer-d8f5627754.webp"
  },
  {
    "key": "sq_shido_winter",
    "roleName": "五河士道",
    "variant": "冬服",
    "relFile": "dialogue/squares/sq-shido-winter-27775bfae6.webp",
    "artPath": "/art/dialogue/squares/sq-shido-winter-27775bfae6.webp"
  },
  {
    "key": "sq_shido_combat",
    "roleName": "五河士道",
    "variant": "共鸣",
    "relFile": "dialogue/squares/sq-shido-combat-424338af66.webp",
    "artPath": "/art/dialogue/squares/sq-shido-combat-424338af66.webp"
  },
  {
    "key": "sq_shiori_school",
    "roleName": "五河士织",
    "variant": "校服",
    "relFile": "dialogue/squares/sq-shiori-school-3e350ac242.webp",
    "artPath": "/art/dialogue/squares/sq-shiori-school-3e350ac242.webp"
  },
  {
    "key": "ai_school",
    "roleName": "山吹亚衣",
    "variant": "school",
    "relFile": "chat-avatars/compact/ai_school-08b020b263.webp",
    "artPath": "/art/chat-avatars/compact/ai_school-08b020b263.webp"
  },
  {
    "key": "artemisia_cr",
    "roleName": "阿尔缇米希亚",
    "variant": "cr",
    "relFile": "chat-avatars/compact/artemisia_cr-f12f5dce98.webp",
    "artPath": "/art/chat-avatars/compact/artemisia_cr-f12f5dce98.webp"
  },
  {
    "key": "ast_trooper",
    "roleName": "AST队员",
    "variant": "trooper",
    "relFile": "chat-avatars/compact/ast_trooper-d4f960990f.webp",
    "artPath": "/art/chat-avatars/compact/ast_trooper-d4f960990f.webp"
  },
  {
    "key": "dem_wizard",
    "roleName": "DEM魔术师",
    "variant": "wizard",
    "relFile": "chat-avatars/compact/dem_wizard-a8e9c8a6a0.webp",
    "artPath": "/art/chat-avatars/compact/dem_wizard-a8e9c8a6a0.webp"
  },
  {
    "key": "ellen_pendragon",
    "roleName": "艾莲·梅瑟斯",
    "variant": "pendragon",
    "relFile": "chat-avatars/compact/ellen_pendragon-107acdd58a.webp",
    "artPath": "/art/chat-avatars/compact/ellen_pendragon-107acdd58a.webp"
  },
  {
    "key": "hibiki_portrait",
    "roleName": "绯衣响",
    "variant": "portrait",
    "relFile": "chat-avatars/compact/hibiki_portrait-050c9f292e.webp",
    "artPath": "/art/chat-avatars/compact/hibiki_portrait-050c9f292e.webp"
  },
  {
    "key": "jessica_scarlet",
    "roleName": "洁西卡·贝里",
    "variant": "scarlet",
    "relFile": "chat-avatars/compact/jessica_scarlet-b7fe5c5092.webp",
    "artPath": "/art/chat-avatars/compact/jessica_scarlet-b7fe5c5092.webp"
  },
  {
    "key": "kannazuki_officer",
    "roleName": "神无月恭平",
    "variant": "officer",
    "relFile": "chat-avatars/compact/kannazuki_officer-72e15b7501.webp",
    "artPath": "/art/chat-avatars/compact/kannazuki_officer-72e15b7501.webp"
  },
  {
    "key": "karen_secretary",
    "roleName": "嘉莲·梅瑟斯",
    "variant": "secretary",
    "relFile": "chat-avatars/compact/karen_secretary-e418857a13.webp",
    "artPath": "/art/chat-avatars/compact/karen_secretary-e418857a13.webp"
  },
  {
    "key": "mai_school",
    "roleName": "叶樱麻衣",
    "variant": "school",
    "relFile": "chat-avatars/compact/mai_school-564da652c2.webp",
    "artPath": "/art/chat-avatars/compact/mai_school-564da652c2.webp"
  },
  {
    "key": "mana_casual",
    "roleName": "崇宫真那",
    "variant": "casual",
    "relFile": "chat-avatars/compact/mana_casual-d3df328dac.webp",
    "artPath": "/art/chat-avatars/compact/mana_casual-d3df328dac.webp"
  },
  {
    "key": "mana_murakumo",
    "roleName": "崇宫真那",
    "variant": "murakumo",
    "relFile": "chat-avatars/compact/mana_murakumo-e533e1aa17.webp",
    "artPath": "/art/chat-avatars/compact/mana_murakumo-e533e1aa17.webp"
  },
  {
    "key": "mana_vanargandr",
    "roleName": "崇宫真那",
    "variant": "vanargandr",
    "relFile": "chat-avatars/compact/mana_vanargandr-52c209f149.webp",
    "artPath": "/art/chat-avatars/compact/mana_vanargandr-52c209f149.webp"
  },
  {
    "key": "mii_school",
    "roleName": "藤袴美衣",
    "variant": "school",
    "relFile": "chat-avatars/compact/mii_school-4721bb7ddb.webp",
    "artPath": "/art/chat-avatars/compact/mii_school-4721bb7ddb.webp"
  },
  {
    "key": "mikie_ast",
    "roleName": "冈峰美纪惠",
    "variant": "ast",
    "relFile": "chat-avatars/compact/mikie_ast-a6bea9a748.webp",
    "artPath": "/art/chat-avatars/compact/mikie_ast-a6bea9a748.webp"
  },
  {
    "key": "nibecol_paper",
    "roleName": "nibecol_paper",
    "variant": "默认",
    "relFile": "chat-avatars/compact/nibecol_paper-b6e3e3e292.webp",
    "artPath": "/art/chat-avatars/compact/nibecol_paper-b6e3e3e292.webp"
  },
  {
    "key": "phantom",
    "roleName": "幻影",
    "variant": "默认",
    "relFile": "chat-avatars/compact/phantom-57a3b94a01.webp",
    "artPath": "/art/chat-avatars/compact/phantom-57a3b94a01.webp"
  },
  {
    "key": "reine_coat",
    "roleName": "村雨令音",
    "variant": "coat",
    "relFile": "chat-avatars/compact/reine_coat-609dfd0b4b.webp",
    "artPath": "/art/chat-avatars/compact/reine_coat-609dfd0b4b.webp"
  },
  {
    "key": "reine_officer",
    "roleName": "村雨令音",
    "variant": "officer",
    "relFile": "chat-avatars/compact/reine_officer-e924bb3b04.webp",
    "artPath": "/art/chat-avatars/compact/reine_officer-e924bb3b04.webp"
  },
  {
    "key": "ryoko_ast",
    "roleName": "ryoko_ast",
    "variant": "默认",
    "relFile": "chat-avatars/compact/ryoko_ast-a7edd7538e.webp",
    "artPath": "/art/chat-avatars/compact/ryoko_ast-a7edd7538e.webp"
  },
  {
    "key": "shido_combat",
    "roleName": "五河士道",
    "variant": "combat",
    "relFile": "chat-avatars/compact/shido_combat-e868645698.webp",
    "artPath": "/art/chat-avatars/compact/shido_combat-e868645698.webp"
  },
  {
    "key": "shido_summer",
    "roleName": "五河士道",
    "variant": "summer",
    "relFile": "chat-avatars/compact/shido_summer-fdbd5e33c9.webp",
    "artPath": "/art/chat-avatars/compact/shido_summer-fdbd5e33c9.webp"
  },
  {
    "key": "shido_winter",
    "roleName": "五河士道",
    "variant": "winter",
    "relFile": "chat-avatars/compact/shido_winter-2f27093b69.webp",
    "artPath": "/art/chat-avatars/compact/shido_winter-2f27093b69.webp"
  },
  {
    "key": "shiori_school",
    "roleName": "五河士织",
    "variant": "school",
    "relFile": "chat-avatars/compact/shiori_school-220b1a304a.webp",
    "artPath": "/art/chat-avatars/compact/shiori_school-220b1a304a.webp"
  },
  {
    "key": "tamae_daily",
    "roleName": "tamae_daily",
    "variant": "默认",
    "relFile": "chat-avatars/compact/tamae_daily-8e9dd8f521.webp",
    "artPath": "/art/chat-avatars/compact/tamae_daily-8e9dd8f521.webp"
  },
  {
    "key": "tonomachi_school",
    "roleName": "殿町宏人",
    "variant": "school",
    "relFile": "chat-avatars/compact/tonomachi_school-ef1e2b5c5d.webp",
    "artPath": "/art/chat-avatars/compact/tonomachi_school-ef1e2b5c5d.webp"
  },
  {
    "key": "westcott_demon",
    "roleName": "维斯考特",
    "variant": "demon",
    "relFile": "chat-avatars/compact/westcott_demon-ba27fef1e0.webp",
    "artPath": "/art/chat-avatars/compact/westcott_demon-ba27fef1e0.webp"
  },
  {
    "key": "white_queen",
    "roleName": "白之女王",
    "variant": "默认",
    "relFile": "chat-avatars/compact/white_queen-5c1fe93317.webp",
    "artPath": "/art/chat-avatars/compact/white_queen-5c1fe93317.webp"
  },
  {
    "key": "woodman_chairman",
    "roleName": "艾略特·伍德曼",
    "variant": "chairman",
    "relFile": "chat-avatars/compact/woodman_chairman-c16cc9ba30.webp",
    "artPath": "/art/chat-avatars/compact/woodman_chairman-c16cc9ba30.webp"
  },
  {
    "key": "woodman_odin",
    "roleName": "艾略特·伍德曼",
    "variant": "odin",
    "relFile": "chat-avatars/compact/woodman_odin-319518562d.webp",
    "artPath": "/art/chat-avatars/compact/woodman_odin-319518562d.webp"
  },
  {
    "key": "woodman_wodan",
    "roleName": "艾略特·伍德曼",
    "variant": "wodan",
    "relFile": "chat-avatars/compact/woodman_wodan-43ae423b07.webp",
    "artPath": "/art/chat-avatars/compact/woodman_wodan-43ae423b07.webp"
  },
  {
    "key": "yoshinon",
    "roleName": "四糸奈",
    "variant": "默认",
    "relFile": "chat-avatars/compact/yoshinon-d5c9993edd.webp",
    "artPath": "/art/chat-avatars/compact/yoshinon-d5c9993edd.webp"
  }
];
export const BUILTIN_CGS = [
  {
    "id": "kurumi.CG-01",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-01",
    "kind": "cg",
    "title": "食时之城",
    "stageMin": "陌生",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-02",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-02",
    "kind": "cg",
    "title": "放学后的保密手势",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-03",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-03",
    "kind": "cg",
    "title": "天台枪口",
    "stageMin": "戒备",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-04",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-04",
    "kind": "cg",
    "title": "天台余烬之吻",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-05",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-05",
    "kind": "cg",
    "title": "夜馆红茶局",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-06",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-06",
    "kind": "cg",
    "title": "花窗下的绯色花嫁",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-07",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-07",
    "kind": "cg",
    "title": "七夕竹笺",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-08",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-08",
    "kind": "cg",
    "title": "猫咖现行犯",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-09",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-09",
    "kind": "cg",
    "title": "午休天台捉弄",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-10",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-10",
    "kind": "cg",
    "title": "雪晨玄关候约",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-11",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-11",
    "kind": "cg",
    "title": "五年前的眼罩信使",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-12",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-12",
    "kind": "cg",
    "title": "雪夜长椅休战",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-13",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-13",
    "kind": "cg",
    "title": "二百零四次轮回",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-14",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-14",
    "kind": "cg",
    "title": "双结晶全知圣装",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-15",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-15",
    "kind": "cg",
    "title": "破晓托付之吻",
    "stageMin": "告白",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-16",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-16",
    "kind": "cg",
    "title": "晴空阳伞下的人间双眸",
    "stageMin": "告白",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-17",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-17",
    "kind": "cg",
    "title": "侦探社午后邀弈",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-18",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-18",
    "kind": "cg",
    "title": "旧铁盒里的黑历史",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "kurumi.CG-19",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-19",
    "kind": "cg",
    "title": "炉火微醺夜宴",
    "stageMin": "告白",
    "rating": "ecchi"
  },
  {
    "id": "kurumi.CG-20",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-20",
    "kind": "cg",
    "title": "卸下从容的烛夜",
    "stageMin": "恋人",
    "rating": "ecchi"
  },
  {
    "id": "kurumi.CG-21",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-21",
    "kind": "cg",
    "title": "红黑蕾丝沉沦夜",
    "stageMin": "恋人",
    "rating": "nsfw"
  },
  {
    "id": "kurumi.CG-22",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "CG-22",
    "kind": "cg",
    "title": "晨光丝袍早安",
    "stageMin": "恋人",
    "rating": "ecchi"
  },
  {
    "id": "kurumi.SP-01",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-01",
    "kind": "sp",
    "title": "午后茶席打卡",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "kurumi.SP-02",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-02",
    "kind": "sp",
    "title": "后巷投喂三花猫",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "kurumi.SP-03",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-03",
    "kind": "sp",
    "title": "暮色站前赴约",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "kurumi.SP-04",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-04",
    "kind": "sp",
    "title": "试衣间黑红泳装照",
    "stageMin": "心动",
    "rating": "ecchi"
  },
  {
    "id": "kurumi.SP-05",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-05",
    "kind": "sp",
    "title": "平安夜侧马尾惊喜",
    "stageMin": "心动",
    "rating": "ecchi"
  },
  {
    "id": "kurumi.SP-06",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-06",
    "kind": "sp",
    "title": "月白睡裙晚安照",
    "stageMin": "告白",
    "rating": "ecchi"
  },
  {
    "id": "kurumi.SP-07",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-07",
    "kind": "sp",
    "title": "浴后湿发私房照",
    "stageMin": "恋人",
    "rating": "nsfw"
  },
  {
    "id": "kurumi.SP-08",
    "roleKey": "kurumi",
    "roleName": "时崎狂三",
    "sceneId": "SP-08",
    "kind": "sp",
    "title": "破晓枕畔怼脸照",
    "stageMin": "恋人",
    "rating": "nsfw"
  },
  {
    "id": "origami.CG-01",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-01",
    "kind": "cg",
    "title": "苍穹拔刃",
    "stageMin": "陌生",
    "rating": "safe"
  },
  {
    "id": "origami.CG-02",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-02",
    "kind": "cg",
    "title": "放学后的视线",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "origami.CG-03",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-03",
    "kind": "cg",
    "title": "保健室隔帘内",
    "stageMin": "熟络",
    "rating": "ecchi"
  },
  {
    "id": "origami.CG-04",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-04",
    "kind": "cg",
    "title": "白色彼岸花",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "origami.CG-05",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-05",
    "kind": "cg",
    "title": "雨歇天台",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "origami.CG-06",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-06",
    "kind": "cg",
    "title": "折纸流女仆奉茶",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "origami.CG-07",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-07",
    "kind": "cg",
    "title": "试衣间求评",
    "stageMin": "心动",
    "rating": "ecchi"
  },
  {
    "id": "origami.CG-08",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-08",
    "kind": "cg",
    "title": "同伞夜归",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "origami.CG-09",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-09",
    "kind": "cg",
    "title": "平安夜的婚约书",
    "stageMin": "心动",
    "rating": "ecchi"
  },
  {
    "id": "origami.CG-10",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-10",
    "kind": "cg",
    "title": "零式大衣保温法",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "origami.CG-11",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-11",
    "kind": "cg",
    "title": "绝灭天使降临",
    "stageMin": "陌生",
    "rating": "safe"
  },
  {
    "id": "origami.CG-12",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-12",
    "kind": "cg",
    "title": "折翼恸哭",
    "stageMin": "陌生",
    "rating": "safe"
  },
  {
    "id": "origami.CG-13",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-13",
    "kind": "cg",
    "title": "长发转校生",
    "stageMin": "陌生",
    "rating": "safe"
  },
  {
    "id": "origami.CG-14",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-14",
    "kind": "cg",
    "title": "高地公园坠崖",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "origami.CG-15",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-15",
    "kind": "cg",
    "title": "光暗心象救赎",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "origami.CG-16",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-16",
    "kind": "cg",
    "title": "苍穹封印之吻",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "origami.CG-17",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-17",
    "kind": "cg",
    "title": "重返教室的早安",
    "stageMin": "心动",
    "rating": "safe"
  },
  {
    "id": "origami.CG-18",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-18",
    "kind": "cg",
    "title": "布伦希尔德突击",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "origami.CG-19",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-19",
    "kind": "cg",
    "title": "夜灯膝枕",
    "stageMin": "告白",
    "rating": "safe"
  },
  {
    "id": "origami.CG-20",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-20",
    "kind": "cg",
    "title": "浴后衬衫索吻",
    "stageMin": "恋人",
    "rating": "ecchi"
  },
  {
    "id": "origami.CG-21",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-21",
    "kind": "cg",
    "title": "纯白蕾丝之夜",
    "stageMin": "恋人",
    "rating": "nsfw"
  },
  {
    "id": "origami.CG-22",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "CG-22",
    "kind": "cg",
    "title": "破晓枕畔余温",
    "stageMin": "恋人",
    "rating": "ecchi"
  },
  {
    "id": "origami.SP-01",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-01",
    "kind": "sp",
    "title": "手作便当完成报告",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "origami.SP-02",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-02",
    "kind": "sp",
    "title": "黄昏教室留影",
    "stageMin": "相识",
    "rating": "safe"
  },
  {
    "id": "origami.SP-03",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-03",
    "kind": "sp",
    "title": "更衣室泳装试穿照",
    "stageMin": "心动",
    "rating": "ecchi"
  },
  {
    "id": "origami.SP-04",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-04",
    "kind": "sp",
    "title": "猫耳女仆营业中",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "origami.SP-05",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-05",
    "kind": "sp",
    "title": "冬夜长发纪念照",
    "stageMin": "熟络",
    "rating": "safe"
  },
  {
    "id": "origami.SP-06",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-06",
    "kind": "sp",
    "title": "抱枕晚安自拍",
    "stageMin": "告白",
    "rating": "ecchi"
  },
  {
    "id": "origami.SP-07",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-07",
    "kind": "sp",
    "title": "浴室雾镜自拍",
    "stageMin": "恋人",
    "rating": "ecchi"
  },
  {
    "id": "origami.SP-08",
    "roleKey": "origami",
    "roleName": "鸢一折纸",
    "sceneId": "SP-08",
    "kind": "sp",
    "title": "晨光白衬衫私照",
    "stageMin": "恋人",
    "rating": "nsfw"
  }
];
export const BUILTIN_MAP_COVERS = [
  '/art/map/tengu-tower-night.webp',
  '/art/map/raizen-2-4-dusk.webp',
  '/art/map/hilltop-park-night.webp',
  '/art/map/itsuka-shido-night.webp',
];
