// 发布与版本更新工作台：三大极简入口（角色建档[支持附带世界书条目] / 图包裁切上传 / 智能文件拆包[支持单条目 JSON]），全入口支持独立高清封面海报。
import { $, $$, esc, icon, toast } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { authState, ensureAuth } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { uploadImageFile } from '../lib/image-webp.js';
import { buildHref, navigate } from '../lib/router.js';
import { renderSpiritDossier } from './work.js';
import { BUILTIN_AVATARS, BUILTIN_SPIRITS } from '/shared/card-catalog.js';
import { KIND_LABEL, OP_LABEL, POWER_TIERS, ROMANCE_STAGES } from '/shared/parts.js';
import { buildAiPrompt } from '/shared/ai-protocol.js';

function isSpiritWork(w) {
  if (!w || !Array.isArray(w.parts) || !w.parts.length) return false;
  const spCount = w.parts.filter(p => p.kind === 'spirit').length;
  return spCount === 1 && w.parts.every(p => p.kind === 'spirit' || p.kind === 'entry');
}

function inferTabFromWork(w) {
  if (isSpiritWork(w)) return 'spirit';
  if (w.parts.every(p => p.kind === 'avatar' || p.kind === 'cg')) return 'art';
  return 'file';
}

/** 从角色世界书条目正文中智能提取建档摘要（仅填充当前尚为空的字段，免去重复手填） */
function autoFillSpiritFromEntry(spiritForm, entry) {
  if (!entry) return false;
  const text = String(entry.content || '');
  let changed = false;
  const fill = (key, val, maxLen = 4000) => {
    const clean = String(val || '')
      .replace(/\{\{|%/g, '')
      .trim()
      .slice(0, maxLen);
    if (clean && !String(spiritForm[key] || '').trim()) {
      spiritForm[key] = clean;
      changed = true;
    }
  };

  const nameMatch = /(?:^|\n)\s*(?:姓名|角色名|本名)[:：]\s*([^\n（(【<]{1,24})/.exec(text);
  const rawEntryTitle = String(entry.name || '')
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/[·・].*$/, '')
    .trim();
  fill('name', nameMatch?.[1] || rawEntryTitle, 24);

  const codeMatch = /(?:识别代号|代号)[:：]\s*([^\n）)】>]{1,32})/.exec(text);
  fill('codename', codeMatch?.[1], 32);

  const angelMatch =
    /显现天使[“"「『]?([^”"」』\n，。；]{1,40})/.exec(text) ||
    /(?:显现天使|天使名称|天使)[:：]\s*([^\n]{1,48})/.exec(text);
  fill('angel', angelMatch?.[1], 48);

  const dressMatch =
    /(神威灵装[·・][^\n”"」』，。；]{1,40})/.exec(text) ||
    /(?:灵装描述|神威灵装|灵装)[:：]\s*([^\n]{1,80})/.exec(text);
  fill('dress', dressMatch?.[1], 80);

  const appMatch = /(?:^|\n)\s*(?:外貌特征|外貌)[:：]\s*([^\n]+(?:\n(?![【<\n])[^\n]+)*)/.exec(text);
  fill('appearance', appMatch?.[1], 1200);

  const perMatch =
    /(?:^|\n)\s*(?:性格侧写|性格)[:：]\s*([^\n]+(?:\n(?![【<\n])[^\n]+)*)/.exec(text) ||
    /核心魅力[^：:\n]*[:：]\s*([^\n]+)/.exec(text);
  fill('personality', perMatch?.[1], 1200);

  const bgMatch =
    /(?:^|\n)\s*(?:身世背景|背景)[:：]\s*([^\n]+(?:\n(?![【<\n])[^\n]+)*)/.exec(text) ||
    /【履历档案】[^\n]*\n+([^\n]+(?:\n+[^\n【<]+){0,2})/.exec(text);
  fill('background', bgMatch?.[1], 1500);

  const abMatch = /(?:^|\n)\s*(?:核心能力|能力)[:：]\s*([^\n]+(?:\n(?![【<\n])[^\n]+)*)/.exec(text);
  fill('ability', abMatch?.[1], 1200);

  const limMatch = /(?:^|\n)\s*(?:限制与代价|限制|代价)[:：]\s*([^\n]+(?:\n(?![【<\n])[^\n]+)*)/.exec(text);
  fill('limit', limMatch?.[1], 1200);

  // 若全部五项设定仍为空，取条目正文前段作为建档侧写，确保可直接一键发布
  if (![spiritForm.appearance, spiritForm.personality, spiritForm.background, spiritForm.ability, spiritForm.limit].some(v => String(v || '').trim())) {
    const plain = text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
    fill('background', plain, 400);
  }
  return changed;
}

export async function renderStudio(container, { editWorkId = null, query }) {
  let existingWork = null;
  if (editWorkId) {
    try {
      existingWork = await api(`/api/works/${encodeURIComponent(editWorkId)}`);
    } catch (err) {
      container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
      return;
    }
  }

  let activeTab = query.get('tab') || (existingWork ? inferTabFromWork(existingWork) : 'spirit');
  if (!['spirit', 'art', 'file'].includes(activeTab)) activeTab = 'spirit';

  // 独立高清封面海报（最长边 1440px WebP，彻底解决用 256×256 小头像当海报发糊的问题）
  let customCover = '';

  // 状态模型：新建角色 + 随附角色世界书条目
  const spiritForm = {
    name: '',
    codename: '',
    angel: '',
    dress: '',
    powerTier: 'B-A',
    encounter: 's1',
    aliases: '',
    avatar: BUILTIN_AVATARS[0] ? `preset:${BUILTIN_AVATARS[0].key}` : '',
    appearance: '',
    personality: '',
    background: '',
    ability: '',
    limit: '',
    summary: '',
    intro: '',
  };
  let spiritEntries = [];

  let artItems = [];
  let artTitle = '';
  let artSummary = '';
  let artUploadKind = 'avatar';

  let parsedParts = [];
  let fileTitle = '';
  let fileSummary = '';
  let fileIntro = '';
  let wbMode = 'merge';
  let bookName = '';
  let changelog = '';

  // 若是更新已有作品，预填现有数据
  if (existingWork) {
    fileTitle = artTitle = existingWork.title;
    fileSummary = artSummary = spiritForm.summary = existingWork.summary || '';
    fileIntro = spiritForm.intro = existingWork.intro || '';
    wbMode = existingWork.wbMode || 'merge';
    bookName = existingWork.bookName || '';
    if (typeof existingWork.cover === 'string' && existingWork.cover.startsWith('/api/images/')) {
      customCover = existingWork.cover;
    }

    if (isSpiritWork(existingWork)) {
      const spPart = existingWork.parts.find(p => p.kind === 'spirit');
      if (spPart?.data) Object.assign(spiritForm, spPart.data);
      // 若旧版作品的 cover 恰好等于 256×256 小头像，允许作者重新上传独立高清海报
      if (customCover && spiritForm.avatar && customCover === `/api/images/${spiritForm.avatar}.webp`) {
        // 保留显示但标记可替换
      }
      spiritEntries = existingWork.parts
        .filter(p => p.kind === 'entry')
        .map(p => ({
          op: p.op || 'add',
          target_key: p.targetKey || null,
          target_alt: p.targetAlt || null,
          name: p.data?.name || p.name || '角色设定条目',
          strategyType: p.data?.strategy?.type === 'constant' ? 'constant' : 'selective',
          keysText: (p.data?.strategy?.keys || []).join(', '),
          content: p.data?.content || '',
          rawData: p.data || {},
          expanded: false,
        }));
    } else if (existingWork.parts.every(p => p.kind === 'avatar' || p.kind === 'cg')) {
      artItems = existingWork.parts.map(p => ({
        kind: p.kind,
        op: p.op,
        targetKey: p.targetKey,
        ...p.data,
        previewUrl: `/api/images/${p.data.image}.webp`,
      }));
    } else {
      parsedParts = existingWork.parts.map(p => ({
        checked: true,
        kind: p.kind,
        op: p.op,
        name: p.name,
        target_key: p.targetKey,
        target_alt: p.targetAlt,
        data: p.data,
      }));
    }
  }

  // 检查是否从角色卡开场页一键带草稿跳转（?from=card-spirit 或 ?from=card-save）
  const fromCard = query.get('from') || '';
  if (!existingWork && fromCard) {
    const incoming = await pullIncomingCardDraft();
    if (incoming?.type === 'spirit' && incoming.spirit) {
      activeTab = 'spirit';
      const s = incoming.spirit;
      Object.assign(spiritForm, {
        name: s.name || '',
        codename: s.codename || '',
        angel: s.angel || '',
        dress: s.dress || '',
        powerTier: s.powerTier || 'B-A',
        encounter: s.encounter || 's1',
        aliases: s.aliases || '',
        avatar: String(s.avatar || '').replace(/^avatar:/, '') || spiritForm.avatar,
        appearance: s.appearance || '',
        personality: s.personality || '',
        background: s.background || '',
        ability: s.ability || '',
        limit: s.limit || '',
      });
    } else if (incoming?.type === 'save' && incoming.save) {
      activeTab = 'file';
      fileTitle = incoming.save.name || '自定义开局存档';
      parsedParts = [
        {
          checked: true,
          kind: 'save',
          op: 'add',
          name: fileTitle,
          data: { name: fileTitle, draft: incoming.save.draft },
        },
      ];
    }
  }

  function renderCoverUploaderHtml({ hint = '推荐上传横版或竖版高清立绘/插画（最长边自动保留至 1440px 高清 WebP），不会再拿小头像拉伸充当海报。' } = {}) {
    return `
      <div class="ws-field">
        <label>封面海报（高清展示图 · 推荐）</label>
        <div class="ws-cover-uploader">
          <div class="ws-cover-thumb-box ${customCover ? 'has-img' : ''}">
            ${
              customCover
                ? `<img src="${esc(customCover)}" alt="封面海报预览">`
                : `<span>未传海报（默认配原画）</span>`
            }
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;flex:1;min-width:180px">
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <label class="btn" style="cursor:pointer;margin:0">
                <input type="file" data-cover-file accept="image/*" hidden>
                <span>${customCover ? '更换高清海报' : '上传高清海报'}</span>
              </label>
              ${customCover ? `<button type="button" class="btn" data-cover-clear>清除海报</button>` : ''}
            </div>
            <span style="font-size:12px;color:var(--ink-3);line-height:1.5">${esc(hint)}</span>
          </div>
        </div>
      </div>`;
  }

  function bindCoverUploaderEvents(root, { onAfterCoverUpload = null } = {}) {
    $('[data-cover-file]', root)?.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const user = await ensureAuth();
      if (!user) return;
      try {
        const uploaded = await uploadImageFile(file, 'cover');
        customCover = uploaded.url;
        if (onAfterCoverUpload) {
          await onAfterCoverUpload(file, uploaded);
        }
        toast(`高清封面海报已上传（${uploaded.width}×${uploaded.height}）`);
        draw();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('[data-cover-clear]', root)?.addEventListener('click', () => {
      customCover = '';
      draw();
    });
  }

  async function parseUploadedJsonFile(file) {
    const buf = await file.arrayBuffer();
    return api('/api/parse', {
      method: 'POST',
      body: buf,
      rawBody: true,
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name),
      },
    });
  }

  const draw = () => {
    const loggedInHint = authState.user
      ? `<span style="font-size:12.5px;color:var(--ink-3)">单次上限 ${authState.user.maxUploadMb || 20} MB</span>`
      : `<button type="button" class="btn" id="btnStudioLogin">先登录再发布</button>`;

    container.innerHTML = `
      <div class="ws-studio">
        <div class="ws-detail-nav">
          <a data-nav href="${esc(buildHref(existingWork ? `/w/${existingWork.id}` : '/'))}" class="ws-back">
            ${icon('back')}<span>${existingWork ? '返回作品' : '返回列表'}</span>
          </a>
          ${loggedInHint}
        </div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
          <div class="ws-tabs" role="tablist">
            <button type="button" data-st-tab="spirit" class="${activeTab === 'spirit' ? 'is-active' : ''}">新建角色（可带条目）</button>
            <button type="button" data-st-tab="art" class="${activeTab === 'art' ? 'is-active' : ''}">上传图包</button>
            <button type="button" data-st-tab="file" class="${activeTab === 'file' ? 'is-active' : ''}">导入世界书 / 文件</button>
          </div>
          ${
            activeTab === 'spirit'
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn" id="btnCopyAiSpec">${icon('copy')}<span>复制 AI 生成协议</span></button>
                  <button type="button" class="btn" id="btnPasteSpiritJson">粘贴 JSON 填入</button>
                </div>`
              : ''
          }
        </div>

        <div id="studioBody"></div>
      </div>`;

    $('#btnStudioLogin', container)?.addEventListener('click', async () => {
      await ensureAuth();
      draw();
    });

    $$('[data-st-tab]', container).forEach(btn => {
      btn.onclick = () => {
        activeTab = btn.dataset.stTab;
        draw();
      };
    });

    const body = $('#studioBody', container);
    if (activeTab === 'spirit') mountSpiritTab(body);
    else if (activeTab === 'art') mountArtTab(body);
    else mountFileTab(body);
  };

  function mountSpiritTab(root) {
    const presetOptions = BUILTIN_AVATARS.slice(0, 64)
      .map(a => {
        const val = `preset:${a.key}`;
        const label = `${a.roleName}${a.variant ? ` · ${a.variant}` : ''}`;
        return `<option value="${esc(val)}" ${spiritForm.avatar === val ? 'selected' : ''}>内置预设 · ${esc(label)}</option>`;
      })
      .join('');
    const customHashOpt = /^[0-9a-f]{64}$/i.test(spiritForm.avatar)
      ? `<option value="${esc(spiritForm.avatar)}" selected>已上传专属头像 (${esc(spiritForm.avatar.slice(0, 8))})</option>`
      : '';

    const entriesListHtml = spiritEntries.length
      ? spiritEntries
          .map(
            (en, idx) => `
          <div class="ws-companion-entry">
            <div class="ws-companion-head">
              <span class="ws-part-tag">${en.strategyType === 'constant' ? '常驻蓝灯' : '关键词触发'} · 条目</span>
              <input class="ws-input" style="height:30px;flex:1;min-width:140px" data-sp-en-idx="${idx}" data-sp-en-f="name" value="${esc(en.name)}" placeholder="条目名称（如：流萤）">
              <select class="ws-select" style="height:30px;width:auto" data-sp-en-idx="${idx}" data-sp-en-f="strategyType">
                <option value="constant" ${en.strategyType === 'constant' ? 'selected' : ''}>常驻生效</option>
                <option value="selective" ${en.strategyType === 'selective' ? 'selected' : ''}>关键词触发</option>
              </select>
              <button type="button" class="btn" style="height:28px;padding:0 9px;font-size:12px" data-sp-en-toggle="${idx}">${en.expanded ? '收起正文' : `编辑正文 (${en.content.length}字)`}</button>
              <button type="button" class="btn danger" style="height:28px;padding:0 9px;font-size:12px" data-sp-en-del="${idx}">移除</button>
            </div>
            ${
              en.strategyType === 'selective'
                ? `<div style="margin-top:8px">
                    <input class="ws-input" style="height:30px;font-size:12.5px" data-sp-en-idx="${idx}" data-sp-en-f="keysText" value="${esc(en.keysText)}" placeholder="触发关键词（逗号分隔，如：流萤, 萨姆, 熔火骑士）">
                  </div>`
                : ''
            }
            ${
              en.expanded
                ? `<div style="margin-top:8px">
                    <textarea class="ws-textarea" style="min-height:160px;font-family:var(--mono);font-size:12.5px" data-sp-en-idx="${idx}" data-sp-en-f="content" placeholder="在此粘贴角色的详细性格、说话语气、声部台词与背景履历…">${esc(en.content)}</textarea>
                  </div>`
                : ''
            }
          </div>`,
          )
          .join('')
      : `<div style="font-size:12.5px;color:var(--ink-3);padding:6px 2px">尚未附带世界书条目。上传单条目 JSON（如 <code>流萤.json</code>）或新建条目后，玩家导入该角色时会同时把角色建档与世界书条目一并装进卡里，保证聊天中有完整性格与台词细节。</div>`;

    root.innerHTML = `
      <div class="ws-studio-split">
        <form id="spiritFormEl" class="ws-panel">
          ${renderCoverUploaderHtml({
            hint: '用于工坊卡片与详情页大图展示（1440px 高清）。若你尚未上传方形头像，上传海报时还会自动帮你裁好一张清晰头像。',
          })}

          <div class="ws-field">
            <label>角色方形头像（256×256，用于酒馆聊天框、小手机与生命树节点）</label>
            <div style="display:flex;gap:8px;align-items:center">
              <select class="ws-select" name="avatar" style="flex:1">${customHashOpt}${presetOptions}</select>
              <label class="btn" style="cursor:pointer;margin:0">
                <input type="file" id="spiritAvatarFile" accept="image/*" hidden>
                <span>单独上传头像</span>
              </label>
            </div>
          </div>

          <div class="ws-companion-box">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
              <div>
                <div style="font-weight:600;font-size:13.5px">随角色附带世界书条目（推荐 · 共 ${spiritEntries.length} 条）</div>
                <div style="font-size:12px;color:var(--ink-3)">可直接导入酒馆单条目/多条目世界书 JSON，并自动提取空白建档信息</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <label class="btn" style="cursor:pointer;margin:0;height:30px;padding:0 11px;font-size:12.5px">
                  <input type="file" id="spiritEntryJsonInput" accept=".json,application/json" multiple hidden>
                  <span>导入条目 JSON</span>
                </label>
                <button type="button" class="btn" id="btnAddBlankEntry" style="height:30px;padding:0 11px;font-size:12.5px">+ 手写条目</button>
              </div>
            </div>

            ${entriesListHtml}

            ${
              spiritEntries.length
                ? `<div class="ws-row-2" style="margin-top:10px">
                    <div class="ws-field">
                      <label>随附世界书挂载方式</label>
                      <select id="spiritWbModeSel" class="ws-select">
                        <option value="merge" ${wbMode === 'merge' ? 'selected' : ''}>并入角色主世界书（推荐，导入即生效）</option>
                        <option value="separate" ${wbMode === 'separate' ? 'selected' : ''}>新建独立世界书并绑定</option>
                      </select>
                    </div>
                    ${
                      wbMode === 'separate'
                        ? `<div class="ws-field"><label>独立世界书名称</label><input id="spiritBookNameInp" class="ws-input" maxlength="64" value="${esc(bookName || `约战工坊·${spiritForm.name || '角色设定'}`)}"></div>`
                        : '<div></div>'
                    }
                  </div>`
                : ''
            }
          </div>

          <div class="ws-row-2">
            <div class="ws-field">
              <label>角色姓名 *</label>
              <input class="ws-input" name="name" maxlength="24" placeholder="如：流萤（勿与原作精灵重名）" value="${esc(spiritForm.name)}" required>
            </div>
            <div class="ws-field">
              <label>识别代号</label>
              <input class="ws-input" name="codename" maxlength="32" placeholder="如：Molten Knight · 熔火骑士" value="${esc(spiritForm.codename)}">
            </div>
          </div>

          <div class="ws-row-2">
            <div class="ws-field">
              <label>显现天使</label>
              <input class="ws-input" name="angel" maxlength="48" placeholder="如：焚天炽铠（萨姆）" value="${esc(spiritForm.angel)}">
            </div>
            <div class="ws-field">
              <label>神威灵装</label>
              <input class="ws-input" name="dress" maxlength="80" placeholder="如：神威灵装·十一番" value="${esc(spiritForm.dress)}">
            </div>
          </div>

          <div class="ws-row-2">
            <div class="ws-field">
              <label>灵力阶位</label>
              <select class="ws-select" name="powerTier">
                ${POWER_TIERS.map(t => `<option value="${esc(t)}" ${spiritForm.powerTier === t ? 'selected' : ''}>${t ? `${t} 阶` : '不指定'}</option>`).join('')}
              </select>
            </div>
            <div class="ws-field">
              <label>推荐登场阶段</label>
              <select class="ws-select" name="encounter">
                <option value="s1" ${spiritForm.encounter === 's1' ? 'selected' : ''}>早期相遇</option>
                <option value="s2" ${spiritForm.encounter === 's2' ? 'selected' : ''}>中期介入</option>
                <option value="s3" ${spiritForm.encounter === 's3' ? 'selected' : ''}>后期终局</option>
              </select>
            </div>
          </div>

          <div class="ws-field">
            <label>外貌特征（开场建档展示）</label>
            <textarea class="ws-textarea" name="appearance" placeholder="发色、瞳色、常服与灵装视觉细节…">${esc(spiritForm.appearance)}</textarea>
          </div>

          <div class="ws-field">
            <label>性格侧写</label>
            <textarea class="ws-textarea" name="personality" placeholder="说话语气、日常反差、对待人类的态度…">${esc(spiritForm.personality)}</textarea>
          </div>

          <div class="ws-field">
            <label>身世背景与相遇契机</label>
            <textarea class="ws-textarea" name="background" placeholder="现界原因、过往经历、在天宫市的活动轨迹…">${esc(spiritForm.background)}</textarea>
          </div>

          <div class="ws-row-2">
            <div class="ws-field">
              <label>核心能力</label>
              <textarea class="ws-textarea" name="ability" placeholder="天使权能与战斗表现…">${esc(spiritForm.ability)}</textarea>
            </div>
            <div class="ws-field">
              <label>限制与代价</label>
              <textarea class="ws-textarea" name="limit" placeholder="反转风险、消耗或弱点…">${esc(spiritForm.limit)}</textarea>
            </div>
          </div>

          <div class="ws-field">
            <label>列表简介（可选）</label>
            <input class="ws-input" name="summary" maxlength="120" placeholder="一句话展示在工坊卡片上" value="${esc(spiritForm.summary)}">
          </div>

          ${
            existingWork
              ? `<div class="ws-field"><label>更新说明</label><input class="ws-input" id="spiritChangelog" maxlength="200" value="${esc(changelog)}"></div>`
              : ''
          }

          <button type="submit" class="btn primary" style="height:38px">
            ${existingWork ? `发布 v${existingWork.version + 1} 更新` : `立即发布角色${spiritEntries.length ? `（含 ${spiritEntries.length} 条世界书）` : ''}`}
          </button>
        </form>

        <div style="position:sticky;top:72px;display:flex;flex-direction:column;gap:12px">
          ${
            customCover
              ? `<div class="ws-panel" style="padding:12px">
                  <div style="font-size:12px;color:var(--ink-3);margin-bottom:6px">首页画廊海报预览</div>
                  <div class="ws-card-media" style="border-radius:var(--r-sm);border:1px solid var(--line)">
                    <img class="ws-cover-img" src="${esc(customCover)}" alt="封面预览">
                  </div>
                </div>`
              : ''
          }
          <div id="spiritLivePreview">${renderSpiritDossier(spiritForm, customCover)}</div>
        </div>
      </div>`;

    bindCoverUploaderEvents(root, {
      async onAfterCoverUpload(file) {
        // 若用户尚未上传独立头像（仍为内置预设），顺手从高清立绘自动裁一张 256×256 方形头像
        if (!/^[0-9a-f]{64}$/i.test(spiritForm.avatar)) {
          try {
            const avUp = await uploadImageFile(file, 'avatar');
            spiritForm.avatar = avUp.hash;
          } catch {}
        }
      },
    });

    const formEl = $('#spiritFormEl', root);
    formEl.addEventListener('input', e => {
      const t = e.target;
      if (t.name && t.name in spiritForm) {
        spiritForm[t.name] = t.value;
        $('#spiritLivePreview', root).innerHTML = renderSpiritDossier(spiritForm, customCover);
      }
    });

    $('#spiritAvatarFile', root)?.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const user = await ensureAuth();
      if (!user) return;
      try {
        const uploaded = await uploadImageFile(file, 'avatar');
        spiritForm.avatar = uploaded.hash;
        // 若用户尚未单独上传封面海报且原图分辨率足够（≥ 360px），自动从原图另存一份高清海报，杜绝用 256×256 缩略图拉伸当封面！
        if (!customCover && (uploaded.naturalWidth >= 360 || uploaded.naturalHeight >= 360)) {
          try {
            const hiCover = await uploadImageFile(file, 'cover');
            customCover = hiCover.url;
          } catch {}
        }
        toast('头像已裁切并上传');
        draw();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // 导入角色世界书条目 JSON（支持单条目如 流萤.json 或多条目世界书）
    $('#spiritEntryJsonInput', root)?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      const user = await ensureAuth();
      if (!user) return;
      let addedCount = 0;
      let autoFilled = false;

      for (const f of files) {
        try {
          const res = await parseUploadedJsonFile(f);
          const list = res.items || res.parts || [];
          const entryItems = list.filter(p => p.kind === 'entry' && p.data);
          const spiritItems = list.filter(p => p.kind === 'spirit' && p.data);

          for (const spItem of spiritItems) {
            for (const k of ['name', 'codename', 'angel', 'dress', 'powerTier', 'encounter', 'aliases', 'appearance', 'personality', 'background', 'ability', 'limit']) {
              if (spItem.data[k] && !spiritForm[k]) spiritForm[k] = spItem.data[k];
            }
          }

          for (const item of entryItems) {
            const d = item.data;
            if (autoFillSpiritFromEntry(spiritForm, d)) autoFilled = true;
            const existIdx = spiritEntries.findIndex(x => x.name === d.name);
            const entryModel = {
              op: item.op || 'add',
              target_key: item.target_key || null,
              target_alt: item.target_alt || null,
              name: d.name || '角色设定条目',
              strategyType: d.strategy?.type === 'constant' ? 'constant' : 'selective',
              keysText: (d.strategy?.keys || []).join(', '),
              content: d.content || '',
              rawData: d,
              expanded: false,
            };
            if (existIdx >= 0) spiritEntries[existIdx] = entryModel;
            else spiritEntries.push(entryModel);
            addedCount++;
          }
          if (!entryItems.length && !spiritItems.length) {
            toast(`${f.name} 中未找到可用的世界书条目`, 'error');
          }
        } catch (err) {
          toast(`${f.name}: ${err.message}`, 'error');
        }
      }

      if (addedCount > 0) {
        toast(`已附带 ${addedCount} 条角色世界书${autoFilled ? '，并自动填入空白建档项' : ''}`);
        draw();
      }
    });

    $('#btnAddBlankEntry', root)?.addEventListener('click', () => {
      const defName = spiritForm.name ? `[角色] ${spiritForm.name}` : '[角色] 新建角色设定';
      spiritEntries.push({
        op: 'add',
        target_key: null,
        target_alt: null,
        name: defName,
        strategyType: 'constant',
        keysText: spiritForm.name || '',
        content: '',
        rawData: {},
        expanded: true,
      });
      draw();
    });

    $$('[data-sp-en-toggle]', root).forEach(btn => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.spEnToggle);
        if (spiritEntries[idx]) {
          spiritEntries[idx].expanded = !spiritEntries[idx].expanded;
          draw();
        }
      };
    });

    $$('[data-sp-en-del]', root).forEach(btn => {
      btn.onclick = () => {
        spiritEntries.splice(Number(btn.dataset.spEnDel), 1);
        draw();
      };
    });

    $$('[data-sp-en-idx]', root).forEach(el => {
      const handler = () => {
        const item = spiritEntries[Number(el.dataset.spEnIdx)];
        if (!item) return;
        const field = el.dataset.spEnF;
        item[field] = el.value;
        if (field === 'strategyType') draw();
      };
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', handler);
    });

    $('#spiritWbModeSel', root)?.addEventListener('change', e => {
      wbMode = e.target.value;
      draw();
    });
    $('#spiritBookNameInp', root)?.addEventListener('input', e => {
      bookName = e.target.value;
    });

    $('#btnCopyAiSpec', container)?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(buildAiPrompt('spirit'));
        toast('已复制 AI 生成协议，发给任意 AI 即可生成角色 JSON');
      } catch {
        toast('复制失败，请检查剪贴板权限', 'error');
      }
    });

    $('#btnPasteSpiritJson', container)?.addEventListener('click', () => {
      const raw = prompt('粘贴 AI 输出的角色 JSON 或单条世界书 JSON：');
      if (!raw) return;
      try {
        const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        const obj = JSON.parse(cleaned);
        // 兼容直接粘贴流萤.json 这类世界书条目 JSON
        if (obj.entries && typeof obj.entries === 'object') {
          const list = Array.isArray(obj.entries) ? obj.entries : Object.values(obj.entries);
          for (const eItem of list) {
            if (!eItem || typeof eItem !== 'object') continue;
            const entryObj = {
              name: eItem.comment || eItem.name || '角色设定',
              content: eItem.content || '',
            };
            autoFillSpiritFromEntry(spiritForm, entryObj);
            spiritEntries.push({
              op: 'add',
              target_key: null,
              target_alt: null,
              name: entryObj.name,
              strategyType: eItem.constant ? 'constant' : 'selective',
              keysText: (eItem.key || eItem.keys || []).join(', '),
              content: entryObj.content,
              rawData: {},
              expanded: false,
            });
          }
          toast('已从世界书 JSON 导入条目并填入角色设定');
          draw();
          return;
        }
        const sp = obj.parts?.[0]?.data || obj.spirit || obj;
        for (const k of ['name', 'codename', 'angel', 'dress', 'powerTier', 'encounter', 'aliases', 'appearance', 'personality', 'background', 'ability', 'limit']) {
          if (sp[k] != null) spiritForm[k] = String(sp[k]);
        }
        if (obj.summary) spiritForm.summary = String(obj.summary);
        toast('已填入角色设定');
        draw();
      } catch {
        toast('JSON 格式无法识别，请确认复制完整', 'error');
      }
    });

    formEl.addEventListener('submit', async e => {
      e.preventDefault();
      const user = await ensureAuth();
      if (!user) return;

      const validEntries = spiritEntries.filter(en => String(en.content || '').trim());
      if (validEntries.length) {
        autoFillSpiritFromEntry(spiritForm, validEntries[0]);
      }

      const title = spiritForm.codename ? `${spiritForm.name} 〈${spiritForm.codename}〉` : spiritForm.name;
      const parts = [{ kind: 'spirit', op: 'add', data: { ...spiritForm } }];

      for (const en of validEntries) {
        const keys = String(en.keysText || '')
          .split(/[,，、\n]+/)
          .map(s => s.trim())
          .filter(Boolean);
        if (en.strategyType === 'selective' && !keys.length && spiritForm.name) {
          keys.push(spiritForm.name);
        }
        parts.push({
          kind: 'entry',
          op: en.op || 'add',
          target_key: en.op && en.op !== 'add' ? en.target_key : null,
          target_alt: en.op && en.op !== 'add' ? en.target_alt : null,
          data: {
            ...(en.rawData || {}),
            name: String(en.name || `[角色] ${spiritForm.name}`).trim(),
            enabled: true,
            strategy: {
              ...(en.rawData?.strategy || {}),
              type: en.strategyType === 'constant' ? 'constant' : 'selective',
              keys,
            },
            position: en.rawData?.position || { type: 'before_character_definition', order: 100 },
            content: en.content,
          },
        });
      }

      const payload = {
        title,
        summary:
          spiritForm.summary ||
          [spiritForm.angel, spiritForm.dress, validEntries.length ? `附 ${validEntries.length} 条角色世界书` : ''].filter(Boolean).join(' · '),
        intro: spiritForm.intro || '',
        cover: customCover || (/^[0-9a-f]{64}$/i.test(spiritForm.avatar) ? spiritForm.avatar : null),
        wbMode: validEntries.length ? wbMode : 'merge',
        bookName: validEntries.length && wbMode === 'separate' ? (bookName || `约战工坊·${spiritForm.name}`).trim() : null,
        changelog: $('#spiritChangelog', root)?.value || '',
        revision: existingWork?.revision,
        parts,
      };
      await submitWork(payload, existingWork);
    });
  }

  function mountArtTab(root) {
    const roleDatalist = BUILTIN_SPIRITS.map(s => `<option value="${esc(s.name)}"></option>`).join('');
    const builtinRoleSet = new Set(BUILTIN_SPIRITS.map(s => s.name));

    root.innerHTML = `
      <datalist id="dalRoleList">${roleDatalist}</datalist>
      <div class="ws-panel">
        <div class="ws-row-2">
          <div class="ws-field">
            <label>图包标题 *</label>
            <input id="artTitleInp" class="ws-input" maxlength="80" placeholder="如：时崎狂三 · 私服与约会插画集" value="${esc(artTitle)}">
          </div>
          <div class="ws-field">
            <label>上传模式（自动转 WebP 省流格式）</label>
            <select id="artKindSel" class="ws-select">
              <option value="avatar" ${artUploadKind === 'avatar' ? 'selected' : ''}>方形头像（256×256，用于聊天与手机头像）</option>
              <option value="cg" ${artUploadKind === 'cg' ? 'selected' : ''}>正文插画（CG，随好感阶段在正文中演出）</option>
              <option value="sp" ${artUploadKind === 'sp' ? 'selected' : ''}>小手机相册动态图（SP，出现在角色朋友圈与相册）</option>
            </select>
          </div>
        </div>

        ${renderCoverUploaderHtml({
          hint: '头像包建议单独传一张高清横图/立绘做封面海报；若图包内含高清插画（CG），未传海报时会自动选用首张高清插画。',
        })}

        <label class="ws-dropzone" id="artDropzone">
          <input type="file" id="artFileInput" accept="image/*" multiple hidden>
          <div style="font-weight:500;margin-bottom:4px">点击或拖拽图片到此处批量添加</div>
          <div style="font-size:12.5px;color:var(--ink-3)">支持 PNG / JPG / WebP，浏览器本地自动裁切压缩后上传</div>
        </label>

        <div id="artItemsList" style="display:flex;flex-direction:column;gap:10px">
          ${artItems
            .map(
              (it, idx) => `
            <div class="ws-part-row" style="border:1px solid var(--line);border-radius:var(--r-sm);background:var(--bg-1)">
              <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">
                <img src="${esc(it.previewUrl)}" alt="" style="width:68px;height:68px;border-radius:6px;object-fit:cover;flex-shrink:0">
                <div style="flex:1;min-width:200px;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px">
                  <input class="ws-input" list="dalRoleList" data-art-idx="${idx}" data-art-f="roleName" placeholder="角色姓名 *" value="${esc(it.roleName || '')}">
                  ${
                    it.kind === 'avatar'
                      ? `<input class="ws-input" data-art-idx="${idx}" data-art-f="variant" placeholder="变体名（留空可替换默认）" value="${esc(it.variant || '')}">
                         <select class="ws-select" data-art-idx="${idx}" data-art-f="op">
                           <option value="add" ${it.op === 'add' ? 'selected' : ''}>作为新候选头像</option>
                           <option value="replace" ${it.op === 'replace' ? 'selected' : ''}>替换原作默认头像</option>
                         </select>`
                      : `<input class="ws-input" data-art-idx="${idx}" data-art-f="title" placeholder="插画标题 *" value="${esc(it.title || '')}">
                         <select class="ws-select" data-art-idx="${idx}" data-art-f="stageMin">
                           ${ROMANCE_STAGES.map(s => `<option value="${s}" ${it.stageMin === s ? 'selected' : ''}>解锁：${s}</option>`).join('')}
                         </select>
                         <select class="ws-select" data-art-idx="${idx}" data-art-f="rating">
                           <option value="safe" ${it.rating === 'safe' ? 'selected' : ''}>日常全年龄</option>
                           <option value="ecchi" ${it.rating === 'ecchi' ? 'selected' : ''}>微醺亲密（默认模糊）</option>
                           <option value="nsfw" ${it.rating === 'nsfw' ? 'selected' : ''}>深度亲密（默认模糊）</option>
                         </select>
                         <input class="ws-input" data-art-idx="${idx}" data-art-f="cue" placeholder="画面触发情境描述" value="${esc(it.cue || '')}">`
                  }
                </div>
                <button type="button" class="btn danger" data-art-del="${idx}" style="height:30px;padding:0 10px">移除</button>
              </div>
            </div>`,
            )
            .join('')}
        </div>

        <div class="ws-field">
          <label>列表简介（可选）</label>
          <input id="artSumInp" class="ws-input" maxlength="120" value="${esc(artSummary)}" placeholder="简要说明包含哪些角色的头像或插画">
        </div>

        <button type="button" class="btn primary" id="btnPublishArt" style="height:38px" ${artItems.length ? '' : 'disabled'}>
          ${existingWork ? `发布 v${existingWork.version + 1} 更新` : `发布图包（${artItems.length} 张）`}
        </button>
      </div>`;

    bindCoverUploaderEvents(root);

    $('#artTitleInp', root).oninput = e => {
      artTitle = e.target.value;
    };
    $('#artSumInp', root).oninput = e => {
      artSummary = e.target.value;
    };
    $('#artKindSel', root).onchange = e => {
      artUploadKind = e.target.value;
    };

    const handleFiles = async fileList => {
      const files = Array.from(fileList || []).filter(f => f.type.startsWith('image/'));
      if (!files.length) return;
      const user = await ensureAuth();
      if (!user) return;
      for (const f of files) {
        try {
          const serverKind = artUploadKind === 'avatar' ? 'avatar' : 'cg';
          const up = await uploadImageFile(f, serverKind);
          if (serverKind === 'avatar' && !customCover && (up.naturalWidth >= 360 || up.naturalHeight >= 360)) {
            try {
              const hiCover = await uploadImageFile(f, 'cover');
              customCover = hiCover.url;
            } catch {}
          }
          const baseName = f.name.replace(/\.[^.]+$/, '');
          const hitSpirit = BUILTIN_SPIRITS.find(s => baseName.includes(s.name));
          const roleName = hitSpirit ? hitSpirit.name : BUILTIN_SPIRITS[3]?.name || '时崎狂三';
          if (artUploadKind === 'avatar') {
            artItems.push({
              kind: 'avatar',
              op: 'add',
              roleName,
              variant: hitSpirit ? baseName.replace(hitSpirit.name, '').replace(/^[-_·\s]+/, '').slice(0, 16) : baseName.slice(0, 16),
              image: up.hash,
              previewUrl: up.url,
            });
          } else {
            artItems.push({
              kind: 'cg',
              subKind: artUploadKind,
              op: 'add',
              roleName,
              title: baseName.slice(0, 28) || '约会留影',
              stageMin: '心动',
              rating: 'safe',
              cue: baseName.slice(0, 80),
              image: up.hash,
              width: up.width,
              height: up.height,
              previewUrl: up.url,
            });
          }
        } catch (err) {
          toast(`${f.name}: ${err.message}`, 'error');
        }
      }
      if (!artTitle && artItems[0]) {
        artTitle = `${artItems[0].roleName} · 图包 (${artItems.length}P)`;
      }
      draw();
    };

    $('#artFileInput', root).onchange = e => handleFiles(e.target.files);
    const dz = $('#artDropzone', root);
    dz.ondragover = e => {
      e.preventDefault();
      dz.classList.add('is-drag');
    };
    dz.ondragleave = () => dz.classList.remove('is-drag');
    dz.ondrop = e => {
      e.preventDefault();
      dz.classList.remove('is-drag');
      handleFiles(e.dataTransfer?.files);
    };

    $$('[data-art-idx]', root).forEach(el => {
      el.oninput = el.onchange = () => {
        const item = artItems[Number(el.dataset.artIdx)];
        if (item) item[el.dataset.artF] = el.value;
      };
    });
    $$('[data-art-del]', root).forEach(btn => {
      btn.onclick = () => {
        artItems.splice(Number(btn.dataset.artDel), 1);
        draw();
      };
    });

    $('#btnPublishArt', root).onclick = async () => {
      const user = await ensureAuth();
      if (!user) return;
      if (!artTitle.trim()) {
        toast('请填写图包标题', 'error');
        return;
      }
      const parts = artItems.map(it => {
        if (it.kind === 'avatar') {
          const isReplace = it.op === 'replace' && builtinRoleSet.has(it.roleName);
          return {
            kind: 'avatar',
            op: isReplace ? 'replace' : 'add',
            target_key: isReplace ? `${it.roleName}|` : null,
            data: {
              roleName: it.roleName,
              variant: isReplace ? '' : it.variant || '',
              image: it.image,
            },
          };
        }
        return {
          kind: 'cg',
          op: 'add',
          data: {
            roleName: it.roleName,
            title: it.title || '新插画',
            kind: it.subKind === 'sp' ? 'sp' : 'cg',
            stageMin: it.stageMin || '相识',
            rating: it.rating || 'safe',
            cue: it.cue || it.title || '',
            image: it.image,
            width: it.width,
            height: it.height,
          },
        };
      });

      const firstCg = artItems.find(it => it.kind === 'cg');
      await submitWork(
        {
          title: artTitle.trim(),
          summary: artSummary.trim(),
          cover: customCover || firstCg?.image || artItems[0]?.image || null,
          revision: existingWork?.revision,
          parts,
        },
        existingWork,
      );
    };
  }

  function mountFileTab(root) {
    const hasEntries = parsedParts.some(p => p.kind === 'entry' && p.checked !== false);

    root.innerHTML = `
      <div class="ws-panel">
        <label class="ws-dropzone" id="fileDropzone">
          <input type="file" id="pkgFileInput" accept=".json,.png,application/json,image/png" multiple hidden>
          <div style="font-weight:500;margin-bottom:4px">拖入或选择 .json / .png 文件（支持单条世界书 JSON、多文件累加导入）</div>
          <div style="font-size:12.5px;color:var(--ink-3)">支持：单条目/多条目世界书 JSON（如 流萤.json）、酒馆助手脚本 JSON、正则 JSON、开局存档 JSON、或整张角色卡 JSON/PNG</div>
        </label>

        ${
          parsedParts.length
            ? `
          <div class="ws-row-2">
            <div class="ws-field">
              <label>作品标题 *</label>
              <input id="fileTitleInp" class="ws-input" maxlength="80" value="${esc(fileTitle)}">
            </div>
            <div class="ws-field">
              <label>列表简介</label>
              <input id="fileSumInp" class="ws-input" maxlength="140" value="${esc(fileSummary)}" placeholder="简要说明包含的条目、改动点或玩法">
            </div>
          </div>

          ${renderCoverUploaderHtml()}

          ${
            hasEntries
              ? `<div class="ws-row-2">
                  <div class="ws-field">
                    <label>世界书挂载方式</label>
                    <select id="wbModeSel" class="ws-select">
                      <option value="merge" ${wbMode === 'merge' ? 'selected' : ''}>并入角色主世界书（推荐，开箱即生效）</option>
                      <option value="separate" ${wbMode === 'separate' ? 'selected' : ''}>新建独立世界书并附加到本卡</option>
                    </select>
                  </div>
                  ${
                    wbMode === 'separate'
                      ? `<div class="ws-field"><label>独立世界书名称</label><input id="wbBookNameInp" class="ws-input" maxlength="64" value="${esc(bookName || `约战工坊·${fileTitle}`)}"></div>`
                      : '<div></div>'
                  }
                </div>`
              : ''
          }

          <div class="ws-field">
            <label>详细介绍（可选）</label>
            <textarea id="fileIntroInp" class="ws-textarea" placeholder="适用路线、触发关键词或注意事项…">${esc(fileIntro)}</textarea>
          </div>

          <div class="ws-parts-box">
            <div class="ws-parts-bar" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <span>已载入 ${parsedParts.length} 个部件（可继续拖入文件追加，取消勾选可排除不需要发布的项）</span>
              <button type="button" class="btn" id="btnClearParsed" style="height:26px;padding:0 10px;font-size:12px">清空重选</button>
            </div>
            ${parsedParts
              .map(
                (p, i) => `
              <label class="ws-part-row" style="cursor:pointer">
                <div class="ws-part-line">
                  <input type="checkbox" data-parse-idx="${i}" ${p.checked !== false ? 'checked' : ''}>
                  <span class="ws-part-tag">${esc(OP_LABEL[p.op] || p.op)} · ${esc(KIND_LABEL[p.kind] || p.kind)}</span>
                  <span class="ws-part-name">${esc(p.name)}</span>
                </div>
              </label>`,
              )
              .join('')}
          </div>

          ${
            existingWork
              ? `<div class="ws-field"><label>版本更新说明</label><input id="fileChangelogInp" class="ws-input" maxlength="200" value="${esc(changelog)}"></div>`
              : ''
          }

          <button type="button" class="btn primary" id="btnPublishFile" style="height:38px">
            ${existingWork ? `发布 v${existingWork.version + 1} 更新` : '立即发布'}
          </button>`
            : ''
        }
      </div>`;

    if (parsedParts.length) {
      bindCoverUploaderEvents(root);
    }

    const uploadAndParseFiles = async fileList => {
      const files = Array.from(fileList || []);
      if (!files.length) return;
      const user = await ensureAuth();
      if (!user) return;
      let totalAdded = 0;

      for (const file of files) {
        try {
          const res = await parseUploadedJsonFile(file);
          const incoming = (res.items || res.parts || []).map(p => ({ ...p, checked: p.selected !== false }));
          if (!incoming.length) {
            toast(
              res.unchangedSkipped > 0
                ? `「${file.name}」与当前原版内容完全一致，没有新增或修改项`
                : `「${file.name}」中没有检测到可导入部件`,
              'error',
            );
            continue;
          }
          for (const item of incoming) {
            const dupIdx = parsedParts.findIndex(x => x.kind === item.kind && x.name === item.name);
            if (dupIdx >= 0) parsedParts[dupIdx] = item;
            else parsedParts.push(item);
            totalAdded++;
          }
          if (!fileTitle) fileTitle = res.suggestedTitle || file.name.replace(/\.[^.]+$/, '');
          if (!fileSummary && res.suggestedSummary) fileSummary = res.suggestedSummary;
        } catch (err) {
          toast(`${file.name}: ${err.message}`, 'error');
        }
      }

      if (totalAdded > 0) {
        toast(`已识别 ${totalAdded} 个部件`);
        draw();
      }
    };

    $('#pkgFileInput', root).onchange = e => uploadAndParseFiles(e.target.files);
    const dz = $('#fileDropzone', root);
    dz.ondragover = e => {
      e.preventDefault();
      dz.classList.add('is-drag');
    };
    dz.ondragleave = () => dz.classList.remove('is-drag');
    dz.ondrop = e => {
      e.preventDefault();
      dz.classList.remove('is-drag');
      uploadAndParseFiles(e.dataTransfer?.files);
    };

    $('#btnClearParsed', root)?.addEventListener('click', () => {
      parsedParts = [];
      draw();
    });

    $('#fileTitleInp', root)?.addEventListener('input', e => (fileTitle = e.target.value));
    $('#fileSumInp', root)?.addEventListener('input', e => (fileSummary = e.target.value));
    $('#fileIntroInp', root)?.addEventListener('input', e => (fileIntro = e.target.value));
    $('#fileChangelogInp', root)?.addEventListener('input', e => (changelog = e.target.value));
    $('#wbBookNameInp', root)?.addEventListener('input', e => (bookName = e.target.value));
    $('#wbModeSel', root)?.addEventListener('change', e => {
      wbMode = e.target.value;
      draw();
    });

    $$('[data-parse-idx]', root).forEach(chk => {
      chk.onchange = () => {
        parsedParts[Number(chk.dataset.parseIdx)].checked = chk.checked;
      };
    });

    $('#btnPublishFile', root)?.addEventListener('click', async () => {
      const user = await ensureAuth();
      if (!user) return;
      const chosen = parsedParts.filter(p => p.checked !== false);
      if (!chosen.length) {
        toast('请至少保留一个部件', 'error');
        return;
      }
      if (!fileTitle.trim()) {
        toast('请填写作品标题', 'error');
        return;
      }
      await submitWork(
        {
          title: fileTitle.trim(),
          summary: fileSummary.trim(),
          intro: fileIntro.trim(),
          cover: customCover || null,
          wbMode,
          bookName: wbMode === 'separate' ? bookName.trim() : null,
          changelog,
          revision: existingWork?.revision,
          parts: chosen.map(p => ({
            kind: p.kind,
            op: p.op,
            target_key: p.target_key ?? p.targetKey ?? null,
            target_alt: p.target_alt ?? p.targetAlt ?? null,
            data: p.data,
          })),
        },
        existingWork,
      );
    });
  }

  draw();
}

async function submitWork(payload, existingWork) {
  try {
    if (existingWork) {
      await api(`/api/works/${encodeURIComponent(existingWork.id)}/versions`, { method: 'POST', body: payload });
      toast(`已更新至 v${existingWork.version + 1}`);
      navigate(`/w/${existingWork.id}`);
    } else {
      const res = await api('/api/works', { method: 'POST', body: payload });
      toast('发布成功');
      navigate(`/w/${res.id}`);
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function pullIncomingCardDraft() {
  if (embedded) {
    try {
      const d = await callHost('takePublishDraft');
      if (d) return d;
    } catch {}
  }
  try {
    const raw = sessionStorage.getItem('dal_preview_publish_draft');
    if (raw) {
      sessionStorage.removeItem('dal_preview_publish_draft');
      return JSON.parse(raw);
    }
  } catch {}
  return null;
}
