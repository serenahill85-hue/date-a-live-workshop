// 站长控制台：两级上传额度调控（全站默认上限 + 单用户大包提额）、举报处理、作品上下架、原件索引维护。
import { $, $$, esc, toast, actionDialog } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { buildHref } from '../lib/router.js';

export async function renderAdmin(container) {
  container.innerHTML = `<div class="ws-skeleton" style="height:200px"></div>`;
  let data;
  try {
    data = await api('/api/admin/overview');
  } catch (err) {
    container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
    return;
  }

  container.innerHTML = `
    <div class="ws-studio">
      <section class="ws-panel">
        <div style="font-weight:600;font-size:15px">两级上传体积调控</div>
        <div style="display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px">
          <div class="ws-field" style="min-width:220px">
            <label>全站默认单次上传上限（1 ～ ${data.maxUploadCeilingMb} MB）</label>
            <input id="defLimitInp" type="number" min="1" max="${data.maxUploadCeilingMb}" class="ws-input" value="${data.defaultMaxUploadMb}">
          </div>
          <button type="button" class="btn primary" id="btnSaveDefLimit">保存全站默认额度</button>
        </div>
      </section>

      <section class="ws-panel">
        <div style="font-weight:600;font-size:15px">工坊原件索引（当前：${esc(data.currentOriginal?.label || '未导入')}）</div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px">
          <input id="origLabelInp" class="ws-input" style="max-width:160px" aria-label="发布版本标签" placeholder="留空使用卡内版本">
          <input id="origNoteInp" class="ws-input" style="flex:1;min-width:220px" placeholder="原件说明（选填）" value="${esc(data.currentOriginal?.note || '')}">
          <label class="btn primary" style="cursor:pointer;margin:0">
            <input type="file" id="origCardFile" accept=".json,.png" hidden>
            <span>上传原卡更新索引</span>
          </label>
        </div>
      </section>

      <section class="ws-panel">
        <div style="font-weight:600;font-size:15px">作品管理</div>
        <div class="ws-list-rows ws-admin-works">
          ${(data.works || []).map(w => `<div class="ws-list-item">
            <div>
              <a data-nav href="${esc(buildHref(`/w/${encodeURIComponent(w.id)}`))}">${esc(w.title)}</a>
              <div class="ws-muted">${esc(w.author?.name || w.author || '')} · ${w.status === 'published' ? '已公开' : w.status === 'removed' ? '管理员下架' : '作者撤回'}</div>
            </div>
            <div class="ws-actions">
              <button type="button" class="btn${w.featured ? ' primary' : ''}" data-feature-work="${esc(w.id)}"
                aria-pressed="${!!w.featured}" ${w.status !== 'published' && !w.featured ? 'disabled' : ''}>${w.featured ? '取消精选' : '精选置顶'}</button>
              ${w.status === 'published' ? `<button type="button" class="btn danger" data-remove-work="${esc(w.id)}">下架作品</button>` :
                w.status === 'removed' ? `<button type="button" class="btn" data-restore-work="${esc(w.id)}">恢复公开</button>` : ''}
            </div>
          </div>`).join('') || '<div class="ws-list-item">尚无公开作品</div>'}
        </div>
      </section>

      <section class="ws-panel">
        <div style="font-weight:600;font-size:15px">举报队列 (${data.reports.length})</div>
        ${
          data.reports.length
            ? `<div class="ws-list-rows">
                ${data.reports
                  .map(
                    r => `
                  <div class="ws-list-item">
                    <div>
                      <a data-nav href="${esc(buildHref(`/w/${r.work_id}`))}" style="font-weight:500">${esc(r.work_title || r.work_id)}</a>
                      <div style="font-size:12.5px;color:var(--ink-2)">原因：${esc(r.reason)}（举报人：${esc(r.reporter_name)} · ${r.status}）</div>
                    </div>
                    <div style="display:flex;gap:8px">
                      ${r.status === 'open' ? `<button type="button" class="btn" data-resolve-rep="${r.id}">标为已处理</button>` : ''}
                      <button type="button" class="btn danger" data-remove-work="${esc(r.work_id)}">下架作品</button>
                    </div>
                  </div>`,
                  )
                  .join('')}
              </div>`
            : `<div style="color:var(--ink-3);font-size:13px">暂无举报。</div>`
        }
      </section>

      <section class="ws-panel">
        <div style="font-weight:600;font-size:15px">创作者管理与单人提额 (${data.users.length})</div>
        <div class="ws-list-rows">
          ${data.users
            .map(
              u => `
            <div class="ws-list-item">
              <div>
                <span style="font-weight:500">${esc(u.name)}</span>
                <span style="font-size:12px;color:var(--ink-3);margin-left:8px">${u.role === 'admin' ? '站长' : '创作者'} · 当前上限 ${u.maxUploadMb} MB</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <input type="number" min="1" max="${data.maxUploadCeilingMb}" placeholder="默认" value="${u.customUploadMb ?? ''}" class="ws-input" style="width:92px;height:30px" data-user-mb="${esc(u.id)}">
                <button type="button" class="btn" style="height:30px" data-save-umb="${esc(u.id)}">设额度</button>
                ${
                  u.role !== 'admin'
                    ? `<button type="button" class="btn ${u.banned ? '' : 'danger'}" style="height:30px" data-ban-user="${esc(u.id)}" data-banned="${u.banned ? '1' : '0'}">${u.banned ? '解封' : '封禁'}</button>`
                    : ''
                }
              </div>
            </div>`,
            )
            .join('')}
        </div>
      </section>
    </div>`;

  $('#btnSaveDefLimit', container)?.addEventListener('click', async () => {
    try {
      const mb = Number($('#defLimitInp', container).value);
      await api('/api/admin/settings/upload-limit', { method: 'POST', body: { mb } });
      toast('已更新全站默认上传额度');
      await renderAdmin(container);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#origCardFile', container)?.addEventListener('change', async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const label = $('#origLabelInp', container).value.trim();
      const note = $('#origNoteInp', container)?.value.trim() || '';
      const buf = await f.arrayBuffer();
      const res = await api('/api/admin/originals', {
        method: 'POST',
        body: buf,
        rawBody: true,
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Label': encodeURIComponent(label),
          'X-Note': encodeURIComponent(note),
        },
      });
      toast(`已更新原件索引 ${res.label}（共 ${res.partCount} 项索引）`);
      await renderAdmin(container);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $$('[data-resolve-rep]', container).forEach(btn => {
    btn.onclick = async () => {
      await api(`/api/admin/reports/${btn.dataset.resolveRep}/resolve`, { method: 'POST', body: { note: '已核查' } });
      await renderAdmin(container);
    };
  });

  $$('[data-feature-work]', container).forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      const featured = btn.getAttribute('aria-pressed') !== 'true';
      try {
        await api(`/api/admin/works/${encodeURIComponent(btn.dataset.featureWork)}/featured`, {
          method: 'POST', body: { featured },
        });
        btn.setAttribute('aria-pressed', String(featured));
        btn.classList.toggle('primary', featured);
        btn.textContent = featured ? '取消精选' : '精选置顶';
        toast(featured ? '已加入首页精选' : '已取消精选');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
  });

  $$('[data-restore-work]', container).forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api('/api/admin/works/'+encodeURIComponent(btn.dataset.restoreWork)+'/status', {
          method:'POST', body:{status:'published'},
        });
        toast('已恢复公开');
        await renderAdmin(container);
      } catch (err) { toast(err.message,'error'); }
      finally { btn.disabled=false; }
    };
  });

  $$('[data-remove-work]', container).forEach(btn => {
    btn.onclick = async () => {
      const reason = await actionDialog({title:'下架作品',input:'下架原因',value:'违反社区规范',action:'确认下架'});
      if (reason == null || !btn.isConnected) return;
      try {
        await api(`/api/admin/works/${encodeURIComponent(btn.dataset.removeWork)}/status`, {
          method: 'POST',
          body: { status: 'removed', reason },
        });
        toast('已下架');
        await renderAdmin(container);
      } catch (err) { toast(err.message,'error'); }
    };
  });

  $$('[data-save-umb]', container).forEach(btn => {
    btn.onclick = async () => {
      const uid = btn.dataset.saveUmb;
      const inp = container.querySelector(`[data-user-mb="${CSS.escape(uid)}"]`);
      const val = inp.value.trim();
      try {
        await api(`/api/admin/users/${encodeURIComponent(uid)}/upload-limit`, {
          method: 'POST',
          body: { mb: val === '' ? null : Number(val) },
        });
        toast('已更新该用户上传额度');
        await renderAdmin(container);
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });

  $$('[data-ban-user]', container).forEach(btn => {
    btn.onclick = async () => {
      const uid = btn.dataset.banUser;
      const nowBanned = btn.dataset.banned === '1';
      await api(`/api/admin/users/${encodeURIComponent(uid)}/ban`, {
        method: 'POST',
        body: { banned: !nowBanned, reason: !nowBanned ? '违规发布' : '' },
      });
      toast(!nowBanned ? '已封禁' : '已解封');
      await renderAdmin(container);
    };
  });
}
