// 闭合 Shadow DOM 全屏浮层（按需懒加载创建）：
// 1) 未打开时在宿主元素行内强制写入 display: none !important + pointer-events: none，彻底杜绝外部主题或 [popover] 样式把隐藏浮层变成透明吞点击墙
// 2) 深浅色暖宣纸底零白闪；支持移动端 TauriTavern 物理返回键链式接管
// 3) 高风险写入（含可执行脚本 / 核心规则 / 卸载）弹出宿主原生 900ms 武装确认框，防网页伪造点击
// 4) iframe 严格沙箱隔离（禁止 top-navigation），15 秒连不上自动切换本地应急卸载面板

import { KIND_LABEL, OP_LABEL } from '../../shared/parts.js';
import { managementInfo } from './management.js';
import { downloadBlob } from '../../web/js/lib/download.js';
import { withWriteBudget } from '../../shared/card-write-lock.js';

const WATCHDOG_MS = 15_000;

export function createWorkshopOverlay(host, { siteOrigin, onOfflineAction }) {
  const doc = host.win.document;
  doc.querySelectorAll('#dal-workshop-host, [data-dal-workshop]').forEach(el => el.remove());

  const hostEl = doc.createElement('div');
  hostEl.id = 'dal-workshop-host';
  hostEl.setAttribute('data-dal-workshop', '');
  const supportsPopover = typeof hostEl.showPopover === 'function';
  hostEl.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:hidden;z-index:5300';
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
      z-index: 5300;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    *, *::before, *::after { box-sizing: border-box; }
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
      min-height: 0;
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
    .offline { overscroll-behavior: contain; line-height: 1.6; font-size: 14px; overflow-wrap: anywhere; }
    .offline h3 { font-size: 18px; margin: 0 0 6px; }
    .offline p, .off-meta { color:#736955; font-size: 13px; margin: 0 0 14px; }
    .off-item, .local-parts { border:1px solid #ddcfb5; border-radius:8px; padding:14px; margin-bottom:10px; background:#fffefb; }
    .off-actions { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
    .off-actions button, .offline .bar-btn { min-height:38px; height:auto; }
    .offline .danger { color: #a72c1b; }
    .local-parts label { display:flex; gap:8px; align-items:center; min-height:44px; border-bottom:1px solid #eee7db; }
    .local-parts input { accent-color:#89692b; width:17px; height:17px; flex:none; }
    .local-parts .off-actions { margin-top:14px; }
    [data-off-error] { color:#a72c1b; }
    .bar-btn:focus-visible, .btn-primary:focus-visible { outline:2px solid #947029; outline-offset:2px; }
    @media(max-width:540px) {
      .bar { min-height:48px; height:auto; padding:3px 9px; }
      .bar .bar-btn { min-height:38px; padding:0 8px; }
      .brand::before { content:"创意工坊"; font-weight:bold; }
      .brand span { display:none; }
      .offline { padding:20px 14px; }
    }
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
      max-height: min(80dvh, 100%); overflow:auto; overflow-wrap:anywhere; min-width:0;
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
      <strong class="brand"><span>约会大作战 · 创意工坊</span></strong>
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
    <div class="modal-mask"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="ws-confirm-title"></div></div>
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
  let webDialog = false, backPort, priorFocus = null;
  function setDialogOpen(open,port) {
    webDialog=open;
    backPort?.close();
    backPort=port;
  }
  function announce(open) {
    const win = host.win;
    if (win.CustomEvent) win.dispatchEvent(new win.CustomEvent('dal-workshop-visibility', {detail:{open}}));
  }

  function buildEmbedUrl(subPath = '/') {
    const u = new URL(subPath, siteOrigin);
    if (u.origin !== new URL(siteOrigin).origin) throw new Error('只允许打开工坊站内页面。');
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
    if (!isOpen) priorFocus = doc.activeElement?.shadowRoot?.activeElement || doc.activeElement;
    offlineBox.classList.remove('is-visible');
    iframe.style.display = 'block';
    // 已存在的 iframe 在隐藏的 popover 下导航可能得到零尺寸文档。先恢复显示和焦点，再切换发布页。
    const root = doc.fullscreenElement || doc.body;
    if (!supportsPopover && hostEl.parentNode && hostEl.parentNode !== root) {
      root.appendChild(hostEl);
      isLive = false;
    }
    setHostDisplay('flex');
    wrap.classList.add('is-open');
    try {
      if (supportsPopover && !hostEl.matches(':popover-open')) hostEl.showPopover();
    } catch {}
    isOpen = true;
    announce(true);
    wrap.querySelector('[data-close]')?.focus?.({preventScroll:true});
    const needNavigate = !iframe.src || Boolean(opts.path) || Boolean(opts.reload) || !isLive;
    if (needNavigate) {
      isLive = false;
      setDialogOpen(false);
      iframe.src = url;
      clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(() => {
        if (isOpen && !isLive) {
          runOffline('list');
        }
      }, WATCHDOG_MS);
    }

    if (opts.offline) runOffline('list');
  }

  function markConnected() {
    isLive = true;
    clearTimeout(watchdogTimer);
  }

  function close() {
    if (!isOpen) return;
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
    announce(false);
    if (priorFocus?.isConnected) priorFocus.focus?.({preventScroll:true});
    priorFocus = null;
  }

  let offlineBusy = false;
  async function runOffline(action, bookName, payload) {
    if (offlineBusy) return;
    offlineBusy = true;
    clearTimeout(watchdogTimer);
    const buttons = offlineBox.querySelectorAll('button');
    buttons.forEach(btn => { btn.disabled = true; });
    try {
      return await withWriteBudget((signal,pause)=>{
        const local={...host,ledgerOwner:host,writeSignal:signal};
        const dialogs={confirmArmed:opts=>{
          if(signal.aborted)throw signal.reason;
          return pause(()=>confirmArmed(opts));
        }};
        return onOfflineAction?.(action,bookName,payload,local,dialogs);
      });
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
      message.textContent = err?.message || '操作尚未完成，请重试。';
    } finally {
      buttons.forEach(btn => { btn.disabled = false; });
      offlineBusy = false;
    }
  }

  async function renderOfflineManager(ledger,report,signal) {
    if(signal?.aborted)return;
    iframe.style.display = 'none';
    offlineBox.classList.add('is-visible');
    const list = Object.values(ledger.installed || {});
    const {migration,missingBackups,warning} = await managementInfo(host,ledger);
    if(signal?.aborted)return;
    offlineBox.innerHTML = `
      <div data-off-error role="alert">${escHtml(warning || '')}</div>
      <h3>本地应急管理</h3>
      <p>离线时可用本机已有的作品包和备份。</p>
      <div style="margin-bottom:16px">
        <input type="file" accept=".json,application/json" data-off-file hidden>
        <button type="button" class="bar-btn" data-off-pick>导入本地作品包 (.json)</button>
      </div>
      <div data-off-preview></div>
      ${migration ? `<p>「${escHtml(migration.source)}」有 ${migration.count} 件作品可以检查。</p>
        <button type="button" class="bar-btn" data-off-migrate>一键迁移同步上一版作品</button>` : ''}
      ${report && !report.cancelled ? `<div role="status">已迁移 ${report.count} 件。
        ${report.failures.map(msg=>`<p>${escHtml(msg)}</p>`).join('')}</div>` : ''}
      ${
        list.length
          ? list
              .map(
                it => `
            <div class="off-item">
              <strong>${escHtml(it.title || it.workId)}</strong>
              <div class="off-meta">v${escHtml(it.version || 1)} · ${it.records?.length || 0} 个部件${it.paused ? ' · 已暂停' : ''}</div>
              <div class="off-actions">
                <button type="button" class="bar-btn" data-off-pause="${escHtml(it.workId)}">${it.paused ? '启用' : '暂停'}</button>
                <button type="button" class="bar-btn" data-off-export="${escHtml(it.workId)}">导出本地包</button>
                ${missingBackups.includes(it.workId)
                  ? `<span>缺少原件备份</span><button type="button" class="bar-btn danger" data-off-clear="${escHtml(it.workId)}">仅清记录</button>`
                  : `<button type="button" class="bar-btn danger" data-off-uninst="${escHtml(it.workId)}">卸载并还原</button>`}
              </div>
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
    if (migration) offlineBox.querySelector('[data-off-migrate]')?.addEventListener('click', () =>
      runOffline('migrate',ledger.bookName,{source:migration.source}));
    offlineBox.querySelectorAll('[data-off-clear]').forEach(btn => {
      btn.onclick = () => runOffline('clearRecord',ledger.bookName,{workId:btn.dataset.offClear});
    });
    const picker = offlineBox.querySelector('[data-off-file]');
    const preview = offlineBox.querySelector('[data-off-preview]');
    offlineBox.querySelector('[data-off-pick]')?.addEventListener('click', () => picker.click());
    picker?.addEventListener('change', async () => {
      const file = picker.files?.[0];
      if (!file) return;
      picker.value = '';
      const error = offlineBox.querySelector('[data-off-error]');
      error.textContent = '';
      preview.replaceChildren();
      try {
        const bundle = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
        if (!Array.isArray(bundle?.parts) || !bundle.parts.length) throw new Error('没有找到可导入的作品部件。');
        preview.innerHTML = '<div class="local-parts"><strong>' + escHtml(bundle.work?.title || file.name) + '</strong>' +
          bundle.parts.map((p,i) => '<label><input type="checkbox" checked value="' + i + '">' +
            escHtml([KIND_LABEL[p.kind] || p.kind, OP_LABEL[p.op] || '新添', p.name || p.data?.name || p.data?.title || p.data?.character].filter(Boolean).join(' · ')) +
            '</label>').join('') +
          '<div class="off-actions"><button type="button" class="btn-primary" data-off-import>导入所选</button>' +
          '<button type="button" class="bar-btn" data-off-cancel>取消</button></div></div>';
        preview.querySelector('[data-off-cancel]').onclick = () => preview.replaceChildren();
        preview.querySelector('[data-off-import]').onclick = () => {
          const selectedOrds = [...preview.querySelectorAll('input:checked')].map(box => {
            const index = Number(box.value);
            return bundle.parts[index].ord ?? index;
          });
          runOffline('import',ledger.bookName,{bundle,selectedOrds});
        };
      } catch (e) {
        error.textContent = e instanceof SyntaxError ? '未能读懂这份 JSON，请选择工坊作品包。' : e.message;
      }
    });
    offlineBox.querySelectorAll('[data-off-pause]').forEach(btn => {
      const id = btn.dataset.offPause;
      btn.onclick = () => runOffline('pause', ledger.bookName, {workId:id,paused:!ledger.installed[id].paused});
    });
    offlineBox.querySelectorAll('[data-off-export]').forEach(btn => {
      btn.onclick = async () => {
        const bundle = await runOffline('export', ledger.bookName, {workId:btn.dataset.offExport});
        if (!bundle) return;
        const name = '约战工坊-' + bundle.work.title.replace(/[\\/:*?"<>|]/g,'_') + '.json';
        downloadBlob(new Blob([JSON.stringify(bundle)],{type:'application/json'}),name,host.win);
      };
    });
    offlineBox.querySelectorAll('[data-off-uninst]').forEach(btn => {
      btn.addEventListener('click', () => runOffline('uninstall', ledger.bookName, {workId:btn.dataset.offUninst}));
    });
  }

  /** 900ms 防误触武装确认框（用于含脚本/外链/改核心规则/冲突/卸载） */
  function confirmArmed({ title, summaryLines = [], actionLabel = '确认执行' }) {
    if (pendingModalFinish) pendingModalFinish(false);
    return new Promise(resolve => {
      modalCard.innerHTML = `
        <h3 id="ws-confirm-title">${escHtml(title)}</h3>
        <ul>${summaryLines.map(l => `<li>${escHtml(l)}</li>`).join('')}</ul>
        <div class="modal-foot">
          <button type="button" class="bar-btn" data-m-cancel>取消</button>
          <button type="button" class="btn-primary" data-m-ok disabled>${escHtml(actionLabel)} (准备中…)</button>
        </div>
      `;
      const okBtn = modalCard.querySelector('[data-m-ok]');
      const cancelBtn = modalCard.querySelector('[data-m-cancel]');
      const previous = shadow.activeElement;
      modalMask.classList.add('is-open');
      for (const node of [iframe,offlineBox,wrap.querySelector('.bar')]) node.inert = true;
      cancelBtn.focus?.({preventScroll:true});

      const armTimer = setTimeout(() => {
        okBtn.disabled = false;
        okBtn.textContent = actionLabel;
      }, 900);

      const finish = val => {
        clearTimeout(armTimer);
        pendingModalFinish = null;
        modalMask.classList.remove('is-open');
        for (const node of [iframe,offlineBox,wrap.querySelector('.bar')]) node.inert = false;
        previous?.focus?.({preventScroll:true});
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
    runOffline('list');
  });

  function back() {
    if (!isOpen) return false;
    if (pendingModalFinish) pendingModalFinish(false);
    else if (offlineBox.classList.contains?.('is-visible') && isLive) {
      offlineBox.classList.remove('is-visible');
      iframe.style.display = 'block';
      iframe.focus?.();
    } else if (webDialog) {
      const message={ns:'dal-workshop',dir:'back'};
      if(backPort)backPort.postMessage(message);
      else iframe.contentWindow.postMessage(message, new URL(siteOrigin).origin);
      setDialogOpen(false);
    } else close();
    return true;
  }
  const onKeydown = e => {
    if (!isOpen || e.key !== 'Escape' || e.isComposing || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (!e.repeat) back();
  };
  doc.addEventListener('keydown', onKeydown, true);
  function destroy() {
    setDialogOpen(false);
    close();
    clearTimeout(watchdogTimer);
    doc.removeEventListener('keydown', onKeydown, true);
    hostEl.remove();
  }

  return {
    open,
    close,
    destroy,
    markConnected,
    back,
    isOpen: () => isOpen,
    setDialogOpen,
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
