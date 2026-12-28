// 已导入与我的作品管理：在酒馆内支持换新卡后一键补齐重装、版本检查与单品卸载；登录后查看我的发布与点赞。
import { $, $$, esc, toast } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { authState, openLoginDialog, logout } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { buildHref } from '../lib/router.js';
import { downloadBundle } from '../lib/bundle.js';
import { lineDiff } from '../lib/line-diff.js';
import { authorLink, intimate, isHidden } from '../lib/gallery.js';

async function syncMeSilently() {
  if (!authState.user) return;
  try {
    const res = await api('/api/me');
    authState.user = res.user || null;
    authState.works = res.works || [];
    authState.likes = res.likes || [];
  } catch {}
}

// 早期入口只有中文标签，新入口显式返回 updaterOnly。
function needsSecondStep(ota) {
  return Boolean(ota?.updaterOnly || ota?.appliedLabel?.includes('第 1/2 步'));
}

export function recoverOtaResult(before, after, target, rollback) {
  if (after.otaBusy || (before.bookName && before.bookName !== after.bookName)) return null;
  const prev = before.ota;
  const now = after.ota;
  if (!rollback && needsSecondStep(now) && !needsSecondStep(prev)) return { updaterOnly: true };
  // 同版本强制同步时，单凭版本相同无法证明本次写入完成。
  const changed = prev?.appliedAt !== now?.appliedAt || before.cardVer !== after.cardVer ||
    Boolean(prev?.canRollback) !== Boolean(now?.canRollback) || Boolean(prev?.pendingRecovery) !== Boolean(now?.pendingRecovery);
  if (!changed || !target || now?.pendingRecovery || now?.backupWarning) return null;
  if (rollback) return after.cardVer === target ? { restoredVersion: target } : null;
  if (now?.appliedVersion !== target || needsSecondStep(now)) return null;
  return { appliedVersion: target, appliedLabel: now.appliedLabel, updated: now.counts };
}

function otaSummary(updated) {
  const notes = [];
  if (updated?.relocatedEntries) notes.push(`已自动顺延保留 ${updated.relocatedEntries} 条自建世界书条目`);
  if (updated?.preservedEntries) notes.push(`保留了 ${updated.preservedEntries} 条手改条目未覆盖`);
  if (updated?.archivedEntries) notes.push(`${updated.archivedEntries} 条旧手改已存为停用的 [手改留档]`);
  return notes.join('。');
}

export async function renderImports(container, appCtx, { skipRefresh = false, otaResult = null } = {}) {
  if (!skipRefresh) {
    await appCtx.refreshHostStatus();
    if (appCtx.isRouteStale?.()) return;
    appCtx.renderChrome?.();
  }
  if (authState.user) await syncMeSilently();
  if (appCtx.isRouteStale?.()) return;

  const installedObj = appCtx.hostStatus?.installed || {};
  const installedList = Object.values(installedObj);
  const online = installedList.filter(item => !item.local);
  const updatable = online.filter(item => !item.paused);
  const capabilities = appCtx.hostStatus?.capabilities || {};

  // 检查远端是否有新版本
  let updateMap = new Map();
  if (online.length) {
    try {
      const chk = await api('/api/works/check-updates', {
        method: 'POST',
        body: { items: online.map(x => ({ workId: x.workId, version: x.version })) },
      });
      updateMap = new Map((chk.updates || []).map(u => [u.workId, u.latestVersion]));
    } catch {}
  }

  if (appCtx.isRouteStale?.()) return;
  const cardUpgraded = appCtx.hostStatus?.cardMismatch === true;
  const hasHost = Boolean(appCtx.hostStatus);
  const curCardVer = appCtx.hostStatus?.cardVer || '';
  const supportsOta = Boolean(appCtx.hostStatus && Object.hasOwn(appCtx.hostStatus, 'baseCardVer'));
  const otaApplied = appCtx.hostStatus?.ota || null;
  const receipt = otaResult && (!otaResult.bookName || !hasHost || otaResult.bookName === appCtx.hostStatus.bookName)
    ? otaResult : appCtx.hostStatus?.resumedOta;
  const otaCheck = appCtx.otaStatus || null;
  const needsSync = !otaCheck?.blockedReason && (needsSecondStep(receipt) || needsSecondStep(otaApplied));
  const pendingRecovery = !needsSync && otaApplied?.pendingRecovery;
  const canForce = supportsOta && !otaCheck?.blockedReason && (otaCheck || needsSync);
  const conflicts = canForce && capabilities.selectiveOta ? otaCheck?.conflicts || [] : [];
  if (capabilities.local) {
    callHost('updatesAvailable', { available: updateMap.size > 0 }, 3000).catch(() => {});
  }
  const counts = receipt?.updated || otaApplied?.counts;
  const summary = otaSummary(counts);
  const hasOtaUpdate = Boolean(otaCheck?.hasUpdate && otaCheck?.current);
  const otaConfirmedLatest = Boolean(hasHost && otaCheck?.ok && !otaCheck.blockedReason && !hasOtaUpdate && !pendingRecovery);

  let otaBadgeHtml = '';
  let otaDescHtml = '';
  let otaBtnHtml = '';
  if (otaCheck?.blockedReason) {
    const warning = otaCheck.bookUnavailable ? '请先检查主世界书' : '当前版本暂不适用';
    otaBadgeHtml = '<strong style="color:var(--warn);margin-left:8px">' + warning + '</strong>';
    otaDescHtml = esc(otaCheck.blockedReason);
    otaBtnHtml = '<button type="button" class="btn" id="btnCheckOta">重新检查</button>';
  } else if (needsSync) {
    otaBadgeHtml = '<strong style="color:var(--warn);margin-left:8px">第 1/2 步入口脚本已就绪</strong>';
    otaDescHtml = '入口已更新。请继续同步世界书与组件。若无法连接，请刷新酒馆页面后重开工坊。';
    otaBtnHtml = `<button type="button" class="btn primary" style="min-height:46px;height:auto;white-space:normal;font-size:15px" id="btnApplyOta">立即完成第 2/2 步：同步最新世界书</button>
      <button type="button" class="btn" id="btnCheckOta">重新连接</button>`;
  } else if (!hasHost) {
    otaBadgeHtml = `<span style="color:var(--warn);font-size:12.5px;margin-left:8px">未能读取角色卡版本（宿主页桥接未响应）</span>`;
    otaDescHtml = `原因：${esc(appCtx.hostError || '等待酒馆响应超时')}。请确认角色卡第 4 条脚本「约会大作战 · 创意工坊」已开启，或关闭工坊刷新酒馆页面后重试。`;
    otaBtnHtml = `<button type="button" class="btn" id="btnCheckOta">重新检测</button>`;
  } else if (!otaCheck) {
    otaBadgeHtml = `<span style="color:var(--warn);font-size:12.5px;margin-left:8px">云端更新检查失败</span>`;
    otaDescHtml = `当前角色卡 v${esc(curCardVer)}，检查云端更新失败（${esc(appCtx.otaError || '网络异常')}），请检查网络后重试。`;
    otaBtnHtml = `<button type="button" class="btn" id="btnCheckOta">重试检查</button>`;
  } else if (hasOtaUpdate && !supportsOta) {
    otaBadgeHtml = `<span style="color:var(--warn);font-size:12.5px;margin-left:8px">发现新版本 ${esc(otaCheck.current.label)}（需先升级底卡）</span>`;
    otaDescHtml = `当前角色卡为早期版本（v${esc(curCardVer)}），暂未内置一键热更脚本。请先导入最新版《${esc(otaCheck.current.cardName || '约会大作战')}》角色卡，后续可在此更新。`;
    otaBtnHtml = `<button type="button" class="btn" id="btnCheckOta">重新检测</button>`;
  } else if (hasOtaUpdate) {
    const isRestore = Boolean(otaCheck.manualRestoreDetected);
    otaBadgeHtml = `<span style="color:var(--warn);font-size:12.5px;margin-left:8px">${
      isRestore ? `检测到世界书曾还原旧版 · 可重新同步 ${esc(otaCheck.current.label)}` : `发现新版本 ${esc(otaCheck.current.label)}`
    }</span>`;
    otaDescHtml = isRestore
      ? `检测到当前绑定的主世界书/组件包含旧版或缺失官方条目，可一键重新增量同步至 ${esc(otaCheck.current.label)}（默认自动保留你手改过的条目与 [本局] 存档）。`
      : esc(
          otaCheck.current.note ||
            `可将当前主卡 v${curCardVer} 的脚本、世界书、正则与插画目录一键落盘热更至 ${otaCheck.current.label}，无需重导 PNG 卡，保留本局进度与手改世界书条目。`,
        );
    otaBtnHtml = `<button type="button" class="btn primary" id="btnApplyOta">${
      isRestore ? `重新同步至 ${esc(otaCheck.current.label)}` : `一键热更至 ${esc(otaCheck.current.label)}`
    }</button><button type="button" class="btn" id="btnCheckOta">重新检查</button>`;
  } else {
    const userEditCnt = Number(otaCheck?.driftCounts?.userModifiedEntries || 0);
    otaBadgeHtml = `<span style="color:var(--ink-3);font-size:12.5px;font-weight:400;margin-left:8px">当前 v${esc(curCardVer)}（${otaConfirmedLatest ? '已是云端最新' : '状态待确认'}${userEditCnt > 0 ? ` · 含 ${userEditCnt} 条本地手改` : ''}）</span>`;
    otaDescHtml = otaApplied?.appliedLabel
      ? `已通过云端热更至 ${esc(otaApplied.appliedLabel)}（底卡原版本 v${esc(appCtx.hostStatus?.baseCardVer || curCardVer)}）。手改过的世界书条目会在后续热更时默认跳过保护；若你曾手动切换或导入旧世界书，也可随时点「校验 / 重新同步」修复。`
      : '无需重导角色卡，后续官方新增角色插画、设定修补与面板优化均可在此一键落盘热更（默认保护玩家本地手改条目）。';
    otaBtnHtml = `<button type="button" class="btn" id="btnCheckOta">检查云端更新</button>${
      supportsOta ? `<button type="button" class="btn" id="btnResyncOta" title="校验当前主世界书并补齐缺失/旧版官方条目（默认保留手改条目）">校验 / 重新同步</button>` : ''
    }`;
  }

  // 同页检查更新、暂停或卸载会重绘列表。保留选择器本身，文件正在读取时也能接着勾选。
  const picker = $('#localBundleFile', container);
  const pending = picker?.dataset?.book && picker.dataset.book === appCtx.hostStatus?.bookName
    ? {picker, preview:$('#localBundlePreview', container)} : null;
  container.innerHTML = `
    <div class="ws-studio">
      ${
        embedded
          ? `<section id="otaPanel" class="ws-panel${needsSync ? ' ws-resume' : ''}" style="${hasOtaUpdate || needsSync ? 'border-color:var(--accent)' : ''}">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px">
                <div>
                  <div style="font-weight:600;font-size:15px">
                    官方主卡云端热更同步
                    ${otaBadgeHtml}
                  </div>
                  <div style="font-size:12.5px;color:var(--ink-2);margin-top:4px">
                    ${otaDescHtml}
                  </div>
                  ${receipt?.restoredVersion ? `<div role="status">已回退至 v${esc(receipt.restoredVersion)}</div>` : ''}
                  ${!needsSync && receipt?.appliedVersion ? `<div role="status">已同步至 v${esc(receipt.appliedVersion)}</div>` : ''}
                  ${!needsSync && summary ? `<div class="ws-notice" style="margin-top:8px">上次同步 · ${esc(summary)}</div>` : ''}
                  ${otaApplied?.backupWarning ? `<div class="ws-notice warn" role="alert">${esc(otaApplied.backupWarning)}</div>` : ''}
                  ${pendingRecovery ? '<div class="ws-notice warn" role="alert">上次热更中断。可先回退，或再次同步以自动恢复。</div>' : ''}
                  ${conflicts.length ? conflictList(conflicts) : canForce ? `
                    <label style="display:flex;gap:6px;margin-top:10px;font-size:13px;align-items:baseline">
                      <input type="checkbox" id="forceOta">覆盖手改过的官方条目，强制同步最新世界书（旧手改内容将自动存为停用备份）
                    </label>` : ''}
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:8px">
                  ${otaBtnHtml}
                  ${!needsSync && canForce && !conflicts.length && counts?.preservedEntries > 0
                    ? '<button type="button" class="btn danger" id="btnForceOta">强制覆盖同步并留档</button>' : ''}
                  ${
                    otaApplied?.canRollback
                      ? `<button type="button" class="btn danger" id="btnRollbackOta">回退至 v${esc(otaApplied.prevVersion || appCtx.hostStatus?.baseCardVer || '')}</button>`
                      : ''
                  }
                </div>
              </div>
            </section>

            <section class="ws-panel">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px">
                <div>
                  <div style="font-weight:600;font-size:15px">当前角色卡已导入扩展 (${installedList.length})</div>
                  ${
                    cardUpgraded
                      ? `<div style="color:var(--warn);font-size:12.5px;margin-top:2px">检测到角色卡版本已更换，可一键把已导入的扩展重新写入新卡。</div>`
                      : ''
                  }
                </div>
                <div class="ws-actions">
                  ${capabilities.local ? `<label class="btn ws-file-button">导入本地作品包 (.json)
                    <input id="localBundleFile" data-book="${esc(appCtx.hostStatus.bookName)}" type="file" accept=".json,application/json"></label>` : ''}
                  ${updatable.length ? '<button type="button" class="btn primary" id="btnReinstallAll">一键补齐 / 更新全部</button>' : ''}
                </div>
              </div>
              <div id="localBundlePreview" hidden></div>

              ${
                installedList.length
                  ? `<div class="ws-list-rows">
                      ${installedList
                        .map(item => {
                          const latest = updateMap.get(item.workId);
                          return `
                          <div class="ws-list-item">
                            <div>
                              ${item.local ? `<strong>${esc(item.title || item.workId)}</strong>`
                                : `<a data-nav href="${esc(buildHref(`/w/${encodeURIComponent(item.workId)}`))}" style="font-weight:500">${esc(item.title || item.workId)}</a>`}
                              <div style="font-size:12px;color:var(--ink-3)">
                                ${item.local ? '本地作品' : '已装'} v${esc(item.version || 1)}${item.paused ? ' · 已暂停' : ''}${latest ? ` · <span style="color:var(--warn)">可升至 v${latest}</span>` : ''}
                              </div>
                            </div>
                            <div class="ws-actions">
                              ${capabilities.local ? `
                                <button type="button" class="btn" data-toggle-work="${esc(item.workId)}">${item.paused ? '启用' : '暂停'}</button>
                                <button type="button" class="btn" data-export-work="${esc(item.workId)}" title="导出为本地包 (.json)">导出本地包</button>` : ''}
                              ${latest && !item.paused ? `<button type="button" class="btn primary" data-up-work="${esc(item.workId)}">更新</button>` : ''}
                              <button type="button" class="btn danger" data-uninst-work="${esc(item.workId)}">卸载</button>
                            </div>
                          </div>`;
                        })
                        .join('')}
                    </div>`
                  : `<div style="color:var(--ink-3);font-size:13px">尚未向当前角色卡导入任何工坊作品。</div>`
              }
            </section>`
          : `<div class="ws-notice">在酒馆内从角色卡封面打开「创意工坊」时，这里会列出本卡已安装的模组并支持一键卸载或换卡重装。</div>`
      }

      <section class="ws-panel">
        <div class="ws-actions" style="justify-content:space-between">
          <div style="font-weight:600;font-size:15px">创作者空间</div>
          ${
            authState.user
              ? `<div class="ws-actions">
                  <span style="font-size:12.5px;color:var(--ink-2)">${esc(authState.user.name)} · 上传额度 ${authState.user.maxUploadMb} MB</span>
                  <button type="button" class="btn" id="btnAccountMe">账号与通行码</button>
                  <button type="button" class="btn" id="btnLogoutMe">退出登录</button>
                </div>`
              : `<button type="button" class="btn primary" id="btnLoginMe">登录创作者账号</button>`
          }
        </div>

        ${
          authState.user
            ? `
              <div style="font-size:13px;color:var(--ink-2);font-weight:500">我发布的作品 (${authState.works.length})</div>
              ${
                authState.works.length
                  ? `<div class="ws-list-rows">
                      ${authState.works
                        .map(
                          w => `
                        <div class="ws-list-item">
                          <div>
                            <a data-nav href="${esc(buildHref(`/w/${w.id}`))}" style="font-weight:500">${esc(w.title)}</a>
                            <span style="font-size:12px;color:var(--ink-3);margin-left:8px">v${w.version} · ${w.status === 'published' ? '公开中' : '已撤回'} · ${w.downloads} 导入</span>
                          </div>
                          <a data-nav href="${esc(buildHref(`/w/${w.id}/edit`))}" class="btn">更新</a>
                        </div>`,
                        )
                        .join('')}
                    </div>`
                  : `<div style="color:var(--ink-3);font-size:13px">暂未发布作品。</div>`
              }

              <div id="myLikes"></div>`
            : `<div style="color:var(--ink-3);font-size:13px">浏览与导入无需登录；登录后可发布作品、管理版本和同步点赞列表。</div>`
        }
      </section>
    </div>`;

  const likes = $('#myLikes', container);
  if (likes) {
    const showLikes = () => {
      const rows = authState.likes.filter(work => !isHidden() || !intimate(work));
      likes.innerHTML = `<p>我赞过的作品（${rows.length}）</p>${rows.length
        ? `<div class="ws-list-rows">${rows.map(w => `<div class="ws-list-item">
            <a data-nav href="${esc(buildHref(`/w/${encodeURIComponent(w.id)}`))}">${esc(w.title)}</a>
            <span class="ws-muted">${authorLink(w.author)}</span>
          </div>`).join('')}</div>`
        : '<span class="ws-muted">暂无可显示的作品。</span>'}`;
    };
    showLikes();
    likes.addEventListener('ws-visibility', showLikes);
  }
  if (conflicts.length) bindConflicts(container, conflicts);
  if (needsSync) $('#btnApplyOta', container)?.focus?.({ preventScroll: true });
  if (capabilities.local) bindLocalBundles(container, installedObj, () => renderImports(container, appCtx), pending);

  $('#btnAccountMe', container)?.addEventListener('click', async () => {
    const { openAccountDialog } = await import('../lib/auth.js');
    await openAccountDialog();
  });

  $('#btnLoginMe', container)?.addEventListener('click', async () => {
    await openLoginDialog();
  });

  $('#btnLogoutMe', container)?.addEventListener('click', async () => {
    await logout();
  });

  $('#btnCheckOta', container)?.addEventListener('click', async () => {
    const btn = $('#btnCheckOta', container);
    btn.disabled = true;
    try {
      await appCtx.refreshHostStatus();
      appCtx.renderChrome?.();
      if (!appCtx.hostStatus) {
        toast(`未能连接角色卡：${appCtx.hostError || '宿主页桥接未响应'}`, 'error');
      } else if (!appCtx.otaStatus) {
        toast(`云端检查失败：${appCtx.otaError || '网络异常'}`, 'error');
      } else if (appCtx.otaStatus.blockedReason) {
        toast(appCtx.otaStatus.blockedReason);
      } else if (needsSecondStep(appCtx.hostStatus.ota)) {
        toast('入口已连接，请完成第 2/2 步同步世界书。');
      } else if (appCtx.hostStatus.ota?.pendingRecovery) {
        toast('上次热更中断，等待恢复。');
      } else if (appCtx.otaStatus.hasUpdate) {
        toast(`发现官方新版本 ${appCtx.otaStatus.current?.label || ''}`);
      } else {
        toast(`当前主卡 v${appCtx.hostStatus.cardVer || curCardVer} 已是最新`);
      }
      await renderImports(container, appCtx, { skipRefresh: true });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  const otaActions = $$('#btnApplyOta,#btnResyncOta,#btnForceOta,#btnRollbackOta', container);
  for (const btn of otaActions) {
    btn.addEventListener('click', async () => {
      const before = appCtx.hostStatus;
      const rollback = btn.id === 'btnRollbackOta';
      const target = rollback ? otaApplied?.prevVersion || before?.baseCardVer : otaCheck?.current?.cardVersion;
      const preserveUserEdits = btn.id !== 'btnForceOta' && !$('#forceOta', container)?.checked;
      const selected = $$('[data-ota-index]', container);
      const choices = conflicts.length
        ? { overwriteNames: selected.filter(el => el.checked).map(el => conflicts[Number(el.dataset.otaIndex)].name) }
        : {};
      const controls = [...otaActions, ...selected, $('#btnCheckOta', container), $('#forceOta', container)].filter(Boolean);
      controls.forEach(el => { el.disabled = true; });
      try {
        const bookName = before?.bookName;
        const res = await callHost(rollback ? 'rollbackOtaUpdate' : 'applyOtaUpdate',
          rollback ? { bookName } : { bookName, preserveUserEdits, ...choices }, 60_000,
          status => before && recoverOtaResult(before, status, target, rollback));
        if (res?.cancelled) return;
        if (needsSecondStep(res)) {
          toast('入口脚本已更新，正在重连。世界书还需第 2 步同步。');
        } else if (res?.restoredVersion) {
          toast(`已回退至 v${res.restoredVersion}`);
        } else {
          const u = res.updated;
          const changes = u ? `（世界书 ${u.entries || 0} · 正则 ${u.regexes || 0} · 脚本 ${u.scripts || 0}）` : '';
          toast(`已同步至 ${res.appliedLabel || res.appliedVersion}${changes}${otaSummary(u)}`);
        }
        await renderImports(container, appCtx, { otaResult: { ...res, bookName } });
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        controls.forEach(el => { el.disabled = false; });
      }
    });
  }

  $('#btnReinstallAll', container)?.addEventListener('click', async () => {
    const btn = $('#btnReinstallAll', container);
    btn.disabled = true;
    try {
      const workIds = updatable.map(x => x.workId);
      const res = await callHost('importBatch', { workIds });
      if (!res?.cancelled) {
        toast(`已完成 ${workIds.length} 项扩展同步`);
        await renderImports(container, appCtx);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $$('[data-up-work]', container).forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const res = await callHost('importWork', { workId: btn.dataset.upWork });
        if (!res?.cancelled) {
          toast('已更新');
          await renderImports(container, appCtx);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
  });

  $$('[data-uninst-work]', container).forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const res = await callHost('uninstallWork', { workId: btn.dataset.uninstWork });
        if (!res?.cancelled) {
          toast('已卸载');
          await renderImports(container, appCtx);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
  });
}

function conflictList(conflicts) {
  return `<details class="ws-ota-conflicts">
    <summary>手改冲突 · <span id="otaCounts">保留本地 ${conflicts.length} 条</span></summary>
    <p class="ws-muted">勾选采用官方新版，旧内容会另存为停用的 [手改留档]。未勾选的保留手改，新版写入工坊备份书。</p>
    <label class="ws-tick"><input type="checkbox" id="forceOta">全部采用官方新版</label>
    ${conflicts.map((c, i) => `<div class="ws-conflict">
      <label class="ws-tick"><input type="checkbox" data-ota-index="${i}"><span>${esc(c.name)}${c.position ? ' · 位置有变动' : ''}</span></label>
      <details data-diff-index="${i}"><summary>查看差异</summary><div></div></details>
    </div>`).join('')}
  </details>`;
}

function bindConflicts(container, conflicts) {
  const toggle = $('#forceOta', container);
  const boxes = $$('[data-ota-index]', container);
  const refresh = () => {
    const count = boxes.filter(el => el.checked).length;
    toggle.checked = count === boxes.length;
    toggle.indeterminate = count > 0 && count < boxes.length;
    $('#otaCounts', container).textContent = `保留本地 ${boxes.length - count} 条，采用新版 ${count} 条`;
  };
  toggle.addEventListener('change', () => {
    for (const box of boxes) box.checked = toggle.checked;
    refresh();
  });
  for (const box of boxes) box.addEventListener('change', refresh);
  for (const el of $$('[data-diff-index]', container)) {
    el.addEventListener('toggle', () => {
      if (!el.open || el.lastElementChild.hasChildNodes()) return;
      const c = conflicts[Number(el.dataset.diffIndex)];
      el.lastElementChild.innerHTML = lineDiff(c.local, c.official, '我的本地版本', '官方新版本');
    });
  }
}

function bindLocalBundles(container, installed, refresh, pending) {
  const preview = $('#localBundlePreview', container);
  const picker = $('#localBundleFile', container);
  if (pending) {
    picker.replaceWith(pending.picker);
    preview.replaceWith(pending.preview);
  } else picker?.addEventListener('change', async () => {
    const file = picker.files?.[0];
    if (!file) return;
    picker.value = '';
    picker.disabled = true;
    preview.hidden = true;
    preview.replaceChildren();
    try {
      const bundle = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      if (!Array.isArray(bundle?.parts) || !bundle.parts.length) throw new Error('文件中找不到作品部件');
      const parts = bundle.parts;
      preview.innerHTML = `<div class="ws-parts-box">
        <div class="ws-parts-bar"><label class="ws-tick"><input type="checkbox" checked data-local-all>
          ${esc(bundle.work?.title || file.name)} · ${parts.length} 个部件</label></div>
        <div class="ws-pick-list">
          ${parts.map((p, i) => `<label class="ws-tick"><input type="checkbox" data-local-index="${i}" checked>
            ${esc(p?.name || p?.data?.name || p?.data?.title || p?.kind || '未命名部件')}</label>`).join('')}
        </div>
        <div class="ws-parts-bar ws-actions">
          <button type="button" class="btn primary" data-import-local>导入所选</button>
          <button type="button" class="btn" data-cancel-local>取消</button>
        </div>
      </div>`;
      preview.hidden = false;
      const boxes = $$('[data-local-index]', preview);
      const all = $('[data-local-all]', preview);
      all.onchange = () => boxes.forEach(c => { c.checked = all.checked; });
      for (const box of boxes) box.onchange = () => {
        all.checked = boxes.every(el => el.checked);
        all.indeterminate = !all.checked && boxes.some(el => el.checked);
      };
      $('[data-cancel-local]', preview).onclick = () => {
        preview.hidden = true;
        preview.replaceChildren();
      };
      const install = $('[data-import-local]', preview);
      install.onclick = async () => {
        const selectedOrds = boxes.filter(el => el.checked).map(el => {
          const i = Number(el.dataset.localIndex);
          return Number(parts[i]?.ord ?? i);
        });
        if (!selectedOrds.length) return toast('请勾选要导入的部件', 'error');
        install.disabled = true;
        try {
          const result = await callHost('importBundle', { bundle, selectedOrds });
          if (result?.cancelled) return;
          if (preview.contains(install)) {
            preview.hidden = true;
            preview.replaceChildren();
          }
          toast('本地作品已导入');
          await refresh();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          install.disabled = false;
        }
      };
    } catch (err) {
      toast(err instanceof SyntaxError ? '无法解析作品包，请选择 .json 文件' : err.message, 'error');
    } finally {
      picker.disabled = false;
    }
  });
  for (const btn of $$('[data-toggle-work],[data-export-work]', container)) {
    btn.onclick = async () => {
      const workId = btn.dataset.toggleWork || btn.dataset.exportWork;
      btn.disabled = true;
      try {
        if (btn.dataset.exportWork) {
          downloadBundle(await callHost('exportWork', { workId }));
          return;
        }
        const paused = !installed[workId].paused;
        const result = await callHost('setPaused', { workId, paused });
        if (result?.cancelled) return;
        toast(paused ? '已暂停，保留安装记录' : '已重新启用');
        await refresh();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
  }
}
