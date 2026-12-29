// 当前原版底卡的精灵立绘、头像、插画目录和世界书检索。
import { $, $$, esc } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { isHidden, intimate } from '../lib/gallery.js';
import { BUILTIN_AVATARS, BUILTIN_MAP_COVERS } from '/shared/card-catalog.js';
import { BUILTIN_CGS } from '/shared/cg-catalog.js';

export async function renderOriginal(container) {
  container.innerHTML = `<div class="ws-skeleton" style="height:220px"></div>`;
  let data;
  try {
    data = await api('/api/originals/current');
  } catch (err) {
    container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
    return;
  }

  let tab = 'spirits';
  let filterText = '';

  const draw = () => {
    const spirits = data.spirits || [];
    const cgs = isHidden() ? BUILTIN_CGS.filter(c => !intimate(c)) : BUILTIN_CGS;
    const entries = (data.parts || []).filter(p => p.kind === 'entry');

    let bodyHtml = '';
    if (tab === 'spirits') {
      bodyHtml = `
        <div class="ws-grid">
          ${spirits
            .filter(s => !filterText || s.name.includes(filterText) || (s.angelName || '').includes(filterText) || (s.sigil || '').toLowerCase().includes(filterText.toLowerCase()))
            .map((s, idx) => {
              const roleAvs = BUILTIN_AVATARS.filter(a => a.roleName === s.name).slice(0, 3);
              const coverSrc = s.previewArt || roleAvs[0]?.artPath || BUILTIN_MAP_COVERS[0];
              const focus = s.previewArt ? s.previewFocus || '70% 28%' : 'center 18%';
              return `
                <div class="ws-card" style="--sp-c:${esc(s.color || '#9d8041')};--i:${idx}">
                  <div class="ws-card-media">
                    ${s.sigil ? `<span class="ws-card-sigil">${esc(s.sigil)}</span>` : ''}
                    <img class="ws-cover-img" src="${esc(coverSrc)}" style="object-position:${esc(focus)}" alt="${esc(s.name)}" loading="lazy">
                    ${
                      roleAvs.length
                        ? `<div class="ws-card-strip">${roleAvs.map(a => `<img src="${esc(a.artPath)}" alt="${esc(a.variant)}" title="${esc(a.variant)}" loading="lazy">`).join('')}</div>`
                        : ''
                    }
                    <span class="ws-card-badge">${esc(s.rank || s.sigil || '')}</span>
                  </div>
                  <div class="ws-card-body">
                    <div class="ws-card-kicker">
                      <span>${esc(s.angelName || '精灵')}</span>
                      <span>${esc(s.angelLatin || s.sigil || '')}</span>
                    </div>
                    <h3 class="ws-card-title">${esc(s.name)}</h3>
                    <p class="ws-card-desc">${esc([s.rank, s.sigil, s.angelName ? `显现天使〈${s.angelName}〉` : '树外之灵'].filter(Boolean).join(' · '))}</p>
                  </div>
                </div>`;
            })
            .join('')}
        </div>`;
    } else if (tab === 'avatars') {
      bodyHtml = `
        <div class="ws-art-grid">
          ${BUILTIN_AVATARS.filter(a => !filterText || a.roleName.includes(filterText) || (a.variant || '').includes(filterText))
            .map(
              a => `
            <div class="ws-art-tile">
              <div class="ws-art-thumb"><img src="${esc(a.artPath)}" alt="${esc(a.roleName)}" loading="lazy"></div>
              <div class="ws-art-caption">
                <span>${esc(a.roleName)}</span>
                <span style="color:var(--ink-3)">${esc(a.variant || '默认')}</span>
              </div>
            </div>`,
            )
            .join('')}
        </div>`;
    } else if (tab === 'cgs') {
      bodyHtml = `
        <div class="ws-list-rows">
          ${cgs.filter(c => !filterText || c.roleName.includes(filterText) || c.title.includes(filterText))
            .map(
              c => `
            <div class="ws-list-item">
              <div style="display:flex;align-items:center;gap:8px;min-width:0">
                <span class="ws-part-tag">${c.kind === 'sp' ? '相册 SP' : '正文 CG'}</span>
                <span style="font-weight:500">${esc(c.roleName)} · ${esc(c.title)}</span>
                <span style="font-family:var(--mono);font-size:12px;color:var(--ink-3)">${esc(c.id)}</span>
              </div>
              <span style="font-size:12px;color:var(--ink-3);flex-shrink:0">解锁：${esc(c.stageMin)}</span>
            </div>`,
            )
            .join('')}
        </div>`;
    } else {
      const filtered = entries.filter(e => !filterText || e.name.toLowerCase().includes(filterText.toLowerCase()));
      bodyHtml = `
        <div class="ws-list-rows">
          ${
            filtered.length
              ? filtered
                  .map(
                    e => `
                <div class="ws-list-item">
                  <div style="display:flex;align-items:center;gap:8px;min-width:0">
                    <span class="ws-part-tag">${esc(e.category || '世界书')}</span>
                    <span style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name)}</span>
                  </div>
                  <span style="font-size:12px;color:var(--ink-3);flex-shrink:0">${e.enabled ? '默认开启' : '按路线开启'} · ${e.size} 字</span>
                </div>`,
                  )
                  .join('')
              : `<div class="ws-empty"><p>没有匹配的条目</p></div>`
          }
        </div>`;
    }

    container.innerHTML = `
      <div class="ws-studio">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
          <div class="ws-tabs" role="tablist">
            <button type="button" data-orig-tab="spirits" class="${tab === 'spirits' ? 'is-active' : ''}">内置精灵 (${spirits.length})</button>
            <button type="button" data-orig-tab="avatars" class="${tab === 'avatars' ? 'is-active' : ''}">内置头像 (${BUILTIN_AVATARS.length})</button>
            <button type="button" data-orig-tab="cgs" class="${tab === 'cgs' ? 'is-active' : ''}">插画槽位 (${cgs.length})</button>
            <button type="button" data-orig-tab="entries" class="${tab === 'entries' ? 'is-active' : ''}">世界书 (${entries.length})</button>
          </div>
          <input id="origFilterInput" class="ws-input" style="max-width:240px" placeholder="筛选名称…" value="${esc(filterText)}">
        </div>
        ${bodyHtml}
      </div>`;

    $$('[data-orig-tab]', container).forEach(b => {
      b.onclick = () => {
        tab = b.dataset.origTab;
        draw();
      };
    });
    const inp = $('#origFilterInput', container);
    inp?.addEventListener('input', () => {
      const pos = inp.selectionStart;
      filterText = inp.value.trim();
      draw();
      const nextInp = $('#origFilterInput', container);
      if (nextInp) {
        nextInp.focus();
        nextInp.setSelectionRange(pos, pos);
      }
    });
  };

  container.addEventListener('ws-visibility', draw);
  draw();
}
