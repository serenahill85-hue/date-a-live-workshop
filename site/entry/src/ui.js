// 闭合 Shadow DOM 全屏浮层（按需懒加载创建）：
// 1) 未打开时在宿主元素行内强制写入 display: none !important + pointer-events: none，彻底杜绝外部主题或 [popover] 样式把隐藏浮层变成透明吞点击墙
// 2) 深浅色暖宣纸底零白闪；支持移动端 TauriTavern 物理返回键链式接管
// 3) 高风险写入（含可执行脚本 / 核心规则 / 卸载）弹出宿主原生 900ms 武装确认框，防网页伪造点击
// 4) iframe 严格沙箱隔离（禁止 top-navigation），15 秒连不上自动切换本地应急卸载面板

import { getOtaStatus } from './ota.js';

const WATCHDOG_MS = 15_000;

export function createWorkshopOverlay(host, { siteOrigin, onOfflineUninstall }) {
  const doc = host.win.document;
  doc.querySelectorAll('#dal-workshop-host, [data-dal-workshop]').forEach(el => el.remove());

  const hostEl = doc.createElement('div');
  hostEl.id = 'dal-workshop-host';
  hostEl.setAttribute('data-dal-workshop', '');
  const supportsPopover = typeof hostEl.showPopover === 'function';
  hostEl.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:hidden;z-index:2147483647';
  if (supportsPopover) {
    hostEl.setAttribute('popover', 'manual');
  }
  const setHostDisplay = val => hostEl.style.setProperty('display', val, 'important');
  setHostDisplay('none');
  doc.body.appendChild(hostEl);

  const shadow = hostEl.attachShadow({ mode: 'closed' });

  const style = doc.createElement('style');
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100dvh;
      margin: 0;
      padding: 0;
      border: 0;
      z-index: 2147483647;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .shell {
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      background: #f8f6f0;
      color: #19191b;
      pointer-events: none;
    }
    .shell.is-open {
      pointer-events: auto;
    }
    .bar {
      height: 40px;
      padding: 0 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #efeae0;
      border-bottom: 1px solid rgba(157, 128, 65, 0.28);
      font-size: 13px;
      flex-shrink: 0;
    }
    .bar-actions { display: flex; align-items: center; gap: 8px; }
    .bar-btn {
      height: 28px;
      padding: 0 10px;
      border-radius: 4px;
      border: 1px solid rgba(157, 128, 65, 0.4);
      background: #fffefb;
      color: #19191b;
      font-size: 12px;
      cursor: pointer;
    }
    .bar-btn:hover { border-color: #9d8041; background: #f8f6f0; }
    iframe {
      flex: 1;
      width: 100%;
      border: 0;
      background: #f8f6f0;
    }
    .offline {
      display: none;
      flex: 1;
      padding: 32px 20px;
      max-width: 560px;
      margin: 0 auto;
      width: 100%;
      box-sizing: border-box;
      overflow-y: auto;
    }
    .offline.is-visible { display: block; }
    .modal-mask {
      position: absolute;
      inset: 0;
      background: rgba(18, 17, 15, 0.56);
      display: none;
      place-items: center;
      padding: 16px;
      z-index: 20;
    }
    .modal-mask.is-open { display: grid; }
    .modal {
      width: min(440px, 100%);
      padding: 18px 20px;
      border-radius: 8px;
      background: #fffefb;
      color: #19191b;
      border: 1px solid rgba(157, 128, 65, 0.45);
      box-shadow: 0 20px 52px rgba(15, 13, 10, 0.3);
      font-size: 13.5px;
      line-height: 1.6;
    }
    .modal h3 { margin: 0 0 8px; font-size: 16px; }
    .modal ul { margin: 8px 0 14px; padding-left: 18px; color: #504d46; font-size: 13px; }
    .modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
    .btn-primary {
      height: 34px;
      padding: 0 14px;
      border-radius: 4px;
      border: 1px solid #1c1c1f;
      background: #1c1c1f;
      color: #f6f3eb;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-primary:disabled { opacity: 0.4; cursor: not-allowed; }
  `;

  const wrap = doc.createElement('div');
  wrap.className = 'shell';
  wrap.innerHTML = `
    <div class="bar">
      <span style="font-weight:600;letter-spacing:-0.01em">约会大作战 · 创意工坊</span>
      <div class="bar-actions">
        <button type="button" class="bar-btn" data-local-mgr>本地应急管理</button>
        <button type="button" class="bar-btn" data-close>关闭 (Esc)</button>
      </div>
    </div>
    <iframe
      title="约会大作战创意工坊"
      referrerpolicy="no-referrer"
      allow="clipboard-write"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
    ></iframe>
    <div class="offline"></div>
    <div class="modal-mask"><div class="modal"></div></div>
  `;
  shadow.append(style, wrap);

  const iframe = wrap.querySelector('iframe');
  const offlineBox = wrap.querySelector('.offline');
  const modalMask = wrap.querySelector('.modal-mask');
  const modalCard = wrap.querySelector('.modal');

  let isOpen = false;
  let isLive = false;
  let watchdogTimer = null;
  let pendingModalFinish = null;

  function buildEmbedUrl(subPath = '/') {
    const u = new URL(subPath, siteOrigin);
    u.searchParams.set('embed', '1');
    const stOrigin =
      host.win.location?.origin && host.win.location.origin !== 'null'
        ? host.win.location.origin
        : `${host.win.location?.protocol || 'http:'}//${host.win.location?.host || 'localhost'}`;
    u.searchParams.set('st', stOrigin);
    return u.toString();
  }

  function open(opts = {}) {
    const targetPath = opts.path || '/';
    const url = buildEmbedUrl(targetPath);
    offlineBox.classList.remove('is-visible');
    iframe.style.display = 'block';
    const needNavigate = !iframe.src || Boolean(opts.path) || Boolean(opts.reload) || !isLive;
    if (needNavigate) {
      isLive = false;
      iframe.src = url;
      clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(() => {
        if (isOpen && !isLive) {
          runOffline('__OPEN_PANEL__');
        }
      }, WATCHDOG_MS);
    }

    setHostDisplay('flex');
    wrap.classList.add('is-open');
    try {
      if (supportsPopover && !hostEl.matches(':popover-open')) {
        hostEl.showPopover();
      }
    } catch {}
    isOpen = true;
  }

  function markConnected() {
    isLive = true;
    clearTimeout(watchdogTimer);
  }

  function close() {
    if (pendingModalFinish) pendingModalFinish(false);
    clearTimeout(watchdogTimer);
    isOpen = false;
    modalMask.classList.remove('is-open');
    wrap.classList.remove('is-open');
    try {
      if (supportsPopover && hostEl.matches(':popover-open')) {
        hostEl.hidePopover();
      }
    } catch {}
    setHostDisplay('none');
  }

  let offlineBusy = false;
  async function runOffline(action, bookName) {
    if (offlineBusy) return;
    offlineBusy = true;
    clearTimeout(watchdogTimer);
    const buttons = offlineBox.querySelectorAll('button');
    buttons.forEach(btn => { btn.disabled = true; });
    try {
      await onOfflineUninstall?.(action, bookName);
    } catch (err) {
      iframe.style.display = 'none';
      offlineBox.classList.add('is-visible');
      let message = offlineBox.querySelector('[data-off-error]');
      if (!message) {
        message = doc.createElement('p');
        message.setAttribute('data-off-error', '');
        message.setAttribute('role', 'alert');
        offlineBox.prepend(message);
      }
      message.textContent = '操作失败，未确认完成。' + (err?.message || '请稍后重试。');
    } finally {
      buttons.forEach(btn => { btn.disabled = false; });
      offlineBusy = false;
    }
  }

  async function renderOfflineManager(ledger) {
    iframe.style.display = 'none';
    offlineBox.classList.add('is-visible');
    const list = Object.values(ledger.installed || {});
    const status = await getOtaStatus(host, ledger);
    const otaInfo = status?.canRollback ? status : null;
    offlineBox.innerHTML = `
      <div data-off-error role="alert">${escHtml(status?.backupWarning)}</div>
      <h3 style="margin:0 0 8px;font-size:17px">本地已安装作品与热更应急管理</h3>
      <p style="margin:0 0 16px;color:#6e685c;font-size:13px">即使工坊网站维护或断网，你也可以在此随时回退官方热更，或卸载本地已安装的扩展。</p>
      ${
        otaInfo
          ? `<div style="padding:12px;border:1px solid rgba(157,128,65,0.42);background:#faf6eb;border-radius:8px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:12px">
              <div>
                <div style="font-weight:600">官方主卡热更：${escHtml(otaInfo.pendingRecovery ? '上次写入未完成' : otaInfo.appliedLabel || otaInfo.appliedVersion)}</div>
                <div style="font-size:12px;color:#6e685c">热更前版本：v${escHtml(otaInfo.prevVersion || '')}</div>
              </div>
              <button type="button" class="bar-btn" data-off-ota-rb style="color:#b42318">${otaInfo.pendingRecovery ? '恢复未完成的写入' : '回退至热更前'}</button>
            </div>`
          : ''
      }
      ${
        list.length
          ? list
              .map(
                it => `
            <div style="padding:12px;border:1px solid rgba(157,128,65,0.28);background:#fffefb;border-radius:8px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:12px">
              <div>
                <div style="font-weight:600">${escHtml(it.title || it.workId)}</div>
                <div style="font-size:12px;color:#6e685c">v${it.version || 1} · ${it.records?.length || 0} 个部件</div>
              </div>
              <button type="button" class="bar-btn" data-off-uninst="${escHtml(it.workId)}" style="color:#b42318">卸载并还原</button>
            </div>`,
              )
              .join('')
          : `<div style="color:#6e685c;font-size:13px">当前没有已安装的工坊扩展。</div>`
      }
      <div style="margin-top:16px;display:flex;gap:8px">
        <button type="button" class="bar-btn" data-retry-iframe>重新连接在线工坊</button>
        <button type="button" class="bar-btn" data-back-iframe>返回界面</button>
      </div>
    `;

    offlineBox.querySelector('[data-retry-iframe]')?.addEventListener('click', () => {
      open({ path: '/', reload: true });
    });
    offlineBox.querySelector('[data-back-iframe]')?.addEventListener('click', () => {
      offlineBox.classList.remove('is-visible');
      iframe.style.display = 'block';
    });
    offlineBox.querySelector('[data-off-ota-rb]')?.addEventListener('click', () =>
      runOffline('__ROLLBACK_OTA__', ledger.bookName));
    offlineBox.querySelectorAll('[data-off-uninst]').forEach(btn => {
      btn.addEventListener('click', () => runOffline(btn.dataset.offUninst, ledger.bookName));
    });
  }

  /** 900ms 防误触武装确认框（用于含脚本/外链/改核心规则/冲突/卸载） */
  function confirmArmed({ title, summaryLines = [], actionLabel = '确认执行' }) {
    if (pendingModalFinish) pendingModalFinish(false);
    return new Promise(resolve => {
      modalCard.innerHTML = `
        <h3>${escHtml(title)}</h3>
        <ul>${summaryLines.map(l => `<li>${escHtml(l)}</li>`).join('')}</ul>
        <div class="modal-foot">
          <button type="button" class="bar-btn" data-m-cancel>取消</button>
          <button type="button" class="btn-primary" data-m-ok disabled>${escHtml(actionLabel)} (准备中…)</button>
        </div>
      `;
      const okBtn = modalCard.querySelector('[data-m-ok]');
      const cancelBtn = modalCard.querySelector('[data-m-cancel]');
      modalMask.classList.add('is-open');

      const armTimer = setTimeout(() => {
        okBtn.disabled = false;
        okBtn.textContent = actionLabel;
      }, 900);

      const finish = val => {
        clearTimeout(armTimer);
        pendingModalFinish = null;
        modalMask.classList.remove('is-open');
        resolve(val);
      };
      pendingModalFinish = finish;
      cancelBtn.onclick = () => finish(false);
      okBtn.onclick = () => {
        if (!okBtn.disabled) finish(true);
      };
    });
  }

  wrap.querySelector('[data-close]').addEventListener('click', close);
  wrap.querySelector('[data-local-mgr]').addEventListener('click', () => {
    runOffline('__OPEN_PANEL__');
  });

  const onKeydown = e => {
    if (!isOpen || e.key !== 'Escape') return;
    e.stopPropagation();
    if (pendingModalFinish) pendingModalFinish(false);
    else close();
  };
  doc.addEventListener('keydown', onKeydown, true);

  // TauriTavern 兼容点 4：链式接管移动端物理返回键
  const prevBack = typeof host.win.__TAURITAVERN_HANDLE_BACK__ === 'function' ? host.win.__TAURITAVERN_HANDLE_BACK__ : null;
  const handleBack = (...args) => {
    if (isOpen) {
      if (pendingModalFinish) pendingModalFinish(false);
      else close();
      return true;
    }
    return prevBack ? prevBack.apply(host.win, args) : false;
  };
  if (host.isTauri) {
    try {
      host.win.__TAURITAVERN_HANDLE_BACK__ = handleBack;
    } catch {}
  }

  function destroy() {
    if (pendingModalFinish) pendingModalFinish(false);
    clearTimeout(watchdogTimer);
    doc.removeEventListener('keydown', onKeydown, true);
    if (host.isTauri) {
      try {
        if (host.win.__TAURITAVERN_HANDLE_BACK__ === handleBack) {
          if (prevBack) host.win.__TAURITAVERN_HANDLE_BACK__ = prevBack;
          else delete host.win.__TAURITAVERN_HANDLE_BACK__;
        }
      } catch {}
    }
    hostEl.remove();
  }

  return {
    open,
    close,
    destroy,
    markConnected,
    get contentWindow() {
      return iframe.contentWindow;
    },
    confirmArmed,
    renderOfflineManager,
  };
}

function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
