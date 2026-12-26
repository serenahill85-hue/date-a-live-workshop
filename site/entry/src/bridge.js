// 宿主侧 postMessage 安全路由：严格核验 e.origin === siteOrigin 且 e.source === iframe.contentWindow。
import { buildImportPlan, buildSyncPlan, executeImportPlan, executeUninstallWork } from './core.js';
import { applyOfficialOta, checkOfficialOta, classifyOtaEntryChanges, fetchOfficialOtaDelta, getOtaStatus, resolveEffectiveCardVersion, rollbackOfficialOta } from './ota.js';
import { inspectCardMismatch, loadCurrentLedger } from './store.js';

export function attachHostBridge(host, overlay, { siteOrigin, getPendingPublishDraft, clearPendingPublishDraft, resumedOta }) {
  let otaBusy = false;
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
        cardVer: effectiveVer,
        baseCardVer: host.currentCardVersion(),
        cardMismatch,
        delegateOpen: host.isTauri,
        installed: ledger.installed || {},
        bookName: ledger.bookName,
        otaBusy,
        resumedOta: resumedOta?.bookName === ledger.bookName ? resumedOta : null,
        ota,
      };
    }

    if (action === 'checkOta') {
      return checkOfficialOta(host, normalizedSiteOrigin);
    }

    if ((action === 'applyOtaUpdate' || action === 'rollbackOtaUpdate') && payload.bookName &&
        payload.bookName !== (await host.getCharBookNames()).primary) {
      throw new Error('主书已切换，请重新检查更新。');
    }
    if (action === 'applyOtaUpdate') {
      const preserveUserEdits = payload?.preserveUserEdits !== false;
      const { delta, hashes, bookName } = await fetchOfficialOtaDelta(host, normalizedSiteOrigin);
      const ledger = await loadCurrentLedger(host);
      const { cleanEntries, userModifiedEntries, positionConflicts } = classifyOtaEntryChanges(delta, hashes, ledger);
      const dc = delta?.deltaCounts || {};
      const lines = [
        `目标版本：${delta.original.label}（卡内版本 ${delta.original.cardVersion}）`,
      ];
      if (delta.original.note) lines.push(`更新说明：${delta.original.note}`);
      const partsDesc = [];
      const effectiveEntryCount = preserveUserEdits ? cleanEntries.length : cleanEntries.length + userModifiedEntries.length;
      if (effectiveEntryCount) partsDesc.push(`世界书 ${effectiveEntryCount} 条`);
      if (dc.regexes) partsDesc.push(`局部正则 ${dc.regexes} 条`);
      if (dc.scripts) partsDesc.push(`核心脚本 ${dc.scripts} 条`);
      if (dc.cgs) partsDesc.push(`内置云端插画目录 ${dc.cgs} 项`);
      lines.push(partsDesc.length ? `本次落盘变更：${partsDesc.join(' · ')}` : '组件哈希已一致，仅同步最新版本号与插画目录');
      if (positionConflicts.length) {
        lines.push((preserveUserEdits ? '保留手改的顺序或深度，右侧为官方值。' : '将覆盖手改的顺序或深度，可从快照回退。') +
          positionConflicts.slice(0, 3).join('、') + (positionConflicts.length > 3 ? ' 等 ' + positionConflicts.length + ' 处' : ''));
      }
      if (userModifiedEntries.length > 0) {
        const preview = userModifiedEntries.slice(0, 3).join('、') + (userModifiedEntries.length > 3 ? ` 等 ${userModifiedEntries.length} 条` : '');
        lines.push(
          preserveUserEdits
            ? `检测到你手改过世界书条目（${preview}）：保留本地正文与关键词，未手改的顺序和深度仍可同步。新版另存至工坊备份书。`
            : `注意：你选择了强制重置官方全量世界书，将覆盖手改条目（${preview}，原手改版将另存为停用的「[手改留档]」条目）。`,
        );
      }
      const obsolete = (delta.retired || []).filter(e => Object.hasOwn(hashes.entries || {}, e.name));
      if (obsolete.length) lines.push('另有 ' + obsolete.length + ' 份已拆分或退役的旧档将移入可回退备份，手改正文另行留档。');
      lines.push('严格保护 [本局] 5 槽与聊天变量，保留当前章节开关及已装工坊扩展，并自动建立可回退快照。');

      const ok = await overlay.confirmArmed({
        title: `确认热更主卡至 ${delta.original.label}`,
        summaryLines: lines,
        actionLabel: preserveUserEdits ? '立即落盘热更' : '确认覆盖并热更',
      });
      if (!ok) return { cancelled: true };
      return applyOfficialOta(host, delta, { preserveUserEdits, bookName, siteOrigin: normalizedSiteOrigin });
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
      const draft = getPendingPublishDraft();
      clearPendingPublishDraft();
      return draft || null;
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

    if (action === 'importWork') {
      const workId = String(payload?.workId || '').trim();
      if (!workId) throw new Error('缺少作品 ID');
      const bundle = await host.fetchJson(`${normalizedSiteOrigin}/api/works/${encodeURIComponent(workId)}/bundle`);
      const plan = buildImportPlan(host, bundle, payload?.selectedOrds);

      if (plan.needsArmConfirm) {
        const lines = [`作品：${plan.work.title} (v${plan.work.version})，共 ${plan.parts.length} 个部件`];
        if (plan.hasCode) lines.push('包含可执行脚本或事件逻辑');
        if (plan.touchesCore) lines.push('会修改原卡核心规则或内置组件（将自动为你备份原内容）');
        if (plan.hasRemote) lines.push(`包含外部网络请求：${plan.remoteUrls.slice(0, 2).join(', ')}`);
        for (const c of plan.conflicts) lines.push(c);

        const ok = await overlay.confirmArmed({
          title: '确认写入角色卡',
          summaryLines: lines,
          actionLabel: '确认导入',
        });
        if (!ok) return { cancelled: true };
      }

      return executeImportPlan(host, plan);
    }

    if (action === 'importBatch') {
      const ledger = await loadCurrentLedger(host);
      const requested = Array.isArray(payload?.workIds) ? payload.workIds.map(String) : [];
      const workIds = [...new Set(requested)].filter(id => Object.hasOwn(ledger.installed, id)).slice(0, 50);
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
        const plan = buildSyncPlan(host, bundle, current.installed[wid]);
        await executeImportPlan(host, plan);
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
    if (writesOta && otaBusy) {
      reply({ ok: false, error: '正在处理上次热更，请稍候。' });
      port?.close();
      return;
    }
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
      port?.close();
    }
  };

  host.win.addEventListener('message', onMessage);
  return () => host.win.removeEventListener('message', onMessage);
}
