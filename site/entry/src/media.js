// 零侵入图片与插画双写兼容桥（ADR 0003）：
// 1) 酒馆服务器文件层：/user/images/dal-workshop/<hash>.webp（换设备/清浏览器缓存不丢图）
// 2) 小手机 IndexedDB 层：严格对齐原卡 DALPhoneMedia 无 keyPath 外部键格式（put(blob, 'avatar:<hash>')），工坊头像另供选择，不占玩家手裁收藏
// 3) 运行时钩子层：未安装默认头像替换或工坊 CG 时绝对零触碰原卡全局变量；安装后安全包装 __DAL_ART_URL__ 与 __DAL_CG_CATALOG_OVERRIDE__

import { isAudioFile, MAX_AUDIO_BYTES } from '../../shared/audio.js';
import { sha256Hex } from '../../shared/digest.js';
import { avatarKey, partImageHashes } from '../../shared/parts.js';
import { BUILTIN_AVATARS } from '../../shared/card-catalog.js';

const IDB_NAME = 'dal-phone-media-v1';
const IDB_STORE = 'images';
const PANEL_CDN_PREFIX = 'https://birdimage.kdns.fr/PicGo/DateaLive/panel/';

const fileHash = /^[a-f0-9]{64}$/;
export function imageUrl(hash) {
  return fileHash.test(hash) ? '/user/images/dal-workshop/' + hash + '.webp' : '';
}
function audioUrl(data) {
  return '/user/files/dal-workshop-' + data.hash + '.' + data.ext;
}

function decode(b64) {
  const raw = String(b64 || '').replace(/^data:[^,]+,/, '');
  if (raw.length > 4 * Math.ceil(MAX_AUDIO_BYTES / 3)) throw new Error('单个素材超过 3 MB。');
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function encode(bytes) {
  let binary = '';
  for (let off = 0; off < bytes.length; off += 32768)
    binary += String.fromCharCode(...bytes.subarray(off, off + 32768));
  return btoa(binary);
}
function validWebp(bytes) {
  return bytes.length >= 30 && bytes.length <= 3 * 1024 * 1024 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    ['WEBPVP8 ', 'WEBPVP8L', 'WEBPVP8X'].includes(String.fromCharCode(...bytes.subarray(8, 16)));
}
async function digest(bytes) {
  if (!globalThis.crypto?.subtle) return sha256Hex(bytes);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

// 与小手机共用一个数据库和同一类键，兼容旧版有 keyPath 的存储区。
function cachedImage(win, hash, blob) {
  if (!win?.indexedDB || !hash) return Promise.resolve(null);
  const key = 'avatar:' + String(hash).toLowerCase();
  return new Promise(resolve => {
    const req = win.indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction(IDB_STORE, blob ? 'readwrite' : 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const op = !blob ? store.get(key) : store.keyPath
          ? store.put({ id:key, blob, mime:'image/webp', updatedAt:Date.now() }) : store.put(blob, key);
        tx.oncomplete = () => resolve(blob || op.result?.blob || op.result || null);
        tx.onabort = tx.onerror = () => resolve(null);
      } catch { resolve(null); }
      finally { db.close(); }
    };
  }).catch(() => null);
}
export async function putPhoneIdbAvatar(win, hash, blob) {
  return !!blob && !!await cachedImage(win, hash, blob);
}
export async function hasPhoneIdbAvatar(win, hash) {
  return !!(await cachedImage(win, hash))?.size;
}
export async function persistPhoneImage(host, blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!validWebp(bytes)) throw new Error('请使用不超过 3 MB 的 WebP 图片。');
  const hash = await digest(bytes);
  const url = await persistDualImage(host, hash, encode(bytes));
  return { hash, url };
}

// 只校验本次勾选的依赖。先核对文件与哈希再写入，不能让手改的 JSON 冲掉已有缓存。
async function readMedia(host, hash, ext) {
  if (!ext) {
    const blob = await cachedImage(host.win, hash);
    if (blob?.size && blob.arrayBuffer) return new Uint8Array(await blob.arrayBuffer());
  }
  const res = await host.win.fetch(ext ? audioUrl({hash, ext}) : imageUrl(hash));
  if (!res.ok) throw new Error('本机缺少素材 ' + hash.slice(0, 8) + '，可从原作品补齐。');
  return new Uint8Array(await res.arrayBuffer());
}
export async function collectMedia(host, parts, supplied = {}) {
  const images = {}, audio = {};
  async function take(hash, ext) {
    const map = ext ? audio : images;
    if (map[hash]) return;
    const source = (ext ? supplied.audio : supplied.images)?.[hash];
    const bytes = source ? decode(source) : await readMedia(host, hash, ext);
    if (!(ext ? isAudioFile(bytes, ext) : validWebp(bytes)) || await digest(bytes) !== hash)
      throw new Error('素材 ' + hash.slice(0, 8) + ' 格式或内容与清单不符，请重新选择原文件。');
    map[hash] = source ? String(source).replace(/^data:[^,]+,/, '') : encode(bytes);
  }
  for (const {kind, data} of parts) {
    for (const hash of partImageHashes(kind, data)) await take(hash);
    if (kind === 'audio' && data?.hash) await take(data.hash, data.ext);
  }
  return { images, audio };
}

/** 图片写入酒馆本地磁盘和小手机缓存，角色归属由工坊台账保存。 */
export async function persistDualImage(host, hash, base64Data) {
  const diskPath = await host.uploadUserImage(hash, base64Data);
  const blob = new Blob([decode(base64Data)], { type: 'image/webp' });
  await putPhoneIdbAvatar(host.win, hash, blob);
  return diskPath;
}

/** 跨设备自愈：当玩家换了浏览器或清缓存时，自动从酒馆 /user/images/dal-workshop/ 回填 IndexedDB */
export async function hydrateMissingPhoneBlobs(host, hashes = []) {
  const uniq = [...new Set(hashes.filter(h => /^[0-9a-f]{64}$/i.test(h)).map(h => h.toLowerCase()))];
  if (!uniq.length) return;
  for (const hash of uniq) {
    const exists = await hasPhoneIdbAvatar(host.win, hash);
    if (exists) continue;
    try {
      const res = await host.win.fetch(`/user/images/dal-workshop/${hash}.webp`);
      if (res.ok) {
        const blob = await res.blob();
        await putPhoneIdbAvatar(host.win, hash, blob);
      }
    } catch {}
  }
}

function normalizePanelRelPath(urlOrRel) {
  const raw = String(urlOrRel || '');
  if (raw.startsWith(PANEL_CDN_PREFIX)) return raw.slice(PANEL_CDN_PREFIX.length);
  return raw.replace(/^\/+/, '');
}

/**
 * 将台账中激活的默认头像替换与插画/相册包同步到原卡官方预留钩子（零侵入，不改脚本 #2 源码）。
 * 关键防踩坑：
 * 1) 未安装任何默认头像替换时，绝不包装或覆盖 window.__DAL_ART_URL__；
 * 2) 未安装任何工坊 CG 时，绝不设置 window.__DAL_CG_CATALOG_OVERRIDE__（否则脚本 #2 先后加载时可能把原卡 30 张内置插画清空）；
 * 3) 面板先启动时直接读取基础目录，后启动时由面板通知重新合并。
 */
export function applyRuntimeMediaHooks(host, ledger) {
  const win = host.win;
  // 启用已暂停的作品仍按最初的安装顺序叠放。图片仅保留内容哈希，URL 在本机展开。
  const gal = { standee: [], scene: [], audio: [] };
  const stickers = [], presets = [], themes = [];
  const active = Object.values(ledger?.installed || {}).filter(item => !item.paused)
    .sort((a, b) => a.installedAt - b.installedAt);
  for (const {workId, parts} of active) {
    for (const {kind, data:d} of parts || []) {
      if (!d) continue;
      if (kind === 'standee') {
        const images = Object.fromEntries(Object.entries(d.images).map(([expr, hash]) => [expr, imageUrl(hash)]));
        gal.standee.push({...d, workId, images});
      } else if (kind === 'scene') {
        gal.scene.push({...d, workId, day:imageUrl(d.day), dusk:imageUrl(d.dusk), night:imageUrl(d.night)});
      } else if (kind === 'audio') gal.audio.push({...d, workId, url:d.url || audioUrl(d)});
      else if (kind === 'sticker') stickers.push({...d, workId, hash:d.image, image:imageUrl(d.image)});
      else if (kind === 'phone_preset') presets.push({...d, workId});
      else if (kind === 'theme') themes.push({...d, workId, homeHash:d.home, chatHash:d.chat, home:imageUrl(d.home), chat:imageUrl(d.chat)});
    }
  }
  win.__DAL_GAL_MEDIA_OVERRIDE__ = gal;
  win.__DAL_WORKSHOP_STICKERS__ = stickers;
  win.__DAL_WORKSHOP_PRESETS__ = presets;
  win.__DAL_WORKSHOP_THEMES__ = themes;
  const replacedDefaults = ledger?.avatars?.replacedDefaults || {};
  const workshopCgs = Array.isArray(ledger?.cgs) ? ledger.cgs : [];
  const otaCgs = Array.isArray(ledger?.ota?.cgs) ? ledger.ota.cgs.filter(c => c?.id && (c?.url || c?.previewUrl)) : [];

  // 暴露候选工坊头像列表供开场页和小手机选取（轻量纯数组）
  win.__DAL_WORKSHOP_AVATARS__ = Array.isArray(ledger?.avatars?.extras) ? [...ledger.avatars.extras] : [];

  // 1. 默认角色头像替换钩子（支持按角色名默认槽位或按具体 preset key 精确替换）
  const relFileOverride = new Map();
  for (const [targetKey, diskPath] of Object.entries(replacedDefaults)) {
    const matched = BUILTIN_AVATARS.find(a => a.key === targetKey || avatarKey(a.roleName, a.variant) === targetKey)
      || BUILTIN_AVATARS.find(a => a.roleName === targetKey);
    if (matched && diskPath && (matched.roleName !== targetKey || !relFileOverride.has(matched.relFile))) {
      relFileOverride.set(matched.relFile, diskPath);
    }
  }

  if (relFileOverride.size === 0) {
    // 若此前包装过，卸载清空后干净还原原卡函数
    if (win.__DAL_ART_URL__?._dalWsWrapper) {
      if (typeof win.__DAL_ORIGINAL_ART_URL__ === 'function') win.__DAL_ART_URL__ = win.__DAL_ORIGINAL_ART_URL__;
      else delete win.__DAL_ART_URL__;
      delete win.__DAL_ORIGINAL_ART_URL__;
    }
  } else {
    const cur = win.__DAL_ART_URL__;
    if (typeof cur === 'function' && !cur._dalWsWrapper) win.__DAL_ORIGINAL_ART_URL__ = cur;
    const wrapper = function dalWorkshopArtUrl(inputUrl) {
      const rel = normalizePanelRelPath(inputUrl);
      if (relFileOverride.has(rel)) return relFileOverride.get(rel);
      const orig = win.__DAL_ORIGINAL_ART_URL__;
      if (typeof orig === 'function' && !orig._dalWsWrapper) return orig(inputUrl);
      return typeof inputUrl === 'string' ? inputUrl : '';
    };
    wrapper._dalWsWrapper = true;
    win.__DAL_ART_URL__ = wrapper;
  }

  // 2. 正文插画与朋友圈相册目录钩子（支持官方 OTA 新增云端 CG 热注入 + 第三方工坊 CG 叠加）
  const syncCgCatalog = () => {
    if (workshopCgs.length === 0 && otaCgs.length === 0) {
      if (win.__DAL_CG_CATALOG_OVERRIDE__?._dalWsOverride) {
        delete win.__DAL_CG_CATALOG_OVERRIDE__;
      }
      return;
    }

    const nativeAssets = Array.isArray(win.DALCgCatalog?.assets) ? win.DALCgCatalog.assets.filter(a => !a?._workshop) : null;
    if (!nativeAssets) return; // 等待面板发布基础目录，不能先用扩展数组覆盖原卡。

    const mergedMap = new Map(nativeAssets.map(a => [a.id, { ...a }]));
    for (const ocg of otaCgs) {
      const prev = mergedMap.get(ocg.id) || {};
      mergedMap.set(ocg.id, {
        ...prev,
        ...ocg,
        url: ocg.url || prev.url,
        previewUrl: ocg.previewUrl || ocg.url || prev.previewUrl || prev.url,
      });
    }
    for (const cg of workshopCgs) {
      const url = cg.diskPath || `/user/images/dal-workshop/${cg.image}.webp`;
      mergedMap.set(cg.id, {
        id: cg.id,
        roleKey: cg.roleKey,
        roleName: cg.roleName,
        sceneId: cg.sceneId,
        kind: cg.kind,
        title: cg.title,
        stageMin: cg.stageMin,
        rating: cg.rating,
        publicSocial: Boolean(cg.publicSocial),
        cue: cg.cue || cg.title,
        url,
        previewUrl: url,
        width: cg.width || 1280,
        height: cg.height || 720,
        _workshop: true,
      });
    }

    const overrideArr = Array.from(mergedMap.values());
    Object.defineProperty(overrideArr, '_dalWsOverride', { value: true, enumerable: false });
    win.__DAL_CG_CATALOG_OVERRIDE__ = overrideArr;
  };

  if (relFileOverride.size || workshopCgs.length || otaCgs.length) {
    win.__DAL_WS_MEDIA_READY__ = () => applyRuntimeMediaHooks(host, ledger);
  } else {
    delete win.__DAL_WS_MEDIA_READY__;
  }
  syncCgCatalog();
  if (win.CustomEvent) win.dispatchEvent(new win.CustomEvent('dal-workshop-media'));
}
