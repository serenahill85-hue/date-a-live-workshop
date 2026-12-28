import { api } from './api.js';
import { parseJsonUpload } from '/shared/formats.js';
import { originalPartsIndex, compareParsedUpload } from '/shared/compare.js';
import { normalizeSubmission } from './studio-media.js';

function pngCard(bytes) {
  const view = new DataView(bytes.buffer);
  const ascii = new TextDecoder('latin1');
  let payload = '';
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at);
    const type = ascii.decode(bytes.subarray(at + 4, at + 8));
    if (type === 'IEND' || at + size + 12 > bytes.length) break;
    if (type === 'tEXt') {
      const data = bytes.subarray(at + 8, at + 8 + size);
      const zero = data.indexOf(0);
      const key = ascii.decode(data.subarray(0, Math.max(0, zero))).toLowerCase();
      if (key === 'chara' || key === 'ccv3') payload = ascii.decode(data.subarray(zero + 1));
      if (key === 'ccv3') break;
    }
    at += size + 12;
  }
  if (!payload) return null;
  const decoded = atob(payload);
  const raw = new Uint8Array(decoded.length);
  for (let i = 0; i < raw.length; i++) raw[i] = decoded.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(raw));
}

// 从网页读取原版索引，文件内容永远留在浏览器中，沿用服务器的格式归一与差异识别。
export function localFileParser(media) {
  let original;
  return async file => {
    let obj;
    try {
      obj = /\.png$/i.test(file.name)
        ? pngCard(new Uint8Array(await file.arrayBuffer()))
        : JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('文件格式不完整，请选择有效的 JSON 或角色卡 PNG');
    }
    if (!obj) return { items: [] };
    if (Array.isArray(obj.parts) && obj.parts.length) {
      const { parts } = normalizeSubmission({ parts: obj.parts });
      await media.hydrate({ parts, images: obj.images, audio: obj.audio });
      return {
        type: 'bundle', items: parts,
        suggestedTitle: obj.work?.title || obj.title,
        suggestedSummary: obj.work?.summary || obj.summary,
      };
    }
    const parsed = parseJsonUpload(obj, file.name);
    if (parsed.type === 'card' || parsed.entries.length || parsed.regexes.length || parsed.scripts.length || parsed.avatars.length || parsed.cgs.length) {
      original ??= api('/api/originals/current').then(r => originalPartsIndex(r.parts)).catch(() => null);
    }
    return compareParsedUpload(await original, parsed);
  };
}
