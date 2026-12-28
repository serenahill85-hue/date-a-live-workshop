// 宿主侧 postMessage 安全路由：严格核验 e.origin === siteOrigin 且 e.source === iframe.contentWindow。
import { buildSyncPlan, planForBundle, executeImportPlan, executeUninstallWork, setWorkPaused } from './core.js';
import { exportWork } from './bundle.js';
import { extractFromCard, preparePublishDraft } from './extract.js';
import { applyOfficialOta, checkOfficialOta, classifyOtaEntryChanges, fetchOfficialOtaDelta, getOtaStatus, resolveEffectiveCardVersion, rollbackOfficialOta } from './ota.js';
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

export function attachHostBridge(host, overlay, { siteOrigin, getPendingPublishDraft, clearPendingPublishDraft, resumedOta, setUpdates }) {
  let otaBusy = false, writing = false;
  const normalizedSiteOrigin = new URL(siteOrigin).origin;

  async function handleAction(action, payload = {}) {
    overlay.markConnected?.();
    if (action === 'status') {
      if (payload.otaProbe && otaBusy) return { otaBusy: true };
      const ledger = await loadCurrentLedger(host);
      const cardMismatch = await inspectCardMismatch(host, ledger);
      const effectiveVer = resolveEffectiveCardVersion(host, ledger);
      const ota = await getOtaStatus(host, ledger);
      return {
        version: 1,
        capabilities: { local: true, extract: true, selectiveOta: true },
        cardVer: effectiveVer,
        baseCardVer: host.currentCardVersion(),
        cardMismatch,
        delegateOpen: host.isTauri,
        installed: Object.fromEntries(Object.entries(ledger.installed || {}).map(([id, item]) => [id, {
          workId:id, title:item.title, version:item.version, installedAt:item.installedAt,
          paused:Boolean(item.paused), local:Boolean(item.local), count:item.records?.length || 0,
        }])),
        bookName: ledger.bookName,
        otaBusy,
        resumedOta: resumedOta?.bookName === ledger.bookName ? resumedOta : null,
        ota,
      };
    }

    if (action === 'checkOta') {
      const status = await checkOfficialOta(host, normalizedSiteOrigin, payload.preview === true);
      setUpdates?.(status.hasUpdate, 'official');
      return status;
    }
    if (action === 'updatesAvailable') {
      setUpdates?.(payload.available, 'works');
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

    if ((action === 'applyOtaUpdate' || action === 'rollbackOtaUpdate') && payload.bookName &&
        payload.bookName !== (await host.getCharBookNames()).primary) {
      throw new Error('主书已切换，请重新检查更新。');
    }
    if (action === 'applyOtaUpdate') {
      const preserveUserEdits = payload?.preserveUserEdits !== false;
      const { delta, hashes, bookName } = await fetchOfficialOtaDelta(host, normalizedSiteOrigin);
      const ledger = await loadCurrentLedger(host);
      const positionNames = new Set();
      const { cleanEntries, userModifiedEntries, positionConflicts } = classifyOtaEntryChanges(delta, hashes, ledger, positionNames);
      const touched = [...new Set([...userModifiedEntries, ...positionNames])];
      const selected = Array.isArray(payload.overwriteNames)
        ? touched.filter(name => payload.overwriteNames.includes(name)) : null;
      const overwriteNames = selected ?? (preserveUserEdits ? [] : touched);
      const dc = delta?.deltaCounts || {};
      const lines = [
        `目标版本：${delta.original.label}（卡内版本 ${delta.original.cardVersion}）`,
      ];
      if (delta.original.note) lines.push(`更新说明：${delta.original.note}`);
      const partsDesc = [];
      const effectiveEntryCount = new Set([...cleanEntries, ...overwriteNames]).size;
      if (effectiveEntryCount) partsDesc.push(`世界书 ${effectiveEntryCount} 条`);
      if (dc.regexes) partsDesc.push(`局部正则 ${dc.regexes} 条`);
      if (dc.scripts) partsDesc.push(`核心脚本 ${dc.scripts} 条`);
      if (dc.cgs) partsDesc.push(`内置云端插画目录 ${dc.cgs} 项`);
      lines.push(partsDesc.length ? `本次落盘变更：${partsDesc.join(' · ')}` : '组件哈希已一致，仅同步最新版本号与插画目录');
      if (positionConflicts.length) lines.push('位置变更：' + positionConflicts.slice(0, 3).join('、') + (positionConflicts.length > 3 ? ' 等' : ''));
      if (overwriteNames.length) {
        lines.push('采用官方版本 ' + overwriteNames.length + ' 条，手改版会另存为停用的「[手改留档]」。' +
          overwriteNames.slice(0, 3).join('、') + (overwriteNames.length > 3 ? ' 等' : ''));
      }
      if (touched.length > overwriteNames.length) {
        lines.push('保留本地手改 ' + (touched.length - overwriteNames.length) + ' 条，官方新版另存至工坊备份书。未手改的顺序和深度仍可同步。');
      }
      const obsolete = (delta.retired || []).filter(e => Object.hasOwn(hashes.entries || {}, e.name));
      if (obsolete.length) lines.push('另有 ' + obsolete.length + ' 份已拆分或退役的旧档将移入可回退备份，手改正文另行留档。');
      lines.push('严格保护 [本局] 5 槽与聊天变量，保留当前章节开关及已装工坊扩展，并自动建立可回退快照。');

      const ok = await overlay.confirmArmed({
        title: `确认热更主卡至 ${delta.original.label}`,
        summaryLines: lines,
        actionLabel: overwriteNames.length ? '确认所选并热更' : '立即落盘热更',
      });
      if (!ok) return { cancelled: true };
      const result = await applyOfficialOta(host, delta, { preserveUserEdits, overwriteNames, bookName, siteOrigin: normalizedSiteOrigin });
      setUpdates?.(result.updaterOnly, 'official');
      return result;
    }

    if (action === 'rollbackOtaUpdate') {
      const ledger = await loadCurrentLedger(host);
      const ota = await getOtaStatus(host, ledger);
      if (!ota?.canRollback) throw new Error(ota?.backupWarning || '当前没有可回退的主卡热更记录');
      const targetPrevVer = ota.prevVersion || host.currentCardVersion();
      const targetAppliedLabel = ledger?.ota?.appliedLabel || ledger?.ota?.appliedVersion || '未完成的热更改动';
      const ok = await overlay.confirmArmed({
        title: `回退主卡热更（还原至 v${targetPrevVer}）`,
        summaryLines: [
          `将撤销 ${targetAppliedLabel} 的官方热更改动，恢复热更前的世界书、正则与脚本。`,
          '你的聊天记录、本局 5 槽与已装第三方工坊作品不受影响。',
        ],
        actionLabel: '确认回退',
      });
      if (!ok) return { cancelled: true };
      return rollbackOfficialOta(host, ledger.bookName);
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
      return importBundle(host, overlay, payload.bundle, payload.selectedOrds, action === 'trialWork');
    }
    if (action === 'importWork') {
      const workId = String(payload?.workId || '').trim();
      if (!workId) throw new Error('缺少作品 ID');
      const bundle = await host.fetchJson(normalizedSiteOrigin + '/api/works/' + encodeURIComponent(workId) + '/bundle');
      if (String(bundle.work?.id) !== workId) throw new Error('当前作品已变化，请返回详情页重新选择。');
      return importBundle(host, overlay, bundle, payload.selectedOrds);
    }

    if (action === 'importBatch') {
      const ledger = await loadCurrentLedger(host);
      const requested = Array.isArray(payload?.workIds) ? payload.workIds.map(String) : [];
      const workIds = [...new Set(requested)].filter(id => Object.hasOwn(ledger.installed, id) && !ledger.installed[id].paused && !ledger.installed[id].local).slice(0, 50);
      if (!workIds.length) return { ok: true, count: 0 };
      const ok = await overlay.confirmArmed({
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
        if ((await importBundle(host, overlay, {...bundle,parts:selected.parts})).cancelled) continue;
        done++;
      }
      return { ok: true, count: done };
    }

    if (action === 'uninstallWork') {
      const workId = String(payload?.workId || '').trim();
      const ledger = await loadCurrentLedger(host);
      const inst = ledger.installed?.[workId];
      if (!inst) return { ok: true };
      const ok = await overlay.confirmArmed({
        title: `卸载「${inst.title || workId}」`,
        summaryLines: [
          `将移除该作品导入的 ${inst.records?.length || 0} 个部件并还原被替换的原卡内容。`,
          '若你手工修改过其中某条世界书，会自动保留为停用的【卸载留档】。',
        ],
        actionLabel: '确认卸载',
      });
      if (!ok) return { cancelled: true };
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
    const writesOta = msg.action === 'applyOtaUpdate' || msg.action === 'rollbackOtaUpdate';
    const writes = writesOta || ['importWork','importBatch','trialWork','importBundle','uninstallWork','setPaused'].includes(msg.action);
    if (writes && writing) {
      reply({ ok: false, error: '正在处理上次写入，请稍候。' });
      port?.close();
      return;
    }
    if (writes) writing = true;
    if (writesOta) {
      otaBusy = true;
      resumedOta = null;
    }
    try {
      const result = await handleAction(msg.action, msg.payload || {});
      reply({ ok: true, result });
    } catch (err) {
      reply({ ok: false, error: err?.message || '执行失败' });
    } finally {
      if (writesOta) otaBusy = false;
      if (writes) writing = false;
      port?.close();
    }
  };

  host.win.addEventListener('message', onMessage);
  return () => host.win.removeEventListener('message', onMessage);
}
