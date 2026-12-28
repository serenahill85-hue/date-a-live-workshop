// 角色卡第 4 条内置脚本《约会大作战 · 创意工坊》总入口：
// 关键原则：
// 1) 绝不在运行期调用 replaceScriptButtons（按钮已在脚本 JSON 静态声明；运行期改写会触发 16MB 角色扩展写回与脚本无限重载卡死）
// 2) 浮层 DOM 与 iframe 按需挂载，普通进卡不创建，热更脚本重载后可续接刚才的更新页
// 3) 跨设备头像缓存回填延迟在空闲时执行，进卡零主线程阻塞；脚本卸载/切换聊天时完整拆掉监听与浮层
import { partImageHashes, sanitizeDraftForPublish } from '../../shared/parts.js';
import { attachHostBridge, importBundle } from './bridge.js';
import { executeUninstallWork, setWorkPaused } from './core.js';
import { exportWork } from './bundle.js';
import { createEventBinder, createStHost } from './host.js';
import { applyRuntimeMediaHooks, hydrateMissingPhoneBlobs, imageUrl, persistPhoneImage } from './media.js';
import { checkOfficialOta, getOtaStatus, resolveEffectiveCardVersion, rollbackOfficialOta } from './ota.js';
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
  let resumedOta = null;
  const updates = {official:false, works:false};
  function setUpdates(available, key) {
    if (updates[key] === Boolean(available)) return;
    updates[key] = Boolean(available);
    const win = host.win;
    if (win.CustomEvent) win.dispatchEvent(new win.CustomEvent('dal-workshop-update'));
  }

  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = createWorkshopOverlay(host, {
      siteOrigin: SITE_ORIGIN,
      async onOfflineAction(action, bookName, payload = {}) {
        if (bookName && (await host.getCharBookNames()).primary !== bookName) throw new Error('主书已切换，请重新打开管理页。');
        const { workId } = payload;
        if (action === 'export') return exportWork(host, workId);
        if (action === 'rollback') await rollbackOfficialOta(host, bookName);
        if (action === 'pause') await setWorkPaused(host, workId, payload.paused);
        if (action === 'uninstall') {
          if (!await overlay.confirmArmed({
            title:'卸载并还原', summaryLines:['将移除这件作品的生效内容，恢复下层和原件。'], actionLabel:'确认卸载'
          })) return;
          await executeUninstallWork(host, workId);
        }
        if (action === 'import') {
          const result = await importBundle(host, overlay, payload.bundle, payload.selectedOrds);
          if (result.cancelled) return;
        }
        await overlay?.renderOfflineManager(await loadCurrentLedger(host));
      },
    });
    detachBridge = attachHostBridge(host, overlay, {
      siteOrigin: SITE_ORIGIN,
      resumedOta,
      setUpdates,
      getPendingPublishDraft: () => pendingPublishDraft,
      clearPendingPublishDraft: () => {
        pendingPublishDraft = null;
      },
    });
    return overlay;
  }

  // 沙箱卸载时网页浮层也会销毁。只为刚刚写入本书的热更重新打开已导入页。
  async function initialize() {
    const ledger = await loadCurrentLedger(host);
    if (stopped) return;
    applyRuntimeMediaHooks(host, ledger);
    const hashesToHydrate = [
      ...(ledger.avatars?.extras || []).map(a => a.hash),
      ...Object.values(ledger.installed || {}).filter(item=>!item.paused)
        .flatMap(item=>(item.parts || []).flatMap(p=>partImageHashes(p.kind,p.data))),
      ...loadSpiritLibrary(host)
        .map(s => String(s.spirit?.avatar || '').replace(/^avatar:/, ''))
        .filter(h => /^[0-9a-f]{64}$/i.test(h)),
    ];
    if (hashesToHydrate.length > 0) {
      hydrateTimer = setTimeout(() => {
        hydrateMissingPhoneBlobs(host, hashesToHydrate).catch(() => {});
      }, 3000);
    }

    const resume = host.win.__DAL_OTA_RESUME__;
    if (resume) {
      delete host.win.__DAL_OTA_RESUME__;
      const committed = resume.result?.restoredVersion
        ? resume.result.restoredVersion === resolveEffectiveCardVersion(host, ledger)
        : resume.result?.appliedVersion && resume.result.appliedVersion === ledger.ota?.appliedVersion;
      if (committed && resume.bookName === ledger.bookName && Date.now() - resume.at < 30_000) {
        resumedOta = { ...resume.result, bookName: resume.bookName };
        if (!overlay) api.open({ path: '/imports' });
      }
      return;
    }

    // 旧入口没有重载标记，第 1 步可能只有脚本快照。连续在同一本书启动只查一次。
    if (!ledger.bookName || host.win.__DAL_OTA_CHECKED_BOOK__ === ledger.bookName || !host.api('getWorldbookNames')) return;
    host.win.__DAL_OTA_CHECKED_BOOK__ = ledger.bookName;
    const status = await getOtaStatus(host, ledger);
    if (!stopped && !overlay && status?.updaterOnly && Date.now() - status.savedAt < 60_000) {
      api.open({ path: '/imports' });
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
    hasUpdates: () => updates.official || updates.works,
    persistImage: blob => persistPhoneImage(host, blob),
    imageUrl,
    getSeats: () => getSeats(host),
    joinSpirit: (libId, slot) => changeSeat(host, slot, String(libId || '')),
    leaveSpirit: slot => changeSeat(host, slot, null),
    getSpirits: () => loadSpiritLibrary(host),
    upsertLocalSpirit: sp => upsertLibrarySpirit(host, sp),
    removeLocalSpirit: libId => removeLibrarySpiritById(host, libId),
    getSaves: () => loadSavesStore(host),
    saveSlot: opts => upsertSaveSlot(host, opts),
    deleteSlot: slotId => deleteSaveSlot(host, slotId),
    getEffectiveVersion: () => resolveEffectiveCardVersion(host),
    async checkOta() {
      const status = await checkOfficialOta(host, SITE_ORIGIN);
      setUpdates(status.hasUpdate, 'official');
      return status;
    },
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

  // 工坊、剧场与手机共用同一个返回入口，避免脚本重载后串起已销毁的处理器。
  const prevBack = host.win.__TAURITAVERN_HANDLE_BACK__;
  function handleBack(...args) {
    if (api.isOpen()) return api.back();
    if (host.win.__DAL_PANEL_V2_INSTANCE__?.panel?.back?.()) return true;
    return typeof prevBack === 'function' ? prevBack.apply(host.win,args) : false;
  }
  if (host.isTauri || typeof prevBack === 'function') {
    try { host.win.__TAURITAVERN_HANDLE_BACK__ = handleBack; } catch {}
  }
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
      if (host.win.__TAURITAVERN_HANDLE_BACK__ === handleBack) {
        if (prevBack) host.win.__TAURITAVERN_HANDLE_BACK__ = prevBack;
        else delete host.win.__TAURITAVERN_HANDLE_BACK__;
      }
      if (host.win.__DAL_WORKSHOP_CLEANUP__ === cleanup) delete host.win.__DAL_WORKSHOP_CLEANUP__;
      if (host.win.DALWorkshop === api) delete host.win.DALWorkshop;
    } catch {}
  };

  host.win.__DAL_WORKSHOP_CLEANUP__ = cleanup;
  initialize().catch(err => console.warn('[约战创意工坊] 启动读取失败', err));
  scriptWindow.addEventListener?.('pagehide', cleanup, { once: true });

  return { api, cleanup };
}
