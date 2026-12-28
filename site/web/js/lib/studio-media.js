// 上传集中在正式发布时。试装和导入的媒体只用工坊已有的内容哈希与包格式。
import { api } from './api.js';
import { encodeImageToWebpBlob } from './image-webp.js';
import { isAudioFile, MAX_AUDIO_BYTES } from '/shared/audio.js';
import { sha256Hex } from '/shared/digest.js';
import { partImageHashes, normalizePart, partName } from '/shared/parts.js';

const hashPattern = /^[0-9a-f]{64}$/;
const rawHash = value => String(value || '').replace(/^\/api\/images\/|\.webp$/g, '');
const webp = hash => `/api/images/${hash}.webp`;
const mime = ext => ext === 'mp3' ? 'audio/mpeg' : 'audio/ogg';

function fromEncoded(data, type) {
  const binary = atob(String(data).replace(/^data:[^,]+,/, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

function asBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dependencies(parts, cover) {
  const map = new Map();
  for (const { kind, data } of parts) {
    if (!data) continue;
    for (const hash of partImageHashes(kind, data)) {
      map.set(hash, { kind: ['spirit', 'save'].includes(kind) ? 'avatar' : kind });
    }
    if (kind === 'audio' && data.hash) map.set(data.hash, { kind, ext: data.ext });
  }
  const hash = rawHash(cover);
  if (hashPattern.test(hash) && !map.has(hash)) map.set(hash, { kind: 'cover' });
  return map;
}

// 有的工坊服务器会再次净化 WebP，发布时只改素材字段，不搜索替换作者写的正文。
function rewriteMedia(payload, uploaded) {
  const replace = value => uploaded.get(value) || value;
  const avatar = value => typeof value === 'string' && value.startsWith('avatar:') ? 'avatar:' + replace(value.slice(7)) : replace(value);
  payload.cover = uploaded.get(rawHash(payload.cover)) || payload.cover;
  for (const { kind, data } of payload.parts) {
    if (!data) continue;
    if (kind === 'standee') {
      for (const key of Object.keys(data.images)) data.images[key] = replace(data.images[key]);
    } else if (kind === 'scene' || kind === 'theme') {
      for (const key of kind === 'scene' ? ['day', 'dusk', 'night'] : ['home', 'chat']) {
        if (data[key]) data[key] = replace(data[key]);
      }
    } else if (kind === 'save') {
      const d = data.draft;
      if (d.playerAvatar) d.playerAvatar = avatar(d.playerAvatar);
      for (const sp of [d.playerSpirit, ...d.customSpirits || []]) if (sp?.avatar) sp.avatar = avatar(sp.avatar);
    } else if (kind === 'spirit') data.avatar = avatar(data.avatar);
    else if (['cg','avatar','sticker'].includes(kind)) data.image = replace(data.image);
  }
  return payload;
}

export function normalizeSubmission(payload) {
  const parts = payload.parts.map((raw, ord) => {
    const kind = raw.kind;
    const op = raw.op || 'add';
    const data = op === 'disable' ? null : normalizePart(kind, raw.data, ord);
    const targetKey = raw.targetKey || raw.target_key || null;
    return {
      kind, op, data, ord,
      name: data ? partName(kind, data) : raw.name || targetKey,
      targetKey, targetAlt: raw.targetAlt || raw.target_alt || null,
      targetName: raw.targetName || raw.target_name || targetKey,
      targetHash: raw.targetHash || raw.target_hash || null,
    };
  });
  return { ...payload, parts };
}

export function studioMedia() {
  const files = new Map();
  function clear() {
    for (const item of files.values()) URL.revokeObjectURL(item.url);
    files.clear();
  }

  function hold(hash, blob) {
    if (!files.has(hash)) files.set(hash, { blob, url: URL.createObjectURL(blob) });
    return { hash, url: files.get(hash).url };
  }

  async function addImage(file, kind = 'avatar') {
    const { blob, ...size } = await encodeImageToWebpBlob(file, kind);
    if (blob.size > 3 * 1024 * 1024) throw new Error('压缩后的图片超过 3 MB，请缩小尺寸');
    return { ...hold(sha256Hex(new Uint8Array(await blob.arrayBuffer())), blob), ...size };
  }

  async function addAudio(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (file.size > MAX_AUDIO_BYTES) throw new Error('音频单文件不可超过 3 MB');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isAudioFile(bytes, ext)) throw new Error('请使用有效的 OGG、Opus 或 MP3 文件');
    return { ...hold(sha256Hex(bytes), new Blob([bytes], { type: mime(ext) })), ext };
  }

  async function hydrate(bundle, { fromCard = false } = {}) {
    for (const [hash, { kind, ext }] of dependencies(bundle.parts || [])) {
      const audio = kind === 'audio';
      const encoded = (audio ? bundle.audio : bundle.images)?.[hash];
      if (files.has(hash)) continue;
      if (!encoded) {
        if (fromCard) throw new Error('没有读到所选素材。请回到小手机打开原图，确认可以显示后再分享。');
        continue;
      }
      const blob = fromEncoded(encoded, audio ? mime(ext) : 'image/webp');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (hash !== sha256Hex(bytes)) throw new Error('素材内容与作品包索引不相符，请重新选择');
      if (audio && !isAudioFile(bytes, ext)) throw new Error('作品包内音频格式无效');
      hold(hash, blob);
    }
  }

  async function bundleForTrial(payload, trialId) {
    const { parts, ...metadata } = payload;
    const bundle = { work: { ...metadata, id: trialId, version: 1, local: true }, parts, images: {}, audio: {} };
    for (const [hash, { kind, ext }] of dependencies(parts)) {
      const audio = kind === 'audio';
      let blob = files.get(hash)?.blob;
      if (!blob) {
        // 编辑已发布版本时，原有未替换的素材只读取其工坊静态文件。
        const response = await fetch(audio ? `/api/audio/${hash}.${ext}` : webp(hash));
        if (!response.ok) throw new Error('缺少作品素材，请重新选择图片或音频');
        blob = await response.blob();
      }
      (audio ? bundle.audio : bundle.images)[hash] = await asBase64(blob);
    }
    return bundle;
  }

  async function uploadSelected(payload) {
    const replacements = new Map();
    for (const [hash, { kind, ext }] of dependencies(payload.parts, payload.cover)) {
      const blob = files.get(hash)?.blob;
      if (!blob) continue;
      const audio = kind === 'audio';
      const url = audio ? `/api/audio?ext=${ext}` : `/api/images?kind=${kind}`;
      const saved = await api(url, {
        method: 'POST', body: blob, rawBody: true, headers: { 'Content-Type': blob.type },
      });
      if (!audio) replacements.set(hash, saved.hash);
    }
    return rewriteMedia(payload, replacements);
  }

  function image(value) {
    const hash = rawHash(value);
    if (hashPattern.test(hash)) return files.get(hash)?.url || webp(hash);
    return String(value || '').startsWith('/art/') ? value : '';
  }

  return { files, clear, hold, addImage, addAudio, image, hydrate, bundleForTrial, uploadSelected };
}
