import { toast } from './dom.js';

// 文字与引用随表单暂存；大图只在新增、更换或移除时触碰现有媒体表。
function withImages(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('dal-phone-media-v1');
    open.onupgradeneeded = () => open.result.createObjectStore('images');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('images', mode);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        run(tx.objectStore('images'));
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export function studioDrafts(container, workId, media, snapshot) {
  const scope = `dal-workshop:studio:${workId || 'new'}:`;
  const key = id => scope + id;
  let timer = null, warned = false, previous = new Set(), lastId = '';
  const warn = msg => {
    if (!warned) toast(msg, 'error');
    warned = true;
  };

  function list() {
    const docs = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k?.startsWith(scope)) continue;
        const doc = JSON.parse(localStorage.getItem(k));
        if (doc?.state?.trialId) docs.push(doc);
      }
    } catch {}
    return docs.sort((a, b) => b.at - a.at);
  }

  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    const state = snapshot();
    const id = state.trialId;
    const row = { state, at: Date.now(), hashes: [] };
    let value;
    try {
      // 本页 blob URL 不能跨重载使用；只保留仍被草稿引用的素材。
      const hashes = new Set();
      value = JSON.stringify(row, (name, val) => {
        if (name === 'previewUrl') return;
        if (typeof val === 'string' && val.length <= 96) {
          const hash = val.replace(/^avatar:|^\/api\/images\/|\.webp$/g, '');
          if (media.files.has(hash)) hashes.add(hash);
        }
        if (name === 'hashes' && val === row.hashes) return [...hashes];
        return val;
      });
      localStorage.setItem(key(id), value);
      if (id !== lastId) previous.clear();
      const add = [...hashes].filter(hash => !previous.has(hash));
      const remove = [...previous].filter(hash => !hashes.has(hash));
      if (add.length || remove.length) {
        const assets = add.map(hash => [hash, media.files.get(hash).blob]);
        withImages('readwrite', store => {
          for (const [hash, blob] of assets) store.put(blob, key(id) + ':' + hash);
          for (const hash of remove) store.delete(key(id) + ':' + hash);
        }).catch(() => {
          previous.clear();
          warn('草稿文字已保存，浏览器未能暂存部分图片或音频');
        });
      }
      previous = hashes;
      lastId = id;
      const stamp = container.querySelector('#draftStatus');
      if (stamp) stamp.textContent = '已存本机';
    } catch {
      warn('浏览器暂存空间不足或不可用，请保留当前页面');
    }
  }

  function queue() {
    if (!container.isConnected) return;
    clearTimeout(timer);
    timer = setTimeout(flush, 350);
  }

  async function restore(doc) {
    flush();
    const id = doc.state.trialId;
    const hashes = doc.hashes || [];
    const files = [];
    if (hashes.length) {
      await withImages('readonly', store => {
        for (const hash of hashes) {
          const req = store.get(key(id) + ':' + hash);
          req.onsuccess = () => { if (req.result) files.push([hash, req.result]); };
        }
      }).catch(() => {});
      if (files.length < hashes.length) toast('本机找不到部分素材，请重新选图或选择音频', 'error');
    }
    media.clear();
    for (const [hash, blob] of files) media.hold(hash, blob);
    previous = new Set(files.map(([hash]) => hash));
    lastId = id;
    return doc.state;
  }

  // Capture exactly the submitted draft. A later edit (including another
  // tab writing under the same trial ID) must survive the server reply.
  function submitted() {
    queue();flush();
    const state=snapshot(),id=state.trialId;
    let saved;
    try { saved=localStorage.getItem(key(id)); } catch {}
    return {id,saved,text:JSON.stringify(state)};
  }

  function clearPublished(sent) {
    if(JSON.stringify(snapshot())!==sent.text)return false;
    try {
      if(localStorage.getItem(key(sent.id))!==sent.saved)return false;
    } catch {return false}
    clear(sent.id);
    return true;
  }

  function clear(id) {
    try {
      const doc = JSON.parse(localStorage.getItem(key(id)));
      localStorage.removeItem(key(id));
      if (doc?.hashes?.length) withImages('readwrite', store => {
        for (const hash of doc.hashes) store.delete(key(id) + ':' + hash);
      }).catch(() => {});
    } catch {}
    if (snapshot().trialId === id) {
      clearTimeout(timer);
      timer = null;
      previous.clear();
    }
  }

  const onHide = () => { if (document.hidden) flush(); };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', onHide);
  container.addEventListener('ws-leave', () => {
    flush();
    media.clear();
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', onHide);
  }, { once: true });
  return { queue, flush, list, restore, clear, submitted, clearPublished };
}
