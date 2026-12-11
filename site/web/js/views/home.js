// 方案 2 · 灵装画廊主页：杂志感 Bento 视觉网格（首行跨幅双图层主展卡 + 灵力色画框 + 微缩图条），免登录浏览与一键导入。
import { $$, esc, icon } from '../lib/dom.js';
import { api, qs } from '../lib/api.js';
import { buildHref, navigate } from '../lib/router.js';
import { BUILTIN_AVATARS, BUILTIN_MAP_COVERS, BUILTIN_SPIRITS } from '/shared/card-catalog.js';
import { SECTION_LABEL, WB_CATEGORIES } from '/shared/parts.js';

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
  const { section, category, spirit, q, sort, page } = state;

  // 合并顶部精灵筛选与搜索词
  const apiQ = [spirit, q].filter(Boolean).join(' ').trim();

  container.innerHTML = `
    <div class="ws-bento">
      ${Array.from({ length: 6 }, () => '<div class="ws-skeleton"></div>').join('')}
    </div>`;

  let res;
  try {
    res = await api(`/api/works?${qs({ section, category, q: apiQ, sort, page })}`);
  } catch (err) {
    container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
    return;
  }

  const items = res.items || [];
  const installedMap = state.hostStatus?.installed || {};

  // 轻量化次级条：世界书子分类胶囊 + 右侧排序切换
  const wbChipsHtml =
    section === 'worldbook'
      ? `<div class="ws-subchips">
          <a data-nav href="${esc(buildHref('/', { section: 'worldbook', spirit, q, sort: sort === 'updated' ? '' : sort }))}" class="ws-chip ${!category ? 'is-active' : ''}">全部条目</a>
          ${WB_CATEGORIES.map(
            cat =>
              `<a data-nav href="${esc(buildHref('/', { section: 'worldbook', category: cat, spirit, q, sort: sort === 'updated' ? '' : sort }))}" class="ws-chip ${category === cat ? 'is-active' : ''}">${esc(cat)}</a>`,
          ).join('')}
        </div>`
      : spirit
        ? `<div class="ws-subchips">
            <span class="ws-chip is-active">当前精灵：${esc(spirit)}</span>
            <a data-nav href="${esc(buildHref('/', { section, q, sort: sort === 'updated' ? '' : sort }))}" class="ws-chip">重置</a>
          </div>`
        : '<div></div>';

  const subbarHtml = `
    <div class="ws-subbar">
      ${wbChipsHtml}
      <div class="ws-sorts" role="tablist" aria-label="排序方式">
        ${[
          ['updated', '最近更新'],
          ['downloads', '最多导入'],
          ['likes', '最多赞'],
          ['new', '最新'],
        ]
          .map(
            ([k, label]) =>
              `<button type="button" data-sort="${k}" class="${sort === k ? 'is-active' : ''}">${label}</button>`,
          )
          .join('')}
      </div>
    </div>`;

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
    bindSorts(container, state);
    return;
  }

  const useHeroFirst = !section && !spirit && !q && page === 1 && items.length >= 2;

  const cardsHtml = items
    .map((w, idx) => {
      const vis = enrichWorkVisual(w);
      const inst = installedMap[w.id];
      const hasCompanionWb = w.section === 'spirit' && Array.isArray(w.kinds) && w.kinds.includes('entry');
      const kindLabel = hasCompanionWb ? '角色 · 含世界书' : SECTION_LABEL[w.section] || '作品';
      const summary = w.summary || formatFallbackSummary(w);
      const href = buildHref(`/w/${encodeURIComponent(w.id)}`);
      const isTransparentStandee = String(w.cover || '').startsWith('/art/opening-preview/');

      let badge = '';
      if (inst) {
        const hasUpdate = Number(w.version) > Number(inst.version || 0);
        badge = hasUpdate
          ? `<span class="ws-card-badge is-code">可更新 v${w.version}</span>`
          : `<span class="ws-card-badge is-installed">已导入</span>`;
      } else if (w.codeFlag === 'remote') {
        badge = `<span class="ws-card-badge is-remote">含外链</span>`;
      } else if (w.codeFlag === 'code') {
        badge = `<span class="ws-card-badge is-code">含脚本</span>`;
      }

      if (useHeroFirst && idx === 0) {
        return `
          <a data-nav href="${esc(href)}" class="ws-hero-card" style="--sp-c:${vis.color}">
            <img class="ws-hero-bg" src="${esc(isTransparentStandee ? vis.heroBg : w.cover)}" style="${isTransparentStandee ? '' : 'object-position:center 22%;filter:brightness(0.84) saturate(1.04)'}" alt="" loading="eager">
            <div class="ws-hero-scrim"></div>
            ${isTransparentStandee ? `<img class="ws-hero-portrait" src="${esc(w.cover)}" alt="${esc(w.title)}" loading="eager">` : ''}
            ${badge}
            <div class="ws-hero-copy">
              <span class="ws-hero-sigil">◆ ${esc(vis.sigil)} · ${esc(kindLabel)}</span>
              <h2>${esc(w.title)}</h2>
              <p>${esc(summary)}</p>
              <div class="ws-hero-meta">
                <span>${esc(w.author?.name || '匿名')}</span>
                <span>·</span>
                <span>${w.downloads || 0} 导入 · ${w.likes || 0} 赞</span>
              </div>
            </div>
          </a>`;
      }

      return `
        <a data-nav href="${esc(href)}" class="ws-card" style="--sp-c:${vis.color};--i:${idx}">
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
            <h2 class="ws-card-title">${esc(w.title)}</h2>
            <p class="ws-card-desc">${esc(summary)}</p>
            <div class="ws-card-meta">
              <span>${esc(w.author?.name || '匿名')}</span>
              <span>${w.downloads || 0} 导入 · ${w.likes || 0} 赞</span>
            </div>
          </div>
        </a>`;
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
  bindSorts(container, state);

  $$('[data-page]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      const next = Number(btn.dataset.page);
      if (next >= 1 && next <= totalPages) {
        navigate('/', { query: { section, category, spirit, q, sort: sort === 'updated' ? '' : sort, page: next > 1 ? next : '' } });
      }
    });
  });
}

function bindSorts(container, state) {
  $$('[data-sort]', container).forEach(btn => {
    btn.onclick = () => {
      const nextSort = btn.dataset.sort;
      navigate('/', {
        query: {
          section: state.section,
          category: state.category,
          spirit: state.spirit,
          q: state.q,
          sort: nextSort === 'updated' ? '' : nextSort,
        },
      });
    };
  });
}

function formatFallbackSummary(w) {
  const names = (w.preview || []).map(p => p.name).filter(Boolean);
  if (!names.length) return `${w.partCount || 1} 项内容`;
  return names.slice(0, 3).join(' · ') + (w.partCount > 3 ? ` 等 ${w.partCount} 项` : '');
}
