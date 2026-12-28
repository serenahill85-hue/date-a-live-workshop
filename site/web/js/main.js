// 方案 2 · 灵装画廊主控外壳：全幅画廊顶栏、顶部 17 精灵内置头像共振筛选带、灵力色动态主题同步与宿主桥接握手。
import { $, $$, esc, icon, toast } from './lib/dom.js';
import { isHidden, toggleVisibility } from './lib/gallery.js';
import { authState, initAuth, onAuthChange, openLoginDialog } from './lib/auth.js';
import { callHost, embedded } from './lib/bridge.js';
import { buildHref, currentRoute, navigate, onRouteChange } from './lib/router.js';
import { renderAdmin } from './views/admin.js';
import { renderGuide } from './views/guide.js?v=206';
import { renderHome } from './views/home.js';
import { renderImports } from './views/imports.js?v=206';
import { renderOriginal } from './views/original.js';
import { renderStudio } from './views/studio.js';
import { renderWork } from './views/work.js';
import { BUILTIN_AVATARS, BUILTIN_SPIRITS } from '/shared/card-catalog.js';
import { SECTION_LABEL, SECTION_ORDER } from '/shared/parts.js';

// 构建 17 位去重内置精灵筛选带（合并八舞姐妹，按人气与原作顺序排列，使用卡内真实 WebP 头像）
const RIBBON_ORDER = [
  '时崎狂三', '夜刀神十香', '五河琴里', '鸢一折纸', '冰芽川四糸乃', '诱宵美九',
  '星宫六喰', '镜野七罪', '八舞耶俱矢', '本条二亚', '崇宫澪',
  '园神凛祢', '园神凛绪', '莲', '或守鞠亚', '或守鞠奈', '万由里',
];

const SPIRIT_RIBBON_LIST = RIBBON_ORDER.map(fullName => {
  const sp = BUILTIN_SPIRITS.find(s => s.name === fullName);
  const av = BUILTIN_AVATARS.find(a => a.roleName === fullName) || BUILTIN_AVATARS[0];
  const displayName = fullName === '八舞耶俱矢' ? '八舞姐妹' : fullName === '冰芽川四糸乃' ? '四糸乃' : fullName;
  const queryKey =
    fullName === '八舞耶俱矢'
      ? '八舞'
      : fullName === '冰芽川四糸乃'
        ? '四糸乃'
        : fullName.length >= 3
          ? fullName.slice(-2)
          : fullName;
  return {
    key: queryKey,
    name: displayName,
    fullName,
    color: sp?.color || '#9d8041',
    ava: av?.artPath || '',
  };
}).filter(x => x.ava);

const appCtx = {
  hostStatus: null,
  hostError: '',
  otaStatus: null,
  otaError: '',
  renderChrome: () => renderChrome(),
  async refreshHostStatus() {
    if (!embedded) return null;
    appCtx.hostError = '';
    appCtx.otaError = '';
    let res = null;
    try {
      res = await callHost('status', {}, 6000);
      appCtx.hostStatus = res || null;
      authState.bridge = res || null;
    } catch (err) {
      appCtx.hostStatus = null;
      appCtx.hostError = err?.message || '宿主桥接未响应';
    }
    const { pathname } = currentRoute();
    if (pathname === '/new' || pathname === '/publish' || pathname.endsWith('/edit')) return res;
    const cardVer = res?.cardVer || '';
    if (cardVer) {
      try {
        let data = null;
        if (res && Object.hasOwn(res, 'baseCardVer')) {
          data = await callHost('checkOta', { preview: pathname === '/imports' }, 20_000).catch(() => null);
        }
        if (!data) {
          const r = await fetch(`/api/originals/ota-check?cardVer=${encodeURIComponent(cardVer)}&_t=${Date.now()}`, {
            cache: 'no-store',
          });
          data = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(data.message || `检查更新失败 (${r.status})`);
        }
        appCtx.otaStatus = data;
      } catch (err) {
        appCtx.otaStatus = null;
        appCtx.otaError = err?.message || '无法连接云端更新服务';
      }
    } else {
      appCtx.otaStatus = null;
    }
    return res;
  },
};

let searchDebounce = null;

function renderChrome() {
  const { pathname, query } = currentRoute();
  const isHome = pathname === '/';
  const activeSection = isHome ? query.get('section') || '' : '';
  const activeSpirit = isHome ? query.get('spirit') || '' : '';
  const activeQ = query.get('q') || '';
  const activeSort = query.get('sort') || '';
  const filters = isHome ? { tag: query.get('tag'), kind: query.get('kind'), category: query.get('category') } : {};
  const hidden = isHidden();
  const installedCount = Object.keys(appCtx.hostStatus?.installed || {}).length;
  const isDark = document.documentElement.dataset.theme === 'dark';
  const user = authState.user;

  // 根据选中的精灵平滑同步全页点缀色（未选时回归原卡古金色）
  const matchedRibbon = SPIRIT_RIBBON_LIST.find(s => s.key === activeSpirit);
  document.documentElement.style.setProperty('--accent', matchedRibbon ? matchedRibbon.color : isDark ? '#dfc07c' : '#9d8041');

  // 1. 顶部画廊导航栏
  const userHtml = user
    ? `<a data-nav href="${esc(buildHref('/imports'))}" class="ws-user-btn" title="${esc(user.name)}">
        ${
          user.avatar
            ? `<img src="${esc(user.avatar)}" alt="">`
            : `<span class="ws-ava-fallback">${esc(user.name.slice(0, 1))}</span>`
        }
        <span>${esc(user.name)}</span>
      </a>`
    : `<button type="button" class="btn" id="btnTopLogin">登录</button>`;

  const topbar = $('#topbar');
  topbar.innerHTML = `
    <div class="ws-header-in">
      <a data-nav href="${esc(buildHref('/'))}" class="ws-logo">
        <span class="ws-logo-dia" aria-hidden="true"></span>
        <span>约战 · 创意工坊</span>
      </a>

      <nav class="ws-nav-tabs" aria-label="工坊分类">
        <a data-nav href="${esc(buildHref('/'))}" class="${isHome && !activeSection ? 'is-active' : ''}">全部</a>
        ${SECTION_ORDER.map(
          sec =>
            `<a data-nav href="${esc(buildHref('/', { section: sec }))}" class="${isHome && activeSection === sec ? 'is-active' : ''}">${esc(SECTION_LABEL[sec])}</a>`,
        ).join('')}
        <a data-nav href="${esc(buildHref('/imports'))}" class="${pathname === '/imports' ? 'is-active' : ''}">
          ${embedded ? '已导入' : '我的'}${
            appCtx.otaStatus?.hasUpdate
              ? `<span class="ws-nav-pill-cnt" style="background:var(--warn);color:#fff" title="发现官方主卡热更新">热更</span>`
              : installedCount
                ? `<span class="ws-nav-pill-cnt">${installedCount}</span>`
                : ''
          }
        </a>
        <a data-nav href="${esc(buildHref('/original'))}" class="${pathname === '/original' ? 'is-active' : ''}">原版</a>
        <a data-nav href="${esc(buildHref('/guide'))}" class="${pathname === '/guide' ? 'is-active' : ''}">指南</a>
        ${user?.role === 'admin' ? `<a data-nav href="${esc(buildHref('/admin'))}" class="${pathname === '/admin' ? 'is-active' : ''}">后台</a>` : ''}
      </nav>

      <div class="ws-search">
        ${icon('search')}
        <input id="globalSearchInp" type="search" placeholder="搜索精灵、标题、作者…" value="${esc(activeQ)}" autocomplete="off">
      </div>

      <div class="ws-top-right">
        <button type="button" class="btn icon-only" id="btnVisibilityToggle" aria-pressed="${hidden}" aria-label="完全隐藏亲密内容" title="亲密内容${hidden ? '已隐藏，点此改为遮罩' : '已遮罩，点此完全隐藏'}">
          ${icon(hidden ? 'hide' : 'mask')}
        </button>
        <button type="button" class="btn icon-only" id="btnThemeToggle" title="切换宣纸昼色 / 星夜深色" aria-label="切换昼夜外观">
          ${icon(isDark ? 'sun' : 'moon')}
        </button>
        ${userHtml}
        <a data-nav href="${esc(buildHref('/new'))}" class="btn primary" aria-label="发布作品">
          ${icon('plus')}<span>发布</span>
        </a>
      </div>
    </div>`;

  // 2. 首页顶部 17 精灵内置高清头像筛选带（内页自动收起保持专注）
  const ribbonWrap = $('#spiritRibbonWrap');
  const ribbon = $('#spiritRibbon');
  if (isHome) {
    ribbonWrap.hidden = false;
    ribbon.innerHTML =
      `<button type="button" class="ws-sp-node ${!activeSpirit ? 'is-active' : ''}" data-ribbon-sp="">
        <span class="ws-sp-all">全</span>
        <span class="ws-sp-label">全部精灵</span>
      </button>` +
      SPIRIT_RIBBON_LIST.map(
        s => `
        <button type="button" class="ws-sp-node ${activeSpirit === s.key ? 'is-active' : ''}" style="--sp-c:${s.color}" data-ribbon-sp="${esc(s.key)}">
          <span class="ws-sp-ring"><img src="${esc(s.ava)}" alt="${esc(s.name)}" loading="lazy"></span>
          <span class="ws-sp-label">${esc(s.name)}</span>
        </button>`,
      ).join('');

    $$('[data-ribbon-sp]', ribbon).forEach(btn => {
      btn.onclick = () => {
        const nextSp = btn.dataset.ribbonSp;
        navigate('/', {
          query: {
            section: activeSection,
            spirit: nextSp,
            q: activeQ,
            sort: activeSort, ...filters,
          },
        });
      };
    });
  } else {
    ribbonWrap.hidden = true;
  }

  // 横向分类条换页后，始终让当前分区留在视口里。
  const selectedTab = $('.ws-nav-tabs .is-active', topbar);
  if (selectedTab) {
    const tabs = selectedTab.parentElement;
    const rect = selectedTab.getBoundingClientRect(), track = tabs.getBoundingClientRect();
    if (rect.right > track.right || rect.left < track.left) {
      tabs.scrollLeft += rect.left - track.left - (track.width - rect.width) / 2;
    }
  }
  $('#btnVisibilityToggle', topbar).onclick = () => {
    toast(toggleVisibility() ? '已隐藏亲密分级作品' : '亲密图片以遮罩显示');
    if (isHome || /^\/(?:u|w)\/[^/]+$/.test(pathname)) dispatchRoute();
    else {
      renderChrome();
      ($('#myLikes') || $('#view')).dispatchEvent(new Event('ws-visibility'));
    }
  };
  // 顶栏事件绑定
  $('#btnThemeToggle', topbar)?.addEventListener('click', () => {
    window.__dalToggleTheme?.();
    renderChrome();
  });

  $('#btnTopLogin', topbar)?.addEventListener('click', () => openLoginDialog());

  const sInp = $('#globalSearchInp', topbar);
  sInp?.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      navigate('/', {
        replace: pathname === '/',
        query: {
          section: activeSection,
          spirit: activeSpirit,
          sort: activeSort, ...filters,
          q: sInp.value.trim(),
        },
      });
    }, 220);
  });
}

let routeSeq = 0;

async function dispatchRoute() {
  const mySeq = ++routeSeq;
  const ctx = Object.create(appCtx);
  ctx.isRouteStale = () => mySeq !== routeSeq;
  clearTimeout(searchDebounce);
  const focused = document.activeElement?.id === 'globalSearchInp';
  const cursor = focused ? document.activeElement.selectionStart : 0;
  renderChrome();
  if (focused) {
    const input = $('#globalSearchInp');
    input.focus({ preventScroll: true });
    input.setSelectionRange(cursor, cursor);
  }
  const oldView = $('#view');
  oldView.dispatchEvent(new Event('ws-leave'));
  // 旧页的慢请求即使晚回来也只能落到已卸载的容器。
  const view = oldView.cloneNode(false);
  oldView.replaceWith(view);
  const { pathname, query } = currentRoute();

  const authorRoute = /^\/u\/([^/]+)$/.exec(pathname);
  if (pathname === '/' || authorRoute) {
    await renderHome(view, {
      author: authorRoute ? decodeURIComponent(authorRoute[1]) : '',
      tag: query.get('tag') || '',
      kind: query.get('kind') || '',
      section: query.get('section') || '',
      category: query.get('category') || '',
      spirit: query.get('spirit') || '',
      q: query.get('q') || '',
      sort: query.get('sort') || '',
      page: Math.max(1, Number(query.get('page')) || 1),
      hostStatus: appCtx.hostStatus,
    });
    return;
  }

  const editMatch = /^\/w\/([^/]+)\/edit$/.exec(pathname);
  if (editMatch) {
    await renderStudio(view, { capabilities: appCtx.hostStatus?.capabilities, editWorkId: decodeURIComponent(editMatch[1]), query });
    return;
  }

  const workMatch = /^\/w\/([^/]+)$/.exec(pathname);
  if (workMatch) {
    await renderWork(view, decodeURIComponent(workMatch[1]), ctx);
    return;
  }

  if (pathname === '/new' || pathname === '/publish') {
    await renderStudio(view, { capabilities: appCtx.hostStatus?.capabilities, editWorkId: null, query });
    return;
  }

  if (pathname === '/original') {
    await renderOriginal(view);
    return;
  }

  if (pathname === '/guide') {
    renderGuide(view);
    return;
  }

  if (pathname === '/imports') {
    await renderImports(view, ctx);
    return;
  }

  if (pathname === '/admin') {
    await renderAdmin(view);
    return;
  }

  await renderHome(view, {
    section: '',
    category: '',
    spirit: '',
    q: '',
    sort: 'updated',
    page: 1,
    hostStatus: appCtx.hostStatus,
  });
}

async function boot() {
  await Promise.all([initAuth(), currentRoute().pathname !== '/imports' && appCtx.refreshHostStatus()]);
  // 发布台登录只更新账号信息，不能打断正在填写的表单。
  onAuthChange(() => {
    const path = currentRoute().pathname;
    if (path === '/new' || path === '/publish' || path.endsWith('/edit')) {
      renderChrome();
      $('#view').dispatchEvent(new Event('ws-auth'));
    } else dispatchRoute();
  });
  onRouteChange(dispatchRoute);
  await dispatchRoute();
}

boot();
