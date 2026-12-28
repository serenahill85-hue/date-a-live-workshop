// 图片内容寻址存储（WebP）：同时服务方形头像（avatar）、比例插画/小手机相册（cg）与自定义封面。
// 浏览器端统一用 Canvas 转成 WebP 上传；若服务器装有 cwebp（容器内默认配备），额外执行 -metadata none 重编码剥离元数据；
// 本机 Windows 开发环境无 cwebp 时，严格核验 RIFF/WEBP 头、宽高范围并剥离多余尾字节，保证零外部依赖即可开发与跑满测试。
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fail, sha256Buf } from './util.js';

export const HASH64 = /^[0-9a-f]{64}$/;
export const MAX_AVATAR_BYTES = 256 * 1024;
export const MAX_CG_BYTES = 3 * 1024 * 1024;

const dirOf = dataDir => join(dataDir, 'images');
const fileOf = (dataDir, hash) => join(dirOf(dataDir), hash.slice(0, 2), `${hash}.webp`);

export function isWebp(buf) {
  return Buffer.isBuffer(buf) && buf.length > 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP';
}

export function webpSize(buf) {
  if (!isWebp(buf)) return null;
  const chunk = buf.toString('latin1', 12, 16);
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const b = buf.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X' && buf.length >= 30) {
    return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
  }
  return null;
}

/** 只保留标准图像块（剥掉 EXIF / XMP / ICCP 等非必要块），无 cwebp 时也能去元数据 */
export function sanitizeWebpBuffer(buf) {
  if (!isWebp(buf)) return null;
  const riffPayloadLen = buf.readUInt32LE(4);
  const end = Math.min(buf.length, riffPayloadLen + 8);
  const chunkType = buf.toString('latin1', 12, 16);
  if (chunkType === 'VP8 ' || chunkType === 'VP8L') {
    const cLen = buf.readUInt32LE(16);
    const total = 20 + cLen + (cLen & 1);
    if (total > end) return null;
    const clean = Buffer.from(buf.subarray(0, total));
    clean.writeUInt32LE(total - 8, 4);
    return clean;
  }
  if (chunkType === 'VP8X') {
    const allowed = new Set(['VP8X', 'ALPH', 'VP8 ', 'VP8L', 'ANIM', 'ANMF']);
    const chunks = [];
    let pos = 12;
    while (pos + 8 <= end) {
      const id = buf.toString('latin1', pos, pos + 4);
      const len = buf.readUInt32LE(pos + 4);
      const padded = len + (len & 1);
      if (pos + 8 + padded > end) return null;
      if (allowed.has(id)) chunks.push(buf.subarray(pos, pos + 8 + padded));
      pos += 8 + padded;
    }
    if (!chunks.length) return null;
    // 清除 VP8X flags 中的 ICCP(0x20) / EXIF(0x08) / XMP(0x04) 标志位
    const first = Buffer.from(chunks[0]);
    if (first.toString('latin1', 0, 4) === 'VP8X' && first.length >= 18) {
      first[8] &= ~(0x20 | 0x08 | 0x04);
      chunks[0] = first;
    }
    const bodyLen = chunks.reduce((s, c) => s + c.length, 4);
    const head = Buffer.alloc(12);
    head.write('RIFF', 0, 'latin1');
    head.writeUInt32LE(bodyLen, 4);
    head.write('WEBP', 8, 'latin1');
    return Buffer.concat([head, ...chunks]);
  }
  return null;
}

export const hasImage = (dataDir, hash) => HASH64.test(hash) && existsSync(fileOf(dataDir, hash));

export function storeWebpSync(dataDir, buf) {
  const clean = sanitizeWebpBuffer(buf);
  if (!clean) fail(400, 'bad-image', '图片不是有效的 WebP 格式');
  const dim = webpSize(clean);
  if (!dim || dim.w < 32 || dim.h < 32 || dim.w > 2560 || dim.h > 2560) {
    fail(400, 'bad-image', '图片尺寸不在允许范围内（32～2560px）');
  }
  const hash = sha256Buf(clean);
  const file = fileOf(dataDir, hash);
  if (!existsSync(file)) {
    mkdirSync(join(dirOf(dataDir), hash.slice(0, 2)), { recursive: true });
    writeFileSync(file, clean);
  }
  return { hash, width: dim.w, height: dim.h, size: clean.length };
}

export function readImageSync(dataDir, hash) {
  if (!HASH64.test(hash)) return null;
  try {
    return readFileSync(fileOf(dataDir, hash));
  } catch {
    return null;
  }
}

export async function readImage(dataDir, hash) {
  if (!HASH64.test(hash)) return null;
  try {
    return await readFile(fileOf(dataDir, hash));
  } catch {
    return null;
  }
}

const runExec = (cmd, args, timeout) =>
  new Promise((ok, bad) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) =>
      err ? bad(Object.assign(err, { stderr })) : ok(stdout),
    );
  });

/**
 * 接收前端裁好/压缩好的图片（WebP 或 PNG，kind='avatar'|'cg'|'cover'）并落盘为干净 WebP。
 */
export async function storeUploadedImage(config, buf, kind = 'avatar') {
  const maxBytes = kind === 'avatar' ? MAX_AVATAR_BYTES : MAX_CG_BYTES;
  if (!Buffer.isBuffer(buf) || !buf.length) fail(400, 'bad-image', '未收到图片内容');
  if (buf.length > maxBytes * 2) fail(413, 'image-too-large', '图片体积超出限制');

  // 画布上传的合规 WebP 直接走下方净化与尺寸检查，避免差分图经历第二次有损压缩。
  if (config.cwebp && (!isWebp(buf) || buf.length > maxBytes)) {
    const dir = await mkdtemp(join(tmpdir(), 'dalimg-'));
    try {
      const src = join(dir, 'in.img');
      const out = join(dir, 'out.webp');
      await writeFile(src, buf);
      const [cmd, ...pre] = config.cwebp;
      const quality = kind === 'avatar' ? '84' : '88';
      const resizeArgs = kind === 'avatar' ? ['-resize', '256', '256'] : [];
      await runExec(cmd, [...pre, '-quiet', '-q', quality, '-m', '4', '-metadata', 'none', ...resizeArgs, src, '-o', out], 20_000).catch(() => {
        fail(400, 'bad-image', '图片格式无法解析，请换一张 JPG / PNG / WebP 重试');
      });
      const webp = await readFile(out);
      if (webp.length > maxBytes) fail(400, 'bad-image', '图片压缩后仍超出体积上限');
      return storeWebpSync(config.dataDir, webp);
    } finally {
      rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // 本机无 cwebp 时：接收浏览器端 canvas.toBlob('image/webp') 生成的 WebP，执行块净化与尺寸校验
  if (!isWebp(buf)) {
    fail(400, 'bad-image', '请通过网页端上传图片（自动转为 WebP）');
  }
  if (buf.length > maxBytes) fail(400, 'bad-image', '图片体积超出限制');
  const saved = storeWebpSync(config.dataDir, buf);
  if (kind === 'avatar' && Math.abs(saved.width - saved.height) > 4) {
    fail(400, 'bad-image', `角色头像须为方形图片（当前 ${saved.width}×${saved.height}）`);
  }
  return saved;
}
