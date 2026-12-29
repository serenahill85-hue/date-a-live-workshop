// 由 tools/sync-from-card-dev.mjs 从主卡维护源码生成，请勿手改。
// 工坊与本机导出复用。只投影装配提示词所需的数据，原生镜像由 validatePreset 重新生成。
export function sharePreset(preset) {
  if (!Array.isArray(preset?.prompts)) throw new Error('请选择包含提示条目的小手机预设。');
  // 保留作者手填的正文和正常链接。误把密钥或连接配置粘进文本时，只在分享边界提示。
  function text(v, fallback = '') {
    if (typeof v !== 'string') return fallback;
    if (/-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----|\b(?:sk-[a-zA-Z0-9_-]{20,}|AIza[a-zA-Z0-9_-]{30,})/.test(v) ||
        /\b(?:api[_-]?key|private_key|proxy_password|access_token|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+)?[a-z0-9+\/._=-]{8,}|\b(?:base|custom)[_-]?url["']?\s*[:=]\s*["']?https?:\/\//i.test(v)) {
      throw new Error('手机预设文字中含疑似密钥或连接配置，请移除后再分享。');
    }
    return v;
  }
  const strings = v => Array.isArray(v) ? v.filter(s => typeof s === 'string').map(s => text(s)) : [];
  function prompt(row, index) {
    const id = text(row?.id || row?.identifier).trim() || 'prompt-' + (index + 1);
    const inChat = row?.position?.type === 'in_chat' || (!row?.position && row?.injection_position === 1);
    const depth = row?.position?.depth ?? row?.injection_depth, order = row?.position?.order ?? row?.injection_order;
    const p = {
      id, name:text(row?.name, id), enabled:row?.enabled !== false,
      role:text(row?.role,'system'), marker:row?.marker === true || !!row?.source,
      position:inChat ? { type:'in_chat', depth:Number.isSafeInteger(depth) ? depth : 4,
        order:Number.isSafeInteger(order) ? order : 100 } : { type:'relative' }
    };
    if (!p.marker || typeof row?.content === 'string') p.content = text(row?.content);
    if (text(row?.source)) p.source = row.source;
    if (Array.isArray(row?.phoneTasks)) p.phoneTasks = strings(row.phoneTasks);
    if (Array.isArray(row?.injection_trigger)) p.injection_trigger = strings(row.injection_trigger);
    for (const key of ['forbid_overrides','system_prompt']) if (typeof row?.[key] === 'boolean') p[key] = row[key];
    const m = row?.material;
    if (m) p.material = {
      mode:m.mode === 'custom' ? 'custom' : 'auto', before:text(m.before), after:text(m.after),
      text:m.mode === 'custom' ? text(m.text) : '',
      messages:m.mode === 'custom' && Array.isArray(m.messages) ? m.messages.map(v => ({
        role:text(v?.role,'user'), content:text(v?.content), ...(text(v?.name) ? {name:v.name} : {})
      })) : []
    };
    return p;
  }
  const f = preset.nativePromptSettings || {};
  const result = {
    version:1, sourceName:text(preset.sourceName) || '手机预设', sourceKind:text(preset.sourceKind) || 'workshop',
    prompts:preset.prompts.map(prompt),
    prompts_unused:Array.isArray(preset.prompts_unused) ? preset.prompts_unused.map((p,i) => prompt(p,i+preset.prompts.length)) : [],
    nativePromptSettings:{
      wi_format:text(f.wi_format,'{0}'), personality_format:text(f.personality_format,'{{personality}}'),
      scenario_format:text(f.scenario_format,'{{scenario}}'), new_chat_prompt:text(f.new_chat_prompt,'[Start a new Chat]'),
      new_example_chat_prompt:text(f.new_example_chat_prompt,'[Example Chat]'),
      names_behavior:[-1,0,1,2].includes(f.names_behavior) ? f.names_behavior : 0
    }
  };
  if (Number.isSafeInteger(preset.storyTurns)) result.storyTurns = preset.storyTurns;
  return result;
}
