// 发布台的组合部件。每个编辑器直接编辑共享部件契约里的 data。
import { $, $$, esc, toast } from '../lib/dom.js';
import { GAL_AUDIO_SLOTS, GAL_LOCATIONS } from '/shared/gal-catalog.js';
import { BUILTIN_MAP_COVERS } from '/shared/card-catalog.js';
import { KIND_LABEL, EXPRESSION_IDS, ROMANCE_STAGES, compileStoryEntry, normalizePhonePreset, partName } from '/shared/parts.js';

const names = { normal:'常态', smile:'微笑', shy:'害羞', angry:'生气', rage:'愤怒', sad:'难过', surprised:'惊讶', smug:'得意' };
const templates = {
  standee: { character:'', mode:'sprite', images:{}, layout:'portrait' },
  scene: { name:'' },
  audio: { name:'', kind:'bgm', usage:'' },
  story_pack: { title:'' },
  sticker: { character:'', name:'' },
  theme: { name:'', mode:'auto', mask:0.5, accent:'#9d8041' },
  phone_preset: { name:'', preset:null },
};

export const editableKinds = Object.keys(templates);

export function createPart(kind) {
  return { kind, op:'add', checked:true, expanded:true, data:JSON.parse(JSON.stringify(templates[kind])) };
}

function options(items, value) {
  return items.map(([id, label]) => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

function fields(kind, d, media) {
  const field = (name, label, hint = '', large = false, extra = '') => {
    const attr = `data-field="${name}" ${extra} placeholder="${esc(hint)}"`;
    return `<label class="ws-field">${label}${large
      ? `<textarea class="ws-textarea" ${attr}>${esc(d[name])}</textarea>`
      : `<input class="ws-input" ${attr} value="${esc(d[name])}">`}</label>`;
  };
  const select = (name, label, items) => `<label class="ws-field">${label}<select class="ws-select" data-field="${name}">
    ${options(items, d[name] || '')}</select></label>`;
  const row = (a,b) => `<div class="ws-row-2">${a}${b}</div>`;
  const image = (name, label, optional = true) => {
    const hash = kind === 'standee' ? d.images?.[name] : d[name];
    const src = media.image(hash);
    return `<div class="ws-asset">
      <label>
        <input type="file" data-asset="${name}" accept="image/*" aria-label="${label}">
        ${src ? `<img alt="" src="${esc(src)}">` : '<span aria-hidden="true">＋</span>'}
        <span>${label}</span>
      </label>
      ${hash && optional ? `<button data-clear-asset="${name}" type="button" aria-label="移除${label}">×</button>` : ''}
    </div>`;
  };
  const rating = select('rating','图片分级', [['safe','日常全年龄'],['ecchi','微醺亲密'],['nsfw','深度亲密']]);
  const character = field('character', '所属角色', '可填原创角色', false, 'list="workshopNames"');
  const workName = field('name', '名称');
  if (kind === 'standee') {
    const cutin = d.mode === 'cutin';
    const normal = media.image(d.images?.normal);
    return `
      ${row(character, field('outfit', '服装关键词', '可留空'))}
      ${row(select('mode', '用途', [['sprite', '剧场立绘'],['cutin', '招式特写']]), rating)}
      ${cutin ? row(field('triggers','招式或能力','多个词用顿号分开'), select('layout','构图',[['portrait','立绘'],['banner','横幅']])) : ''}
      <div class="ws-assets">${image('normal', cutin ? '特写' : '常态', false)}</div>
      ${!cutin && normal ? focusEditor(d, normal) : ''}
      ${cutin ? '' : `<details class="ws-more" ${Object.keys(d.images || {}).length > 1 ? 'open' : ''}>
        <summary>表情差分（选填）</summary>
        <p class="ws-muted">建议使用与常态图相同的画布和人物位置。</p>
        <div class="ws-assets">${EXPRESSION_IDS.slice(1).map(id => image(id, names[id])).join('')}</div>
      </details>`}`;
  }
  if (kind === 'scene') {
    return `
      ${row(field('name','地点名称','如 海边书店'), select('locationId', '使用地点', [['','新增地点'], ...GAL_LOCATIONS.map(loc => [loc.id, loc.name])]))}
      ${row(field('aliases','别名','多个地点名用顿号分开'), field('locationType','场景分类','如 商业街'))}
      ${row(field('atmosphere','环境氛围','如 安静、木质书架'), rating)}
      <div class="ws-assets">${image('day','日间',false)}${image('dusk','黄昏')}${image('night','夜晚')}</div>
      <span class="ws-muted">只传日间图也可以，黄昏和夜晚由剧场自动调色。</span>`;
  }
  if (kind === 'audio') {
    const slots = GAL_AUDIO_SLOTS.filter(s => s.kind === d.kind);
    const preview = media.files.get(d.hash)?.url || (d.hash ? `/api/audio/${d.hash}.${d.ext}` : '');
    return `
      ${row(select('kind','声音类型',[['bgm','剧场配乐'],['se','剧情音效']]), workName)}
      ${field('id', '替换曲目或新增标识', '选已有曲目，或输入自定义标识', false, 'list="slots-' + d.kind + '"')}
      ${field('usage', '适用场景（选填，仅新增曲目会提示给剧场）', d.kind === 'se' ? '如 空间震警报突袭' : '如 夜晚天台独白', false, 'maxlength="120"')}
      <div class="ws-actions">
        <label class="btn ws-file-button"><input type="file" accept=".ogg,.opus,.mp3" data-audio-file>${d.hash ? '更换音频' : '选择音频'}</label>
        <span class="ws-muted">OGG / Opus / MP3，单文件 ≤ 3 MB</span>
        ${preview ? `<audio controls preload="none" src="${esc(preview)}"></audio><button type="button" class="btn" data-clear-audio>移除</button>` : ''}
      </div>
      ${!d.hash ? field('url','或使用 HTTPS 静态直链','请勿填写需要密钥的地址',false,'type="url"') : ''}
      <span class="ws-muted">${!d.hash ? '播放外链时会连接外部网站。' : `移除文件后可改用外链。可替换 ${slots.length} 个内置槽位之一。`}</span>`;
  }
  if (kind === 'phone_preset') {
    return `${workName}
      <div class="ws-actions">
        <label class="btn ws-file-button"><input type="file" data-import-preset accept=".json,application/json">选择手机预设</label>
        <span class="ws-muted">仅保留提示词与排版设置，不携带连接信息。</span>
      </div>
      ${d.preset ? `<details class="ws-more"><summary>查看净化后的预设 · ${d.preset.prompts.length} 条提示</summary>
        <pre class="ws-code-pre">${esc(JSON.stringify(d.preset, null, 2))}</pre></details>` : ''}`;
  }
  if (kind === 'sticker') {
    return `${row(workName, character)}${row(field('id','表情标识','可留空，按图片自动生成'), rating)}
      ${field('meaning','情绪或语境','角色看见这张表情时应怎样理解')}
      <div class="ws-assets">${image('image', '表情图',false)}</div>`;
  }
  if (kind === 'theme') {
    const color = /^#[0-9a-f]{6}$/i.test(d.accent) ? d.accent : '#9d8041';
    return `${row(workName, select('mode','基础外观',[['auto','跟随小手机'],['light','白昼'],['dark','暗夜']]))}
      <div class="ws-assets">${image('home','主屏壁纸')}${image('chat','聊天壁纸')}</div>
      ${row(`<label class="ws-field">遮罩浓度 <output data-mask>${Math.round((d.mask ?? 0.5) * 100)}%</output>
        <input type="range" data-field="mask" min="0" max="1" step=".01" value="${esc(d.mask)}"></label>`,
        `<label class="ws-field">点缀色<input type="color" data-field="accent" value="${color}"></label>`)}
      ${rating}`;
  }
  if (kind === 'story_pack') {
    return `${row(field('title','奇遇标题','如 雨后的来禅高中'), field('location','触发地点','如 来禅高中'))}
      ${row(field('character','遇见谁','可选',false,'list="workshopNames"'),
        select('stage','最低好感阶段',[['','不限'], ...ROMANCE_STAGES.map(s => [s,s])]))}
      ${row(field('time','时间条件','可选'), field('weather','天气条件','可选'))}
      ${field('setting','事件设定','写下相遇的情境或秘密',true)}
      ${field('choices','互动方向','可以发生哪些不同的走向？',true)}
      <details class="ws-more" data-story><summary>预览生成的世界书条目</summary><pre class="ws-code-pre"></pre></details>`;
  }
  return '';
}

function focusEditor(d, normal) {
  return `<section class="ws-calibration">
    <div class="ws-actions"><strong>立绘校准</strong><span class="ws-muted">拖动视线到双眼中间，再标记头顶。</span></div>
    <div class="ws-calibration-grid">
      <div class="ws-focus-pad">
        <div data-focus-area>
          <img src="${esc(normal)}" alt="立绘校准原图" draggable="false">
          <button type="button" data-anchor="crown" aria-label="头顶，方向键可微调" title="头顶"></button>
          <button type="button" data-anchor="eye" aria-label="视线，方向键可微调" title="双眼正中"></button>
        </div>
      </div>
      <div class="ws-stage-column">
        <div class="ws-stage" data-stage>
          <img class="ws-stage-back" alt="" src="${esc(BUILTIN_MAP_COVERS[0])}">
          <img class="ws-stage-person" alt="剧场身高校准预览" src="${esc(normal)}">
          <span class="ws-stage-line">标准身高</span>
          <span class="ws-stage-bar">对话框</span>
        </div>
        <div class="ws-actions"><span class="ws-crown-key">头顶</span><span class="ws-eye-key">视线</span><span class="ws-muted">${esc(d.width)} × ${esc(d.height)}</span></div>
        <label class="ws-field">脸部尺寸 <output data-face-px></output>
          <input data-face-size type="range" min="1" max="${esc(d.height)}" step="1">
        </label>
        <button type="button" class="btn" data-anchor-reset>恢复参考位置</button>
      </div>
    </div>
  </section>`;
}

export function partEditor(part, index, media) {
  const { kind, data } = part;
  const title = partName(kind, data) || KIND_LABEL[kind];
  return `<div class="ws-part-row ws-editor" data-editor="${index}">
    <div class="ws-part-line">
      <input type="checkbox" data-parse-idx="${index}" aria-label="选择${esc(title)}" ${part.checked !== false ? 'checked' : ''}>
      <span class="ws-part-tag">${esc(KIND_LABEL[kind])}</span>
      <span class="ws-part-name" data-label>${esc(title)}</span>
      <button type="button" class="btn" data-edit-part aria-expanded="${!!part.expanded}">${part.expanded ? '收起' : '编辑'}</button>
      <button type="button" class="btn danger" data-delete-part>移除</button>
    </div>
    ${part.expanded ? `<div class="ws-editor-content">${fields(kind, data, media)}</div>` : ''}
  </div>`;
}

export function audioOptions() {
  return ['se','bgm'].map(kind => `<datalist id="slots-${kind}">
    ${GAL_AUDIO_SLOTS.filter(slot => slot.kind === kind).map(slot => `<option value="${esc(slot.id)}">${esc(slot.name)}</option>`).join('')}
  </datalist>`).join('');
}

function initialFocus(width, height) {
  return { head:[Math.round(width * .5), Math.round(height * .16)], facePx:Math.max(1, Math.round(height * .16)) };
}

function bindFocus(el, d, save) {
  const area = $('[data-focus-area]', el);
  if (!area) return;
  const person = $('.ws-stage-person', el);
  const eye = $('[data-anchor="eye"]', area);
  const top = $('[data-anchor="crown"]', area);
  const slider = $('[data-face-size]', el);
  const readout = $('[data-face-px]', el);
  const { width, height } = d;
  d.anchors ??= initialFocus(width, height);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(v)));
  const paint = () => {
    const { head:[x,y], facePx } = d.anchors;
    const crown = Math.max(0, y - facePx * .72);
    eye.style.left = top.style.left = (x / width * 100) + '%';
    eye.style.top = (y / height * 100) + '%';
    top.style.top = (crown / height * 100) + '%';
    slider.value = facePx;
    readout.textContent = facePx + ' px';
    // 用剧场的宽屏参考身高 155 cm 与脸部比例；真实身高及特殊构图仍由剧场处理。
    const scale = .174 / facePx;
    const start = .1945 - crown * scale;
    person.style.top = 100 * (y / height >= .135 ? Math.max(start, 1.002 - height * scale) : start) + '%';
    person.style.height = 100 * height * scale + '%';
    person.style.transform = `translateX(-${(x / width * .7 + .15) * 100}%)`;
  };
  const move = (anchor, x, y) => {
    const a = d.anchors;
    if (anchor === 'crown') a.facePx = clamp((a.head[1] - Math.max(y, 0)) / .72, 1, height);
    else a.head = [clamp(x, 0, width), clamp(y, 0, height)];
    paint();
    save();
  };

  let dragging = null;
  const follow = event => {
    if (!dragging || event.pointerId !== dragging.id) return;
    const rect = area.getBoundingClientRect();
    move(dragging.anchor, width * (event.clientX - rect.left - dragging.dx) / rect.width,
      height * (event.clientY - rect.top - dragging.dy) / rect.height);
  };
  area.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    const pin = event.target.closest('[data-anchor]');
    const anchor = pin?.dataset.anchor || 'eye';
    // 触控区左右错开，捏住标记边缘时也不让眼位跳到指尖。
    const rect = area.getBoundingClientRect();
    const {head:[x,y],facePx} = d.anchors;
    const targetY = anchor === 'eye' ? y : Math.max(0, y - .72 * facePx);
    dragging = {
      id:event.pointerId, anchor,
      dx:pin ? event.clientX - rect.left - x * rect.width / width : 0,
      dy:pin ? event.clientY - rect.top - targetY * rect.height / height : 0,
    };
    area.setPointerCapture(event.pointerId);
    if (!pin) follow(event);
  };
  area.onpointermove = follow;
  area.onpointerup = area.onpointercancel = area.onlostpointercapture = () => { dragging = null; };
  for (const pin of [top,eye]) pin.onkeydown = event => {
    const step = event.shiftKey ? 10 : 1;
    const [x,y] = d.anchors.head;
    const isTop = pin === top;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if ((!dx && !dy) || (isTop && !dy)) return;
    event.preventDefault();
    move(pin.dataset.anchor, x + dx, (isTop ? y - .72 * d.anchors.facePx : y) + dy);
  };
  slider.oninput = () => {
    d.anchors.facePx = Number(slider.value);
    paint();
    save();
  };
  $('[data-anchor-reset]', el).onclick = () => {
    d.anchors = initialFocus(width, height);
    paint();
    save();
  };
  paint();
}

export function bindPartEditors(root, parts, media, draw, save) {
  for (const el of $$('[data-editor]', root)) {
    const index = Number(el.dataset.editor);
    const part = parts[index];
    const { kind, data:d } = part;
    const refresh = () => {
      part.expanded = true;
      draw();
    };
    $('[data-edit-part]', el).onclick = () => {
      part.expanded = !part.expanded;
      draw();
    };
    $('[data-delete-part]', el).onclick = () => {
      parts.splice(index, 1);
      draw();
    };
    if (!part.expanded) continue;
    const story = $('[data-story]', el);
    const updateStory = () => {
      if (!story?.open) return;
      try {
        const entry = compileStoryEntry(d);
        $('pre',story).textContent = [entry.name, entry.content].join('\n');
      } catch (err) { $('pre',story).textContent = err.message; }
    };
    if (story) story.ontoggle = updateStory;
    for (const field of $$('[data-field]', el)) {
      const key = field.dataset.field;
      const update = () => {
        d[key] = field.type === 'range' ? Number(field.value) : field.value;
        $('[data-label]', el).textContent = partName(kind, d) || KIND_LABEL[kind];
        if (key === 'mask') $('[data-mask]',el).textContent = Math.round(d.mask * 100) + '%';
        updateStory();
        if (key === 'locationId' && d.locationId && !d.name) {
          d.name = GAL_LOCATIONS.find(loc => loc.id === d.locationId)?.name || '';
          $('[data-field="name"]', el).value = d.name;
        }
        if (key === 'mode' && kind === 'standee') refresh();
        if (key === 'kind' && kind === 'audio') {
          if (GAL_AUDIO_SLOTS.some(s => s.id === d.id && s.kind !== d.kind)) d.id = '';
          refresh();
        }
      };
      if (field.tagName === 'SELECT') field.onchange = update;
      else field.oninput = update;
    }
    for (const file of $$('[data-asset]', el)) {
      file.onchange = async () => {
        const chosen = file.files?.[0];
        if (!chosen) return;
        const name = file.dataset.asset;
        try {
          const img = await media.addImage(chosen, kind);
          if (kind === 'standee') {
            d.images[name] = img.hash;
            if (name === 'normal') {
              if (img.width !== d.width || img.height !== d.height) d.anchors = initialFocus(img.width, img.height);
              d.width = img.width;
              d.height = img.height;
            }
          } else d[name] = img.hash;
          if (kind === 'sticker' && !d.name) d.name = chosen.name.replace(/\.[^.]+$/, '');
          refresh();
        } catch (err) { toast(err.message, 'error'); }
      };
    }
    for (const btn of $$('[data-clear-asset]', el)) btn.onclick = () => {
      delete (kind === 'standee' ? d.images : d)[btn.dataset.clearAsset];
      refresh();
    };

    $('[data-import-preset]', el)?.addEventListener('change', async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        const clean = normalizePhonePreset(JSON.parse((await file.text()).replace(/^\uFEFF/, '')));
        d.name ||= clean.name;
        d.preset = clean.preset;
        refresh();
      } catch (err) {
        toast(err instanceof SyntaxError ? '请检查手机预设是否为 JSON 格式' : err.message, 'error');
      }
    });
    $('[data-audio-file]',el)?.addEventListener('change', async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        const audio = await media.addAudio(file);
        d.hash = audio.hash;
        d.ext = audio.ext;
        d.url = '';
        d.name ||= file.name.replace(/\.[^.]+$/, '');
        refresh();
      } catch (err) { toast(err.message, 'error'); }
    });
    $('[data-clear-audio]',el)?.addEventListener('click', () => {
      delete d.hash;
      delete d.ext;
      refresh();
    });
    if (kind === 'standee') bindFocus(el, d, save);
  }
}
