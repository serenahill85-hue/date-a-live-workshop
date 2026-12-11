// 角色卡第 4 条内置脚本《约会大作战 · 创意工坊》总入口：
// 关键原则：
// 1) 绝不在运行期调用 replaceScriptButtons（按钮已在脚本 JSON 静态声明；运行期改写会触发 16MB 角色扩展写回与脚本无限重载卡死）
// 2) 浮层 DOM 与 iframe 严格懒加载（仅当玩家点击「创意工坊」时首次挂载，进卡瞬间对 document.body 零改动）
// 3) 跨设备头像缓存回填延迟在空闲时执行，进卡零主线程阻塞；脚本卸载/切换聊天时完整拆掉监听与浮层
import { sanitizeDraftForPublish } from '../../shared/parts.js';
import { attachHostBridge } from './bridge.js';
import { executeUninstallWork } from './core.js';
import { createEventBinder, createStHost } from './host.js';
import { applyRuntimeMediaHooks, hydrateMissingPhoneBlobs } from './media.js';
import { checkOfficialOta, resolveEffectiveCardVersion, rollbackOfficialOta } from './ota.js';
import { deleteSaveSlot, loadSavesStore, upsertSaveSlot } from './saves.js';
import { loadSpiritLibrary, removeLibrarySpiritById, upsertLibrarySpirit } from './spirits.js';
import { loadLedger } from './store.js';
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

  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = createWorkshopOverlay(host, {
      siteOrigin: SITE_ORIGIN,
      async onOfflineUninstall(workId) {
        if (workId === '__OPEN_PANEL__') {
          overlay.renderOfflineManager(loadLedger(host));
          return;
        }
        if (workId === '__ROLLBACK_OTA__') {
          await rollbackOfficialOta(host);
          overlay.renderOfflineManager(loadLedger(host));
          return;
        }
        await executeUninstallWork(host, workId);
        overlay.renderOfflineManager(loadLedger(host));
      },
    });
    detachBridge = attachHostBridge(host, overlay, {
      siteOrigin: SITE_ORIGIN,
      getPendingPublishDraft: () => pendingPublishDraft,
      clearPendingPublishDraft: () => {
        pendingPublishDraft = null;
      },
    });
    return overlay;
  }

  // 启动时仅在确有已安装图片替换/CG 时按需挂载钩子；未安装扩展时零触碰宿主全局变量
  const ledger = loadLedger(host);
  applyRuntimeMediaHooks(host, ledger);

  const hashesToHydrate = [
    ...(ledger.avatars?.extras || []).map(a => a.hash),
    ...loadSpiritLibrary(host)
      .map(s => String(s.spirit?.avatar || '').replace(/^avatar:/, ''))
      .filter(h => /^[0-9a-f]{64}$/i.test(h)),
  ];
  if (hashesToHydrate.length > 0) {
    hydrateTimer = setTimeout(() => {
      hydrateMissingPhoneBlobs(host, hashesToHydrate).catch(() => {});
    }, 3000);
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
    getSpirits: () => loadSpiritLibrary(host),
    upsertLocalSpirit: sp => upsertLibrarySpirit(host, sp),
    removeLocalSpirit: libId => removeLibrarySpiritById(host, libId),
    getSaves: () => loadSavesStore(host),
    saveSlot: opts => upsertSaveSlot(host, opts),
    deleteSlot: slotId => deleteSaveSlot(host, slotId),
    getEffectiveVersion: () => resolveEffectiveCardVersion(host),
    checkOta: () => checkOfficialOta(host, SITE_ORIGIN),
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

  let stopped = false;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(hydrateTimer);
    if (host.win.__DAL_WS_MEDIA_SYNC_TIMER__) {
      clearTimeout(host.win.__DAL_WS_MEDIA_SYNC_TIMER__);
      host.win.__DAL_WS_MEDIA_SYNC_TIMER__ = null;
    }
    events.stopAll();
    detachBridge?.();
    detachBridge = null;
    overlay?.destroy();
    overlay = null;
    try {
      if (host.win.__DAL_WORKSHOP_CLEANUP__ === cleanup) delete host.win.__DAL_WORKSHOP_CLEANUP__;
      if (host.win.DALWorkshop === api) delete host.win.DALWorkshop;
    } catch {}
  };

  host.win.__DAL_WORKSHOP_CLEANUP__ = cleanup;
  try {
    scriptWindow.addEventListener?.('pagehide', cleanup, { once: true });
    scriptWindow.addEventListener?.('unload', cleanup, { once: true });
  } catch {}

  return { api, cleanup };
}
