import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isAudioFile, MAX_AUDIO_BYTES } from '../shared/audio.js';
import { fail, sha256Buf } from './util.js';

const MIME = { mp3: 'audio/mpeg', opus: 'audio/ogg', ogg: 'audio/ogg' };
const fileOf = (dir, hash, ext) => join(dir, 'audio', `${hash}.${ext}`);

export function storeAudio(dataDir, bytes, ext) {
  if (bytes.length > MAX_AUDIO_BYTES) fail(413, 'audio-too-large', '单个音频不能超过 3 MB');
  if (!isAudioFile(bytes, ext)) fail(400, 'bad-audio', '文件内容与音频格式不符，请上传 OGG、Opus 或 MP3');
  const hash = sha256Buf(bytes);
  const path = fileOf(dataDir, hash, ext);
  if (!existsSync(path)) {
    mkdirSync(join(dataDir, 'audio'), { recursive: true });
    writeFileSync(path, bytes);
  }
  return { hash, ext, size: bytes.length, url: `/api/audio/${hash}.${ext}` };
}

// 来自 normalizeAudio 的部件只会带 64 位内容哈希和规定的扩展名。
export function audioSize(dataDir, { hash, ext }) {
  const size = statSync(fileOf(dataDir, hash, ext), { throwIfNoEntry: false })?.size;
  if (!size) fail(400, 'missing-audio', '引用的音频尚未上传');
  return size;
}

export async function readAudio(dataDir, hash, ext) {
  if (!/^[0-9a-f]{64}$/.test(hash) || !Object.hasOwn(MIME, ext)) fail(404, 'bad-audio-path', '音频不存在');
  const bytes = await readFile(fileOf(dataDir, hash, ext)).catch(() => null);
  if (!bytes) fail(404, 'missing-audio', '作品引用的音频不存在');
  return { bytes, mime: MIME[ext] };
}
