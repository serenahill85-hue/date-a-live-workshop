// 已导入与我的作品管理：在酒馆内支持换新卡后一键补齐重装、版本检查与单品卸载；登录后查看我的发布与点赞。
import { $, $$, esc, icon, toast } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { authState, openLoginDialog, logout } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { buildHref } from '../lib/router.js';

async function syncMeSilently() {
  if (!authState.user) return;
  try {
    const res = await api('/api/me');
    authState.user = res.user || null;
    authState.works = res.works || [];
    authState.likes = res.likes || [];
  } catch {}
}

export async function renderImports(container, appCtx, { skipRefresh = false } = {}) {
  if (!skipRefresh) {
    await appCtx.refreshHostStatus();
    if (appCtx.isRouteStale?.()) return;
    appCtx.renderChrome?.();
  }
  if (authState.user) await syncMeSilently();
  if (appCtx.isRouteStale?.()) return;

  const installedObj = appCtx.hostStatus?.installed || {};
  const installedList = Object.values(installedObj);

  // 检查远端是否有新版本
  let updateMap = new Map();
  if (installedList.length) {
    try {
      const chk = await api('/api/works/check-updates', {
        method: 'POST',
        body: { items: installedList.map(x => ({ workId: x.workId, version: x.version })) },
      });
      updateMap = new Map((chk.updates || []).map(u => [u.workId, u.latestVersion]));
    } catch {}
  }

  const cardUpgraded = appCtx.hostStatus?.cardMismatch === true;
  const hasHost = Boolean(appCtx.hostStatus);
  const curCardVer = appCtx.hostStatus?.cardVer || '';
  const supportsOta = Boolean(appCtx.hostStatus && Object.hasOwn(appCtx.hostStatus, 'baseCardVer'));
  const otaApplied = appCtx.hostStatus?.ota || null;
  const otaCheck = appCtx.otaStatus || null;
  const hasOtaUpdate = Boolean(otaCheck?.hasUpdate && otaCheck?.current);
  const otaConfirmedLatest = Boolean(hasHost && otaCheck?.ok && !hasOtaUpdate);

  let otaBadgeHtml = '';
  let otaDescHtml = '';
  let otaBtnHtml = '';
  if (!hasHost) {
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
    otaBadgeHtml = `<span style="color:var(--warn);font-size:12.5px;margin-left:8px">发现新版本 ${esc(otaCheck.current.label)}</span>`;
    otaDescHtml = esc(
      otaCheck.current.note ||
        `可将当前主卡 v${curCardVer} 的脚本、世界书、正则与插画目录一键落盘热更至 ${otaCheck.current.label}，无需重导 PNG 卡，保留本局进度。`,
    );
    otaBtnHtml = `<button type="button" class="btn primary" id="btnApplyOta">一键热更至 ${esc(otaCheck.current.label)}</button><button type="button" class="btn" id="btnCheckOta">重新检查</button>`;
  } else {
    otaBadgeHtml = `<span style="color:var(--ink-3);font-size:12.5px;font-weight:400;margin-left:8px">当前 v${esc(curCardVer)}（${otaConfirmedLatest ? '已是云端最新' : '状态待确认'}）</span>`;
    otaDescHtml = otaApplied?.appliedLabel
      ? `已通过云端热更至 ${esc(otaApplied.appliedLabel)}（底卡原版本 v${esc(appCtx.hostStatus?.baseCardVer || curCardVer)}）。`
      : '免重导 13MB PNG 角色卡，后续官方新增角色插画、设定修补与面板优化均可在此一键落盘热更。';
    otaBtnHtml = `<button type="button" class="btn" id="btnCheckOta">检查云端更新</button>`;
  }

  container.innerHTML = `
    <div class="ws-studio">
      ${
        embedded
          ? `<section class="ws-panel" style="${hasOtaUpdate ? 'border-color:var(--accent)' : ''}">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px">
                <div>
                  <div style="font-weight:600;font-size:15px">
                    官方主卡云端热更同步
                    ${otaBadgeHtml}
                  </div>
                  <div style="font-size:12.5px;color:var(--ink-2);margin-top:4px">
                    ${otaDescHtml}
                  </div>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:8px">
                  ${otaBtnHtml}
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
                ${
                  installedList.length
                    ? `<button type="button" class="btn primary" id="btnReinstallAll">一键补齐 / 更新全部</button>`
                    : ''
                }
              </div>

              ${
                installedList.length
                  ? `<div class="ws-list-rows">
                      ${installedList
                        .map(item => {
                          const latest = updateMap.get(item.workId);
                          return `
                          <div class="ws-list-item">
                            <div>
                              <a data-nav href="${esc(buildHref(`/w/${item.workId}`))}" style="font-weight:500">${esc(item.title || item.workId)}</a>
                              <div style="font-size:12px;color:var(--ink-3)">
                                已装 v${item.version || 1}${latest ? ` · <span style="color:var(--warn)">可升至 v${latest}</span>` : ''}
                              </div>
                            </div>
                            <div style="display:flex;gap:8px">
                              ${latest ? `<button type="button" class="btn primary" data-up-work="${esc(item.workId)}">更新</button>` : ''}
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
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div style="font-weight:600;font-size:15px">创作者空间</div>
          ${
            authState.user
              ? `<div style="display:flex;align-items:center;gap:10px">
                  <span style="font-size:12.5px;color:var(--ink-2)">${esc(authState.user.name)} · 上传额度 ${authState.user.maxUploadMb} MB</span>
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

              <div style="font-size:13px;color:var(--ink-2);font-weight:500;margin-top:6px">我赞过的作品 (${authState.likes.length})</div>
              ${
                authState.likes.length
                  ? `<div class="ws-list-rows">
                      ${authState.likes
                        .map(
                          w => `
                        <div class="ws-list-item">
                          <a data-nav href="${esc(buildHref(`/w/${w.id}`))}" style="font-weight:500">${esc(w.title)}</a>
                          <span style="font-size:12px;color:var(--ink-3)">${esc(w.author?.name || '')}</span>
                        </div>`,
                        )
                        .join('')}
                    </div>`
                  : `<div style="color:var(--ink-3);font-size:13px">暂无点赞记录。</div>`
              }`
            : `<div style="color:var(--ink-3);font-size:13px">浏览与导入无需登录；登录后可发布作品、管理版本和同步点赞列表。</div>`
        }
      </section>
    </div>`;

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

  $('#btnApplyOta', container)?.addEventListener('click', async () => {
    const btn = $('#btnApplyOta', container);
    btn.disabled = true;
    try {
      const res = await callHost('applyOtaUpdate', {}, 60_000);
      if (!res?.cancelled) {
        const u = res?.updated || {};
        toast(`已热更至 ${res.appliedLabel || res.appliedVersion}（世界书 ${u.entries || 0} · 正则 ${u.regexes || 0} · 脚本 ${u.scripts || 0}）`);
        await renderImports(container, appCtx);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('#btnRollbackOta', container)?.addEventListener('click', async () => {
    const btn = $('#btnRollbackOta', container);
    btn.disabled = true;
    try {
      const res = await callHost('rollbackOtaUpdate', {}, 30_000);
      if (!res?.cancelled) {
        toast(`已回退至 v${res?.restoredVersion || ''}`);
        await renderImports(container, appCtx);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('#btnReinstallAll', container)?.addEventListener('click', async () => {
    const btn = $('#btnReinstallAll', container);
    btn.disabled = true;
    try {
      const workIds = installedList.map(x => x.workId);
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
