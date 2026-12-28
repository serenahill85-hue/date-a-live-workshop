// 将上传解析出的部件对照当前原版基线，自动推导装法（新添 / 替换 / 可选停用）并过滤未改动的原版项。
import { REPLACE_ONLY_ENTRY_NAMES } from './card-catalog.js';
import { analyzeCode } from './codeflags.js';
import { avatarKey, checkTargetGuard, isCoreTarget, partBrief, partName, workHashInput } from './parts.js';
import { sha256Hex } from './digest.js';

export function originalPartsIndex(parts = []) {
  const rows = parts.map(r => 'alt_key' in r ? r : { ...r, alt_key: r.altKey ?? null, data: { image: r.imageHash } });
  const byKey = new Map();
  const byAlt = new Map();
  for (const r of rows) {
    byKey.set(`${r.kind}:${r.key}`, r);
    if (r.alt_key != null && !byAlt.has(`${r.kind}:${r.alt_key}`)) byAlt.set(`${r.kind}:${r.alt_key}`, r);
  }
  return { rows, byKey, byAlt };
}

const localHash = (kind, data) => sha256Hex(workHashInput(kind, data));

export function compareParsedUpload(index, parsed, partHash = localHash) {
  const items = [];
  let unchangedSkipped = 0;

  const pushItem = ({ kind, op, data, targetRow = null, selected = true }) => {
    const targetKey = targetRow ? targetRow.key : null;
    const targetAlt = targetRow ? targetRow.alt_key : null;
    const targetName = targetRow ? targetRow.name : null;
    checkTargetGuard(kind, op, targetKey ?? (kind === 'entry' ? data?.name : kind === 'script' ? data?.id : data?.script_name), data?.name);
    const name = op === 'disable' ? targetName : partName(kind, data);
    const code = op === 'disable' ? { flag: 'none', urls: [], hiddenChars: false } : analyzeCode(kind, data);
    items.push({
      kind,
      op,
      selected,
      target_key: targetKey,
      target_alt: targetAlt,
      target_name: targetName,
      target_hash: targetRow ? targetRow.hash : null,
      name,
      data: op === 'disable' ? null : data,
      hash: op === 'disable' ? null : partHash(kind, data),
      brief: op === 'disable' ? null : partBrief(kind, data),
      code,
      core: isCoreTarget(kind, op, targetKey ?? '', targetName ?? ''),
    });
  };

  for (const sp of parsed.spirits) pushItem({ kind: 'spirit', op: 'add', data: sp });
  for (const sv of parsed.saves) pushItem({ kind: 'save', op: 'add', data: sv });
  for (const part of parsed.extras || []) pushItem({ kind: part.kind, op: 'add', data: part.data });

  for (const av of parsed.avatars) {
    const key = avatarKey(av.roleName, av.variant);
    const orig = index?.byKey.get(`avatar:${key}`) ?? null;
    if (orig && orig.data?.image === av.image) {
      unchangedSkipped++;
      continue;
    }
    pushItem({ kind: 'avatar', op: orig ? 'replace' : 'add', data: av, targetRow: orig });
  }

  for (const cg of parsed.cgs) {
    const orig = index?.byKey.get(`cg:${cg.id}`) ?? null;
    pushItem({ kind: 'cg', op: orig ? 'replace' : 'add', data: cg, targetRow: orig });
  }

  const seenOrigEntries = new Set();
  for (const en of parsed.entries) {
    const orig = index?.byKey.get(`entry:${en.name}`) ?? null;
    if (orig) {
      seenOrigEntries.add(orig.key);
      if (orig.hash === partHash('entry', en)) {
        unchangedSkipped++;
        continue;
      }
      pushItem({ kind: 'entry', op: 'replace', data: en, targetRow: orig });
    } else {
      pushItem({ kind: 'entry', op: 'add', data: en });
    }
  }

  const seenOrigRegex = new Set();
  for (const rx of parsed.regexes) {
    const orig = (rx.id && index?.byKey.get(`regex:${rx.id}`)) || index?.byAlt.get(`regex:${rx.script_name}`) || null;
    if (orig) {
      seenOrigRegex.add(orig.key);
      if (orig.hash === partHash('regex', rx)) {
        unchangedSkipped++;
        continue;
      }
      pushItem({ kind: 'regex', op: 'replace', data: { ...rx, id: orig.key }, targetRow: orig });
    } else {
      pushItem({ kind: 'regex', op: 'add', data: rx });
    }
  }

  const seenOrigScripts = new Set();
  for (const sc of parsed.scripts) {
    const orig = (sc.id && index?.byKey.get(`script:${sc.id}`)) || index?.byAlt.get(`script:${sc.name}`) || null;
    if (orig) {
      seenOrigScripts.add(orig.key);
      if (orig.hash === partHash('script', sc)) {
        unchangedSkipped++;
        continue;
      }
      pushItem({ kind: 'script', op: 'replace', data: { ...sc, id: orig.key }, targetRow: orig });
    } else {
      pushItem({ kind: 'script', op: 'add', data: sc });
    }
  }

  // 若上传的是整张角色卡，缺失且非 replaceOnly 的原版条目/正则/脚本作为默认未勾选的「停用」候选列出
  if (parsed.type === 'card' && index) {
    for (const r of index.rows) {
      if (r.kind === 'entry' && !seenOrigEntries.has(r.key) && !REPLACE_ONLY_ENTRY_NAMES.has(r.key)) {
        pushItem({ kind: 'entry', op: 'disable', data: null, targetRow: r, selected: false });
      } else if (r.kind === 'regex' && !seenOrigRegex.has(r.key)) {
        pushItem({ kind: 'regex', op: 'disable', data: null, targetRow: r, selected: false });
      } else if (r.kind === 'script' && !seenOrigScripts.has(r.key)) {
        pushItem({ kind: 'script', op: 'disable', data: null, targetRow: r, selected: false });
      }
    }
  }

  return {
    type: parsed.type,
    suggestedTitle: parsed.name,
    suggestedSummary: parsed.summary || '',
    unchangedSkipped,
    items,
    parts: items,
  };
}
