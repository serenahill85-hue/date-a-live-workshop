// 由 tools/sync-from-card-dev.mjs 从主卡维护源码生成，请勿手改。
export function normalizeLore(rows) {
  if (!Array.isArray(rows)) return [];
  const offset = 1100000000;
  const list = rows.filter(row => row && typeof row === 'object' && !Array.isArray(row));
  const requested = list.map(row => {
    const slot = Number(row.slot) || Number(row.uid) - offset;
    return Number.isInteger(slot) && slot > 0 && slot < 100000000 ? slot : 0;
  });
  const reserved = new Set(requested), used = new Set();
  const flag = (value, fallback) => value == null || value === '' ? fallback :
    !/^(?:false|0|off)$/i.test(String(value).trim());
  const clean = value => typeof value === 'string' ? value.trim() : '';
  let next = 1;
  return list.map((row, i) => {
    let slot = requested[i];
    if (!slot || used.has(slot)) {
      while (reserved.has(next)) next++;
      slot = next++;
    }
    used.add(slot);
    const raw = Array.isArray(row.keys) ? row.keys : clean(row.keys).split(/[,，、\n]/);
    const keys = [...new Set(raw.map(clean).filter(Boolean))];
    const enabled = flag(row.enabled,true);
    const title = clean(row.title) || (enabled ? keys[0] || '未命名词条' : '');
    return {uid:offset+slot,slot,title,keys,constant:flag(row.constant,!keys.length),enabled,
      content:typeof row.content === 'string' ? row.content : ''};
  });
}
