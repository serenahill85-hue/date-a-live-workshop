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
let backPort;
function closeDialog() {
  const dialog = document.querySelector('dialog[open]');
  if (dialog?.requestClose) dialog.requestClose();
  else dialog?.close();
}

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
      closeDialog();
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
      if (event.key !== 'Escape' || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented || event.isComposing || event.repeat || dialog?.open) return;
      event.preventDefault();
      callHost('close', {}, 2000).catch(() => {});
    });
  }
}

export function callHost(action, payload = {}, timeoutMs = 15_000) {
  if (!embedded || !window.parent || window.parent === window) {
    return Promise.reject(new Error('请在酒馆角色卡封面点击「创意工坊」打开后再执行此操作'));
  }
  if (!expectedHostOrigin) {
    return Promise.reject(new Error('缺少宿主来源校验参数，请从酒馆重新打开工坊'));
  }
  return new Promise((resolve, reject) => {
    const id = requestId();
    // 自定义协议可能只暴露 null 来源。回执和弹窗返回键均可走宿主收到的专用端口。
    const channel = typeof MessageChannel === 'function' ? new MessageChannel() : null;
    const ports = channel ? [channel.port2] : [];
    if (customSchemeHost && channel && action==='dialogState') {
      backPort?.close();
      backPort=null;
      if (payload.open) {
        const back=new MessageChannel();
        ports.push(back.port2);
        backPort=back.port1;
        backPort.onmessage=({data})=>{
          if (back.port1!==backPort || data?.ns!=='dal-workshop' || data.dir!=='back') return;
          backPort.close();
          backPort=null;
          closeDialog();
        };
      }
    }
    let timer, armedAt;
    let remaining = Math.min(15_000,timeoutMs), paused = false;
    function resumeTimers() {
      armedAt = Date.now();
      timer = setTimeout(() => {
        cleanup();
        reject(new Error('等待酒馆响应超时'));
      }, remaining);
    }
    function cleanup() {
      pending.delete(id);
      clearTimeout(timer);
      channel?.port1.close();
    }
    function receive(msg) {
      if (!msg || msg.ns !== 'dal-workshop' || msg.id !== id || !pending.has(id)) return;
      if (msg.dir === 'confirm' && typeof msg.waiting === 'boolean') {
        if (paused === msg.waiting) return;
        paused = msg.waiting;
        if (paused) {
          remaining = Math.max(0, remaining - Math.max(0, Date.now() - armedAt));
          clearTimeout(timer);
        } else resumeTimers();
        return;
      }
      if (msg.dir !== 'res' || typeof msg.ok !== 'boolean') return;
      cleanup();
      if (msg.ok) resolve(msg.result);
      else reject(new Error(msg.error || '酒馆入口执行失败'));
    }
    pending.set(id, receive);
    resumeTimers();
    if (channel) channel.port1.onmessage = event => receive(event.data);
    const targetOrigin = customSchemeHost ? '*' : expectedHostOrigin;
    try {
      window.parent.postMessage({ ns: 'dal-workshop', dir: 'req', id, action, payload, pauseForConfirmation:true,timeoutMs:remaining },
        targetOrigin, ports);
    } catch (error) {
      for(const port of ports)port.close();
      cleanup();
      reject(error);
    }
  });
}
