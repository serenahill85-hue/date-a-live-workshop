// 方案 2 · 灵装画廊主页：杂志感 Bento 视觉网格（首行跨幅双图层主展卡 + 灵力色画框 + 微缩图条），免登录浏览与一键导入。
import { $$, esc, icon } from '../lib/dom.js';
import { api, qs } from '../lib/api.js';
import { buildHref, navigate } from '../lib/router.js';
import { BUILTIN_AVATARS, BUILTIN_MAP_COVERS, BUILTIN_SPIRITS } from '/shared/card-catalog.js';
import { COMMON_TAGS, KINDS, KIND_LABEL, KIND_SECTION, SECTION_LABEL, WB_CATEGORIES } from '/shared/parts.js';
import { authorLink, intimate, isHidden, tagLinks } from '../lib/gallery.js';

// 为每件作品自动匹配最契合的精灵灵力色、拉丁代号与卡片微缩画条（充分利用卡内内置原画）
function enrichWorkVisual(w) {
  const haystack = `${w.title || ''} ${w.summary || ''} ${(w.preview || []).map(p => p.name || '').join(' ')}`;
  let hit = null;
  for (const sp of BUILTIN_SPIRITS) {
    const shortName = sp.name.length >= 3 ? sp.name.slice(-2) : sp.name;
    if (haystack.includes(sp.name) || (shortName.length >= 2 && haystack.includes(shortName))) {
      hit = sp;
      break;
    }
  }

  const color = hit?.color || (w.section === 'spirit' ? '#963e4a' : w.section === 'save' ? '#b94b3e' : '#9d8041');
  const sigil = hit?.sigil || (w.section === 'spirit' ? 'ORIGINAL SPIRIT' : w.section === 'save' ? 'DESTINY SAVE' : 'ASTRAL ARCHIVE');

  // 收集作品自有图片 + 关联内置角色头像作为 2~3 枚微缩预览条
  const strip = [];
  for (const p of w.preview || []) {
    const imgHash = p.brief?.image || p.brief?.avatar;
    if (typeof imgHash === 'string' && /^[0-9a-f]{64}$/i.test(imgHash)) {
      const u = `/api/images/${imgHash.toLowerCase()}.webp`;
      if (!strip.includes(u) && u !== w.cover) strip.push(u);
    }
  }
  if (hit && strip.length < 3) {
    for (const av of BUILTIN_AVATARS) {
      if (av.roleName === hit.name && av.artPath && av.artPath !== w.cover && !strip.includes(av.artPath)) {
        strip.push(av.artPath);
        if (strip.length >= 3) break;
      }
    }
  }

  const heroBg = BUILTIN_MAP_COVERS[1] || BUILTIN_MAP_COVERS[0];
  const standeeHit = String(w.cover || '').startsWith('/art/opening-preview/')
    ? BUILTIN_SPIRITS.find(s => s.previewArt === w.cover)
    : null;
  const focus = standeeHit?.previewFocus || 'center 18%';
  return { color, sigil, strip: strip.slice(0, 3), heroBg, focus };
}

export async function renderHome(container, state) {
  const { section, category, spirit, q, sort, page, author, tag, kind } = state;
  const path = author ? `/u/${encodeURIComponent(author)}` : '/';
  const params = { section, category, spirit, q, sort, tag, kind };
  const hide = isHidden();

  // 合并顶部精灵筛选与搜索词
  const apiQ = [spirit, q].filter(Boolean).join(' ').trim();

  container.innerHTML = `
    <div class="ws-bento">
      ${Array.from({ length: 6 }, () => '<div class="ws-skeleton"></div>').join('')}
    </div>`;

  let res;
  try {
    const endpoint = author ? `/api/users/${encodeURIComponent(author)}` : '/api/works';
    res = await api(`${endpoint}?${qs({ section, category, q: apiQ, sort, page, kind, tag, hideIntimate: hide ? 1 : '' })}`);
  } catch (err) {
    container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
    return;
  }

  const items = (res.items || res.works || []).filter(w => !hide || !intimate(w));

  const chip = (label, values, selected) => `<a class="ws-chip ${selected ? 'is-active' : ''}" data-nav
    href="${esc(buildHref(path, { ...params, ...values }))}">${esc(label)}</a>`;
  const kinds = KINDS.filter(k => KIND_SECTION[k] === section);
  const tagList = !tag || COMMON_TAGS.includes(tag) ? COMMON_TAGS : [tag, ...COMMON_TAGS];
  const subbarHtml = `
    ${author ? `<div class="ws-author-heading">
      <a data-nav href="${esc(buildHref('/'))}" class="ws-back">${icon('back')}画廊</a>
      <h1>${esc(res.user?.name || '创作者')} 的作品</h1>
    </div>` : ''}
    <div class="ws-subbar">
      ${kinds.length > 1 ? `<nav class="ws-subchips" aria-label="筛选部件">
        ${chip('全部', { kind: '', category: '' }, !kind && !category)}
        ${kinds.map(k => chip(KIND_LABEL[k], { kind: k, category: '' }, kind === k)).join('')}
      </nav>` : ''}
      ${section === 'worldbook' && (!kind || kind === 'entry') ? `<div class="ws-subchips">
        ${WB_CATEGORIES.map(cat => chip(cat, { category: category === cat ? '' : cat, kind: 'entry' }, category === cat)).join('')}
      </div>` : ''}
      <div class="ws-actions">
        <select id="tagFilter" class="ws-select ws-filter" aria-label="作品标签">
          <option value="">所有标签</option>
          ${tagList.map(t => `<option value="${esc(t)}" ${tag === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
        </select>
        ${spirit ? chip(`${spirit} ×`, { spirit: '' }, true) : ''}
        ${tag ? chip(`${tag} ×`, { tag: '' }, true) : ''}
      </div>
      <div class="ws-sorts" role="group" aria-label="排序方式">
        ${[
          ['', '推荐'], ['updated', '最近更新'], ['downloads', '最多导入'], ['likes', '最多赞'], ['new', '最新'],
        ].map(([k, label]) => `<button type="button" data-sort="${k}" class="${sort === k ? 'is-active' : ''}">${label}</button>`).join('')}
      </div>
    </div>`;

  const selectFilter = (name, value) => navigate(path, { query: { ...params, [name]: value } });
  const bindFilters = () => {
    container.querySelector('#tagFilter').onchange = e => selectFilter('tag', e.target.value);
    for (const btn of $$('[data-sort]', container)) btn.onclick = () => selectFilter('sort', btn.dataset.sort);
    for (const btn of $$('[data-page]', container)) btn.onclick = () => selectFilter('page', Number(btn.dataset.page) === 1 ? '' : btn.dataset.page);
  };

  if (!items.length) {
    const label = spirit ? `与「${spirit}」相关的作品` : section ? SECTION_LABEL[section] || '当前分类' : q ? `「${q}」` : '工坊';
    container.innerHTML = `
      ${subbarHtml}
      <div class="ws-empty">
        <p>${esc(label)}暂无作品</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
          ${spirit || q || section ? `<a data-nav href="${esc(buildHref('/'))}" class="btn">查看全部作品</a>` : ''}
          <a data-nav href="${esc(buildHref('/new', section ? { tab: section === 'art' ? 'art' : section === 'spirit' ? 'spirit' : 'file' } : {}))}" class="btn primary">
            ${icon('plus')}<span>发布作品</span>
          </a>
        </div>
      </div>`;
    bindFilters();
    return;
  }

  const useHeroFirst = !author && !section && !spirit && !q && !tag && !kind && page === 1;

  const cardsHtml = items
    .map((w, idx) => {
      const vis = enrichWorkVisual(w);
      const masked = intimate(w);
      const hasCompanionWb = w.section === 'spirit' && Array.isArray(w.kinds) && w.kinds.includes('entry');
      const kindLabel = hasCompanionWb ? '角色 · 含世界书' : SECTION_LABEL[w.section] || '作品';
      const summary = w.summary || formatFallbackSummary(w);
      const href = buildHref(`/w/${encodeURIComponent(w.id)}`);
      const links = tagLinks(w.tags || [], 2);
      const feature = w.featured ? '<span class="ws-pick">精选</span>' : '';
      const isTransparentStandee = String(w.cover || '').startsWith('/art/opening-preview/');

      const badge = masked ? '<span class="ws-card-badge">亲密内容 · 已遮罩</span>'
        : `<span data-work-badge="${esc(w.id)}" data-version="${esc(w.version)}">${w.codeFlag === 'remote'
          ? '<span class="ws-card-badge is-remote">含外链</span>' : w.codeFlag === 'code'
          ? '<span class="ws-card-badge is-code">含脚本</span>' : ''}</span>`;
      if (useHeroFirst && idx === 0) {
        return `
          <article class="ws-hero-card${masked ? ' ws-masked' : ''}" style="--sp-c:${vis.color}">
            <img class="ws-hero-bg" src="${esc(isTransparentStandee ? vis.heroBg : w.cover)}" style="${isTransparentStandee ? '' : 'object-position:center 22%;filter:brightness(0.84) saturate(1.04)'}" alt="" loading="eager">
            <div class="ws-hero-scrim"></div>
            ${isTransparentStandee ? `<img class="ws-hero-portrait" src="${esc(w.cover)}" alt="${esc(w.title)}" loading="eager">` : ''}
            ${badge}
            <div class="ws-hero-copy">
              <span class="ws-hero-sigil">◆ ${esc(vis.sigil)} · ${esc(kindLabel)}</span>
              <h2><a data-nav class="ws-preview-link" href="${esc(href)}">${esc(w.title)}</a></h2>
              <p>${esc(summary)}</p>
              <div class="ws-hero-meta">
                ${feature}${authorLink(w.author)}
                <span>·</span>
                <span>${w.downloads || 0} 导入 · ${w.likes || 0} 赞</span>
              </div>
            </div>
          </article>`;
      }

      return `
        <article class="ws-card${masked ? ' ws-masked' : ''}" style="--sp-c:${vis.color};--i:${idx}">
          <div class="ws-card-media">
            <img class="ws-cover-img" src="${esc(w.cover)}" style="object-position:${esc(vis.focus)}" alt="${esc(w.title)}" loading="lazy">
            ${
              vis.strip.length
                ? `<div class="ws-card-strip">${vis.strip.map(u => `<img src="${esc(u)}" alt="" loading="lazy">`).join('')}</div>`
                : ''
            }
            ${badge}
          </div>
          <div class="ws-card-body">
            <div class="ws-card-kicker">
              <span>${esc(kindLabel)}</span>
              <span>${esc(vis.sigil)}</span>
            </div>
            <h2 class="ws-card-title"><a data-nav class="ws-preview-link" href="${esc(href)}">${esc(w.title)}</a></h2>
            <p class="ws-card-desc">${esc(summary)}</p>
            ${links ? `<div class="ws-actions">${links}</div>` : ''}
            <div class="ws-card-meta">
              ${feature}${authorLink(w.author)}
              <span>${w.downloads || 0} 导入 · ${w.likes || 0} 赞</span>
            </div>
          </div>
        </article>`;
    })
    .join('');

  const totalPages = Math.max(1, Math.ceil((res.total || 0) / (res.size || 24)));
  const pagerHtml =
    totalPages > 1
      ? `<div style="display:flex;justify-content:center;align-items:center;gap:10px;margin-top:26px">
          <button type="button" class="btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
          <span style="font-size:12.5px;color:var(--ink-2)">${page} / ${totalPages}</span>
          <button type="button" class="btn" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>下一页</button>
        </div>`
      : '';

  container.innerHTML = `${subbarHtml}<div class="ws-bento">${cardsHtml}</div>${pagerHtml}`;
  bindFilters();
  return installed => {
    for (const badge of container.querySelectorAll('[data-work-badge]')) {
      const item = installed[badge.dataset.workBadge];
      if (!item) continue;
      const update = Number(badge.dataset.version) > Number(item.version || 0);
      badge.className = 'ws-card-badge ' + (update ? 'is-code' : 'is-installed');
      badge.textContent = update ? '可更新 v' + badge.dataset.version : '已导入';
    }
  };
}

function formatFallbackSummary(w) {
  const names = (w.preview || []).map(p => p.name).filter(Boolean);
  if (!names.length) return `${w.partCount || 1} 项内容`;
  return names.slice(0, 3).join(' · ') + (w.partCount > 3 ? ` 等 ${w.partCount} 项` : '');
}
