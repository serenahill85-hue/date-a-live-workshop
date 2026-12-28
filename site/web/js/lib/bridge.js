// 网页端与酒馆卡内入口（window.parent）的 postMessage 安全桥接（含 TauriTavern tauri:// 协议兼容）。

const initSearch = new URLSearchParams(location.search);
export const embedded = initSearch.get('embed') === '1';
const rawStOrigin = initSearch.get('st') || '';

function normalizeHostOrigin(raw) {
  if (!raw) return '';
  if (/^(?:tauri|app):\/\//i.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'tauri:' || u.protocol === 'app:') {
      return u.origin !== 'null' ? u.origin : `${u.protocol}//${u.host}`;
    }
  } catch {}
  return '';
}

const expectedHostOrigin = normalizeHostOrigin(rawStOrigin);
const customSchemeHost = /^(?:tauri|app):/i.test(expectedHostOrigin);

const pending = new Map();

function requestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function isHostReply(event, back = false) {
  if (!expectedHostOrigin || !event.source || event.source === window) return false;
  // 无法判定来源的原生壳消息只信任父窗口。可验证来源时也兼容它的直属脚本窗口。
  if (customSchemeHost && (!back || event.origin === 'null')) {
    return event.source === window.parent && (event.origin === expectedHostOrigin || event.origin === 'null');
  }
  if (event.origin !== expectedHostOrigin) return false;
  if (event.source === window.parent) return true;
  // 旧版酒馆助手在宿主的直属脚本 iframe 内回信；只收精确同源且匹配单次请求的回执。
  try {
    return event.source.parent === window.parent;
  } catch {
    return false;
  }
}

if (embedded && window.parent && window.parent !== window) {
  window.addEventListener('message', e => {
    if (e.data?.ns === 'dal-workshop' && e.data.dir === 'back' && isHostReply(e, true)) {
      const dialog = document.querySelector('dialog[open]');
      if (dialog?.requestClose) dialog.requestClose();
      else dialog?.close();
      return;
    }
    const receive = pending.get(e.data?.id);
    if (receive && isHostReply(e)) receive(e.data);
  });
  if (typeof document !== 'undefined' && typeof MutationObserver === 'function') {
    const dialog = document.getElementById('loginDialog');
    if (dialog) {
      new MutationObserver(() => {
        callHost('dialogState', { open: dialog.open }, 2500).catch(() => {});
      }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
    }
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat || dialog?.open) return;
      event.preventDefault();
      callHost('close', {}, 2000).catch(() => {});
    });
  }
}

export function callHost(action, payload = {}, timeoutMs = 45_000, recoverFromStatus = null) {
  if (!embedded || !window.parent || window.parent === window) {
    return Promise.reject(new Error('请在酒馆角色卡封面点击「创意工坊」打开后再执行此操作'));
  }
  if (!expectedHostOrigin) {
    return Promise.reject(new Error('缺少宿主来源校验参数，请从酒馆重新打开工坊'));
  }
  return new Promise((resolve, reject) => {
    const id = requestId();
    // 仅向可精确指定来源的父窗口传递端口。原生自定义协议沿用其父窗口校验。
    const channel = !customSchemeHost && typeof MessageChannel === 'function' ? new MessageChannel() : null;
    let probe;
    function cleanup() {
      pending.delete(id);
      clearTimeout(timer);
      clearTimeout(probe);
      channel?.port1.close();
    }
    // 入口脚本热重载时会丢失原端口。只读回同一张卡的状态，绝不重发写请求。
    async function checkResult() {
      const status = await callHost('status', { otaProbe: true }, 1800).catch(() => null);
      if (!pending.has(id)) return;
      const result = status && recoverFromStatus(status);
      if (result) {
        cleanup();
        resolve(result);
      } else {
        probe = setTimeout(checkResult, 2000);
      }
    }
    function receive(msg) {
      if (!msg || msg.ns !== 'dal-workshop' || msg.dir !== 'res' || msg.id !== id || typeof msg.ok !== 'boolean') return;
      if (!pending.has(id)) return;
      cleanup();
      if (msg.ok) resolve(msg.result);
      else reject(new Error(msg.error || '酒馆入口执行失败'));
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(recoverFromStatus ? '暂未确认写入结果。请刷新酒馆后重开工坊，检查当前版本。' : '等待酒馆响应超时'));
    }, timeoutMs);
    pending.set(id, receive);
    if (channel) channel.port1.onmessage = event => receive(event.data);
    const targetOrigin = customSchemeHost ? '*' : expectedHostOrigin;
    try {
      window.parent.postMessage({ ns: 'dal-workshop', dir: 'req', id, action, payload }, targetOrigin, channel ? [channel.port2] : []);
      if (recoverFromStatus) probe = setTimeout(checkResult, 2000);
    } catch (error) {
      channel?.port2.close();
      cleanup();
      reject(error);
    }
  });
}
