// 零侵入图片与插画双写兼容桥（ADR 0003）：
// 1) 酒馆服务器文件层：/user/images/dal-workshop/<hash>.webp（换设备/清浏览器缓存不丢图）
// 2) 小手机 IndexedDB 层：严格对齐原卡 DALPhoneMedia 无 keyPath 外部键格式（put(blob, 'avatar:<hash>')）+ 'dal-phone-avatar-lib-v1'
// 3) 运行时钩子层：未安装默认头像替换或工坊 CG 时绝对零触碰原卡全局变量；安装后安全包装 __DAL_ART_URL__ 与 __DAL_CG_CATALOG_OVERRIDE__

import { BUILTIN_AVATARS } from '../../shared/card-catalog.js';

const IDB_NAME = 'dal-phone-media-v1';
const IDB_STORE = 'images';
const AVATAR_LIB_LS = 'dal-phone-avatar-lib-v1';
const PANEL_CDN_PREFIX = 'https://birdimage.kdns.fr/PicGo/DateaLive/panel/';

function base64ToBlob(b64, mime = 'image/webp') {
  const clean = String(b64 || '').replace(/^data:[^,]+,/, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function putPhoneIdbAvatar(win, hash, blob) {
  if (!win?.indexedDB || !hash || !blob) return false;
  const recordKey = `avatar:${String(hash).toLowerCase()}`;
  return new Promise(resolve => {
    try {
      const req = win.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          // 严格对齐原卡 DALPhoneMedia：使用外部键（out-of-line key），不设 keyPath
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onerror = () => resolve(false);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          if (store.keyPath) {
            store.put({ id: recordKey, blob, mime: 'image/webp', updatedAt: Date.now() });
          } else {
            store.put(blob, recordKey);
          }
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => {
            db.close();
            resolve(false);
          };
        } catch {
          db.close();
          resolve(false);
        }
      };
    } catch {
      resolve(false);
    }
  });
}

export async function hasPhoneIdbAvatar(win, hash) {
  if (!win?.indexedDB || !hash) return false;
  const recordKey = `avatar:${String(hash).toLowerCase()}`;
  return new Promise(resolve => {
    try {
      const req = win.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onerror = () => resolve(false);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const g = tx.objectStore(IDB_STORE).get(recordKey);
          g.onsuccess = () => {
            const val = g.result;
            const ok = Boolean((typeof Blob !== 'undefined' && val instanceof Blob) || val?.blob || val?.size > 0);
            db.close();
            resolve(ok);
          };
          g.onerror = () => {
            db.close();
            resolve(false);
          };
        } catch {
          db.close();
          resolve(false);
        }
      };
    } catch {
      resolve(false);
    }
  });
}

function registerAvatarInPhoneLib(win, hash, label, roleName = '') {
  try {
    const raw = win.localStorage?.getItem(AVATAR_LIB_LS);
    const list = raw ? JSON.parse(raw) : [];
    const value = `avatar:${String(hash).toLowerCase()}`;
    const owner = String(roleName || '').trim() || '角色';
    const ownerKey = `role:${owner}`;
    if (Array.isArray(list) && !list.some(x => (x?.value === value && x?.ownerKey === ownerKey) || x?.id === value)) {
      list.unshift({
        id: `av_ws_${String(hash).slice(0, 12)}`,
        value,
        label: String(label || '工坊头像').slice(0, 16),
        kind: 'role',
        owner,
        ownerKey,
        createdAt: Date.now(),
      });
      win.localStorage?.setItem(AVATAR_LIB_LS, JSON.stringify(list.slice(0, 48)));
    }
  } catch {}
}

/** 双写单张图片：上传到酒馆本地磁盘 + 写入小手机 IndexedDB 缓存 */
export async function persistDualImage(host, hash, base64Data, label = '', roleName = '') {
  const diskPath = await host.uploadUserImage(hash, base64Data);
  const blob = base64ToBlob(base64Data, 'image/webp');
  await putPhoneIdbAvatar(host.win, hash, blob);
  registerAvatarInPhoneLib(host.win, hash, label, roleName);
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
 * 3) 若已安装工坊头像/CG，但 4.26 MB 的脚本 #2 仍在加载中或稍后覆盖了 __DAL_ART_URL__，通过受限延迟对齐自动接回底层函数，绝不产生自递归。
 */
export function applyRuntimeMediaHooks(host, ledger) {
  const win = host.win;
  if (win.__DAL_WS_MEDIA_SYNC_TIMER__) {
    clearTimeout(win.__DAL_WS_MEDIA_SYNC_TIMER__);
    win.__DAL_WS_MEDIA_SYNC_TIMER__ = null;
  }

  const replacedDefaults = ledger?.avatars?.replacedDefaults || {};
  const workshopCgs = Array.isArray(ledger?.cgs) ? ledger.cgs : [];
  const otaCgs = Array.isArray(ledger?.ota?.cgs) ? ledger.ota.cgs.filter(c => c?.id && (c?.url || c?.previewUrl)) : [];

  // 暴露候选工坊头像列表供开场页和小手机选取（轻量纯数组）
  win.__DAL_WORKSHOP_AVATARS__ = Array.isArray(ledger?.avatars?.extras) ? [...ledger.avatars.extras] : [];

  // 1. 默认角色头像替换钩子（支持按角色名默认槽位或按具体 preset key 精确替换）
  const relFileOverride = new Map();
  for (const [targetKey, diskPath] of Object.entries(replacedDefaults)) {
    const matched = BUILTIN_AVATARS.find(a => a.key === targetKey) || BUILTIN_AVATARS.find(a => a.roleName === targetKey);
    if (matched && diskPath) {
      relFileOverride.set(matched.relFile, diskPath);
    }
  }

  if (relFileOverride.size === 0) {
    // 若此前包装过，卸载清空后干净还原原卡函数
    if (win.__DAL_ART_URL__?._dalWsWrapper && typeof win.__DAL_ORIGINAL_ART_URL__ === 'function') {
      win.__DAL_ART_URL__ = win.__DAL_ORIGINAL_ART_URL__;
    }
  } else {
    const installArtWrapper = () => {
      const cur = win.__DAL_ART_URL__;
      if (typeof cur === 'function' && !cur._dalWsWrapper) {
        win.__DAL_ORIGINAL_ART_URL__ = cur;
      }
      const wrapper = function dalWorkshopArtUrl(inputUrl) {
        const rel = normalizePanelRelPath(inputUrl);
        if (relFileOverride.has(rel)) return relFileOverride.get(rel);
        const orig = win.__DAL_ORIGINAL_ART_URL__;
        if (typeof orig === 'function' && !orig._dalWsWrapper) {
          return orig(inputUrl);
        }
        return typeof inputUrl === 'string' ? inputUrl : '';
      };
      wrapper._dalWsWrapper = true;
      win.__DAL_ART_URL__ = wrapper;
    };
    installArtWrapper();
  }

  // 2. 正文插画与朋友圈相册目录钩子（支持官方 OTA 新增云端 CG 热注入 + 第三方工坊 CG 叠加）
  const syncCgCatalog = () => {
    if (workshopCgs.length === 0 && otaCgs.length === 0) {
      if (win.__DAL_CG_CATALOG_OVERRIDE__?._dalWsOverride) {
        delete win.__DAL_CG_CATALOG_OVERRIDE__;
      }
      return true;
    }

    const nativeAssets = Array.isArray(win.DALCgCatalog?.assets) ? win.DALCgCatalog.assets.filter(a => !a?._workshop) : null;
    if (!nativeAssets) {
      // 脚本 #2（dal-panel-terminal-v2）尚未加载完毕，稍后再合并，绝不用不带 file 字段的占位数组覆盖原卡目录
      return false;
    }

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
        previewUrl: cg.diskPath || `/user/images/dal-workshop/${cg.image}.webp`,
        width: cg.width || 1280,
        height: cg.height || 720,
        _workshop: true,
      });
    }

    const overrideArr = Array.from(mergedMap.values());
    Object.defineProperty(overrideArr, '_dalWsOverride', { value: true, enumerable: false });
    win.__DAL_CG_CATALOG_OVERRIDE__ = overrideArr;
    return true;
  };

  const cgReady = syncCgCatalog();

  // 若存在激活的默认头像替换或工坊 CG，且脚本 #2 仍在加载（或稍后启动覆盖了 __DAL_ART_URL__），做有界对齐（最多 16 次 × 300ms）
  if (relFileOverride.size > 0 || !cgReady) {
    let attempts = 0;
    const check = () => {
      attempts++;
      if (relFileOverride.size > 0) {
        const cur = win.__DAL_ART_URL__;
        if (typeof cur === 'function' && !cur._dalWsWrapper) {
          win.__DAL_ORIGINAL_ART_URL__ = cur;
          applyRuntimeMediaHooks(host, ledger);
          return;
        }
      }
      const doneCg = syncCgCatalog();
      const doneArt = relFileOverride.size === 0 || typeof win.__DAL_ORIGINAL_ART_URL__ === 'function';
      if ((!doneCg || !doneArt) && attempts < 16) {
        win.__DAL_WS_MEDIA_SYNC_TIMER__ = setTimeout(check, 300);
      }
    };
    win.__DAL_WS_MEDIA_SYNC_TIMER__ = setTimeout(check, 300);
  }
}
