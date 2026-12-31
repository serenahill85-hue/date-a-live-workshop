// 发布与版本更新工作台。角色、图包、组合共用草稿、试装和发布流程。
import { $, $$, esc, icon, toast, actionDialog } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { authState, ensureAuth } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { studioMedia, normalizeSubmission } from '../lib/studio-media.js';
import { studioDrafts } from '../lib/studio-draft.js';
import { localFileParser } from '../lib/studio-file.js';
import { editableKinds, createPart, partEditor, bindPartEditors, audioOptions } from './part-editor.js';
import { buildHref, navigate } from '../lib/router.js';
import { renderSpiritDossier } from './work.js';
import { BUILTIN_AVATARS, BUILTIN_SPIRITS } from '/shared/card-catalog.js';
import { COMMON_TAGS, KIND_LABEL, partName, OP_LABEL, POWER_TIERS, ROMANCE_STAGES, INVERSE_FIELDS, INVERSE_TIERS, normalizeInverse } from '/shared/parts.js';
import { buildAiPrompt } from '/shared/ai-protocol.js';

const INVERSE_INPUTS = [...Object.keys(INVERSE_FIELDS), 'startForm', 'inversePowerTier'];
const SPIRIT_INPUTS = ['name', 'codename', 'angel', 'dress', 'powerTier', 'encounter', 'aliases', 'appearance', 'personality', 'background', 'ability', 'limit', ...INVERSE_INPUTS];

function isSpiritWork(w) {
  // 简表只能无损表示一位角色、可选的同名默认头像和普通新增条目。
  const [first, ...rest] = w?.parts || [];
  if (first?.kind !== 'spirit' || !first.data) return false;
  return rest.every((p,i) => {
    if (!p.data || (p.op && p.op !== 'add')) return false;
    if (p.kind === 'avatar') return i === 0 && p.data.roleName === first.data.name &&
      p.data.image === first.data.avatar && p.data.variant === '默认';
    return p.kind === 'entry' && p.data.content?.trim() && ['constant','selective'].includes(p.data.strategy?.type);
  });
}

function targetFields(p) {
  return {
    targetKey:p.targetKey ?? p.target_key, targetAlt:p.targetAlt ?? p.target_alt,
    targetName:p.targetName ?? p.target_name, targetHash:p.targetHash ?? p.target_hash,
  };
}

function inferTabFromWork(w) {
  if (isSpiritWork(w)) return 'spirit';
  if (w.parts.every(p => p.kind === 'avatar' || p.kind === 'cg')) return 'art';
  return 'file';
}

function inferRoleNameFromEntry(entryName, entryContent = '') {
  const rawTitle = String(entryName || '').trim();
  const hasRoleTag = /^\[角色\]/.test(rawTitle);
  const stripped = rawTitle
    .replace(/^(?:\[[^\]]+\]\s*)+/, '')
    .replace(/\s*[·・(（].*$/, '')
    .trim();
  if (hasRoleTag && stripped) return stripped.slice(0, 24);
  const bodyMatch = /(?:^|\n)\s*(?:角色|姓名|角色名|本名)[:：]\s*([^\n（(【<]{1,24})/.exec(String(entryContent || ''));
  if (bodyMatch?.[1]?.trim()) return bodyMatch[1].trim().slice(0, 24);
  return stripped.slice(0, 24);
}

/** 从角色世界书条目正文中智能提取建档摘要（仅填充当前尚为空的字段，免去重复手填） */
function autoFillSpiritFromEntry(spiritForm, entry) {
  if (!entry) return false;
  const content = String(entry.content || '');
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

  // Read explicit inverse labels separately, so a line like “反转灵装” never fills the normal outfit.
  const text = content.split(/\r?\n/).filter(line => {
    const m = /^\s*(魔王名称|魔王|魔王权能|反转灵装|反转人格|反转诱因|反转限制与代价|反转战力|开局形态)[:：]\s*(.*)$/.exec(line);
    if (!m) return true;
    const [label, val] = [m[1], m[2].trim()];
    if (label === '反转战力') {
      const tier = val.replace(/级$/, '');
      if (INVERSE_TIERS.includes(tier)) fill('inversePowerTier', tier);
    } else if (label === '开局形态') {
      if (/^反转(?:状态)?(?:[，。]|$)/.test(val)) fill('startForm', 'inverse');
    } else {
      const key = label === '魔王' ? 'demon' : Object.keys(INVERSE_FIELDS).find(k => INVERSE_FIELDS[k] === label);
      if (key) fill(key, val, key === 'demon' ? 48 : 4000);
    }
    return false;
  }).join('\n');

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

  // 未提取到常态或反转设定时，取条目正文前段作为建档侧写。
  if (![spiritForm.appearance, spiritForm.personality, spiritForm.background, spiritForm.ability, spiritForm.limit, ...Object.keys(INVERSE_FIELDS).map(k => spiritForm[k])].some(v => String(v || '').trim())) {
    const plain = text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
    fill('background', plain, 400);
  }
  return changed;
}

export async function renderStudio(container, { editWorkId = null, query, capabilities = {} }) {
  let existingWork = null;
  if (editWorkId) {
    try {
      existingWork = await api(`/api/works/${encodeURIComponent(editWorkId)}`);
    } catch (err) {
      container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
      return;
    }
  }

  if (!container.isConnected) return;
  const media = studioMedia();
  const uploadImageFile = media.addImage;
  const parseUploadedJsonFile = localFileParser(media);
  const local = embedded && capabilities?.local;
  let trialId = 'local:' + [...crypto.getRandomValues(new Uint8Array(12))].map(n => n.toString(16).padStart(2, '0')).join('');
  let trialInstalled = false;
  let activeTab = existingWork ? inferTabFromWork(existingWork) : query.get('tab') || 'spirit';
  let baseRevision = existingWork?.revision ?? null;
  let conflict = false;
  const staleDraft = () => existingWork && (conflict || baseRevision == null || baseRevision !== existingWork.revision);
  const conflictHint = '这份草稿的版本与线上作品不一致。请保留草稿，在最新作品中合并改动后再发布。';
  if (!['spirit', 'art', 'file'].includes(activeTab)) activeTab = 'spirit';

  // 独立高清封面海报（最长边 1440px WebP，彻底解决用 256×256 小头像当海报发糊的问题）
  let customCover = '';

  // 状态模型：新建角色 + 随附角色世界书条目
  const spiritForm = {
    name: '',
    codename: '',
    angel: '',
    ...Object.fromEntries(INVERSE_INPUTS.map(key => [key, ''])),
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
  let spiritDetailsOpen = false;
  let inverseOpen = false;
  // The initial dropdown suggestions are not a user's selection.
  const touched = new Set();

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
  let tags = existingWork?.tags || [];
  let collect;
  let editing = false;

  // 若是更新已有作品，预填现有数据
  if (existingWork) {
    fileTitle = artTitle = existingWork.title;
    fileSummary = artSummary = spiritForm.summary = existingWork.summary || '';
    fileIntro = spiritForm.intro = existingWork.intro || '';
    wbMode = existingWork.wbMode || 'merge';
    bookName = existingWork.bookName || '';
    if (typeof existingWork.cover === 'string' && /^\/(?:api\/images|art)\//.test(existingWork.cover)) {
      customCover = existingWork.cover;
    }

    if (isSpiritWork(existingWork)) {
      const spPart = existingWork.parts.find(p => p.kind === 'spirit');
      if (spPart?.data) Object.assign(spiritForm, spPart.data);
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
        ...p.data,
        kind: p.kind,
        subKind: p.data.kind,
        op: p.op,
        original:{ ...targetFields(p), op:p.op, data:p.data },
      }));
    } else {
      // 旧作的部件已有独立的操作与顺序，不能根据姓名猜测配对、折叠同图或把替换改成新增。
      parsedParts = existingWork.parts.map(p => ({
        checked:true, kind:p.kind, op:p.op, name:p.name, ...targetFields(p), data:p.data,
      }));
    }
  }

  // 不保存宿主状态、登录信息、临时文件地址和选择框里未交付的本地文件。
  const snapshot = () => ({
    trialId, trialInstalled, baseRevision, activeTab, customCover, spiritForm, spiritEntries, spiritDetailsOpen, inverseOpen,
    touched:[...touched], artItems, artTitle, artSummary, artUploadKind, parsedParts, fileTitle, fileSummary,
    fileIntro, wbMode, bookName, changelog, tags,
  });
  const drafts = studioDrafts(container, editWorkId, media, snapshot);
  let available = drafts.list();
  let incomingReady = false;
  const titleOf = s => s.activeTab === 'spirit' ? s.spiritForm.name : s.activeTab === 'art' ? s.artTitle : s.fileTitle;
  function renderDraftActions() {
    const hint = `<span class="ws-muted" id="draftStatus" role="status">${editing ? '已存本机' : '草稿仅保存在本机'}</span>`;
    if (!available.length) return hint;
    const label = doc => `${titleOf(doc.state) || '未命名'} · ${new Date(doc.at).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' })}`;
    return `<div class="ws-actions">
      ${available.length > 1
        ? `<select class="ws-select ws-filter" id="draftChoice" aria-label="本地草稿">${available.map((doc,i) => `<option value="${i}">${esc(label(doc))}</option>`).join('')}</select>`
        : `<span class="ws-muted">${esc(label(available[0]))}</span>`}
      <button class="btn" type="button" id="btnRestoreDraft">恢复草稿</button>
      <button class="btn" type="button" id="btnClearDraft">清空草稿</button>
    </div>`;
  }
  function bindDraftActions() {
    $('#btnLoadLatest', container)?.addEventListener('click', () => {
      if (!staleDraft() || busy) return;
      drafts.clear(trialId);
      navigate('/w/'+encodeURIComponent(editWorkId)+'/edit',{replace:true});
    });
    const choice = () => available[Number($('#draftChoice', container)?.value || 0)];
    $('#btnRestoreDraft', container)?.addEventListener('click', async () => {
      const doc = choice();
      try {
        const state = await drafts.restore(doc);
        if (!container.isConnected) return;
        ({ trialId, trialInstalled, activeTab, customCover, spiritEntries, spiritDetailsOpen, inverseOpen,
          artItems, artTitle, artSummary, artUploadKind, parsedParts, fileTitle, fileSummary, fileIntro,
          wbMode, bookName, changelog, tags } = state);
        baseRevision = state.baseRevision ?? null;
        Object.assign(spiritForm, state.spiritForm);
        touched.clear();
        for (const k of state.touched || []) touched.add(k);
        available = drafts.list().filter(item => item.state.trialId !== trialId);
        editing = true;
        draw(false);
        toast('已恢复本机草稿');
      } catch { toast('未能读取这份草稿', 'error'); }
    });
    $('#btnClearDraft', container)?.addEventListener('click', () => {
      const doc = choice();
      drafts.clear(doc.state.trialId);
      available = available.filter(item => item !== doc);
      draw(false);
      toast('已清空所选草稿');
    });
  }

  function appendParts(rows) {
    for (const p of rows) {
      parsedParts.push({ ...p, checked:p.selected !== false, expanded:editableKinds.includes(p.kind) && rows.length === 1 });
    }
    if (!fileTitle) fileTitle = rows[0]?.name || '';
    activeTab = 'file';
  }

  async function fillCardParts(incoming) {
    const { parts } = normalizeSubmission({ parts:incoming.parts });
    await media.hydrate({ parts, images:incoming.images, audio:incoming.audio }, { fromCard:true });
    appendParts(parts);
  }

  function bindExtract() {
    const btn = $('#btnExtractCard', container);
    if (!btn) return;
    const box = $('#extraction', container);
    btn.onclick = async () => {
      if (!box.hidden) {
        box.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        return;
      }
      btn.disabled = true;
      try {
        const { items, bookName } = await callHost('extractList');
        if (!items.length) return toast('没有找到可提取的自制内容');
        box.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        box.innerHTML = `<div class="ws-parts-box">
          <div class="ws-parts-bar">只读取你选中的内容，正式发布时才会上传。</div>
          <div class="ws-pick-list">
            ${items.map((part, i) => `<label class="ws-tick">
              <input type="checkbox" data-extract-index="${i}">
              <span class="ws-part-tag">${esc(KIND_LABEL[part.kind] || part.kind)}</span>
              <span>${esc(part.name)}${part.op === 'replace' ? ' · 手改' : ''}</span>
            </label>`).join('')}
          </div>
          <div class="ws-parts-bar">
            <span class="ws-muted">共 ${items.length} 项</span>
            <button type="button" class="btn primary" id="btnLoadSelected">装入组合</button>
          </div>
        </div>`;
        const add = $('#btnLoadSelected', box);
        add.onclick = async () => {
          const ids = $$('[data-extract-index]:checked', box).map(input => items[Number(input.dataset.extractIndex)].id);
          if (!ids.length) return toast('请先勾选要装入的内容');
          add.disabled = true;
          try {
            const result = await callHost('extractParts', { ids, bookName });
            await fillCardParts(result);
            draw();
            toast(`已装入 ${result.parts.length} 个部件`);
          } catch (err) { toast(err.message, 'error'); }
          finally { add.disabled = false; }
        };
      } catch (err) { toast(err.message, 'error'); }
      finally { btn.disabled = false; }
    };
  }

  // 开场创作和手机直送都从可信宿主读取，不在网址传稿。
  const fromCard = query.get('from') || '';
  let incomingError = '';
  if (!existingWork && fromCard) {
    let incoming;
    try {
      incoming = await pullIncomingCardDraft();
      if (!incoming && !available.length) incomingError = '未收到草稿。请回到原来的页面，重新选择「发布到工坊」。';
    } catch (err) {
      incomingError = '未能读取草稿。' + err.message + ' 请确认原图仍可读取，再从卡内重新分享。';
    }
    if (incoming?.type === 'parts' && incoming.parts?.length) {
      try {
        await fillCardParts(incoming);
        incomingReady = true;
      } catch (err) { incomingError = '未能载入草稿。' + err.message; }
    } else if (incoming?.type === 'spirit' && incoming.spirit) {
      incomingReady = true;
      activeTab = 'spirit';
      const s = incoming.spirit;
      Object.assign(spiritForm, {
        name: s.name || '',
        codename: s.codename || '',
        angel: s.angel || '',
        ...Object.fromEntries(INVERSE_INPUTS.map(k => [k, typeof s[k] === 'string' ? s[k] : ''])),
        dress: s.dress || '',
        powerTier: s.powerTier || '',
        encounter: s.encounter ?? 's1',
        aliases: s.aliases || '',
        avatar: String(s.avatar || '').replace(/^avatar:/, '') || spiritForm.avatar,
        appearance: s.appearance || '',
        personality: s.personality || '',
        background: s.background || '',
        ability: s.ability || '',
        limit: s.limit || '',
      });
    } else if (incoming?.type === 'save' && incoming.save) {
      incomingReady = true;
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
                ? `<img src="${esc(media.image(customCover))}" alt="封面海报预览">`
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
      try {
        const uploaded = await uploadImageFile(file, 'cover');
        customCover = uploaded.hash;
        if (onAfterCoverUpload) {
          await onAfterCoverUpload(file, uploaded);
        }
        toast(`已在本机准备封面海报（${uploaded.width}×${uploaded.height}）`);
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


  function actionBar(label, id = '', disabled = false) {
    const choices = [...new Set([...COMMON_TAGS, ...tags])];
    return `<div class="ws-publish-foot">
      <div class="ws-actions" id="studioTags">
        <span class="ws-muted">作品标签</span>
        ${choices.map((tag,i) => `<button type="button" class="ws-chip ${tags.includes(tag) ? 'is-active' : ''}"
          data-studio-tag="${i}" aria-pressed="${tags.includes(tag)}">${esc(tag)}</button>`).join('')}
        <input class="ws-input" id="customTag" maxlength="20" placeholder="自定义标签" aria-label="自定义标签">
        <button type="button" class="btn" id="btnAddTag">添加</button>
      </div>
      ${existingWork ? `<label class="ws-field">更新说明
          <input class="ws-input" id="logMessage" maxlength="200" value="${esc(changelog)}">
        </label>` : ''}
      <div class="ws-actions ws-publish-actions">
        ${activeTab !== 'file' ? `<button type="button" class="btn" id="btnToMix" ${disabled ? 'disabled' : ''}>加入组合</button>` : ''}
        ${local ? `<button type="button" class="btn" id="btnTrialWork" ${disabled ? 'disabled' : ''}>
          ${trialInstalled ? '更新本地试装' : '本地试装到当前卡'}
        </button>${trialInstalled ? '<button type="button" class="btn" id="btnUndoTrial">卸载试装</button>' : ''}` : ''}
        <button type="${id ? 'button' : 'submit'}" class="btn primary" id="${id || 'btnPublishSpirit'}" ${disabled ? 'disabled' : ''}>
          ${existingWork ? `发布 v${existingWork.version + 1} 更新` : esc(label)}
        </button>
      </div>
      ${local ? '<div class="ws-muted">试装仅在本机生效，可随时从「已导入」卸载。正式发布后其他玩家才能看到。</div>' : ''}
    </div>`;
  }

  function bindActions() {
    $('#logMessage',container)?.addEventListener('input', e => { changelog = e.target.value; drafts.queue(); });
    for (const btn of $$('[data-studio-tag]',container)) btn.onclick = () => {
      const tag = btn.textContent;
      if (tags.includes(tag)) tags = tags.filter(t => t !== tag);
      else tags.push(tag);
      btn.setAttribute('aria-pressed', String(tags.includes(tag)));
      btn.classList.toggle('is-active', tags.includes(tag));
      drafts.queue();
    };
    const input = $('#customTag',container);
    const add = () => {
      const val = input?.value.trim();
      if (val && !tags.includes(val)) {
        tags.push(val);
        draw();
      }
    };
    $('#btnAddTag',container)?.addEventListener('click', add);
    input?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); }
    });
    $('#btnToMix', container)?.addEventListener('click', () => perform('mix'));
    $('#btnTrialWork', container)?.addEventListener('click', () => perform('trial'));
    $('#btnUndoTrial', container)?.addEventListener('click', () => perform('remove'));
    $('#btnPublishArt', container)?.addEventListener('click', () => perform('publish'));
    $('#btnPublishFile', container)?.addEventListener('click', () => perform('publish'));
  }

  let busy = false;
  async function perform(action) {
    if (busy) return;
    busy = true;
    const controls = $$('.ws-publish-actions button:not([disabled])', container);
    controls.forEach(ctrl => { ctrl.disabled = true; });
    try {
      if (action === 'remove') {
        const result = await callHost('uninstallWork', { workId:trialId });
        if (!result?.cancelled) {
          trialInstalled = false;
          draw();
          toast('已卸载试装，保留当前草稿');
        }
        return;
      }
      const data = collect();
      if (!data) return;
      const custom = $('#customTag', container)?.value.trim();
      if (custom && !tags.includes(custom)) tags.push(custom);
      const payload = normalizeSubmission({ ...data, tags, changelog });
      if (action === 'mix') {
        if (!fileTitle) fileTitle = payload.title;
        if (!fileSummary) fileSummary = payload.summary;
        appendParts(payload.parts);
        draw();
        toast('已装入组合，可继续添加部件');
        return;
      }
      if (action === 'trial') {
        const bundle = await media.bundleForTrial(payload, trialId);
        const result = await callHost('trialWork', { bundle });
        if (!result?.cancelled) {
          trialInstalled = true;
          draw();
          toast('已试装到当前卡。可关闭工坊查看效果');
        }
        return;
      }
      if (staleDraft()) return toast(conflictHint, 'error');
      const sent=drafts.submitted();
      if (!await ensureAuth()) return;
      const ready = await media.uploadSelected(payload);
      const endpoint = existingWork ? `/api/works/${encodeURIComponent(existingWork.id)}/versions` : '/api/works';
      const res = await api(endpoint, { method:'POST', body:ready });
      if(typeof res.id!=='string' || !/^[a-zA-Z0-9_-]+$/.test(res.id) || existingWork && res.id!==existingWork.id)
        throw new Error('发布回执缺少正确的作品编号，已保留草稿。请先到「我的作品」核对。');
      if(!drafts.clearPublished(sent)){
        if(trialId===sent.id && container.isConnected && JSON.stringify(snapshot())!==sent.text){
          if(existingWork && Number.isSafeInteger(res.revision)){
            baseRevision=existingWork.revision=res.revision;
            existingWork.version=res.version || existingWork.version+1;
          }
          drafts.queue();
          drafts.flush();
        }
        toast('上一稿已发布。新草稿已保留，可继续编辑。');
        return;
      }
      toast(existingWork ? `已更新至 v${existingWork.version + 1}` : '发布成功');
      if (container.isConnected) navigate(`/w/${encodeURIComponent(existingWork?.id || res.id)}`);
    } catch (err) {
      if (existingWork && err.code === 'package-conflict') {
        conflict = true;
        draw(false);
      }
      toast(err.message, 'error');
    } finally {
      busy = false;
      controls.forEach(ctrl => { ctrl.disabled = false; });
    }
  }

  const draw = (save = true) => {
    if (!container.isConnected) return;
    if (save) drafts.queue();
    const loggedInHint = authState.user
      ? `<span style="font-size:12.5px;color:var(--ink-3)">单次上限 ${authState.user.maxUploadMb || 20} MB</span>`
      : `<button type="button" class="btn" id="btnStudioLogin">登录创作者账号</button>`;

    container.innerHTML = `
      <div class="ws-studio">
        <div class="ws-detail-nav">
          <a data-nav href="${esc(buildHref(existingWork ? `/w/${existingWork.id}` : '/'))}" class="ws-back">
            ${icon('back')}<span>${existingWork ? '返回作品' : '返回列表'}</span>
          </a>
          ${loggedInHint}
        </div>

        <div class="ws-actions ws-draft-tools">
          ${renderDraftActions()}
          ${embedded && capabilities?.extract ? '<button type="button" class="btn" id="btnExtractCard" aria-expanded="false">从当前卡提取</button>' : ''}
        </div>
        ${incomingError ? `<div class="ws-notice warn" role="alert">${esc(incomingError)}</div>` : ''}
        ${staleDraft() ? `<div class="ws-notice warn" role="alert">${esc(conflictHint)}
          <button type="button" class="btn" id="btnLoadLatest" style="white-space:normal;height:auto">加载线上最新版（放弃本地旧草稿）</button></div>` : ''}
        <div id="extraction" hidden></div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
          <div class="ws-tabs" role="tablist">
            <button type="button" data-st-tab="spirit" class="${activeTab === 'spirit' ? 'is-active' : ''}">角色</button>
            <button type="button" data-st-tab="art" class="${activeTab === 'art' ? 'is-active' : ''}">图包</button>
            <button type="button" data-st-tab="file" class="${activeTab === 'file' ? 'is-active' : ''}">组合与文件</button>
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

    bindDraftActions();
    bindExtract();
    $('#btnStudioLogin', container)?.addEventListener('click', () => ensureAuth());

    $$('[data-st-tab]', container).forEach(btn => {
      btn.onclick = () => {
        activeTab = btn.dataset.stTab;
        draw(false);
      };
    });

    const body = $('#studioBody', container);
    if (activeTab === 'spirit') mountSpiritTab(body);
    else if (activeTab === 'art') mountArtTab(body);
    else mountFileTab(body);
    bindActions();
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
      ? `<option value="${esc(spiritForm.avatar)}" selected>专属头像 (${esc(spiritForm.avatar.slice(0, 8))})</option>`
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

          <div class="ws-field">
            <label>角色姓名 *（若已有完整世界书条目，仅需上传上方「头像 + 条目 JSON」并核对姓名即可直接一键发布，无需拆填下方细分项）</label>
            <input class="ws-input" name="name" maxlength="24" placeholder="如：流萤（勿与原作精灵重名）" value="${esc(spiritForm.name)}" required>
          </div>

          <details id="spiritExtraDetails" class="ws-companion-box" style="margin-top:4px" ${!spiritEntries.length || spiritDetailsOpen ? 'open' : ''}>
            <summary style="cursor:pointer;font-weight:600;font-size:13.5px;user-select:none">
              细分建档项（可选：识别代号 / 天使 / 灵装 / 五维侧写${spiritEntries.length ? ' · 已附带世界书条目，免拆填自动提取' : ''}）
            </summary>
            <div style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
              <div class="ws-row-2">
                <div class="ws-field">
                  <label>识别代号（非精灵可填称号/职位或留空）</label>
                  <input class="ws-input" name="codename" maxlength="32" placeholder="如：Molten Knight · 熔火骑士" value="${esc(spiritForm.codename)}">
                </div>
                <div class="ws-field">
                  <label>常态战力定位</label>
                  <select class="ws-select" name="powerTier">
                    ${POWER_TIERS.map(t => `<option value="${esc(t)}" ${spiritForm.powerTier === t ? 'selected' : ''}>${t ? `${t} 阶` : '不指定'}</option>`).join('')}
                  </select>
                </div>
              </div>

              <div class="ws-row-2">
                <div class="ws-field">
                  <label>常态天使 / 显现装置（可选）</label>
                  <input class="ws-input" name="angel" maxlength="48" placeholder="如：焚天炽铠（非精灵可填武装或留空）" value="${esc(spiritForm.angel)}">
                </div>
                <div class="ws-field">
                  <label>神威灵装 / 战术着装（可选）</label>
                  <input class="ws-input" name="dress" maxlength="80" placeholder="如：神威灵装·十一番（可留空）" value="${esc(spiritForm.dress)}">
                </div>
              </div>

              <div class="ws-field">
                <label>推荐登场阶段</label>
                <select class="ws-select" name="encounter">
                  <option value="" ${spiritForm.encounter === '' ? 'selected' : ''}>不指定</option>
                  <option value="s1" ${spiritForm.encounter === 's1' ? 'selected' : ''}>早期相遇</option>
                  <option value="s2" ${spiritForm.encounter === 's2' ? 'selected' : ''}>中期介入</option>
                  <option value="s3" ${spiritForm.encounter === 's3' ? 'selected' : ''}>后期终局</option>
                </select>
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
                  <textarea class="ws-textarea" name="ability" placeholder="权能与战斗表现…">${esc(spiritForm.ability)}</textarea>
                </div>
                <div class="ws-field">
                  <label>限制与代价</label>
                  <textarea class="ws-textarea" name="limit" placeholder="常态下的消耗、弱点或限制…">${esc(spiritForm.limit)}</textarea>
                </div>
              </div>
            </div>
          </details>

          <details id="spiritInverseDetails" class="ws-companion-box" ${inverseOpen ? 'open' : ''}>
            <summary style="cursor:pointer;font-weight:600;font-size:13.5px;line-height:2">反转形态与魔王（选填）</summary>
            <div style="display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin-top:12px">
              <div class="ws-row-2">
                <div class="ws-field">
                  <label for="wsStartForm">开局形态</label>
                  <select id="wsStartForm" class="ws-select" name="startForm">
                    <option value="normal">常态</option>
                    <option value="inverse" ${spiritForm.startForm === 'inverse' ? 'selected' : ''}>反转状态</option>
                  </select>
                </div>
                <div class="ws-field">
                  <label for="wsInverseTier">反转战力定位</label>
                  <select id="wsInverseTier" class="ws-select" name="inversePowerTier">
                    ${INVERSE_TIERS.map(t => `<option value="${t}" ${spiritForm.inversePowerTier === t ? 'selected' : ''}>${t ? t + '级' : '不预设'}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div style="font-size:13px;color:var(--ink-2)">填写魔王不会自动触发反转。开局形态决定初始权能和装束。</div>
              ${Object.entries(INVERSE_FIELDS).map(([k, title]) => `
                <div class="ws-field">
                  <label for="ws-${k}">${title}</label>
                  ${k === 'demon'
                    ? `<input class="ws-input" id="ws-${k}" name="${k}" maxlength="48" placeholder="例如，寂灭魔王" value="${esc(spiritForm[k])}">`
                    : `<textarea class="ws-textarea" id="ws-${k}" name="${k}" maxlength="4000">${esc(spiritForm[k])}</textarea>`}
                </div>`).join('')}
            </div>
          </details>

          <div class="ws-field">
            <label>列表简介（可选）</label>
            <input class="ws-input" name="summary" maxlength="120" placeholder="一句话展示在工坊卡片上" value="${esc(spiritForm.summary)}">
          </div>

          ${actionBar('发布角色')}
        </form>

        <div style="position:sticky;top:72px;display:flex;flex-direction:column;gap:12px">
          ${
            customCover
              ? `<div class="ws-panel" style="padding:12px">
                  <div style="font-size:12px;color:var(--ink-3);margin-bottom:6px">首页画廊海报预览</div>
                  <div class="ws-card-media" style="border-radius:var(--r-sm);border:1px solid var(--line)">
                    <img class="ws-cover-img" src="${esc(media.image(customCover))}" alt="封面预览">
                  </div>
                </div>`
              : ''
          }
          <div id="spiritLivePreview">${renderSpiritDossier(spiritForm, media.image(customCover), media.image(spiritForm.avatar))}</div>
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
      if (t.name && Object.hasOwn(spiritForm, t.name)) {
        touched.add(t.name);
        spiritForm[t.name] = t.value;
        $('#spiritLivePreview', root).innerHTML = renderSpiritDossier(spiritForm, media.image(customCover), media.image(spiritForm.avatar));
      }
    });

    $('#spiritAvatarFile', root)?.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const uploaded = await uploadImageFile(file, 'avatar');
        spiritForm.avatar = uploaded.hash;
        // 若用户尚未单独上传封面海报且原图分辨率足够（≥ 360px），自动从原图另存一份高清海报，杜绝用 256×256 缩略图拉伸当封面！
        if (!customCover && (uploaded.naturalWidth >= 360 || uploaded.naturalHeight >= 360)) {
          try {
            const hiCover = await uploadImageFile(file, 'cover');
            customCover = hiCover.hash;
          } catch {}
        }
        toast('头像已就绪');
        draw();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // 导入角色世界书条目 JSON（支持单条目如 流萤.json 或多条目世界书）
    $('#spiritEntryJsonInput', root)?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      let addedCount = 0;
      let hasSpirit = false;
      let autoFilled = false;

      for (const f of files) {
        try {
          const res = await parseUploadedJsonFile(f);
          const list = res.items || res.parts || [];
          const entryItems = list.filter(p => p.kind === 'entry' && p.data);
          const spiritItems = list.filter(p => p.kind === 'spirit' && p.data);

          for (const spItem of spiritItems) {
            hasSpirit = true;
            for (const k of SPIRIT_INPUTS) {
              if (touched.has(k) || spItem.data[k] == null) continue;
              const suggested = !existingWork && !fromCard && (k === 'powerTier' || k === 'encounter');
              if (suggested || (!spiritForm[k] && spItem.data[k])) {
                spiritForm[k] = spItem.data[k];
                touched.add(k);
              }
            }
          }

          for (const item of entryItems) {
            const d = item.data;
            if (autoFillSpiritFromEntry(spiritForm, d)) autoFilled = true;
            const existIdx = spiritEntries.findIndex(x => x.name === d.name);
            const entryModel = {
              op: item.op || 'add',
              target_key: item.target_key || item.targetKey || null,
              target_alt: item.target_alt || item.targetAlt || null,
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

      if (addedCount > 0 || hasSpirit) {
        inverseOpen ||= INVERSE_INPUTS.some(k => !!spiritForm[k]);
        toast(!addedCount ? '已从角色资料填入空白项' : `已附带 ${addedCount} 条角色世界书${autoFilled ? '，并自动填入空白建档项' : ''}`);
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

    $('#spiritInverseDetails', root)?.addEventListener('toggle', e => {
      if (e.currentTarget.isConnected) inverseOpen = e.currentTarget.open;
    });

    $('#spiritExtraDetails', root)?.addEventListener('toggle', e => {
      spiritDetailsOpen = Boolean(e.currentTarget?.open);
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

    $('#btnPasteSpiritJson', container)?.addEventListener('click', async () => {
      const raw = await actionDialog({title:'粘贴 JSON',input:'AI 输出的角色或单条世界书 JSON',rows:8,action:'填入'});
      if (!raw || !container.isConnected) return;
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
        const payload = obj.parts?.find(p => p.kind === 'spirit')?.data || obj.spirits?.[0] || obj.spirit || (Array.isArray(obj) ? obj[0] : obj);
        if (!payload || typeof payload !== 'object') throw new Error('找不到角色资料');
        const sp = { ...payload, ...normalizeInverse(payload) };
        if (INVERSE_INPUTS.some(key => sp[key])) inverseOpen = true;
        for (const k of SPIRIT_INPUTS) {
          if (sp[k] == null) continue;
          touched.add(k);
          spiritForm[k] = String(sp[k]);
        }
        if (obj.summary) spiritForm.summary = String(obj.summary);
        toast('已填入角色设定');
        draw();
      } catch (err) {
        toast(err instanceof SyntaxError ? 'JSON 格式无法识别，请确认复制完整' : err.message, 'error');
      }
    });

    formEl.addEventListener('submit', e => {
      e.preventDefault();
      perform('publish');
    });
    collect = () => {

      const validEntries = spiritEntries.filter(en => String(en.content || '').trim());
      if (!existingWork && validEntries.length) {
        autoFillSpiritFromEntry(spiritForm, validEntries[0]);
      }

      const title = existingWork?.title || (spiritForm.codename ? `${spiritForm.name} 〈${spiritForm.codename}〉` : spiritForm.name);
      const parts = [{ kind: 'spirit', op: 'add', data: { ...spiritForm } }];
      const oldSpirit = existingWork?.parts.find(p => p.kind === 'spirit');
      const includeAvatar = !oldSpirit || oldSpirit.data.avatar !== spiritForm.avatar || existingWork.parts.some(p => p.kind === 'avatar');
      if (includeAvatar && /^[0-9a-f]{64}$/i.test(spiritForm.avatar) && String(spiritForm.name || '').trim()) {
        parts.push({
          kind: 'avatar',
          op: 'add',
          target_key: null,
          data: {
            roleName: String(spiritForm.name).trim(),
            variant: '默认',
            image: spiritForm.avatar.toLowerCase(),
          },
        });
      }

      for (const en of validEntries) {
        const previous = en.rawData?.strategy?.keys;
        const keepKeys = Array.isArray(previous) && previous.join(', ') === en.keysText;
        const keys = keepKeys ? previous : String(en.keysText || '')
          .split(/[,，、\n]+/)
          .map(s => s.trim())
          .filter(Boolean);
        if (!keepKeys && en.strategyType === 'selective' && !keys.length && spiritForm.name) {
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
            enabled: en.rawData?.enabled !== false,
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

      return {
        title,
        summary:
          existingWork ? spiritForm.summary : spiritForm.summary ||
          [spiritForm.angel, spiritForm.demon, spiritForm.dress, validEntries.length ? `附 ${validEntries.length} 条角色世界书` : ''].filter(Boolean).join(' · '),
        intro: spiritForm.intro || '',
        cover: customCover || (/^[0-9a-f]{64}$/i.test(spiritForm.avatar) ? spiritForm.avatar : null),
        wbMode: validEntries.length ? wbMode : 'merge',
        bookName: validEntries.length && wbMode === 'separate' ? (bookName || `约战工坊·${spiritForm.name}`).trim() : null,
        revision: baseRevision,
        parts,
      };
    };
  }

  function mountArtTab(root) {
    const roleDatalist = BUILTIN_SPIRITS.map(s => `<option value="${esc(s.name)}"></option>`).join('');
    const builtinRoleSet = new Set(BUILTIN_SPIRITS.map(s => s.name));

    root.innerHTML = `
      <datalist id="dalRoleList">${roleDatalist}</datalist>
      <div class="ws-panel">
        <div class="ws-row-2">
          <div class="ws-field">
            <label>图包标题</label>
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
          <div style="font-size:12.5px;color:var(--ink-3)">支持 PNG / JPG / WebP，正式发布时再上传</div>
        </label>

        <div id="artItemsList" style="display:flex;flex-direction:column;gap:10px">
          ${artItems
            .map(
              (it, idx) => `
            <div class="ws-part-row" style="border:1px solid var(--line);border-radius:var(--r-sm);background:var(--bg-1)">
              <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">
                <img src="${esc(media.image(it.image))}" alt="" style="width:68px;height:68px;border-radius:6px;object-fit:cover;flex-shrink:0">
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

        ${actionBar(`发布图包（${artItems.length} 张）`, 'btnPublishArt', !artItems.length)}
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
      for (const f of files) {
        try {
          const serverKind = artUploadKind === 'avatar' ? 'avatar' : 'cg';
          const up = await uploadImageFile(f, serverKind);
          if (serverKind === 'avatar' && !customCover && (up.naturalWidth >= 360 || up.naturalHeight >= 360)) {
            try {
              const hiCover = await uploadImageFile(f, 'cover');
              customCover = hiCover.hash;
            } catch {}
          }
          const baseName = f.name.replace(/\.[^.]+$/, '');
          const hitSpirit = BUILTIN_SPIRITS.find(s => baseName.includes(s.name));
          const stemGuess = baseName.split(/[-_·・\s(（]/)[0].trim().slice(0, 24);
          const roleName = hitSpirit ? hitSpirit.name : stemGuess;
          if (artUploadKind === 'avatar') {
            artItems.push({
              kind: 'avatar',
              op: 'add',
              roleName,
              variant: hitSpirit
                ? baseName.replace(hitSpirit.name, '').replace(/^[-_·・\s]+/, '').slice(0, 16)
                : baseName.slice(roleName.length).replace(/^[-_·・\s]+/, '').slice(0, 16),
              image: up.hash,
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

    collect = () => {
      if (!artItems.length) return;
      if (artItems.some(it => !String(it.roleName || '').trim())) {
        toast('请为每张图片填写对应的角色姓名', 'error');
        return;
      }
      const parts = artItems.map(it => {
        if (it.kind === 'avatar') {
          const sameTarget = it.original?.op === 'replace' && it.op === 'replace' && it.original.data.roleName === it.roleName;
          const isReplace = sameTarget || (it.op === 'replace' && builtinRoleSet.has(it.roleName));
          return {
            kind: 'avatar',
            op: isReplace ? 'replace' : 'add',
            ...(sameTarget ? targetFields(it.original) : {target_key:isReplace ? `${it.roleName}|` : null}),
            data: {
              roleName: it.roleName,
              variant: isReplace && !sameTarget ? '' : it.variant || '',
              image: it.image,
            },
          };
        }
        return {
          kind: 'cg',
          op: it.op || 'add',
          ...targetFields(it.original || it),
          data: {
            ...it.original?.data,
            roleName: it.roleName,
            title: it.title || '新插画',
            kind: it.subKind === 'sp' ? 'sp' : 'cg',
            stageMin: it.stageMin || '相识',
            rating: it.rating || 'safe',
            cue: it.cue ?? it.title ?? '',
            image: it.image,
            width: it.width,
            height: it.height,
          },
        };
      });

      const firstCg = artItems.find(it => it.kind === 'cg');
      return {
        title: artTitle.trim() || artItems[0]?.title || artItems[0]?.roleName + ' · 图包',
        summary: artSummary.trim(),
        cover: customCover || firstCg?.image || artItems[0]?.image || null,
        revision: baseRevision,
        parts,
      };
    };
  }

  function mountFileTab(root) {
    const hasEntries = parsedParts.some(p => (p.kind === 'entry' || p.kind === 'story_pack') && p.checked !== false);

    root.innerHTML = `
      <div class="ws-panel">
        <datalist id="workshopNames">${BUILTIN_SPIRITS.map(s => `<option value="${esc(s.name)}"></option>`).join('')}</datalist>
        ${audioOptions()}
        <div class="ws-actions ws-build-tools">
          ${editableKinds.map(kind => `<button type="button" class="btn" data-add-kind="${kind}">＋${esc(KIND_LABEL[kind])}</button>`).join('')}
        </div>
        <label class="ws-dropzone" id="fileDropzone">
          <input type="file" id="pkgFileInput" accept=".json,.png,.jpg,.jpeg,.webp,application/json,image/*" multiple hidden>
          <div style="font-weight:500;margin-bottom:4px">选取或拖入文件</div>
          <div style="font-size:12.5px;color:var(--ink-3)">支持工坊包、预设、世界书、正则、脚本、开局存档和角色卡。可同时拖入同名头像自动配对。</div>
        </label>

        ${
          parsedParts.length
            ? `
          <div class="ws-row-2">
            <div class="ws-field">
              <label>作品标题</label>
              <input id="fileTitleInp" class="ws-input" maxlength="80" placeholder="默认使用首个部件名" value="${esc(fileTitle)}">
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
              <span>共 ${parsedParts.length} 个部件，按勾选试装或发布</span>
              <button type="button" class="btn" id="btnClearParsed" style="height:26px;padding:0 10px;font-size:12px">清空重选</button>
            </div>
            ${parsedParts
              .map((p, i) => {
                if (editableKinds.includes(p.kind)) return partEditor(p, i, media);
                if (p.kind === 'avatar') {
                  const preview = media.image(p.data?.image);
                  return `
              <div class="ws-part-row">
                <div class="ws-part-line" style="flex-wrap:wrap;gap:8px">
                  <input type="checkbox" data-parse-idx="${i}" ${p.checked !== false ? 'checked' : ''}>
                  <span class="ws-part-tag">${esc(OP_LABEL[p.op])} · 角色头像</span>
                  ${preview ? `<img src="${esc(preview)}" alt="" style="width:28px;height:28px;border-radius:6px;object-fit:cover">` : ''}
                  <input class="ws-input" style="height:28px;width:150px;font-size:12.5px" data-standalone-av-role="${i}" maxlength="24" placeholder="对应角色名 *" value="${esc(p.data?.roleName || '')}">
                  <input class="ws-input" style="height:28px;width:120px;font-size:12.5px" data-standalone-av-var="${i}" maxlength="16" placeholder="变体（如默认）" value="${esc(p.data?.variant || '')}">
                </div>
              </div>`;
                }
                const pair = p.pairedAvatar || null;
                const pairHtml =
                  p.kind === 'entry'
                    ? pair
                      ? `<div style="display:flex;align-items:center;gap:6px;margin-left:auto;flex-wrap:wrap">
                           <img src="${esc(media.image(pair.image))}" alt="" style="width:28px;height:28px;border-radius:6px;object-fit:cover;border:1px solid var(--line)">
                           <input class="ws-input" style="height:27px;width:132px;font-size:12px" data-pair-role="${i}" maxlength="24" placeholder="绑定角色名 *" value="${esc(pair.roleName || '')}" title="导入后该角色在对话与小手机将自动显示此头像">
                           <label class="btn" style="height:26px;padding:0 8px;font-size:12px;cursor:pointer;margin:0">
                             <input type="file" accept="image/*" data-pair-file="${i}" hidden>
                             <span>换图</span>
                           </label>
                           <button type="button" class="btn danger" data-pair-clear="${i}" style="height:26px;padding:0 8px;font-size:12px">×</button>
                         </div>`
                      : `<label class="btn" style="height:26px;padding:0 9px;font-size:12px;cursor:pointer;margin:0 0 0 auto">
                           <input type="file" accept="image/*" data-pair-file="${i}" hidden>
                           <span>＋配专属头像</span>
                         </label>`
                    : '';
                return `
              <div class="ws-part-row">
                <div class="ws-part-line" style="flex-wrap:wrap;gap:8px">
                  <label style="display:flex;align-items:center;gap:8px;cursor:pointer;min-width:0;flex:1">
                    <input type="checkbox" data-parse-idx="${i}" ${p.checked !== false ? 'checked' : ''}>
                    <span class="ws-part-tag">${esc(OP_LABEL[p.op] || p.op)} · ${esc(KIND_LABEL[p.kind] || p.kind)}</span>
                    <span class="ws-part-name">${esc(p.name)}</span>
                  </label>
                  ${pairHtml}
                </div>
                ${p.data ? `<details class="ws-more" data-inspect-index="${i}">
                  <summary>核对内容</summary><pre class="ws-code-pre"></pre>
                </details>` : ''}
              </div>`;
              })
              .join('')}
          </div>

          ${actionBar('正式发布', 'btnPublishFile')}`
            : ''
        }
      </div>`;

    if (parsedParts.length) {
      bindCoverUploaderEvents(root);
    }

    bindPartEditors(root, parsedParts, media, draw, drafts.queue);
    for (const box of $$('[data-inspect-index]', root)) box.ontoggle = () => {
      if (!box.open || !box.isConnected) return;
      const { kind, data } = parsedParts[Number(box.dataset.inspectIndex)];
      $('pre', box).textContent = kind === 'entry' || kind === 'script' ? data.content : JSON.stringify(data, null, 2);
    };
    for (const btn of $$('[data-add-kind]', root)) btn.onclick = () => {
      parsedParts.push(createPart(btn.dataset.addKind));
      draw();
      const section = $(`[data-editor="${parsedParts.length - 1}"]`, container);
      section?.scrollIntoView({ block:'center', behavior:'instant' });
    };
    const attachAvatarToEntryOrList = async (file, targetIdx = -1) => {
      const up = await uploadImageFile(file, 'avatar');
      if (!customCover && (up.naturalWidth >= 360 || up.naturalHeight >= 360)) {
        try {
          const hiCover = await uploadImageFile(file, 'cover');
          customCover = hiCover.hash;
        } catch {}
      }
      const stem = file.name.replace(/\.[^.]+$/, '').split(/[-_·・\s(（]/)[0].trim().slice(0, 24);
      let idx = targetIdx;
      if (idx < 0 && stem) {
        idx = parsedParts.findIndex(p => {
          if (p.kind !== 'entry') return false;
          const r = inferRoleNameFromEntry(p.data?.name || p.name, p.data?.content);
          return (r && (r === stem || stem.includes(r) || r.includes(stem))) || String(p.name || '').includes(stem);
        });
      }
      if (idx >= 0 && parsedParts[idx]?.kind === 'entry') {
        const p = parsedParts[idx];
        const roleName =
          p.pairedAvatar?.roleName ||
          inferRoleNameFromEntry(p.data?.name || p.name, p.data?.content) ||
          stem;
        p.pairedAvatar = {
          roleName,
          variant: '工坊',
          image: up.hash,
        };
        return 1;
      }
      parsedParts.push({
        checked: true,
        kind: 'avatar',
        op: 'add',
        name: `头像 · ${stem || '角色'}`,
        target_key: null,
        target_alt: null,
        data: {
          roleName: stem,
          variant: '工坊',
          image: up.hash,
        },
      });
      return 1;
    };

    const uploadAndParseFiles = async fileList => {
      const files = Array.from(fileList || []);
      if (!files.length) return;
      let totalAdded = 0;
      const deferredImages = [];

      for (const file of files) {
        const isPureRaster = file.type.startsWith('image/') && !/\.png$/i.test(file.name);
        if (isPureRaster) {
          deferredImages.push(file);
          continue;
        }
        try {
          const res = await parseUploadedJsonFile(file);
          const incoming = (res.items || res.parts || []).map(p => ({ ...p, checked: p.selected !== false }));
          if (!incoming.length) {
            if (/\.png$/i.test(file.name)) {
              deferredImages.push(file);
              continue;
            }
            toast(
              res.unchangedSkipped > 0
                ? `「${file.name}」与当前原版内容完全一致，没有新增或修改项`
                : `「${file.name}」中没有检测到可导入部件`,
              'error',
            );
            continue;
          }
          for (const item of incoming) {
            // 角色可以拥有同名表情，同一角色也可能有多张特写。
            const dupIdx = res.type === 'bundle' || editableKinds.includes(item.kind)
              ? -1 : parsedParts.findIndex(x => x.kind === item.kind && x.name === item.name);
            if (dupIdx >= 0) parsedParts[dupIdx] = { ...item, pairedAvatar: parsedParts[dupIdx].pairedAvatar || null };
            else parsedParts.push(item);
            totalAdded++;
          }
          if (!fileTitle) fileTitle = res.suggestedTitle || file.name.replace(/\.[^.]+$/, '');
          if (!fileSummary && res.suggestedSummary) fileSummary = res.suggestedSummary;
        } catch (err) {
          if (/\.png$/i.test(file.name) || file.type.startsWith('image/')) {
            deferredImages.push(file);
          } else {
            toast(`${file.name}: ${err.message}`, 'error');
          }
        }
      }

      for (const imgFile of deferredImages) {
        try {
          totalAdded += await attachAvatarToEntryOrList(imgFile, -1);
        } catch (err) {
          toast(`${imgFile.name}: ${err.message}`, 'error');
        }
      }

      if (totalAdded > 0) {
        toast(`已识别 / 配对 ${totalAdded} 个部件`);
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

    $$('[data-pair-file]', root).forEach(inp => {
      inp.onchange = async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          await attachAvatarToEntryOrList(file, Number(inp.dataset.pairFile));
          toast('已为该条目绑定角色头像');
          draw();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    $$('[data-pair-role]', root).forEach(inp => {
      inp.oninput = () => {
        const p = parsedParts[Number(inp.dataset.pairRole)];
        if (p?.pairedAvatar) p.pairedAvatar.roleName = inp.value;
      };
    });

    $$('[data-pair-clear]', root).forEach(btn => {
      btn.onclick = () => {
        const p = parsedParts[Number(btn.dataset.pairClear)];
        if (p) {
          p.pairedAvatar = null;
          draw();
        }
      };
    });

    $$('[data-standalone-av-role]', root).forEach(inp => {
      inp.oninput = () => {
        const p = parsedParts[Number(inp.dataset.standaloneAvRole)];
        if (p?.data) {
          p.data.roleName = inp.value;
          p.name = `头像 · ${inp.value || '角色'}`;
        }
      };
    });

    $$('[data-standalone-av-var]', root).forEach(inp => {
      inp.oninput = () => {
        const p = parsedParts[Number(inp.dataset.standaloneAvVar)];
        if (p?.data) p.data.variant = inp.value;
      };
    });

    collect = () => {
      const chosen = parsedParts.filter(p => p.checked !== false);
      if (!chosen.length) {
        toast('请至少保留一个部件', 'error');
        return;
      }

      const outParts = [];
      let fallbackAvatarHash = null;
      for (const p of chosen) {
        if (p.kind === 'avatar') {
          const rName = String(p.data?.roleName || '').trim();
          if (!rName) {
            toast('请为所有角色头像填写对应的角色名', 'error');
            return;
          }
          if (!fallbackAvatarHash && p.data?.image) fallbackAvatarHash = p.data.image;
          outParts.push({
            kind: 'avatar',
            op: p.op || 'add',
            ...targetFields(p),
            data: {
              ...p.data,
              roleName: rName,
              variant: String(p.data?.variant ?? (p.op === 'replace' ? '' : '工坊')).trim(),
            },
          });
          continue;
        }
        outParts.push({
          kind: p.kind,
          name: p.name,
          ...targetFields(p),
          op: p.op,
          data: p.data,
        });
        if (p.kind === 'entry' && p.pairedAvatar?.image) {
          const rName = String(p.pairedAvatar.roleName || '').trim();
          if (!rName) {
            toast(`请为条目「${p.name}」绑定的头像填写对应角色名`, 'error');
            return;
          }
          if (!fallbackAvatarHash) fallbackAvatarHash = p.pairedAvatar.image;
          outParts.push({
            kind: 'avatar',
            op: 'add',
            target_key: null,
            target_alt: null,
            data: {
              roleName: rName,
              variant: p.pairedAvatar.variant || '工坊',
              image: p.pairedAvatar.image,
            },
          });
        }
      }
      return {
        title: fileTitle.trim() || (outParts[0]?.data && partName(outParts[0].kind, outParts[0].data)) || '我的组合',
        summary: fileSummary.trim(),
        intro: fileIntro.trim(),
        cover: customCover || fallbackAvatarHash || null,
        wbMode,
        bookName: wbMode === 'separate' ? bookName.trim() : null,
        revision: baseRevision,
        parts: outParts,
      };
    };
  }

  container.addEventListener('input', e => {
    if (e.target.type !== 'file' && e.target.closest('#studioBody')) drafts.queue();
  });
  container.addEventListener('change', e => {
    if (e.target.type !== 'file' && e.target.closest('#studioBody')) drafts.queue();
  });
  container.addEventListener('ws-auth', () => draw(false));
  draw(incomingReady);
}

async function pullIncomingCardDraft() {
  let bridgeError;
  if (embedded) {
    try {
      const d = await callHost('takePublishDraft');
      if (d) return d;
    } catch (err) { bridgeError = err; }
  }
  try {
    const raw = sessionStorage.getItem('dal_preview_publish_draft');
    if (raw) {
      sessionStorage.removeItem('dal_preview_publish_draft');
      return JSON.parse(raw);
    }
  } catch (err) {
    if (!bridgeError && err instanceof SyntaxError) throw new Error('开场草稿格式不完整。');
  }
  if (bridgeError) throw bridgeError;
  return null;
}
