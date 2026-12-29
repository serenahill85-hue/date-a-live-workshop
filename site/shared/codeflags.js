// 扫描部件中的可执行代码、外部远程网址与双向隐藏控制符（供服务端、前端与卡内入口同源复用）。

const BIDI_RE = /[\u202a-\u202e\u2066-\u2069]/;
const URL_RE = /https?:\/\/[^\s"'`<>)\]]+/gi;
const PASSIVE_ASSET_RE = /\.(?:webp|png|jpe?g|gif|avif|svg|mp3|m4a|ogg|wav)(?:[?#][^\s"'`<>)]*)?$/i;
const EXEC_HTML_RE = /<\s*(?:script|iframe|object|embed|meta|link|base)\b|javascript\s*:|<%[\s\S]*?%>/i;

function hasExecutableMarkup(text) {
  if (EXEC_HTML_RE.test(text)) return true;
  // 仅检查开始标签内的属性名，略过引号内的内容（包括 > 和普通英文键值）。
  for (const [tag] of text.matchAll(/<[a-z](?:[^<>"']|"[^"]*"|'[^']*')*>/gi)) {
    if (/[\s/]on[a-z]+\s*=/i.test(tag.replace(/"[^"]*"|'[^']*'/g, ' '))) return true;
  }
  return false;
}

function extractUrls(text) {
  if (typeof text !== 'string' || !text) return [];
  const out = new Set();
  for (const m of text.matchAll(URL_RE)) {
    const u = m[0].replace(/[.,;:!?，。；：！？]+$/, '');
    out.add(u);
  }
  return [...out].slice(0, 30);
}

export function analyzeCode(kind, data) {
  if (!data || typeof data !== 'object') return { flag: 'none', urls: [], hiddenChars: false };
  const rawJson = JSON.stringify(data);
  const hiddenChars = BIDI_RE.test(rawJson);

  // 音频外链无论扩展名如何，均需向玩家展示远端域名。
  if (kind === 'audio' && data.url) return { flag: 'remote', urls: [data.url], hiddenChars };

  // 纯数据部件（角色、存档、头像、插画相册）不含可执行代码
  if (kind === 'spirit' || kind === 'save' || kind === 'avatar' || kind === 'cg') {
    return { flag: 'none', urls: [], hiddenChars };
  }

  if (kind === 'script') {
    const content = String(data.content ?? '');
    const urls = extractUrls(content).filter(u => !PASSIVE_ASSET_RE.test(u));
    return {
      flag: urls.length ? 'remote' : 'code',
      urls,
      hiddenChars,
    };
  }

  if (kind === 'regex') {
    const rep = String(data.replace_string ?? '');
    const hasExec = hasExecutableMarkup(rep) || /```html\b/i.test(rep);
    if (!hasExec) return { flag: 'none', urls: [], hiddenChars };
    const urls = extractUrls(rep).filter(u => !PASSIVE_ASSET_RE.test(u));
    return { flag: urls.length ? 'remote' : 'code', urls, hiddenChars };
  }

  if (kind === 'entry') {
    const content = String(data.content ?? '');
    const hasExec = hasExecutableMarkup(content);
    if (!hasExec) return { flag: 'none', urls: [], hiddenChars };
    const urls = extractUrls(content).filter(u => !PASSIVE_ASSET_RE.test(u));
    return { flag: urls.length ? 'remote' : 'code', urls, hiddenChars };
  }

  return { flag: 'none', urls: [], hiddenChars };
}
