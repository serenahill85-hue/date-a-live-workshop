// 作品详情页：自适应渲染角色档案卡 / 开局存档摘要 / 图包画廊（含亲密模糊开关） / 部件差异勾选，免登录即可一键导入。
import { $, $$, esc, icon, toast } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { ensureAuth } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { buildHref, navigate } from '../lib/router.js';
import { BUILTIN_AVATARS, BUILTIN_MAP_COVERS } from '/shared/card-catalog.js';
import { KIND_LABEL, OP_LABEL, INVERSE_FIELDS, INVERSE_TIERS } from '/shared/parts.js';

const PRESET_AVATAR_MAP = new Map(BUILTIN_AVATARS.map(a => [`preset:${a.key}`, a.artPath]));

function resolveSpiritAvatarUrl(avatar, fallbackCover) {
  const defFallback = fallbackCover || BUILTIN_MAP_COVERS[0];
  if (!avatar) return defFallback;
  const clean = String(avatar).replace(/^avatar:/, '');
  if (/^[0-9a-f]{64}$/i.test(clean)) return `/api/images/${clean.toLowerCase()}.webp`;
  if (PRESET_AVATAR_MAP.has(avatar)) return PRESET_AVATAR_MAP.get(avatar);
  if (PRESET_AVATAR_MAP.has(`preset:${avatar}`)) return PRESET_AVATAR_MAP.get(`preset:${avatar}`);
  return defFallback;
}

export async function renderWork(container, workId, appCtx) {
  container.innerHTML = `<div class="ws-detail"><div class="ws-skeleton" style="height:260px"></div></div>`;

  let work;
  try {
    work = await api(`/api/works/${encodeURIComponent(workId)}`);
  } catch (err) {
    container.innerHTML = `
      <div class="ws-empty">
        <p>${esc(err.message)}</p>
        <a data-nav href="${esc(buildHref('/'))}" class="btn">返回列表</a>
      </div>`;
    return;
  }

  const installed = appCtx.hostStatus?.installed?.[work.id] || null;
  const hasUpdate = installed && Number(work.version) > Number(installed.version || 0);

  const spirits = work.parts.filter(p => p.kind === 'spirit');
  const saves = work.parts.filter(p => p.kind === 'save');
  const artParts = work.parts.filter(p => p.kind === 'avatar' || p.kind === 'cg');
  const techParts = work.parts.filter(p => p.kind === 'entry' || p.kind === 'regex' || p.kind === 'script');

  const coreTouched = work.parts.some(p => p.core);
  const remoteUrls = [...new Set(work.parts.flatMap(p => p.remoteUrls || []))];

  let primaryLabel = embedded ? '导入到角色卡' : '下载作品包';
  if (embedded && installed) {
    primaryLabel = hasUpdate ? `更新至 v${work.version}` : '重新导入';
  }

  container.innerHTML = `
    <div class="ws-detail">
      <div class="ws-detail-nav">
        <a data-nav href="${esc(buildHref('/'))}" class="ws-back">${icon('back')}<span>返回</span></a>
        <div style="display:flex;gap:8px;align-items:center">
          ${work.canEdit ? `<a data-nav href="${esc(buildHref(`/w/${encodeURIComponent(work.id)}/edit`))}" class="btn">更新版本</a>` : ''}
          ${work.canEdit ? `<button type="button" class="btn danger" id="btnWithdrawWork">撤回</button>` : ''}
          <button type="button" class="btn" id="btnReportWork">举报</button>
        </div>
      </div>

      <header class="ws-detail-head">
        <div>
          <h1 class="ws-detail-title">${esc(work.title)}</h1>
          <div class="ws-detail-sub">
            <span>${esc(work.author?.name || '匿名')}</span>
            <span>·</span>
            <span>v${work.version}</span>
            <span>·</span>
            <span id="workDlCount">${work.downloads || 0} 导入</span>
            ${work.wbMode === 'separate' && work.bookName ? `<span>· 独立世界书「${esc(work.bookName)}」</span>` : ''}
          </div>
        </div>
        <div class="ws-detail-actions">
          <button type="button" class="btn" id="btnLikeWork" aria-pressed="${work.liked ? 'true' : 'false'}">
            ${icon('heart')}<span id="workLikeCount">${work.likes || 0}</span>
          </button>
          ${embedded && installed ? `<button type="button" class="btn danger" id="btnUninstallWork">卸载</button>` : ''}
          <button type="button" class="btn primary" id="btnImportWork">
            ${icon('download')}<span>${esc(primaryLabel)}</span>
          </button>
        </div>
      </header>

      ${!embedded ? `<div class="ws-notice">免登录可直接下载 JSON 包；在酒馆角色卡封面点「创意工坊」打开本页即可一键写入卡内。</div>` : ''}
      ${coreTouched ? `<div class="ws-notice warn">此作品会修改原卡核心规则或内置脚本，导入时将自动为你备份原内容，卸载可一键还原。</div>` : ''}
      ${remoteUrls.length ? `<div class="ws-notice danger">此作品包含外部网络地址：${esc(remoteUrls.slice(0, 3).join('、'))}</div>` : ''}

      ${
        typeof work.cover === 'string' &&
        work.cover.startsWith('/api/images/') &&
        (!spirits.length || work.cover !== `/api/images/${String(spirits[0]?.data?.avatar || '').toLowerCase()}.webp`) &&
        !artParts.some(p => `/api/images/${p.data?.image}.webp` === work.cover)
          ? `<div class="ws-detail-poster"><img src="${esc(work.cover)}" alt="${esc(work.title)} 封面海报"></div>`
          : ''
      }

      ${work.intro ? `<div class="ws-panel" style="white-space:pre-wrap;color:var(--ink-2);line-height:1.65">${esc(work.intro)}</div>` : ''}

      ${spirits.map(p => renderSpiritDossier(p.data, work.cover)).join('')}
      ${saves.map(p => renderSaveCard(p.data)).join('')}
      ${artParts.length ? renderArtGallery(artParts) : ''}
      ${work.parts.length > 1 || techParts.length ? renderPartsSelector(work.parts) : ''}
    </div>`;

  // 绑定亲密图片点击切换清晰度
  $$('.ws-art-thumb.is-blurred', container).forEach(box => {
    box.addEventListener('click', () => box.classList.toggle('is-blurred'));
  });

  // 全选 / 取消全选部件
  const toggleAll = $('#chkAllParts', container);
  if (toggleAll) {
    toggleAll.addEventListener('change', () => {
      $$('input[data-part-ord]', container).forEach(c => {
        c.checked = toggleAll.checked;
      });
    });
  }

  // 点赞
  $('#btnLikeWork', container)?.addEventListener('click', async () => {
    const user = await ensureAuth();
    if (!user) return;
    try {
      const res = await api(`/api/works/${encodeURIComponent(work.id)}/like`, { method: 'POST' });
      $('#workLikeCount', container).textContent = String(res.likes);
      $('#btnLikeWork', container).setAttribute('aria-pressed', res.liked ? 'true' : 'false');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // 一键导入（免登录）或独立浏览器下载 JSON
  $('#btnImportWork', container)?.addEventListener('click', async () => {
    const boxes = $$('input[data-part-ord]', container);
    const selectedOrds = boxes.length
      ? boxes.filter(b => b.checked).map(b => Number(b.dataset.partOrd))
      : work.parts.map(p => p.ord);

    if (!selectedOrds.length) {
      toast('请至少勾选一项要导入的内容', 'error');
      return;
    }

    const btn = $('#btnImportWork', container);
    btn.disabled = true;
    try {
      if (embedded) {
        const res = await callHost('importWork', { workId: work.id, selectedOrds });
        if (res?.cancelled) {
          btn.disabled = false;
          return;
        }
        await api(`/api/works/${encodeURIComponent(work.id)}/downloaded`, { method: 'POST' }).catch(() => {});
        await appCtx.refreshHostStatus();
        toast(`已导入「${work.title}」`);
        await renderWork(container, work.id, appCtx);
      } else {
        const bundle = await api(`/api/works/${encodeURIComponent(work.id)}/bundle`);
        bundle.parts = bundle.parts.filter(p => selectedOrds.includes(p.ord));
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `约战工坊-${work.title}-v${work.version}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        await api(`/api/works/${encodeURIComponent(work.id)}/downloaded`, { method: 'POST' }).catch(() => {});
        toast('已下载作品包 JSON');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 卸载
  $('#btnUninstallWork', container)?.addEventListener('click', async () => {
    const btn = $('#btnUninstallWork', container);
    btn.disabled = true;
    try {
      const res = await callHost('uninstallWork', { workId: work.id });
      if (!res?.cancelled) {
        await appCtx.refreshHostStatus();
        toast(`已卸载「${work.title}」`);
        await renderWork(container, work.id, appCtx);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 撤回
  $('#btnWithdrawWork', container)?.addEventListener('click', async () => {
    if (!confirm(`确定撤回「${work.title}」吗？撤回后公开列表不再展示，已导入玩家的本地数据不受影响。`)) return;
    try {
      await api(`/api/works/${encodeURIComponent(work.id)}`, { method: 'DELETE' });
      toast('作品已撤回');
      navigate('/');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // 举报
  $('#btnReportWork', container)?.addEventListener('click', async () => {
    const user = await ensureAuth();
    if (!user) return;
    const reason = prompt('请简要填写举报原因：');
    if (!reason || !reason.trim()) return;
    try {
      await api('/api/reports', { method: 'POST', body: { workId: work.id, reason: reason.trim() } });
      toast('已提交举报');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

export function renderSpiritDossier(sp, fallbackCover = '') {
  if (!sp) return '';
  const encMap = { s1: '早期相遇', s2: '中期介入', s3: '后期终局' };
  const inverse = sp.startForm === 'inverse';
  const tier = INVERSE_TIERS.includes(sp.inversePowerTier) ? sp.inversePowerTier : '';
  const dual = inverse || tier || Object.keys(INVERSE_FIELDS).some(k => sp[k]);
  const rows = [
    [dual ? '常态灵装' : '灵装', sp.dress],
    [dual ? '常态战力' : '灵力阶位', sp.powerTier ? `${sp.powerTier} 阶` : ''],
    ['开局形态', dual ? (inverse ? '反转状态' : '常态') : ''],
    ['反转战力', tier ? tier + '级' : ''],
    ['登场时机', encMap[sp.encounter] || '自由触发'],
    ['别称', sp.aliases],
  ].filter(([, v]) => v);

  const longRows = [
    ['外貌特征', sp.appearance],
    ['性格侧写', sp.personality],
    ['身世背景', sp.background],
    ['核心能力', sp.ability],
    ['限制与代价', sp.limit],
    ...Object.entries(INVERSE_FIELDS).map(([k, label]) => [label, sp[k]]),
  ].filter(([, v]) => v);

  return `
    <section class="ws-dossier" aria-label="精灵档案">
      <div class="ws-dossier-art">
        <img src="${esc(resolveSpiritAvatarUrl(sp.avatar, fallbackCover))}" alt="${esc(sp.name)}">
      </div>
      <div class="ws-dossier-main">
        <div class="ws-dossier-head">
          <h3>${esc(sp.name || '未命名角色')}</h3>
          ${sp.codename ? `<span class="ws-dossier-code">&lt;${esc(sp.codename)}&gt;</span>` : ''}
          ${sp.angel ? `<span style="font-size:13px;color:var(--ink-2)">天使：${esc(sp.angel)}</span>` : ''}
        </div>
        <dl class="ws-kv-grid" style="margin:0">
          ${rows.map(([k, v]) => `<div class="ws-kv"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
          ${longRows.map(([k, v]) => `<div class="ws-kv full"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
        </dl>
      </div>
    </section>`;
}

function renderSaveCard(sv) {
  if (!sv?.draft) return '';
  const d = sv.draft;
  const worldMap = { 'shido-in': '五河士道在场', 'shiori-in': '五河士织在场', none: '无原主角（你独挑大梁）' };
  const kindMap = { existing: '人类身份开局', custom: '原创主角开局', canon: '扮演原作角色', spirit: '精灵身份开局' };
  const customNames = Array.isArray(d.customSpirits) ? d.customSpirits.map(s => s.name).filter(Boolean) : [];

  return `
    <section class="ws-panel" aria-label="开局存档配置">
      <div style="font-weight:600;font-size:15px">${esc(sv.name || '开局存档')}</div>
      <dl class="ws-kv-grid" style="margin:0">
        <div class="ws-kv"><dt>扮演路线</dt><dd>${esc(kindMap[d.playerKind] || d.playerKind || '标准开局')}</dd></div>
        <div class="ws-kv"><dt>世界线原主角</dt><dd>${esc(worldMap[d.world] || d.world || '五河士道在场')}</dd></div>
        <div class="ws-kv"><dt>初始舞台与时间</dt><dd>${esc([d.stage, d.startPoint].filter(Boolean).join(' · ') || '天宫市 · 4月10日')}</dd></div>
        <div class="ws-kv"><dt>随档原创精灵</dt><dd>${esc(customNames.length ? customNames.join('、') : '无（纯原作阵容）')}</dd></div>
      </dl>
    </section>`;
}

function renderArtGallery(artParts) {
  const tiles = artParts
    .map(p => {
      const d = p.data || {};
      const isCg = p.kind === 'cg';
      const blurred = isCg && (d.rating === 'ecchi' || d.rating === 'nsfw');
      const imgUrl = `/api/images/${encodeURIComponent(d.image)}.webp`;
      const label = isCg ? `${d.roleName} · ${d.title}` : `${d.roleName}${d.variant ? `（${d.variant}）` : ''}`;
      const sub = isCg ? (d.kind === 'sp' ? `相册 · ${d.stageMin}` : `插画 · ${d.stageMin}`) : p.op === 'replace' ? '替换头像' : '新添头像';
      return `
        <div class="ws-art-tile ${isCg ? 'is-cg' : ''}">
          <div class="ws-art-thumb ${blurred ? 'is-blurred' : ''}" title="${blurred ? '点击切换显示' : ''}">
            <img src="${esc(imgUrl)}" alt="${esc(label)}" loading="lazy">
          </div>
          <div class="ws-art-caption">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(label)}</span>
            <span style="color:var(--ink-3);flex-shrink:0">${esc(sub)}</span>
          </div>
        </div>`;
    })
    .join('');
  return `<section class="ws-art-grid">${tiles}</section>`;
}

function renderPartsSelector(parts) {
  const rows = parts
    .map(p => {
      const stateHint =
        p.targetState === 'missing'
          ? '<span style="color:var(--danger);font-size:12px">原卡未找到此目标</span>'
          : p.targetState === 'changed'
            ? '<span style="color:var(--warn);font-size:12px">原卡该项已变动</span>'
            : '';

      const detailContent = renderPartInspect(p);

      return `
        <div class="ws-part-row">
          <div class="ws-part-line">
            <input type="checkbox" data-part-ord="${p.ord}" checked aria-label="选择 ${esc(p.name)}">
            <span class="ws-part-tag">${esc(OP_LABEL[p.op] || p.op)} · ${esc(KIND_LABEL[p.kind] || p.kind)}</span>
            <span class="ws-part-name">${esc(p.name)}</span>
            ${stateHint}
            ${detailContent ? `<button type="button" class="btn" style="margin-left:auto;height:26px;padding:0 9px;font-size:12px" data-toggle-code="${p.ord}">查看内容</button>` : ''}
          </div>
          ${detailContent ? `<div id="partCode_${p.ord}" hidden>${detailContent}</div>` : ''}
        </div>`;
    })
    .join('');

  setTimeout(() => {
    $$('[data-toggle-code]').forEach(btn => {
      btn.onclick = () => {
        const box = document.getElementById(`partCode_${btn.dataset.toggleCode}`);
        if (!box) return;
        box.hidden = !box.hidden;
        btn.textContent = box.hidden ? '查看内容' : '收起';
      };
    });
  }, 0);

  return `
    <section class="ws-parts-box">
      <div class="ws-parts-bar">
        <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="chkAllParts" checked>
          <span>包含 ${parts.length} 个部件（可按需勾选导入）</span>
        </label>
      </div>
      <div>${rows}</div>
    </section>`;
}

function renderPartInspect(p) {
  if (!p.data) return '';
  if (p.kind === 'entry') {
    const keys = (p.data.strategy?.keys || []).join(', ');
    const header = keys ? `触发词：${keys}\n\n` : '';
    if (p.op === 'replace' && p.originalContent != null) {
      return `<pre class="ws-code-pre">【原卡内容】\n${esc(p.originalContent.slice(0, 1200))}\n\n【替换为】\n${esc(header + p.data.content)}</pre>`;
    }
    return `<pre class="ws-code-pre">${esc(header + p.data.content)}</pre>`;
  }
  if (p.kind === 'regex') {
    return `<pre class="ws-code-pre">查找正则：${esc(p.data.find_regex)}\n替换为：\n${esc(String(p.data.replace_string || '').slice(0, 2000))}</pre>`;
  }
  if (p.kind === 'script') {
    return `<pre class="ws-code-pre">${esc(String(p.data.content || '').slice(0, 3000))}</pre>`;
  }
  return '';
}
