// 面向 AI 智能体（AX）与创作者（DX）的机器契约与一键生成协议。
import { BUILTIN_CANON_NAMES, PROTECTED_OPENING_ENTRY_NAMES } from './card-catalog.js';
import { CG_RATINGS, POWER_TIERS, ROMANCE_STAGES, INVERSE_TIERS, KIND_OPS, KIND_SECTION, SECTION_LABEL,
  COMMON_TAGS, EXPRESSION_IDS } from './parts.js';

export const WORKSHOP_SCHEMA = {
  schema: 'date-a-live-workshop/v1',
  kindOps: KIND_OPS,
  sections: SECTION_LABEL,
  kindSection: KIND_SECTION,
  commonTags: COMMON_TAGS,
  bundle: {
    work: { id: '作品标识', title: '作品标题', version: 1 },
    parts: [{ kind: '种类', op: 'add', ord: 0, data: '对应部件的字段' }],
    images: 'WebP 的 SHA-256 映射到裸 Base64，作品封面不随包',
    audio: '音频的 SHA-256 映射到裸 Base64，外链不随包',
  },
  data: {
    standee: {
      character: '角色全名', outfit: '装束关键词（可选）', mode: ['sprite', 'cutin'],
      images: { normal: 'WebP 哈希', optional: EXPRESSION_IDS.slice(1) },
      width: '原图宽度', height: '原图高度', anchors: { head: ['双眼中心横坐标像素', '双眼中心纵坐标像素'], facePx: '脸部高度像素' },
      triggers: ['招式或能力关键词'], layout: ['portrait', 'banner'],
    },
    scene: {
      name: '地点名称', locationId: '可选的原地点编号', aliases: ['别名'], locationType: '场景分类',
      atmosphere: '氛围', day: 'WebP 哈希', dusk: '可选 WebP 哈希', night: '可选 WebP 哈希',
    },
    audio: {
      id: '曲目名或已有槽位', name: '显示名称', kind: ['bgm', 'se'], url: 'HTTPS 音频直链，与本地文件二选一',
      hash: '本地文件的 SHA-256，单文件不超过 3 MB', ext: ['ogg', 'opus', 'mp3'],
    },
    phone_preset: { name: '手机预设名称', preset: '只包含小手机提示词及格式设置，不含任何连接属性' },
    sticker: { id: '表情标识', character: '所属角色（可选）', name: '表情名', meaning: '使用语境', image: 'WebP 哈希' },
    theme: { name: '主题名', mode: ['auto', 'light', 'dark'], home: '主屏 WebP 哈希', chat: '聊天 WebP 哈希', mask: '0～1', accent: '#9d8041' },
    story_pack: {
      title: '奇遇标题', location: '触发地点', character: '角色', stage: '好感阶段', time: '时间',
      weather: '天气', setting: '事件设定', choices: '可自由发挥的互动方向，用换行分隔',
    },
  },
  spiritPack: {
    format: '约战精灵包',
    version: 1,
    spirits: [
      {
        name: '角色全名（1~24字，不得与原作18位精灵或士道/士织重名）',
        codename: '识别代号（如：星咏）',
        angel: '显现天使名称（如：星辰圣典〈Raziel-EX〉）',
        dress: '神威灵装描述（如：神威灵装·星番）',
        appearance: '外貌特征与日常衣着气质',
        personality: '说话口吻、待人习惯与性格反差',
        background: '在天宫市或邻界的来历与日常处境',
        ability: '核心权能、发动方式与表现',
        limit: '能力限制、消耗或代价（必填，贴合约战平衡）',
        powerTier: POWER_TIERS.filter(Boolean),
        demon: '反转后的魔王名称（选填，最多48字）',
        demonAbility: '魔王权能及其与天使的区别（选填）',
        inverseDress: '反转灵装（选填）',
        inversePersonality: '反转后的性格、心智或另一人格（选填）',
        inverseTrigger: '可能导致反转的诱因（选填）',
        demonLimit: '魔王权能的限制与代价（选填）',
        inversePowerTier: INVERSE_TIERS,
        startForm: ['normal', 'inverse'],
        aliases: '别称1、别称2（用于世界书触发）',
        encounter: ['s1(空间震相遇)', 's2(来禅高中日常)', 's3(黄昏住宅街来访)', ''],
      },
    ],
  },
  constraints: {
    forbiddenNames: [...BUILTIN_CANON_NAMES],
    protectedWorldbookEntries: [...PROTECTED_OPENING_ENTRY_NAMES],
    romanceStages: ROMANCE_STAGES,
    cgRatings: CG_RATINGS,
    noTemplateMacros: '可用 {{user}}、{{char}}、<user>、<char> 指代玩家和角色。禁止其他模板指令和可执行代码。',
  },
};

export function buildAiPrompt(topic = 'spirit', idea = '') {
  if (topic === 'story_pack') {
    return [
      '请为《约会大作战》工坊创作一则开放式奇遇。只输出一个 JSON 对象，保留以下键并替换示例值。',
      JSON.stringify({ kind: 'story_pack', op: 'add', data: WORKSHOP_SCHEMA.data.story_pack }),
      '地点或角色留空时按另一项触发。好感、天气和时间不限定时留空，不替玩家作决定。',
      WORKSHOP_SCHEMA.constraints.noTemplateMacros,
      idea.trim(),
    ].filter(Boolean).join('\n');
  }
  if (topic === 'spirit') {
    return [
      '请为《约会大作战》SillyTavern 角色卡创意工坊设计一位原创精灵，严格输出单个 JSON 代码块，不要附加解释文字。',
      '',
      '【硬性规格】',
      '1. 顶层结构：{"format":"约战精灵包","version":1,"title":"作品标题","summary":"一句话简介(≤40字)","spirits":[ ... ]}',
      `2. 姓名不可与原作角色重名（禁名：${[...BUILTIN_CANON_NAMES].join('、')}）。`,
      '3. 单名精灵字段：',
      '   - name: 姓名（1~24字）',
      '   - codename: 识别代号（不含书名号，如 "星咏"）',
      '   - angel: 天使名称（贴合卡巴拉器物意象）',
      '   - dress: 神威灵装与日常服饰差异描述',
      '   - appearance: 外貌特征与神态细节',
      '   - personality: 说话口吻、相处习惯与内心反差',
      '   - background: 现界原因、与天宫市/AST/拉塔托斯克或邻界的关联，留出互动余地，不预设已被封印',
      '   - ability: 天使权能的具体机制与战术定位',
      '   - limit: 明确的发动限制或灵力代价',
      '   - powerTier: 仅限 "" | "E" | "D" | "C" | "B-A" | "AA-AAA" | "S"',
      '   - 仅在作者需要时填写反转设定。demon 魔王名称（单行，最多48字）、demonAbility 魔王权能、inverseDress 反转灵装、inversePersonality 反转人格、inverseTrigger 反转诱因、demonLimit 反转限制与代价。',
      '   - 开局形态 startForm 默认为 "normal"。只有明确要求反转开局才填写 "inverse"。反转战力 inversePowerTier 可留空或填 "SS"、"SSS"，不要替作者决定战力。常态与反转权能分开记录。',
      '   - aliases: 顿号分隔的常用简称（用于触发角色设定）',
      '   - encounter: 推荐初遇场景，仅限 "s1"（空间震废墟）| "s2"（学校日常）| "s3"（黄昏街角）| ""',
      `4. ${WORKSHOP_SCHEMA.constraints.noTemplateMacros}`,
      idea.trim() ? `\n【创作方向】\n${idea.trim()}` : '\n【创作方向】\n请自由发挥（或在此行替换为你想要的角色设想）。',
    ].join('\n');
  }

  return [
    '请为《约会大作战》角色卡编写 SillyTavern 世界书扩展条目 JSON，严格输出单个 JSON 代码块。',
    '【硬性规格】',
    '1. 结构：{"entries":{"0":{"comment":"[设定] 条目标题","content":"设定正文","constant":false,"selective":true,"key":["触发词1","触发词2"],"position":0,"depth":4,"order":1250,"disable":false}}}',
    '2. 条目命名建议带分类前缀：[角色] / [能力] / [地点] / [设定] / [武装] / [组织]。',
    `3. 严禁使用以下本局保留名：${[...PROTECTED_OPENING_ENTRY_NAMES].join('、')}。`,
  ].join('\n');
}
