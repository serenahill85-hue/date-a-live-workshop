// 宿主侧 postMessage 安全路由：严格核验 e.origin === siteOrigin 且 e.source === iframe.contentWindow。
import { buildSyncPlan, planForBundle, executeImportPlan, executeUninstallWork, setWorkPaused } from './core.js';
import { exportWork } from './bundle.js';
import { extractFromCard, preparePublishDraft } from './extract.js';
import { clearRecord, managementInfo, migrateWorks } from './management.js';
import { inspectCardMismatch, loadCurrentLedger } from './store.js';

async function confirmImport(overlay, plan) {
  if (!plan.needsArmConfirm) return true;
  const lines = ['「' + plan.work.title + '」共 ' + plan.parts.length + ' 个部件'];
  if (plan.hasCode) lines.push('含可执行脚本或事件逻辑，请确认来源可信。');
  if (plan.touchesCore) lines.push('将修改原卡核心组件，原件会先备份。');
  if (plan.hasRemote) lines.push('使用外部资源：' + plan.remoteUrls.join('、'));
  lines.push(...plan.conflicts);
  return overlay.confirmArmed({ title:'确认写入角色卡', summaryLines:lines, actionLabel:'确认导入' });
}

export async function importBundle(host, overlay, bundle, ords, trial = false) {
  const bookName = (await host.getCharBookNames()).primary;
  const plan = await planForBundle(host, bundle, ords, trial);
  if (!await confirmImport(overlay, plan)) return {cancelled:true};
  if (bookName !== (await host.getCharBookNames()).primary) throw new Error('主书已变化，请重新确认要写入的角色卡。');
  return executeImportPlan(host, plan);
}

export function attachHostBridge(host, overlay, { siteOrigin, getPendingPublishDraft, clearPendingPublishDraft, setUpdates }) {
  let writing = false;
  const normalizedSiteOrigin = new URL(siteOrigin).origin;

  async function handleAction(action, payload = {}, dialogs = overlay) {
    overlay.markConnected?.();
    if (action === 'status') {
      const ledger = await loadCurrentLedger(host);
      const management = payload.management ? await managementInfo(host,ledger) : null;
      const cardMismatch = payload.management ? await inspectCardMismatch(host,ledger) : false;
      return {
        version: 1,
        capabilities: { local:true, extract:true, migration:true },
        cardVer:host.currentCardVersion(),
        cardMismatch,
        delegateOpen: host.isTauri,
        installed: Object.fromEntries(Object.entries(ledger.installed || {}).map(([id, item]) => [id, {
          workId:id, title:item.title, version:item.version, installedAt:item.installedAt,
          paused:Boolean(item.paused), local:Boolean(item.local), count:item.records?.length || 0,
        }])),
        bookName: ledger.bookName,
        management,
      };
    }

    if (action === 'migrateWorks') return migrateWorks(host,dialogs,payload.bookName,payload.source,normalizedSiteOrigin);
    if (action === 'clearRecord') return clearRecord(host,dialogs,payload.bookName,String(payload.workId || ''));
    if (action === 'updatesAvailable') {
      setUpdates?.(payload.available);
      return { ok: true };
    }
    if (action === 'dialogState') {
      overlay.setDialogOpen?.(Boolean(payload.open));
      return {ok:true};
    }
    if (action === 'close') {
      overlay.back?.();
      return { ok: true };
    }

    if (action === 'takePublishDraft') {
      const raw = getPendingPublishDraft();
      const draft = await preparePublishDraft(host,raw);
      if (getPendingPublishDraft() === raw) clearPendingPublishDraft();
      return draft;
    }

    if (action === 'openAuth') {
      const rawUrl = String(payload?.url || '');
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        throw new Error('无效的登录地址');
      }
      // 白名单死锁：仅放行 ${siteOrigin}/auth/ 路径，杜绝任意跳转滥用
      if (parsed.origin !== normalizedSiteOrigin || !parsed.pathname.startsWith('/auth/')) {
        throw new Error('登录地址不在工坊安全白名单内');
      }
      host.win.open(parsed.toString(), '_blank', 'noopener');
      return { ok: true };
    }

    if (action === 'extractList') return extractFromCard(host);
    if (action === 'extractParts') return extractFromCard(host, payload);
    if (action === 'exportWork') return exportWork(host, String(payload.workId || ''));
    if (action === 'setPaused') return setWorkPaused(host, String(payload.workId || ''), Boolean(payload.paused));
    if (action === 'trialWork' || action === 'importBundle') {
      return importBundle(host, dialogs, payload.bundle, payload.selectedOrds, action === 'trialWork');
    }
    if (action === 'importWork') {
      const workId = String(payload?.workId || '').trim();
      if (!workId) throw new Error('缺少作品 ID');
      const bookName = (await host.getCharBookNames()).primary;
      const bundle = await host.fetchJson(normalizedSiteOrigin + '/api/works/' + encodeURIComponent(workId) + '/bundle');
      if (String(bundle.work?.id) !== workId) throw new Error('当前作品已变化，请返回详情页重新选择。');
      const ledger = await loadCurrentLedger(host);
      if (ledger.bookName !== (bookName || '')) throw new Error('主书已切换，请重新确认作品。');
      // 已导入页的单件更新不带勾选。详情页显式传入的选择始终优先。
      if (payload.selectedOrds == null && Object.hasOwn(ledger.installed, workId)) {
        const selected = buildSyncPlan(host, bundle, ledger.installed[workId]);
        return importBundle(host, dialogs, {...bundle, parts:selected.parts});
      }
      return importBundle(host, dialogs, bundle, payload.selectedOrds);
    }

    if (action === 'importBatch') {
      const ledger = await loadCurrentLedger(host);
      const requested = Array.isArray(payload?.workIds) ? payload.workIds.map(String) : [];
      const workIds = [...new Set(requested)].filter(id => Object.hasOwn(ledger.installed, id) && !ledger.installed[id].paused && !ledger.installed[id].local).slice(0, 50);
      if (!workIds.length) return { ok: true, count: 0 };
      const ok = await dialogs.confirmArmed({
        title: '批量补齐 / 更新已导入作品',
        summaryLines: [`将依次重新同步 ${workIds.length} 件已记录的工坊作品至当前角色卡。`],
        actionLabel: '开始同步',
      });
      if (!ok) return { cancelled: true };
      let done = 0;
      for (const wid of workIds) {
        const bundle = await host.fetchJson(`${normalizedSiteOrigin}/api/works/${encodeURIComponent(wid)}/bundle`);
        const current = await loadCurrentLedger(host);
        if (current.bookName !== ledger.bookName || String(bundle.work?.id) !== wid) {
          throw new Error('主书或作品已变更，请重新确认。');
        }
        if (!Object.hasOwn(current.installed, wid)) continue;
        const selected = buildSyncPlan(host, bundle, current.installed[wid]);
        if ((await importBundle(host, dialogs, {...bundle,parts:selected.parts})).cancelled) continue;
        done++;
      }
      return { ok: true, count: done };
    }

    if (action === 'uninstallWork') {
      const workId = String(payload?.workId || '').trim();
      const ledger = await loadCurrentLedger(host);
      const inst = ledger.installed?.[workId];
      if (!inst) return { ok: true };
      const ok = await dialogs.confirmArmed({
        title: `卸载「${inst.title || workId}」`,
        summaryLines: [
          `将移除该作品导入的 ${inst.records?.length || 0} 个部件并还原被替换的原卡内容。`,
          '若你手工修改过其中某条世界书，会自动保留为停用的【卸载留档】。',
        ],
        actionLabel: '确认卸载',
      });
      if (!ok) return { cancelled: true };
      if (((await host.getCharBookNames()).primary || '') !== ledger.bookName) {
        throw new Error('主书已切换，请重新确认要卸载的作品。');
      }
      return executeUninstallWork(host, workId);
    }

    throw new Error(`未知操作：${String(action)}`);
  }

  const onMessage = async e => {
    if (!e.source || e.source !== overlay.contentWindow) return;
    if (e.origin !== normalizedSiteOrigin) return;
    const msg = e.data;
    if (!msg || msg.ns !== 'dal-workshop' || msg.dir !== 'req' || !msg.id) return;

    // 酒馆助手在独立窗口执行脚本。用本次请求附带的端口回信，网页即可辨认这条回复。
    const port = e.ports?.[0];
    const reply = body => {
      const response = { ns: 'dal-workshop', dir: 'res', id: msg.id, ...body };
      if (port) port.postMessage(response);
      else e.source.postMessage(response, normalizedSiteOrigin);
    };
    const writes = ['importWork','importBatch','trialWork','importBundle','uninstallWork','setPaused','migrateWorks','clearRecord'].includes(msg.action);
    if (writes && writing) {
      reply({ ok: false, error: '正在处理上次写入，请稍候。' });
      port?.close();
      return;
    }
    if (writes) writing = true;
    try {
      // 仅向支持进度通知的本次请求报告弹窗，旧版网页依旧只收到最终结果。
      const dialogs = msg.pauseForConfirmation === true ? {
        async confirmArmed(options) {
          reply({dir:'confirm', waiting:true});
          try { return await overlay.confirmArmed(options); }
          finally { reply({dir:'confirm', waiting:false}); }
        },
      } : overlay;
      const result = await handleAction(msg.action, msg.payload || {}, dialogs);
      reply({ ok: true, result });
    } catch (err) {
      reply({ ok: false, error: err?.message || '执行失败' });
    } finally {
      if (writes) writing = false;
      port?.close();
    }
  };

  host.win.addEventListener('message', onMessage);
  return () => host.win.removeEventListener('message', onMessage);
}
