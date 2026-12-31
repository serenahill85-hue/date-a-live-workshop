// 作品详情页：自适应渲染角色档案卡 / 开局存档摘要 / 图包画廊（含亲密模糊开关） / 部件差异勾选，免登录即可一键导入。
import { $, $$, esc, icon, toast, actionDialog } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { ensureAuth } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { buildHref, navigate } from '../lib/router.js';
import { BUILTIN_AVATARS, BUILTIN_MAP_COVERS } from '/shared/card-catalog.js';
import { lineDiff } from '../lib/line-diff.js';
import { authorLink, intimate, isHidden, tagLinks } from '../lib/gallery.js';
import { downloadBundle, selectBundle } from '../lib/bundle.js';
import { KIND_LABEL, OP_LABEL, INVERSE_FIELDS, INVERSE_TIERS, partImageHashes, compileStoryEntry, formatRegexDiff } from '/shared/parts.js';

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

  const masked = intimate(work);
  if (masked && isHidden()) {
    container.innerHTML = `<div class="ws-empty">
      <p>这件作品已按本机偏好隐藏。可在顶栏切回遮罩模式。</p>
      <a data-nav href="${esc(buildHref('/'))}" class="btn">返回画廊</a>
    </div>`;
    return;
  }
  const installed = appCtx.hostStatus?.installed?.[work.id] || null;
  const hasUpdate = installed && Number(work.version) > Number(installed.version || 0);

  const spirits = work.parts.filter(p => p.kind === 'spirit');
  const saves = work.parts.filter(p => p.kind === 'save');
  const artParts = work.parts.filter(p => ['avatar', 'cg', 'standee', 'scene', 'sticker', 'theme'].includes(p.kind) && p.data);
  const inspectable = work.parts.some(p => !['spirit', 'save', 'cg', 'avatar'].includes(p.kind));

  const coreTouched = work.parts.some(p => p.core);
  const remoteUrls = [...new Set(work.parts.flatMap(p => p.remoteUrls || []))];

  let primaryLabel = embedded ? '导入到角色卡' : '下载作品包';
  if (embedded && installed) {
    primaryLabel = hasUpdate ? `更新至 v${work.version}` : '重新导入';
  }

  container.innerHTML = `
    <div class="ws-detail${masked ? ' ws-masked' : ''}">
      <div class="ws-detail-nav">
        <a data-nav href="${esc(buildHref('/'))}" class="ws-back">${icon('back')}<span>返回</span></a>
        <div class="ws-actions">
          ${work.canEdit ? `<a data-nav href="${esc(buildHref(`/w/${encodeURIComponent(work.id)}/edit`))}" class="btn">更新版本</a>` : ''}
          ${work.canEdit && work.status === 'published' ? `<button type="button" class="btn danger" id="btnWithdrawWork">撤回</button>` : ''}
          <button type="button" class="btn" id="btnReportWork">举报</button>
        </div>
      </div>

      ${work.status === 'removed' ? `<p class="ws-notice warn">管理员下架。${esc(work.removedReason || '')}</p>` :
        work.status === 'withdrawn' ? '<p class="ws-notice">作者撤回，当前未公开。</p>' : ''}
      <header class="ws-detail-head">
        <div>
          <h1 class="ws-detail-title">${esc(work.title)}</h1>
          <div class="ws-detail-sub">
            ${authorLink(work.author)}
            <span>·</span>
            <span>v${work.version}</span>
            ${work.updatedAt ? `<span>更新于 ${dateLabel(work.updatedAt)}</span>` : ''}
            ${work.featured ? '<span class="ws-pick">精选</span>' : ''}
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
          ${embedded ? '<button type="button" class="btn" id="btnDownloadWork">下载作品包</button>' : ''}
          <button type="button" class="btn primary" id="btnImportWork">
            ${icon('download')}<span>${esc(primaryLabel)}</span>
          </button>
        </div>
      </header>

      ${work.tags?.length ? `<div class="ws-actions">${tagLinks(work.tags)}</div>` : ''}
      ${renderHistory(work.versions)}
      ${masked ? `<div class="ws-notice ws-actions"><span>图片含亲密内容</span>
        <button type="button" class="btn" id="revealArt" aria-pressed="false">显示这件作品的图片</button></div>` : ''}
      ${!embedded ? `<div class="ws-notice">下载后在角色卡的「创意工坊 → 已导入」选择本地作品包即可安装。</div>` : ''}
      ${coreTouched ? `<div class="ws-notice warn">此作品会修改原卡核心规则或内置脚本，导入时将自动为你备份原内容，卸载可一键还原。</div>` : ''}
      ${remoteUrls.length ? `<div class="ws-notice danger">此作品包含外部网络地址：${esc(remoteUrls.slice(0, 3).join('、'))}</div>` : ''}

      ${
        typeof work.cover === 'string' &&
        work.cover.startsWith('/api/images/') &&
        (!spirits.length || work.cover !== `/api/images/${String(spirits[0]?.data?.avatar || '').toLowerCase()}.webp`) &&
        !artParts.some(p => partImageHashes(p.kind, p.data).some(h => `/api/images/${h}.webp` === work.cover))
          ? `<div class="ws-detail-poster"><img src="${esc(work.cover)}" alt="${esc(work.title)} 封面海报"></div>`
          : ''
      }

      ${work.intro ? `<div class="ws-panel" style="white-space:pre-wrap;color:var(--ink-2);line-height:1.65">${esc(work.intro)}</div>` : ''}

      ${spirits.map(p => renderSpiritDossier(p.data, work.cover)).join('')}
      ${saves.map(p => renderSaveCard(p.data)).join('')}
      ${artParts.length ? renderArtGallery(artParts) : ''}
      ${work.parts.length > 1 || inspectable ? renderPartsSelector(work.parts) : ''}
    </div>`;

  $('#revealArt', container)?.addEventListener('click', e => {
    const hidden = $('.ws-detail', container).classList.toggle('ws-masked');
    $$('[data-private]', container).forEach(box => {
      box.classList.toggle('is-blurred', hidden);
      box.setAttribute('aria-pressed', String(!hidden));
    });
    e.currentTarget.setAttribute('aria-pressed', String(!hidden));
    e.currentTarget.textContent = hidden ? '显示这件作品的图片' : '重新遮罩图片';
  });
  $$('[data-private]', container).forEach(box => {
    box.addEventListener('click', () => {
      box.classList.toggle('is-blurred');
      box.setAttribute('aria-pressed', String(!box.classList.contains('is-blurred')));
    });
  });
  $$('[data-toggle-code]', container).forEach(btn => {
    btn.onclick = () => {
      const box = document.getElementById(`partCode_${btn.dataset.toggleCode}`);
      if (!box) return;
      if (!box.hasChildNodes()) box.innerHTML = renderPartInspect(work.parts.find(p => String(p.ord) === btn.dataset.toggleCode));
      box.hidden = !box.hidden;
      btn.textContent = box.hidden ? '查看内容' : '收起';
    };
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
  const importOrDownload = async event => {
    const boxes = $$('input[data-part-ord]', container);
    const selectedOrds = boxes.length
      ? boxes.filter(b => b.checked).map(b => Number(b.dataset.partOrd))
      : work.parts.map(p => p.ord);

    if (!selectedOrds.length) {
      toast('请至少勾选一项要导入的内容', 'error');
      return;
    }

    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      if (embedded && btn.id === 'btnImportWork') {
        const res = await callHost('importWork', { workId: work.id, selectedOrds, revision: work.revision });
        if (res?.cancelled) {
          btn.disabled = false;
          return;
        }
        api(`/api/works/${encodeURIComponent(work.id)}/downloaded`, { method: 'POST' }).catch(() => {});
        btn.disabled=false;
        toast(`已导入「${work.title}」`);
        await appCtx.refreshHostStatus();
        if(!appCtx.isRouteStale?.())await renderWork(container, work.id, appCtx);
      } else {
        const query = selectedOrds.length < work.parts.length ? `?ords=${selectedOrds.join(',')}` : '';
        const bundle = await api(`/api/works/${encodeURIComponent(work.id)}/bundle${query}`);
        downloadBundle(selectBundle(bundle, selectedOrds, partImageHashes));
        api(`/api/works/${encodeURIComponent(work.id)}/downloaded`, { method: 'POST' }).catch(() => {});
        toast('已下载作品包 JSON');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  };
  $('#btnImportWork', container)?.addEventListener('click', importOrDownload);
  $('#btnDownloadWork', container)?.addEventListener('click', importOrDownload);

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
    if (!await actionDialog({title:'撤回作品',action:'确认撤回',
      message:`撤回「${work.title}」后，公开列表不再展示，已导入玩家的本地数据不受影响。`}) || !container.isConnected) return;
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
    const reason = await actionDialog({title:'举报作品',input:'举报原因',action:'提交举报'});
    if (!reason?.trim() || !container.isConnected) return;
    try {
      await api('/api/reports', { method: 'POST', body: { workId: work.id, reason: reason.trim() } });
      toast('已提交举报');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

function dateLabel(value) {
  return esc(new Date(value).toLocaleString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
}

function renderHistory(versions) {
  if (!versions?.length) return '';
  const [latest, ...rest] = versions;
  if (!latest.changelog && !rest.length) return '';
  const row = item => `<div class="ws-history-item">
    <span>v${esc(item.version)} · ${dateLabel(item.createdAt)}</span>
    <p>${esc(item.changelog || (item.version === 1 ? '首次发布' : '本次未填写说明'))}</p>
  </div>`;
  return `<section class="ws-history">
    ${latest.changelog ? row(latest) : ''}
    ${rest.length ? `<details><summary>历史版本（${rest.length}）</summary>${rest.map(row).join('')}</details>` : ''}
  </section>`;
}

export function renderSpiritDossier(sp, fallbackCover = '', avatarUrl = '') {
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
        <img src="${esc(avatarUrl || resolveSpiritAvatarUrl(sp.avatar, fallbackCover))}" alt="${esc(sp.name)}">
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
        <div class="ws-kv"><dt>随档本局词条</dt><dd>${Array.isArray(d.extraLore) ? d.extraLore.length : 0} 条</dd></div>
      </dl>
    </section>`;
}

function renderArtGallery(artParts) {
  const tiles = artParts.map(({ kind, data: d, op, name }) => {
    const hash = partImageHashes(kind, d)[0];
    if (!hash) return '';
    const blurred = ['ecchi', 'nsfw'].includes(d.rating);
    const label = kind === 'cg' ? `${d.roleName} · ${d.title}` : name || d.roleName;
    const sub = kind === 'cg' ? `${d.kind === 'sp' ? '相册' : '插画'} · ${d.stageMin}`
      : kind === 'avatar' ? (op === 'replace' ? '替换头像' : '新添头像') : KIND_LABEL[kind];
    const image = `<img src="/api/images/${hash}.webp" alt="${esc(label)}" loading="lazy">`;
    return `<div class="ws-art-tile is-${esc(kind)}">
      ${blurred ? `<button type="button" data-private aria-pressed="false" class="ws-art-thumb is-blurred" title="点击切换显示">${image}</button>`
        : `<div class="ws-art-thumb">${image}</div>`}
      <div class="ws-art-caption">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(label)}</span>
        <span style="color:var(--ink-3);flex-shrink:0">${esc(sub)}</span>
      </div>
    </div>`;
  }).join('');
  return tiles ? `<section class="ws-art-grid">${tiles}</section>` : '';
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

      const detailContent = p.data && !['save','spirit','cg','avatar'].includes(p.kind);

      return `
        <div class="ws-part-row">
          <div class="ws-part-line">
            <input type="checkbox" data-part-ord="${p.ord}" checked aria-label="选择 ${esc(p.name)}">
            <span class="ws-part-tag">${esc(OP_LABEL[p.op] || p.op)} · ${esc(KIND_LABEL[p.kind] || p.kind)}</span>
            <span class="ws-part-name">${esc(p.name)}</span>
            ${stateHint}
            ${detailContent ? `<button type="button" class="btn" style="margin-left:auto;height:26px;padding:0 9px;font-size:12px" data-toggle-code="${p.ord}">查看内容</button>` : ''}
          </div>
          ${detailContent ? `<div id="partCode_${p.ord}" hidden></div>` : ''}
        </div>`;
    })
    .join('');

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
  if (!p?.data) return '';
  const d = p.data;
  const code = value => `<pre class="ws-code-pre">${esc(value)}</pre>`;
  if (p.kind === 'entry' || p.kind === 'regex') {
    const value = p.kind === 'entry' ? d.content : formatRegexDiff(d);
    const keys = d.strategy?.keys?.join('、');
    const diff = p.op === 'replace' && p.originalContent != null;
    return (keys ? `<p class="ws-muted">触发词 · ${esc(keys)}</p>` : '') + (diff ? lineDiff(p.originalContent, value) : code(value));
  }
  if (p.kind === 'script') return code(d.content);
  if (p.kind === 'story_pack') return code(compileStoryEntry(d).content);
  if (p.kind === 'sticker') return code([d.character, d.name, d.meaning].filter(Boolean).join(' · '));
  if (p.kind === 'phone_preset') return code(JSON.stringify(d.preset, null, 2));
  if (p.kind === 'audio') {
    const content = code(`${d.kind.toUpperCase()} · ${d.id} · ${d.name}`) + (d.usage ? `<p class="ws-muted">适用场景 · ${esc(d.usage)}</p>` : '');
    if (d.url) return content + code(`外部音频 · ${new URL(d.url).hostname}`);
    return content + `<audio controls preload="none" src="/api/audio/${esc(d.hash)}.${esc(d.ext)}"></audio>`;
  }
  if (p.kind === 'standee') return code([d.character, d.outfit, d.mode === 'cutin' ? `特写 · ${d.triggers.join('、')}` : `${Object.keys(d.images).length} 张立绘与表情`].filter(Boolean).join(' · '));
  if (p.kind === 'scene') return code([d.name, ...d.aliases, d.locationType, d.atmosphere].filter(Boolean).join(' · '));
  if (p.kind === 'theme') return code(`${d.name} · ${d.accent} · 遮罩 ${Math.round(d.mask * 100)}%`);
  return '';
}
