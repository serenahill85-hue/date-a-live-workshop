// 面向 AI 智能体（AX）与创作者（DX）的机器契约与一键生成协议。
import { BUILTIN_CANON_NAMES, PROTECTED_OPENING_ENTRY_NAMES } from './card-catalog.js';
import { CG_RATINGS, POWER_TIERS, ROMANCE_STAGES, INVERSE_TIERS } from './parts.js';

export const WORKSHOP_SCHEMA = {
  schema: 'date-a-live-workshop/v1',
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
