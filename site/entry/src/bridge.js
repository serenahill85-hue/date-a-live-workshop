// 宿主侧 postMessage 安全路由：严格核验 e.origin === siteOrigin 且 e.source === iframe.contentWindow。
import { buildSyncPlan, planForBundle, executeImportPlan, executeUninstallWork, setWorkPaused } from './core.js';
import { exportWork } from './bundle.js';
import { extractFromCard, preparePublishDraft } from './extract.js';
import { clearRecord, managementInfo, migrateWorks } from './management.js';
import { inspectCardMismatch, loadCurrentLedger } from './store.js';
import { withWriteBudget } from '../../shared/card-write-lock.js';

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

const validOrd = n => Number.isSafeInteger(n) && n >= 0;

function detailOrds(values) {
  const ids = Array.isArray(values) ? values.map(n => typeof n === 'string' && /^\d+$/.test(n.trim()) ? Number(n) : n) : [];
  if (!ids.length || !ids.every(validOrd)) throw new Error('请选择要导入的部件。');
  return [...new Set(ids)].sort((a,b)=>a-b);
}

function partOrds(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const ids = rows.map(p => p?.ord);
  return ids.every(validOrd) && new Set(ids).size === ids.length ? ids : null;
}

function installedOrds(item) {
  if (!item) return null;
  const count = (item.selectedParts ?? item.records)?.length;
  for (const rows of [item.parts, item.records]) {
    const ids = partOrds(rows);
    if (ids && ids.length === count) return ids.sort((a,b)=>a-b);
  }
  return null;
}

export function attachHostBridge(host, overlay, { siteOrigin, getPendingPublishDraft, clearPendingPublishDraft, setUpdates }) {
  let writing = false;
  const normalizedSiteOrigin = new URL(siteOrigin).origin;

  // 详情页按本次勾选导入。更新先按旧序号取子集，再按原部件的类型、操作与目标核对身份。
  async function importRemote(host, dialogs, ledger, id, {selectedOrds, revision} = {}) {
    const item = Object.hasOwn(ledger.installed, id) ? ledger.installed[id] : null;
    const ords = selectedOrds != null ? detailOrds(selectedOrds) : installedOrds(item);
    const url = normalizedSiteOrigin + '/api/works/' + encodeURIComponent(id) + '/bundle';
    const changed = '作品已变动，请返回详情页重新选择。';
    async function load(ids) {
      const bundle = await host.fetchJson(url + (ids ? '?ords=' + ids.join(',') : ''));
      if (String(bundle.work?.id) !== id || !Array.isArray(bundle.parts) ||
          (revision != null && revision !== bundle.work.revision)) throw new Error(changed);
      const current = await loadCurrentLedger(host);
      const now = current.installed[id];
      if (current.bookName !== ledger.bookName || Boolean(item) !== Boolean(now) ||
          item?.installedAt !== now?.installedAt || item?.paused !== now?.paused) {
        throw new Error('主书或安装记录已变化，请刷新后再试。');
      }
      return bundle;
    }
    let bundle = await load(ords);
    // 不把残缺响应当成主动取消勾选。旧版只回了子集、却缺少原始编号时，更新用整包重算。
    const received = new Set(partOrds(bundle.parts));
    const complete = !ords || ords.every(n => received.has(n));
    if (selectedOrds == null && item) {
      let plan = complete && buildSyncPlan(host, bundle, item, Boolean(ords));
      if (!plan) {
        bundle = await load(null);
        plan = buildSyncPlan(host, bundle, item);
      }
      return importBundle(host, dialogs, {...bundle, parts:plan.parts});
    }
    if (!complete) throw new Error(changed);
    return importBundle(host, dialogs, bundle, ords);
  }

  async function handleAction(host, action, payload, dialogs, backPort) {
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
      overlay.setDialogOpen?.(Boolean(payload.open),backPort);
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
      return importRemote(host, dialogs, await loadCurrentLedger(host), workId, payload);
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
      const failures = [];
      for (const wid of workIds) {
        try {
          if (!(await importRemote(host, dialogs, ledger, wid)).cancelled) done++;
        } catch (err) {
          if (err.worldbookPending || host.writeSignal.aborted) throw err;
          failures.push((ledger.installed[wid]?.title || wid)+' · '+err.message);
        }
      }
      return { ok: true, count: done, failures };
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
      const limit = Math.min(14_500,Math.max(1,(Number(msg.timeoutMs)||15_000)-200));
      const result = await withWriteBudget((signal,pause)=>{
        const target={...host,ledgerOwner:host,writeSignal:signal,fetchJson:(url,init)=>host.fetchJson(url,{...init,signal})};
        const dialogs={confirmArmed:options=>{
          if(signal.aborted)throw signal.reason;
          return pause(async()=>{
            const notify=waiting=>{if(msg.pauseForConfirmation===true)reply({dir:'confirm',waiting})};
            notify(true);
            try { return await overlay.confirmArmed(options); }
            finally { notify(false); }
          });
        }};
        return handleAction(target,msg.action,msg.payload||{},dialogs,e.ports?.[1]);
      },limit);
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
