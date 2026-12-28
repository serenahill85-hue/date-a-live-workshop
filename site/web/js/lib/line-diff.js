import { esc } from './dom.js';

// 只为改动区找公共行。长正文通常只改几句，先排除整段相同的头尾。
export function diffLines(before, after) {
  const lines = text => text === '' ? [] : String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const a = lines(before), b = lines(after);
  const out = [];
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && a[start] === b[start]) out.push([' ', a[start++]]);
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const m = endA - start, n = endB - start;
  let i = start, j = start;
  if (m && n && m * n <= 1_000_000) {
    const width = n + 1;
    const lengths = new Uint32Array((m + 1) * width);
    for (let x = m - 1; x >= 0; x--) {
      for (let y = n - 1; y >= 0; y--) {
        const k = x * width + y;
        lengths[k] = a[x + start] === b[y + start]
          ? lengths[k + width + 1] + 1
          : Math.max(lengths[k + width], lengths[k + 1]);
      }
    }
    while (i < endA && j < endB) {
      const k = (i - start) * width + j - start;
      if (a[i] === b[j]) {
        out.push([' ', a[i++]]);
        j++;
      } else if (lengths[k + width] >= lengths[k + 1]) out.push(['-', a[i++]]);
      else out.push(['+', b[j++]]);
    }
  } else if (m && n) {
    // 超长文本按相同的后续行就近对齐，不做平方级分配，原文仍可完整核对。
    const positions = new Map();
    for (let y = endB - 1; y >= start; y--) {
      if (!positions.has(b[y])) positions.set(b[y], []);
      positions.get(b[y]).push(y);
    }
    while (i < endA && j < endB) {
      const next = positions.get(a[i]);
      while (next?.length && next.at(-1) < j) next.pop();
      if (!next?.length) out.push(['-', a[i++]]);
      else {
        while (j < next.at(-1)) out.push(['+', b[j++]]);
        out.push([' ', a[i++]]);
        j++;
      }
    }
  }
  while (i < endA) out.push(['-', a[i++]]);
  while (j < endB) out.push(['+', b[j++]]);
  while (i < a.length) out.push([' ', a[i++]]);
  return out;
}

export function lineDiff(before, after, oldLabel = '原卡', newLabel = '作品') {
  const rows = diffLines(before, after);
  if (rows.every(([op]) => op === ' ')) return '<p class="ws-muted">文本相同</p>';
  const html = [];
  const row = ([op, line]) => `<span class="ws-change${op === '+' ? ' add' : op === '-' ? ' del' : ''}"><b>${op}</b><code>${esc(line) || ' '}</code></span>`;
  for (let i = 0; i < rows.length;) {
    if (rows[i][0] !== ' ') {
      html.push(row(rows[i++]));
      continue;
    }
    let end = i + 1;
    while (end < rows.length && rows[end][0] === ' ') end++;
    if (end - i > 7) {
      if (i > 0) html.push(row(rows[i++]), row(rows[i++]));
      const stop = end === rows.length ? end : end - 2;
      html.push(`<details><summary>展开 ${stop - i} 行相同内容</summary><code class="ws-unchanged">${esc(rows.slice(i, stop).map(r => r[1]).join('\n'))}</code></details>`);
      i = stop;
    }
    while (i < end) html.push(row(rows[i++]));
  }
  return `<div class="ws-diff"><div class="ws-diff-key"><span class="del">− ${esc(oldLabel)}</span><span class="add">+ ${esc(newLabel)}</span></div>${html.join('')}</div>`;
}
