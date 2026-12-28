// 上传与离线导入都按内容核对，不采用浏览器提供的 MIME。
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024;

function has(bytes, offset, magic) {
  for (let i = 0; i < magic.length; i++) if (bytes[offset + i] !== magic.charCodeAt(i)) return false;
  return true;
}

export function isAudioFile(bytes, ext) {
  if (!bytes || bytes.length < 8 || bytes.length > MAX_AUDIO_BYTES) return false;
  if (ext === 'ogg' || ext === 'opus') {
    if (!has(bytes, 0, 'OggS') || bytes[4] !== 0 || !bytes[26]) return false;
    const body = 27 + bytes[26]; // Ogg 首个逻辑流的音频识别包位于分段表后
    if (body + bytes[27] > bytes.length) return false;
    if (has(bytes, body, 'OpusHead')) return bytes[27] >= 19 && bytes[body + 9] > 0;
    return ext === 'ogg' && bytes[body] === 1 && has(bytes, body + 1, 'vorbis') && bytes[27] >= 30;
  }
  if (ext !== 'mp3') return false;
  // 跳过 ID3v2（可选）。标签本身不是 MP3，仍需 MPEG Layer III 帧。
  let i = 0;
  if (has(bytes, 0, 'ID3')) {
    for (let j = 6; j < 10; j++) if (bytes[j] & 0x80) return false;
    i = 10 + (bytes[6] << 21) + (bytes[7] << 14) + (bytes[8] << 7) + bytes[9];
    if (bytes[3] === 4 && (bytes[5] & 0x10)) i += 10;
  }
  const flags = bytes[i + 1], info = bytes[i + 2];
  return i + 4 < bytes.length && bytes[i] === 0xff && (flags & 0xe6) === 0xe2 && (flags & 0x18) !== 8 &&
    (info & 0xf0) !== 0xf0 && (info & 12) !== 12;
}
