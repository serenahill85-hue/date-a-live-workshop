// 已导入与我的作品管理：在酒馆内支持换新卡后一键补齐重装、版本检查与单品卸载；登录后查看我的发布与点赞。
import { $, $$, esc, toast } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { authState, openLoginDialog, logout } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { buildHref } from '../lib/router.js';
import { downloadBundle } from '../lib/bundle.js';
import { checkWorkUpdates } from '../lib/work-updates.js';
import { authorLink, intimate, isHidden } from '../lib/gallery.js';

async function syncMeSilently() {
  const account=authState.user;
  if (!account) return;
  try {
    const res = await api('/api/me');
    if(authState.user!==account || !res.user)return;
    authState.user = res.user;
    authState.works = res.works || [];
    authState.likes = res.likes || [];
    return true;
  } catch {}
}

export async function renderImports(container, appCtx, {report = null} = {}) {
  await appCtx.refreshHostStatus();
  if (appCtx.isRouteStale?.()) return;
  appCtx.renderChrome?.();

  const installedObj = appCtx.hostStatus?.installed || {};
  const installedList = Object.values(installedObj);
  const capabilities = appCtx.hostStatus?.capabilities || {};

  const status = appCtx.hostStatus;
  const bookName = status?.bookName;
  const {migration,missingBackups = [],warning} = status?.management || {};
  const updatable = installedList.filter(item => !item.local && !item.paused && !missingBackups.includes(item.workId));
  const cardUpgraded = status?.cardMismatch;
  const receipt = report?.bookName === bookName ? report : null;
  // 同页检查更新、暂停或卸载会重绘列表。保留选择器本身，文件正在读取时也能接着勾选。
  const picker = $('#localBundleFile', container);
  const pending = picker?.dataset?.book && picker.dataset.book === appCtx.hostStatus?.bookName
    ? {picker, preview:$('#localBundlePreview', container)} : null;
  container.innerHTML = `
    <div class="ws-studio">
      ${
        embedded
          ? `${!status ? `<div class="ws-notice warn" role="alert">宿主页桥接未响应。${esc(appCtx.hostError || '请从酒馆重新打开工坊。')}</div>` : ''}
             ${warning ? `<div class="ws-notice warn" role="alert">${esc(warning)}</div>` : ''}
             ${migration ? `<section class="ws-panel">
               <strong>上一版「${esc(migration.source)}」有 ${migration.count} 件作品可检查</strong>
               <p class="ws-muted">沿用原勾选。保留旧书，跳过已暂停、已安装和有冲突的作品。</p>
               <button class="btn primary" type="button" id="btnMigrateWorks">一键迁移同步上一版作品</button>
             </section>` : ''}
             ${receipt ? `<div class="ws-notice" role="status">已迁移 ${receipt.count} 件，未迁移 ${receipt.failures.length} 件。
               ${receipt.failures.map(msg=>`<p>${esc(msg)}</p>`).join('')}</div>` : ''}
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
              <div id="workUpdateMessage" role="status" class="ws-muted"></div>
              <div id="localBundlePreview" hidden></div>

              ${
                installedList.length
                  ? `<div class="ws-list-rows">
                      ${installedList
                        .map(item => {
                          const missing = missingBackups.includes(item.workId);
                          return `
                          <div class="ws-list-item">
                            <div>
                              ${item.local ? `<strong>${esc(item.title || item.workId)}</strong>`
                                : `<a data-nav href="${esc(buildHref(`/w/${encodeURIComponent(item.workId)}`))}" style="font-weight:500">${esc(item.title || item.workId)}</a>`}
                              <div style="font-size:12px;color:var(--ink-3)">
                                ${item.local ? '本地作品' : '已装'} v${esc(item.version || 1)}${item.paused ? ' · 已暂停' : ''}${missing ? ' · 缺少原件备份' : ''}
                              </div>
                            </div>
                            <div class="ws-actions">
                              ${capabilities.local ? `
                                <button type="button" class="btn" data-toggle-work="${esc(item.workId)}">${item.paused ? '启用' : '暂停'}</button>
                                <button type="button" class="btn" data-export-work="${esc(item.workId)}" title="导出为本地包 (.json)">导出本地包</button>` : ''}
                              ${!item.local && !item.paused && !missing ? `<button type="button" hidden class="btn primary" data-up-work="${esc(item.workId)}">更新</button>` : ''}
                              ${missing ? `<button type="button" class="btn danger" data-clear-work="${esc(item.workId)}">仅清记录</button>`
                                : `<button type="button" class="btn danger" data-uninst-work="${esc(item.workId)}">卸载</button>`}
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
              <div id="myPublished"></div>
              <div id="myLikes"></div>`
            : `<div style="color:var(--ink-3);font-size:13px">浏览与导入无需登录；登录后可发布作品、管理版本和同步点赞列表。</div>`
        }
      </section>
    </div>`;

  const published = $('#myPublished',container);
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
    function showCreator() {
      published.innerHTML=`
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
                      <span style="font-size:12px;color:var(--ink-3);margin-left:8px">v${w.version} · ${w.status === 'published' ? '公开中' : w.status === 'removed' ? '管理员下架' : '作者撤回'} · ${w.downloads} 导入</span>
                      ${w.status === 'removed' && w.removedReason ? `<p class="ws-muted">${esc(w.removedReason)}</p>` : ''}
                    </div>
                    ${w.status === 'removed' && authState.user.role !== 'admin' ? '<span class="ws-muted">待管理员恢复</span>' : `<a data-nav href="${esc(buildHref(`/w/${w.id}/edit`))}" class="btn">${w.status==='withdrawn'?'重新发布':'更新'}</a>`}
                  </div>`,
                  )
                  .join('')}
              </div>`
            : `<div style="color:var(--ink-3);font-size:13px">暂未发布作品。</div>`
        }`;
      showLikes();
    }
    showCreator();
    syncMeSilently().then(changed=>{
      if(changed && !appCtx.isRouteStale?.() && published===$('#myPublished',container))showCreator();
    });
    likes.addEventListener('ws-visibility', showLikes);
  }
  if (status) {
    const message = $('#workUpdateMessage',container);
    const stale = () => appCtx.isRouteStale?.() || status !== appCtx.hostStatus || message !== $('#workUpdateMessage',container);
    checkWorkUpdates(status).then(updates=>{
      if (stale()) return;
      appCtx.onUpdates?.(updates);
      for (const btn of $$('[data-up-work]',container)) {
        const version = updates.get(btn.dataset.upWork);
        if (version) {
          btn.hidden = false;
          btn.textContent = '更新到 v'+version;
        }
      }
    }).catch(()=>{
      if (!stale() && message) message.textContent = '作品查新失败，请稍后重试。本机管理仍可用。';
    });
  }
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

  $('#btnMigrateWorks',container)?.addEventListener('click',async()=>{
    const button = $('#btnMigrateWorks',container);
    button.disabled = true;
    try {
      const result = await callHost('migrateWorks',{bookName,source:migration.source});
      if (!result.cancelled && !appCtx.isRouteStale?.()) await renderImports(container,appCtx,{report:{bookName,...result}});
    } catch (err) {
      toast(err.message,'error');
    } finally {
      button.disabled = false;
    }
  });

  $$('[data-clear-work]',container).forEach(btn=>{
    btn.onclick = async()=>{
      btn.disabled = true;
      try {
        const result = await callHost('clearRecord',{bookName,workId:btn.dataset.clearWork});
        if (!result.cancelled && !appCtx.isRouteStale?.()) {
          toast('已清除记录，原有内容保留。');
          await renderImports(container,appCtx);
        }
      } catch (err) {
        toast(err.message,'error');
      } finally {
        btn.disabled = false;
      }
    };
  });

  $('#btnReinstallAll', container)?.addEventListener('click', async () => {
    const btn = $('#btnReinstallAll', container);
    btn.disabled = true;
    try {
      const workIds = updatable.map(x => x.workId);
      const res = await callHost('importBatch', { workIds });
      if (!res?.cancelled) {
        const skipped = res.failures?.length || 0;
        toast('已同步 ' + res.count + ' 项' + (skipped ? '，跳过 ' + skipped + ' 项。' + res.failures[0] : ''), skipped ? 'error' : undefined);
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
