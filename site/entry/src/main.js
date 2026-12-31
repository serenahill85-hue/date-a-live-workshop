// 角色卡第 4 条内置脚本《约会大作战 · 创意工坊》总入口：
// 关键原则：
// 1) 绝不在运行期调用 replaceScriptButtons（按钮已在脚本 JSON 静态声明；运行期改写会触发 16MB 角色扩展写回与脚本无限重载卡死）
// 2) 浮层 DOM 与 iframe 按需挂载，普通进卡不创建
// 3) 跨设备头像缓存回填延迟在空闲时执行，进卡零主线程阻塞；脚本卸载/切换聊天时完整拆掉监听与浮层
import { sanitizeDraftForPublish } from '../../shared/parts.js';
import { attachHostBridge, importBundle } from './bridge.js';
import { executeUninstallWork, setWorkPaused } from './core.js';
import { exportWork } from './bundle.js';
import { createEventBinder, createStHost } from './host.js';
import { installBackHandler } from '../../shared/back-chain.js';
import { applyRuntimeMediaHooks, avatarHashes, hydrateMissingPhoneBlobs } from './media.js';
import { clearRecord, migrateWorks } from './management.js';
import { deleteSaveSlot, loadSavesStore, upsertSaveSlot } from './saves.js';
import { loadSpiritLibrary, removeLibrarySpiritById, upsertLibrarySpirit } from './spirits.js';
import { loadCurrentLedger } from './store.js';
import { changeSeat, getSeats } from './seats.js';
import { createWorkshopOverlay } from './ui.js';

const SITE_ORIGIN = typeof __DAL_WORKSHOP_SITE_ORIGIN__ !== 'undefined' ? __DAL_WORKSHOP_SITE_ORIGIN__ : 'http://localhost:8790';
const BUTTON_NAME = '创意工坊';

export function startWorkshopEntry(scriptWindow = globalThis) {
  const host = createStHost(scriptWindow);
  if (typeof host.win.__DAL_WORKSHOP_CLEANUP__ === 'function') {
    try {
      host.win.__DAL_WORKSHOP_CLEANUP__();
    } catch {}
  }

  const events = createEventBinder(host.api);
  let pendingPublishDraft = null;
  let overlay = null;
  let detachBridge = null;
  let hydrateTimer = null;
  let updates = false;
  function setUpdates(available) {
    if (updates === Boolean(available)) return;
    updates = Boolean(available);
    const win = host.win;
    if (win.CustomEvent) win.dispatchEvent(new win.CustomEvent('dal-workshop-update'));
  }

  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = createWorkshopOverlay(host, {
      siteOrigin: SITE_ORIGIN,
      async onOfflineAction(action, bookName, payload = {}, host, dialogs) {
        if (bookName && (await host.getCharBookNames()).primary !== bookName) throw new Error('主书已切换，请重新打开管理页。');
        const { workId } = payload;
        if (action === 'export') return exportWork(host, workId);
        let report;
        if (action === 'migrate') report = await migrateWorks(host,dialogs,bookName,payload.source);
        if (action === 'clearRecord') await clearRecord(host,dialogs,bookName,workId);
        if (action === 'pause') await setWorkPaused(host, workId, payload.paused);
        if (action === 'uninstall') {
          if (!await dialogs.confirmArmed({
            title:'卸载并还原', summaryLines:['将移除这件作品的生效内容，恢复下层和原件。'], actionLabel:'确认卸载'
          })) return;
          if (bookName !== (await host.getCharBookNames()).primary) throw new Error('主书已切换，请重新确认。');
          await executeUninstallWork(host, workId);
        }
        if (action === 'import') {
          const result = await importBundle(host, dialogs, payload.bundle, payload.selectedOrds);
          if (result.cancelled) return;
        }
        await overlay?.renderOfflineManager(await loadCurrentLedger(host),report,host.writeSignal);
      },
    });
    detachBridge = attachHostBridge(host, overlay, {
      siteOrigin: SITE_ORIGIN,
      setUpdates,
      getPendingPublishDraft: () => pendingPublishDraft,
      clearPendingPublishDraft: () => {
        pendingPublishDraft = null;
      },
    });
    return overlay;
  }

  async function initialize() {
    const ledger = await loadCurrentLedger(host);
    if (stopped) return;
    applyRuntimeMediaHooks(host, ledger);
    const { slots, last } = loadSavesStore(host);
    const hashesToHydrate = [
      ...(ledger.avatars?.extras || []).map(a => a.hash),
      ...Object.values(ledger.installed || {}).filter(item=>!item.paused)
        .flatMap(item=>avatarHashes(item.parts || [])),
      // 作品清单只留存档在备份书里的编号，实际头像随开局草稿保存。
      ...avatarHashes([...slots, last].map(data => ({ kind: 'save', data }))),
      ...loadSpiritLibrary(host)
        .map(s => String(s.spirit?.avatar || '').replace(/^avatar:/, ''))
        .filter(h => /^[0-9a-f]{64}$/i.test(h)),
    ];
    if (hashesToHydrate.length > 0) {
      hydrateTimer = setTimeout(() => {
        hydrateMissingPhoneBlobs(host, hashesToHydrate).catch(() => {});
      }, 3000);
    }
  }

  // 暴露干净的全局 API 给 0 楼【约战·开场建档】页面调用
  const api = {
    version: 1,
    siteOrigin: SITE_ORIGIN,
    open(opts = {}) {
      if (opts?.draftPayload) pendingPublishDraft = opts.draftPayload;
      ensureOverlay().open(opts);
    },
    close() {
      overlay?.close();
    },
    publishSpirit(spirit) {
      pendingPublishDraft = { type: 'spirit', spirit };
      ensureOverlay().open({ path: '/publish?from=card-spirit' });
    },
    publishSave(name, rawDraft) {
      const cleanDraft = sanitizeDraftForPublish(rawDraft);
      pendingPublishDraft = { type: 'save', save: { name: name || '开局存档', draft: cleanDraft } };
      ensureOverlay().open({ path: '/publish?from=card-save' });
    },
    back: () => overlay?.back() || false,
    isOpen: () => Boolean(overlay?.isOpen()),
    hasUpdates: () => updates,
    getSeats: () => getSeats(host),
    joinSpirit: (libId, slot) => changeSeat(host, slot, String(libId || '')),
    leaveSpirit: slot => changeSeat(host, slot, null),
    getSpirits: () => loadSpiritLibrary(host),
    upsertLocalSpirit: sp => upsertLibrarySpirit(host, sp),
    removeLocalSpirit: libId => removeLibrarySpiritById(host, libId),
    getSaves: () => loadSavesStore(host),
    saveSlot: opts => upsertSaveSlot(host, opts),
    deleteSlot: slotId => deleteSaveSlot(host, slotId),
    getEffectiveVersion: () => host.currentCardVersion(),
  };

  host.win.DALWorkshop = api;
  scriptWindow.DALWorkshop = api;

  // 仅订阅静态声明的「创意工坊」脚本按钮点击事件（严禁调用 replaceScriptButtons）
  try {
    const getButtonEvent = host.api('getButtonEvent');
    if (getButtonEvent) {
      events.on(getButtonEvent(BUTTON_NAME), () => api.open());
    }
  } catch {}

  const detachBack = installBackHandler(host.win,20,()=>api.isOpen() && api.back());
  let stopped = false;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(hydrateTimer);
    scriptWindow.removeEventListener?.('pagehide', cleanup);
    if (host.win.DALWorkshop === api) applyRuntimeMediaHooks(host, {});
    events.stopAll();
    detachBridge?.();
    detachBridge = null;
    overlay?.destroy();
    overlay = null;
    try {
      detachBack();
      if (host.win.__DAL_WORKSHOP_CLEANUP__ === cleanup) delete host.win.__DAL_WORKSHOP_CLEANUP__;
      if (host.win.DALWorkshop === api) delete host.win.DALWorkshop;
    } catch {}
  };

  host.win.__DAL_WORKSHOP_CLEANUP__ = cleanup;
  initialize().catch(err => console.warn('[约战创意工坊] 启动读取失败', err));
  scriptWindow.addEventListener?.('pagehide', cleanup, { once: true });

  return { api, cleanup };
}
