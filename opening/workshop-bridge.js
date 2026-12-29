// 【约战·开场建档】与创意工坊 / 跨局角色库 / 跨聊天存档抽屉桥接控制器。
(function () {
  'use strict';

  var SPIRITS_LS = 'dal-workshop-spirits:v1';
  var RIGHT_WING_SLOTS = [
    [72, 72.4],
    [72, 84.8],
    [62, 75.5],
  ];

  function tx(x) {
    return 50 + 1.75 * (x - 50);
  }

  function transformTreePath(d) {
    return d.replace(/([ML])(\s*[\d.]+)(\s+[\d.]+)/g, function (_, cmd, rx, ry) {
      return cmd + (6.4 * tx(parseFloat(rx))).toFixed(2) + ' ' + (9 * parseFloat(ry)).toFixed(2);
    });
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function getHostBridge(win) {
    try {
      if (win.DALWorkshop) return win.DALWorkshop;
      if (win.parent && win.parent !== win && win.parent.DALWorkshop) return win.parent.DALWorkshop;
    } catch (e) {}
    return null;
  }

  function guardAvatar(win, container, label) {
    const img=container.querySelector('img');
    if (!img) return;
    img.onload=()=>win.DALMediaResolver?.loaded(img.src);
    img.onerror=()=>{
      const parent=img.parentElement;
      win.DALMediaResolver?.failed(img.src);
      img.remove();
      if (!parent) return;
      delete parent.dataset.img;
      if (label) parent.textContent=label;
    };
  }
  function resolveAvatarSrc(win, avatar, diskAvatar) {
    var raw = String(diskAvatar || avatar || '').trim();
    if (!raw) return '';
    if (/^https?:/i.test(raw)) return win.__DAL_ART_URL__?.(raw) ?? raw;
    if (/^data:|^\/art\/|^\/(?:api|user)\/images\//i.test(raw)) return raw;
    if (raw.indexOf('preset:') === 0) {
      var key = raw.slice(7);
      var all = (win.DALOpeningCatalog && win.DALOpeningCatalog.ALL_SPIRIT_AVATAR_PRESETS) || [];
      for (var i = 0; i < all.length; i++) {
        var row = all[i];
        if (Array.isArray(row)) {
          if (row[0] === raw || row[0] === key) {
            var tUrl = row[2];
            return win.__DAL_ART_URL__?.(tUrl) ?? tUrl;
          }
        } else if (row && (row.key === key || row.id === raw)) {
          var url = 'panel/' + row.file;
          return win.__DAL_ART_URL__?.(url) ?? url;
        }
      }
    }
    var hash = raw.replace(/^avatar:/, '');
    if (/^[0-9a-f]{64}$/i.test(hash)) {
      if (win.__DAL_PREVIEW_API_ORIGIN__) {
        return win.__DAL_PREVIEW_API_ORIGIN__ + '/api/images/' + hash.toLowerCase() + '.webp';
      }
      return '/user/images/dal-workshop/' + hash.toLowerCase() + '.webp';
    }
    return '';
  }

  window.DALOpeningWorkshopExt = {
    mount: function mount(ctx) {
      var doc = ctx.document;
      var win = ctx.window;
      var core = ctx.core;
      var life = (ctx.lifetime || win.DALOpeningLifetime).create({window:win});
      var getDraft = ctx.getDraft;
      var saveDraft = ctx.saveDraft;
      var replaceDraft = ctx.replaceDraft;
      var store = ctx.store;
      var tree = ctx.tree;
      var browse = ctx.browse;
      var characters = ctx.characters;
      var wizard = ctx.wizard;
      var summary = ctx.summary;
      var suspended = false;

      function readSpiritLibrary(strict) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.getSpirits === 'function') {
          try {
            return hb.getSpirits() || [];
          } catch (e) {}
        }
        try {
          var raw = win.localStorage.getItem(SPIRITS_LS);
          var list = raw ? JSON.parse(raw) : [];
          if (!Array.isArray(list)) throw new Error('角色库格式无法识别');
          return list;
        } catch (e) {
          if (strict) throw e;
          return [];
        }
      }

      function persistLocal(key, value) {
        win.localStorage.setItem(key, JSON.stringify(value));
        return value;
      }

      function saveStatus(message) {
        var status = doc.getElementById('openingSendStatus');
        if (status) status.textContent = message;
      }

      var storageHint = '请检查浏览器存储空间或权限，再试一次。';

      async function saveLocalSpiritToLib(sp) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.upsertLocalSpirit === 'function') {
          return hb.upsertLocalSpirit(sp);
        }
        var list = readSpiritLibrary(true).slice();
        var libId = 'local:' + sp.name;
        var item = {
          libId: libId,
          source: 'local',
          savedAt: Date.now(),
          spirit: Object.assign({}, sp),
        };
        var idx = -1;
        for (var i = 0; i < list.length; i++) {
          if (list[i].libId === libId || (list[i].source === 'local' && list[i].spirit && list[i].spirit.name === sp.name)) {
            idx = i;
            break;
          }
        }
        if (idx >= 0) list[idx] = item;
        else list.unshift(item);
        return persistLocal(SPIRITS_LS, list);
      }

      async function removeLocalSpiritFromLib(libId) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.removeLocalSpirit === 'function') {
          return hb.removeLocalSpirit(libId);
        }
        var list = readSpiritLibrary(true).filter(function (x) {
          return x.libId !== libId;
        });
        return persistLocal(SPIRITS_LS, list);
      }

      function readSavesStore(strict) {
        return win.DALOpeningSaves.read(win, strict, store, getHostBridge(win));
      }

      function normalizeSave(raw) {
        const draft = core.normalize(raw);
        if (!(draft.identity || draft.world || draft.scene || draft.playedSpirit || draft.customSpirits.length ||
            (draft.playerKind === 'custom' && raw.playerSpirit)))
          throw new Error('没有可读取的开局资料。');
        return draft;
      }

      function writeSaveSlot(opts) {
        return win.DALOpeningSaves.write(win, opts, store, getHostBridge(win));
      }

      summary?.bindSaveOpening?.(function (draft) {
        var title = [draft.nameOverride || '玩家', draft.openingSpirit || '开场'].join(' · ');
        return writeSaveSlot({name:title, draft:draft});
      });

      async function removeSaveSlot(slotId) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.deleteSlot === 'function') {
          return hb.deleteSlot(slotId);
        }
        var cur = Object.assign({}, readSavesStore(true));
        cur.slots = (cur.slots || []).filter(function (s) {
          return s.id !== slotId;
        });
        return persistLocal(win.DALOpeningSaves.key, cur);
      }

      function publishOpening(name, source) {
        const draft = core.confirmedDraft(source);
        if (draft.playerKind !== 'canon' && !['shido-self','shiori-self'].includes(draft.identity)) {
          draft.name = draft.nameOverride || '{{user}}';
          if (draft.playerKind === 'custom') draft.playerSpirit.name = draft.name;
        }
        const hb = getHostBridge(win);
        if (typeof hb?.publishSave === 'function') return hb.publishSave(name, draft);
        openWorkshopUI({ path:'/publish?from=card-save', draftPayload:{type:'save',save:{name,draft}} });
      }

      function openWorkshopUI(opts) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.open === 'function') {
          hb.open(opts || {});
          return;
        }
        var fallbackUrl =
          win.__DAL_PREVIEW_API_ORIGIN__ ||
          (typeof __DAL_WORKSHOP_FALLBACK_ORIGIN__ === 'string' && __DAL_WORKSHOP_FALLBACK_ORIGIN__
            ? __DAL_WORKSHOP_FALLBACK_ORIGIN__
            : win.DALMediaResolver?.origins.workshop);
        if (!fallbackUrl) { win.alert('本地预览未连接工坊，请在酒馆内打开。'); return; }
        var path = (opts && opts.path) || '/';
        if (opts && opts.draftPayload) {
          try {
            win.sessionStorage.setItem('dal_preview_publish_draft', JSON.stringify(opts.draftPayload));
          } catch (e) {}
        }
        win.open(fallbackUrl + path, '_blank', 'noopener');
      }

      // --- 1. 挂载 P1 封面第二排按钮 ---
      var titleWrap = doc.getElementById('openingTitleWrap');
      var titleActions = doc.getElementById('openingTitleActions');
      var subRow = doc.createElement('div');
      subRow.className = 'dal-title-subactions';
      subRow.innerHTML =
        '<button type="button" class="dal-sub-btn" id="btnOpenWorkshop">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/></svg>' +
        '<span>创意工坊</span><span class="dal-sub-badge" id="wsCoverBadge" hidden>0</span></button>' +
        '<button type="button" class="dal-sub-btn" id="btnOpenUpdates">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>' +
        '<span>在线更新</span></button>' +
        '<button type="button" class="dal-sub-btn" id="btnOpenSaves">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"/></svg>' +
        '<span>开局模板</span></button>' +
        '<button type="button" class="dal-sub-btn" id="btnOpenGuide">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>' +
        '<span>迁移指南</span></button>';
      if (titleActions && titleActions.parentNode) {
        titleActions.after(subRow);
      } else if (titleWrap) {
        titleWrap.appendChild(subRow);
      }

      function refreshCoverBadge() {
        var badge = doc.getElementById('wsCoverBadge');
        if (!badge) return;
        badge.title = '';
        var libCount = readSpiritLibrary().length;
        if (libCount > 0) {
          badge.textContent = String(libCount);
          badge.hidden = false;
        } else {
          badge.hidden = true;
        }
      }

      doc.getElementById('btnOpenWorkshop').addEventListener('click', function () {
        openWorkshopUI();
      });

      // 主卡通过同源 iframe 挂载，独立预览有时不允许访问父窗口。
      var updateKey = Symbol.for('date-a-live.updates'), updateHost = win;
      var updates = doc.getElementById('btnOpenUpdates');
      try {
        if (win.parent && win.parent !== win && win.parent.document) updateHost = win.parent;
      } catch (_) {}
      function refreshUpdateBadge() {
        if (!updates || suspended) return;
        var show = Boolean(updateHost[updateKey]?.hasUpdate?.());
        updates.className = show ? 'dal-sub-btn has-update' : 'dal-sub-btn';
        updates.setAttribute('aria-label', show ? '在线更新，有可用更新' : '在线更新');
      }
      if (updates) {
        life.listen(updateHost, 'dal-updates-changed', refreshUpdateBadge);
        life.listen(updates, 'click', function () {
          var updater = updateHost[updateKey];
          if (updater?.open) updater.open();
          else win.alert('请在酒馆启用角色卡的「约战 · 在线更新」脚本，再从这里打开。');
        });
        refreshUpdateBadge();
      }

      var GUIDE_SHOTS = [
        {
          title: '① 0 楼开场 · 卡巴拉生命树建档',
          desc: '正常导入后 0 楼自动渲染为交互封面与十质点生命树（不该只显示纯文本）。',
          url: 'guide/guide-01-opening-1dce1b3261.webp',
        },
        {
          title: '② 正文楼层 · 顶部状态栏与对白立绘卡',
          desc: '顶部悬浮时间/地点 HUD，角色说话自动配半身立绘卡（琴里自动识别黑白发带）。',
          url: 'guide/guide-02-novel-8afb5e8c2d.webp',
        },
        {
          title: '③ 右侧面板 · 故事章节与双态小手机',
          desc: '点悬浮球可切故事章节图、天宫市地图与小手机（短信/动态/相册/排障自检）。',
          url: 'guide/guide-03-panel-d83c2090c4.webp',
        },
        {
          title: '④ Gal 剧场 · 全幅立绘舞台与逐拍演出',
          desc: '在确认页开启剧场，首段回复到达后自动上台。按 Esc 暂回聊天，点悬浮球可继续阅读。',
          url: 'guide/guide-04-gal-103d1ec59f.webp',
        },
      ];

      var guideDlg = doc.createElement('dialog');
      guideDlg.id = 'dalGuideDialog';
      guideDlg.className = 'dal-ws-dialog';
      guideDlg.setAttribute('aria-label', '三分钟迁移与美化验收指南');
      doc.body.appendChild(guideDlg);

      function openGuideDialog() {
        guideDlg.innerHTML =
          '<header class="dal-editor-head" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
          '<h2 style="margin:0;font-size:18px">三分钟迁移与美化验收指南</h2>' +
          '<button type="button" class="dal-text-action" id="btnCloseGuideDlg">关闭</button>' +
          '</header>' +
          '<div style="max-height:70vh;overflow-y:auto;padding-right:4px;font-size:13px;line-height:1.65;color:inherit">' +
          '<h3 style="margin:6px 0 8px;font-size:14.5px">一、正常美化应该长什么样</h3>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin-bottom:14px">' +
          GUIDE_SHOTS.map(function (item) {
            return (
              '<figure style="margin:0;border:1px solid rgba(157,128,65,0.28);border-radius:8px;overflow:hidden;background:rgba(15,18,28,0.06)">' +
              '<img data-dal-src="' + esc(item.url) + '" alt="' + esc(item.title) + '" loading="lazy" style="display:block;width:100%;aspect-ratio:16/10;object-fit:cover;background:#141824">' +
              '<figcaption style="padding:7px 9px"><strong style="display:block;font-size:12.5px">' + esc(item.title) + '</strong>' +
              '<span style="font-size:11.8px;opacity:0.82">' + esc(item.desc) + '</span></figcaption></figure>'
            );
          }).join('') +
          '</div>' +
          '<h3 style="margin:10px 0 6px;font-size:14.5px">二、换新卡版本三步无损迁移</h3>' +
          '<ol style="margin:0 0 14px;padding-left:18px">' +
          '<li><strong>迁聊天与小手机记录（只需 1 个 .jsonl）</strong>：在旧卡左下角菜单点「导出聊天 (.jsonl)」，切到新版本角色卡后点「导入聊天」。正文楼层、MVU 变量、<strong>小手机短信与朋友圈动态全都存在 .jsonl 里</strong>，无需单独拆文件。</li>' +
          '<li><strong>复用开局资料与工坊扩展</strong>：在封面点「开局模板」可套用上次设定。想接着读，请打开原聊天。旧局的工坊内容可在「创意工坊 → 已导入」核对。</li>' +
          '<li><strong>跨设备 / 换浏览器带走自裁头像与相册</strong>：同浏览器换卡无需操作；换电脑或清缓存前，打开卡内「小手机 → 设置 → 迁移与本地个性化备份」，一键导出 JSON 到新设备导入即可。</li>' +
          '</ol>' +
          '<h3 style="margin:10px 0 6px;font-size:14.5px">三、30 秒常见异常自救</h3>' +
          '<ul style="margin:0 0 6px;padding-left:18px">' +
          '<li><strong>0 楼只有纯文字、没有开场界面</strong>：确认已安装启用 <strong>Tavern Helper（酒馆助手）</strong> 与 <strong>Regex</strong>，并在酒馆正则面板勾选「允许局部正则」，随后刷新页面或新开对话。</li>' +
          '<li><strong>首楼冲上 15 万+ Token</strong>：确认已安装启用 <strong>ST-Prompt-Template（EJS 模板）</strong>（未装时条件战斗档不会自动裁剪），且不要把世界书里多卷 <code>[剧情]</code> 全改成蓝灯常亮；进局后可在「小手机 → 设置 → 关于与排障」查看实时环境自检。</li>' +
          '<li><strong>手改过世界书又想热更</strong>：打开「在线更新」逐项核对。手改条目默认保留，确认勾选才会覆盖。换卡后，可在「创意工坊 → 已导入」点「一键迁移同步上一版作品」。</li>' +
          '</ul>' +
          '</div>';
        win.DALLoadMedia?.(guideDlg);
        var closeBtn = guideDlg.querySelector('#btnCloseGuideDlg');
        if (closeBtn) {
          closeBtn.onclick = function () {
            guideDlg.close();
          };
        }
        life.fitDialogToChat(guideDlg);
        if (typeof guideDlg.showModal === 'function') guideDlg.showModal();
        else guideDlg.setAttribute('open', 'open');
      }

      var openGuideBtn = (subRow.querySelector && subRow.querySelector('#btnOpenGuide')) || doc.getElementById('btnOpenGuide');
      if (openGuideBtn) {
        openGuideBtn.addEventListener('click', openGuideDialog);
      }

      // --- 2. 挂载跨聊天「开局模板」弹窗与 P7「保存存档 / 发布到工坊」 ---
      var savesDlg = doc.createElement('dialog');
      savesDlg.id = 'dalSavesDialog';
      savesDlg.className = 'dal-ws-dialog';
      savesDlg.setAttribute('aria-label', '套用与管理开局模板');
      doc.body.appendChild(savesDlg);

      function renderSavesDialog() {
        var st = readSavesStore();
        var cards = [];
        if (st.last && st.last.draft) {
          cards.push(renderSaveRowHtml(st.last, true));
        }
        (st.slots || []).forEach(function (slot) {
          cards.push(renderSaveRowHtml(slot, false));
        });

        savesDlg.innerHTML =
          '<header class="dal-editor-head" style="display:flex;flex-wrap:wrap;gap:5px 12px;justify-content:space-between;align-items:center;margin-bottom:8px">' +
          '<h2 style="margin:0;font-size:18px;white-space:nowrap">套用开局模板</h2>' +
          '<div style="display:flex;gap:12px;align-items:center;white-space:nowrap">' +
          '<label class="dal-text-action" style="cursor:pointer;margin:0"><input type="file" id="inpImportSaveJson" accept=".json" hidden>导入 JSON</label>' +
          '<button type="button" class="dal-text-action" id="btnCloseSavesDlg">关闭</button>' +
          '</div></header>' +
          '<p class="dal-hint">只带入开场设定。要继续故事，请在酒馆打开原聊天或检查点。</p>' +
          (cards.length
            ? '<div class="dal-ws-save-list">' + cards.join('') + '</div>'
            : '<p style="margin:24px 0;color:#7b7160;font-size:13.5px;text-align:center">暂无模板。可在建档最后一页「命运之页」保存常用开局。</p>');

        savesDlg.querySelector('#btnCloseSavesDlg').onclick = function () {
          savesDlg.close();
        };

        var fileInp = savesDlg.querySelector('#inpImportSaveJson');
        if (fileInp) {
          fileInp.onchange = function (ev) {
            var f = ev.target.files && ev.target.files[0];
            if (!f) return;
            var reader = new FileReader();
            reader.onload = function () {
              try {
                var obj = JSON.parse(String(reader.result || '{}'));
                const data = Array.isArray(obj.parts) ? obj.parts.find(part => part?.kind === 'save' || (!part?.kind && part?.data?.draft))?.data : obj;
                const d = normalizeSave(data?.draft ?? data);
                const nm = data.name || f.name.replace(/\.json$/i, '');
                writeSaveSlot({ name: nm, draft: d }).then(renderSavesDialog, function (err) { win.alert('未能导入存档。' + (err?.message || storageHint)); });
              } catch (err) {
                win.alert('存档 JSON 格式无法识别。' + err.message);
              }
            };
            reader.readAsText(f);
          };
        }

        Array.prototype.forEach.call(savesDlg.querySelectorAll('[data-load-save]'), function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-load-save');
            var hit = (st.last && st.last.id === id ? st.last : null) || (st.slots || []).find(function (x) { return x.id === id; });
            if (!hit || !hit.draft) return;
            let nextDraft;
            try { nextDraft = normalizeSave(hit.draft); }
            catch (err) { win.alert('无法读取开局存档。' + err.message); return; }
            replaceDraft(nextDraft);
            wizard.restoreUI();
            syncP2WorkshopUI();
            saveDraft(true);
            savesDlg.close();
            var targetPage = wizard.firstIncompleteDraftPage ? wizard.firstIncompleteDraftPage() || 'p7' : 'p7';
            wizard.goto(targetPage);
            if (targetPage === 'p7') summary.renderSummary();
          };
        });

        Array.prototype.forEach.call(savesDlg.querySelectorAll('[data-pub-save]'), function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-pub-save');
            var hit = (st.last && st.last.id === id ? st.last : null) || (st.slots || []).find(function (x) { return x.id === id; });
            if (!hit) return;
            savesDlg.close();
            publishOpening(hit.name, hit.draft);
          };
        });

        Array.prototype.forEach.call(savesDlg.querySelectorAll('[data-exp-save]'), function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-exp-save');
            var hit = (st.last && st.last.id === id ? st.last : null) || (st.slots || []).find(function (x) { return x.id === id; });
            if (!hit) return;
            var blob = new Blob([JSON.stringify({ name: hit.name, draft: hit.draft }, null, 2)], { type: 'application/json' });
            var a = doc.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = '约战开局存档-' + hit.name + '.json';
            a.click();
            setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
          };
        });

        Array.prototype.forEach.call(savesDlg.querySelectorAll('[data-del-save]'), function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-del-save');
            removeSaveSlot(id).then(renderSavesDialog, function () { win.alert('未能删除存档。' + storageHint); });
          };
        });
      }

      function renderSaveRowHtml(slot, isPinned) {
        var d = slot.draft || {};
        var worldLabel = { 'shido-in': '士道在场', 'shiori-in': '士织在场', none: '无原主角' }[d.world] || '默认世界';
        var ocCount = Array.isArray(d.customSpirits) ? d.customSpirits.length : 0;
        var meta = [worldLabel, d.gender ? d.gender + '主' : '', ocCount ? '含 ' + ocCount + ' 位原创精灵' : ''].filter(Boolean).join(' · ');
        return (
          '<div class="dal-ws-save-card ' + (isPinned ? 'is-pinned' : '') + '">' +
          '<div>' +
          '<div style="font-weight:600;font-size:14.5px">' + (isPinned ? '置顶 · ' : '') + esc(slot.name || '开局存档') + '</div>' +
          '<div style="font-size:12px;color:#7b7160;margin-top:2px">' + esc(meta) + '</div>' +
          '</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">' +
          '<button type="button" class="dal-btn" style="min-height:32px;padding:4px 12px;font-size:12.5px" data-load-save="' + esc(slot.id) + '">套用</button>' +
          '<button type="button" class="dal-btn ghost" style="min-height:32px;padding:4px 10px;font-size:12px" data-pub-save="' + esc(slot.id) + '">发布到工坊</button>' +
          '<button type="button" class="dal-text-action" data-exp-save="' + esc(slot.id) + '">导出</button>' +
          (!isPinned ? '<button type="button" class="dal-text-action" style="color:#a93b3b" data-del-save="' + esc(slot.id) + '">删除</button>' : '') +
          '</div></div>'
        );
      }

      doc.getElementById('btnOpenSaves').addEventListener('click', function () {
        renderSavesDialog();
        life.fitDialogToChat(savesDlg);
        savesDlg.showModal();
      });

      // 在 P7 命运之页增加「保存为开局存档」与「发布存档到工坊」按钮，并在点击「开始约会」时自动更新置顶「上次开局」
      var sumCard = doc.getElementById('sumCard');
      if (sumCard) {
        var p7Bar = doc.createElement('div');
        p7Bar.className = 'dal-ws-p7-bar';
        p7Bar.innerHTML =
          '<button type="button" class="dal-btn ghost" id="btnP7SaveSlot">保存为开局模板</button>' +
          '<button type="button" class="dal-btn ghost" id="btnP7PublishSave">发布此开局到工坊</button>';
        sumCard.after(p7Bar);

        doc.getElementById('btnP7SaveSlot').addEventListener('click', function () {
          var defName = (getDraft().nameOverride || '自定义') + ' · ' + (getDraft().openingSpirit || '通用开局');
          var nm = win.prompt('为这份开局模板命名（最多保存 30 份，跨聊天通用）：', defName);
          if (!nm || !nm.trim()) return;
          writeSaveSlot({ name: nm.trim(), draft: getDraft() }).then(function () {
            saveStatus('已存入「开局模板」列表：' + nm.trim());
          }, function (err) {
            saveStatus('未能保存开局存档，当前草稿仍保留。' + (err?.message?.includes('30') ? err.message : storageHint));
          });
        });

        doc.getElementById('btnP7PublishSave').addEventListener('click', function () {
          var defName = (getDraft().nameOverride || '自定义') + '开局档';
          var nm = win.prompt('发布到工坊的存档标题：', defName);
          if (!nm || !nm.trim()) return;
          publishOpening(nm.trim(), getDraft());
        });
      }

      summary?.bindLastOpening?.(function (draft) {
        writeSaveSlot({ name: '上次开局', draft: draft, isLast: true }).catch(function () {
          saveStatus('本局开场已保留，但「上次开局」未能更新。' + storageHint);
        });
      });

      // --- 3. 在原创精灵编辑器（#dalSpiritEditor）加入「存入角色库」与「发布到工坊」 ---
      var editorActions = doc.querySelector('#dalSpiritEditor .dal-editor-actions');
      if (editorActions) {
        var btnLib = doc.createElement('button');
        btnLib.type = 'button';
        btnLib.className = 'dal-btn ghost';
        btnLib.textContent = '存入角色库';
        btnLib.onclick = function () {
          var prof = core.profile((getDraft().npcEditor && getDraft().npcEditor.profile) || {});
          if (!prof.name) {
            characters.editorStatus('请先填写角色姓名后再存入角色库。');
            return;
          }
          if (!win.DALOpeningVariableSeed.isSafeVariableKey(prof.name)) {
            characters.editorStatus('姓名含有不能写入变量的字符，请修改后再存入角色库。');
            return;
          }
          saveLocalSpiritToLib(prof).then(function () {
            syncP2WorkshopUI();
            characters.editorStatus('已存入跨局「工坊与自建」角色库，以后新开任何一局都可直接选用。');
          }, function () {
            characters.editorStatus('未能存入角色库，当前编辑内容仍保留。' + storageHint);
          });
        };

        var btnPubSp = doc.createElement('button');
        btnPubSp.type = 'button';
        btnPubSp.className = 'dal-text-action';
        btnPubSp.textContent = '发布到工坊';
        btnPubSp.onclick = function () {
          var prof = core.profile((getDraft().npcEditor && getDraft().npcEditor.profile) || {});
          if (!prof.name) {
            characters.editorStatus('请先填写完整的角色姓名与设定后再发布。');
            return;
          }
          var dlg = doc.getElementById('dalSpiritEditor');
          if (dlg && dlg.open) dlg.close();
          var hb = getHostBridge(win);
          if (hb && typeof hb.publishSpirit === 'function') {
            hb.publishSpirit(prof);
          } else {
            openWorkshopUI({
              path: '/publish?from=card-spirit',
              draftPayload: { type: 'spirit', spirit: prof },
            });
          }
        };

        editorActions.append(btnLib, btnPubSp);
      }

      // Only three drawings fit on the right wing. The draft owns the full
      // cast, and choosing or saving any member opens their page in the tree.
      let wingPage = 0, wingPager, lastDraft;
      for (const id of ['btnSaveCustom','btnChooseCustom','btnDeleteCustom','btnClearCustomChoice']) {
        const button = doc.getElementById(id);
        if (button) life.listen(button,'click',() => syncP2WorkshopUI(getDraft().npcEditor?.id));
      }

      var submenu = doc.getElementById('dalP2CharacterSubmenu');
      var wsGroup = doc.createElement('div');
      wsGroup.id = 'dalP2WorkshopGroup';
      wsGroup.className = 'dal-ws-submenu-group';
      if (submenu) submenu.appendChild(wsGroup);

      var spDlg = doc.createElement('dialog');
      spDlg.id = 'dalWsSpiritDialog';
      spDlg.className = 'dal-ws-dialog';
      spDlg.setAttribute('aria-label', '工坊与自建精灵档案');
      doc.body.appendChild(spDlg);

      function findActiveCustomByName(name) {
        var arr = getDraft().customSpirits || [];
        for (var i = 0; i < arr.length; i++) {
          if (arr[i] && arr[i].name === name) return arr[i];
        }
        return null;
      }

      function addSpiritToCurrentDraft(sp) {
        var existing = findActiveCustomByName(sp.name);
        if (existing) return existing;
        var d = getDraft();
        if (!win.DALOpeningVariableSeed.isSafeVariableKey(sp.name)) {
          win.alert('请先修改角色姓名，再加入本局。');
          return null;
        }
        var id = 'oc-' + d.nextCustomId++;
        var clean = Object.assign(core.profile(sp), { id: id });
        if (sp.avatar) clean.avatar = sp.avatar;
        d.customSpirits.push(clean);
        saveDraft(true);
        syncP2WorkshopUI(id);
        return clean;
      }

      function removeSpiritFromCurrentDraft(name) {
        var d = getDraft();
        var hit = findActiveCustomByName(name);
        if (!hit) return;
        if (d.npcEditor && d.npcEditor.id === hit.id) {
          if (characters.editorDirty()) d.npcEditor.id = '';
          else d.npcEditor = null;
        }
        d.customSpirits = (d.customSpirits || []).filter(function (x) {
          return x.id !== hit.id;
        });
        if (d.openingSpirit === hit.id) d.openingSpirit = '';
        saveDraft(true);
        browse.updateOpeningSpiritVisual();
        syncP2WorkshopUI();
      }

      function openWsSpiritDossier(item) {
        var sp = item.spirit || item;
        var active = findActiveCustomByName(sp.name);
        if (active) showWingPage(active.id);
        var differentForm = active && item.source !== 'draft' &&
          (core.hasInverse(active) || core.hasInverse(sp)) && core.profileText(active) !== core.profileText(sp);
        var isOpening = Boolean(active && getDraft().openingSpirit === active.id);
        var avaUrl = resolveAvatarSrc(win, sp.avatar, sp.diskAvatar);
        var activeCount = (getDraft().customSpirits || []).length;

        var fields = [
          ['识别代号', sp.codename ? '<' + sp.codename + '>' : ''],
          ['显现天使', sp.angel],
          ['神威灵装', sp.dress],
          [core.hasInverse(sp) ? '常态战力' : '灵力阶位', sp.powerTier ? sp.powerTier + ' 阶' : ''],
          ['开局形态', core.formLabel(sp)],
          ['魔王名称', sp.demon],
          ['反转战力', core.validInverseTier(sp.inversePowerTier) ? sp.inversePowerTier + '级' : ''],
        ].filter(function (r) { return r[1]; });

        var longFields = [
          ['外貌特征', sp.appearance],
          ['性格侧写', sp.personality],
          ['身世背景', sp.background],
          ['核心能力', sp.ability],
          ['限制与代价', sp.limit],
          ['魔王权能', sp.demonAbility],
          ['反转灵装', sp.inverseDress],
          ['反转人格', sp.inversePersonality],
          ['反转诱因', sp.inverseTrigger],
          ['反转限制与代价', sp.demonLimit],
        ].filter(function (r) { return r[1]; });

        spDlg.innerHTML =
          '<header class="dal-editor-head" style="display:flex;justify-content:space-between;align-items:center">' +
          '<span style="font-size:12px;letter-spacing:.12em;color:#8f6f2a">' + (item.source === 'draft' ? '本局档案' : item.source === 'workshop' ? 'WORKSHOP SPIRIT · 工坊导入' : 'CUSTOM SPIRIT · 本地自建') + '</span>' +
          '<button type="button" class="dal-text-action" id="btnCloseWsSp">返回</button>' +
          '</header>' +
          '<div class="dal-ws-dossier-top">' +
          '<div class="dal-ws-dossier-ava">' +
          (avaUrl ? '<img src="' + esc(avaUrl) + '" alt="' + esc(sp.name) + '">' : esc(core.monogram(sp.name))) +
          '</div>' +
          '<div>' +
          '<h2 style="margin:0 0 6px;font-size:22px">' + esc(sp.name) + '</h2>' +
          '<dl class="dal-ws-kv-list">' +
          fields.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') +
          '</dl>' +
          '</div></div>' +
          '<dl class="dal-ws-kv-list">' +
          longFields.map(function (r) { return '<div class="full"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') +
          '</dl>' +
          '<div class="dal-editor-actions" style="margin-top:16px;display:flex;flex-wrap:wrap;gap:8px;align-items:center">' +
          (differentForm ? '<p class="dal-hint" style="flex-basis:100%">同名角色在本局另有设定。选择初始精灵会沿用本局档案，扮演则采用此处的角色库版本。</p>' : '') +
          '<button type="button" class="dal-btn major" id="btnWsChooseInit">' + (isOpening ? '已设为初始精灵 · 继续建档' : '选择她为初始精灵') + '</button>' +
          '<button type="button" class="dal-btn ghost" id="btnWsToggleJoin">' + (active ? '移出本局' : '加入本局') + ' · 当前 ' + activeCount + ' 位' + '</button>' +
          '<button type="button" class="dal-text-action" id="btnWsPlayAs">扮演这位精灵</button>' +
          '<button type="button" class="dal-text-action" id="btnWsPubSp">发布到工坊</button>' +
          (item.source === 'local' && item.libId ? '<button type="button" class="dal-text-action" style="color:#a93b3b" id="btnWsDelLib">从角色库删除</button>' : '') +
          '</div>';

        if (avaUrl) guardAvatar(win,spDlg,core.monogram(sp.name));
        spDlg.querySelector('#btnCloseWsSp').onclick = function () {
          spDlg.close();
        };

        spDlg.querySelector('#btnWsToggleJoin').onclick = function () {
          if (active) removeSpiritFromCurrentDraft(sp.name);
          else addSpiritToCurrentDraft(sp);
          openWsSpiritDossier(item);
        };

        spDlg.querySelector('#btnWsChooseInit').onclick = function () {
          var rec = active || addSpiritToCurrentDraft(sp);
          if (!rec) return;
          getDraft().openingSpirit = rec.id;
          saveDraft(true);
          browse.updateOpeningSpiritVisual();
          syncP2WorkshopUI(rec.id);
          spDlg.close();
          wizard.goto('p3');
        };

        spDlg.querySelector('#btnWsPlayAs').onclick = function () {
          var d = getDraft();
          characters.switchPlayerKind('custom');
          d.playerSpirit = Object.assign(core.profile(sp), { name: sp.name });
          d.playerSealer = false;
          d.nameOverride = sp.name;
          d.name = sp.name;
          if (sp.avatar) d.playerAvatar = sp.avatar;
          // 避免与 NPC 列表重名冲突
          if (active) removeSpiritFromCurrentDraft(sp.name);
          characters.renderPlayerBranch();
          saveDraft(true);
          spDlg.close();
          wizard.goto(d.gender ? (d.world ? 'p5' : 'p4') : 'p3');
        };

        spDlg.querySelector('#btnWsPubSp').onclick = function () {
          spDlg.close();
          var hb = getHostBridge(win);
          if (hb && typeof hb.publishSpirit === 'function') {
            hb.publishSpirit(sp);
          } else {
            openWorkshopUI({
              path: '/publish?from=card-spirit',
              draftPayload: { type: 'spirit', spirit: sp },
            });
          }
        };

        var delBtn = spDlg.querySelector('#btnWsDelLib');
        if (delBtn) {
          delBtn.onclick = function () {
            removeLocalSpiritFromLib(item.libId).then(function () {
              spDlg.close();
              syncP2WorkshopUI();
            }, function () { win.alert('未能从角色库删除。' + storageHint); });
          };
        }

        if (!spDlg.open) {
          life.fitDialogToChat(spDlg);
          spDlg.showModal();
        }
      }

      function showWingPage(id) {
        const index = getDraft().customSpirits.findIndex(p => p.id === id);
        if (index >= 0 && Math.floor(index / RIGHT_WING_SLOTS.length) !== wingPage) syncP2WorkshopUI(id);
      }

      function updatePager(wrap, pageCount) {
        if (pageCount < 2) {
          wingPager?.remove();
          wingPager = null;
          return;
        }
        if (!wingPager) {
          wingPager = doc.createElement('div');
          wingPager.className = 'dal-ws-wing-pager';
          wingPager.setAttribute('role','group');
          wingPager.setAttribute('aria-label','本局原创精灵翻页');
          function step(label, delta) {
            const button = doc.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.onclick = () => {
              if (button.disabled) return;
              wingPage += delta;
              syncP2WorkshopUI();
            };
            return button;
          }
          const count = doc.createElement('span');
          count.setAttribute('aria-live','polite');
          wingPager.append(step('上一页',-1),count,step('下一页',1));
          wrap.appendChild(wingPager);
        }
        const [prev, count, next] = wingPager.children;
        prev.disabled = wingPage === 0;
        next.disabled = wingPage === pageCount - 1;
        count.textContent = '原创 ' + (wingPage + 1) + ' / ' + pageCount;
      }

      function syncP2WorkshopUI(focusId) {
        if (suspended) return;
        refreshCoverBadge();
        var lib = readSpiritLibrary();
        const draft = getDraft(), activeCustoms = draft.customSpirits || [];
        const pageSize = RIGHT_WING_SLOTS.length;
        const pages = Math.max(1,Math.ceil(activeCustoms.length / pageSize));
        if (draft !== lastDraft) {
          lastDraft = draft;
          focusId = focusId || draft.openingSpirit;
          wingPage = 0;
        }
        const selected = focusId ? activeCustoms.findIndex(p => p.id === focusId) : -1;
        wingPage = selected < 0 ? Math.min(wingPage,pages-1) : Math.floor(selected/pageSize);

        // Do not repeatedly rescan the entire cast as it grows.
        const byName = new Map(activeCustoms.map(ac => [ac.name,ac]));
        const libraryNames = new Set(lib.map(item => item.spirit?.name));
        const merged = activeCustoms.filter(ac => ac.name && !libraryNames.has(ac.name)).reverse()
          .map(spirit => ({libId:null,source:'draft',spirit})).concat(lib);

        wsGroup.innerHTML =
          '<div class="dal-ws-submenu-head">' +
          '<span>角色库 (' + merged.length + ')</span>' +
          '<button type="button" class="dal-ws-submenu-open" id="btnP2QuickWs">+ 工坊</button>' +
          '</div>' +
          (merged.length
            ? merged
                .map(function (item, idx) {
                  var nm = item.spirit && item.spirit.name ? item.spirit.name : '未命名';
                  var act = byName.get(nm);
                  var isOp = Boolean(act && getDraft().openingSpirit === act.id);
                  return (
                    '<button type="button" class="dal-ws-spirit-item" data-ws-sp-idx="' +
                    idx +
                    '">' +
                    '<span class="nm">' +
                    esc(nm) +
                    '</span>' +
                    (act ? '<span class="dal-ws-spirit-dot ' + (isOp ? 'is-opening' : '') + '" title="' + (isOp ? '本局初始精灵' : '已加入本局') + '"></span>' : '') +
                    '</button>'
                  );
                })
                .join('')
            : '<div style="padding:4px 10px;font-size:12px;color:#8a7f6d">从创意工坊导入或点击生命树左下角「创建精灵」即可在此随时选用</div>');

        var qBtn = wsGroup.querySelector('#btnP2QuickWs');
        if (qBtn) {
          qBtn.onclick = function () {
            openWorkshopUI({ path: '/?section=spirit' });
          };
        }

        Array.prototype.forEach.call(wsGroup.querySelectorAll('[data-ws-sp-idx]'), function (btn) {
          btn.onclick = function () {
            var item = merged[Number(btn.getAttribute('data-ws-sp-idx'))];
            if (item) openWsSpiritDossier(item);
          };
        });

        // 位置和连线沿用原树，翻页只改变正在展示的三位。
        var treeWrap = doc.querySelector('#dalTree .dal-tree-wrap');
        var svgLines = doc.querySelector('#dalTree .dal-tree-lines');
        if (treeWrap) {
          var prevNodes = treeWrap.querySelectorAll('.dal-ws-wing-node');
          var hadPrevNodes = prevNodes.length > 0;
          if (hadPrevNodes) {
            Array.prototype.forEach.call(prevNodes, function (el) {
              el.remove();
            });
            if (svgLines) {
              Array.prototype.forEach.call(svgLines.querySelectorAll('.dal-ws-wing-link'), function (el) {
                el.remove();
              });
            }
          }

          updatePager(treeWrap,pages);
          var wingItems = activeCustoms.slice(wingPage * pageSize, (wingPage+1) * pageSize);
          wingItems.forEach(function (ac, idx) {
            var coords = RIGHT_WING_SLOTS[idx];
            var libHit = merged.find(function (m) {
              return m.spirit && m.spirit.name === ac.name;
            });
            var avaUrl = resolveAvatarSrc(win, ac.avatar, libHit && libHit.spirit && libHit.spirit.diskAvatar);
            var isChosen = getDraft().openingSpirit === ac.id;

            if (svgLines) {
              var prevCoord = idx === 0 ? [72, 58.4] : idx === 1 ? RIGHT_WING_SLOTS[0] : [62, 58.4];
              var rawPath = 'M' + prevCoord[0] + ' ' + prevCoord[1] + ' L' + coords[0] + ' ' + coords[1];
              var pEl = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
              pEl.setAttribute('class', 'tree-wing-link dal-ws-wing-link');
              pEl.setAttribute('data-raw-path', rawPath);
              pEl.setAttribute('d', transformTreePath(rawPath));
              svgLines.appendChild(pEl);
            }

            var node = doc.createElement('button');
            node.type = 'button';
            node.className = 'dal-extra dal-ws-wing-node' + (isChosen ? ' chosen' : '');
            node.dataset.wing = 'right';
            node.dataset.treeX = String(coords[0]);
            node.dataset.treeY = String(coords[1]);
            node.style.left = tx(coords[0]) + '%';
            node.style.top = coords[1] + '%';
            node.style.setProperty('--sp-c', '#9d8041');
            node.setAttribute('aria-label', ac.name + '（本局原创精灵）');
            node.innerHTML =
              '<span class="portrait" ' +
              (avaUrl ? 'data-img="ok"' : '') +
              '>' +
              '<span class="initial" aria-hidden="true">' +
              esc(core.monogram(ac.name)) +
              '</span>' +
              (avaUrl ? '<img src="' + esc(avaUrl) + '" alt="" loading="lazy">' : '') +
              '</span><span class="nm">' +
              esc(ac.name) +
              '</span>';

            if (avaUrl) guardAvatar(win,node);
            node.onclick = function () {
              // The tree represents this save. A same-name library copy can have a different form.
              openWsSpiritDossier({ source: 'draft', spirit: Object.assign({}, ac, {
                diskAvatar: libHit && libHit.spirit && libHit.spirit.diskAvatar
              }) });
            };
            treeWrap.appendChild(node);
          });

          if ((hadPrevNodes || wingItems.length > 0) && tree && typeof tree.refreshGeometry === 'function') {
            tree.refreshGeometry();
          }
        }
      }

      var syncTimer = 0;
      function scheduleSyncP2(delay) {
        if (suspended || syncTimer) return;
        syncTimer = win.setTimeout(function () {
          syncTimer = 0;
          syncP2WorkshopUI();
        }, typeof delay === 'number' ? delay : 16);
      }

      // 工坊通过本帧广播刷新。更新器的跨帧监听随 life 一起释放。
      life.listen(win, 'dal-workshop-changed', scheduleSyncP2);
      function onSyncMessage(ev) {
        if (!suspended && ev.data?.ns === 'dal-workshop-sync') scheduleSyncP2();
      }
      function onPageHide(event) {
        suspended = true;
        if (syncTimer) win.clearTimeout(syncTimer);
        syncTimer = 0;
        if (!event.persisted) life.destroy();
      }

      function onPageShow(event) {
        if (!event.persisted || !suspended) return;
        suspended = false;
        refreshUpdateBadge();
        scheduleSyncP2();
      }

      life.listen(win, 'message', onSyncMessage);
      life.listen(win, 'pagehide', onPageHide);
      life.listen(win, 'pageshow', onPageShow);

      // 当切换到 P2 时确保生命树已构建完毕并挂载右下翼节点
      var p2MenuBtn = doc.querySelector('[data-p2-menu="characters"]');
      if (p2MenuBtn) {
        p2MenuBtn.addEventListener('click', function () { scheduleSyncP2(40); });
      }

      scheduleSyncP2(50);
      return {refreshCast:syncP2WorkshopUI};
    },
  };
})();
