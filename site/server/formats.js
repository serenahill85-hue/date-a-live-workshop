import { PartError } from '../shared/parts.js';
import { parseJsonUpload } from '../shared/formats.js';
export { rawFromCardBook, entryFromWorldInfo, entryFromCardBook, regexFromTavern, allCardScripts, partsFromCard } from '../shared/formats.js';

export function cardJsonFromPng(buf) {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 8 || SIG.some((b, i) => buf[i] !== b)) return null;
  const found = {};
  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const start = pos + 8;
    if (start + len > buf.length) break;
    if (type === 'tEXt') {
      const data = buf.subarray(start, start + len);
      const zero = data.indexOf(0);
      if (zero > 0) {
        const keyword = data.toString('latin1', 0, zero).toLowerCase();
        if (keyword === 'ccv3' || keyword === 'chara') found[keyword] = data.toString('latin1', zero + 1);
      }
    }
    if (type === 'IEND') break;
    pos = start + len + 4;
  }
  const b64 = found.ccv3 ?? found.chara;
  if (!b64) return null;
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

export function parseUpload(buf, filename = '') {
  let json;
  const fromPng = cardJsonFromPng(buf);
  if (fromPng) json = fromPng;
  else {
    const text = buf.toString('utf8').replace(/^\uFEFF/, '');
    try {
      json = JSON.parse(text);
    } catch {
      throw new PartError('无法识别文件：请上传有效的 JSON 文件或角色卡 PNG');
    }
  }

  return parseJsonUpload(json, filename);
}
