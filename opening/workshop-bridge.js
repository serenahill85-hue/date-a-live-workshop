// 【约战·开场建档】与创意工坊 / 跨局角色库 / 跨聊天存档抽屉桥接控制器。
(function () {
  'use strict';

  var SPIRITS_LS = 'dal-workshop-spirits:v1';
  var SAVES_LS = 'dal-saves-backup:v1';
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

  function resolveAvatarSrc(win, avatar, diskAvatar) {
    if (diskAvatar) return diskAvatar;
    var raw = String(avatar || '').trim();
    if (!raw) return '';
    if (/^https?:|^data:|^\/art\/|^\/api\/images\//i.test(raw)) return raw;
    if (raw.indexOf('preset:') === 0) {
      var key = raw.slice(7);
      var all = (win.DALOpeningCatalog && win.DALOpeningCatalog.ALL_SPIRIT_AVATAR_PRESETS) || [];
      for (var i = 0; i < all.length; i++) {
        var row = all[i];
        if (Array.isArray(row)) {
          if (row[0] === raw || row[0] === key) {
            var tUrl = row[2];
            return (win.__DAL_ART_URL__ && win.__DAL_ART_URL__(tUrl)) || tUrl;
          }
        } else if (row && (row.key === key || row.id === raw)) {
          var url = 'https://birdimage.kdns.fr/PicGo/DateaLive/panel/' + row.file;
          return (win.__DAL_ART_URL__ && win.__DAL_ART_URL__(url)) || url;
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
      var getDraft = ctx.getDraft;
      var saveDraft = ctx.saveDraft;
      var replaceDraft = ctx.replaceDraft;
      var store = ctx.store;
      var tree = ctx.tree;
      var browse = ctx.browse;
      var characters = ctx.characters;
      var wizard = ctx.wizard;
      var summary = ctx.summary;

      function readSpiritLibrary() {
        var hb = getHostBridge(win);
        if (hb && typeof hb.getSpirits === 'function') {
          try {
            return hb.getSpirits() || [];
          } catch (e) {}
        }
        try {
          var raw = win.localStorage.getItem(SPIRITS_LS);
          return raw ? JSON.parse(raw) : [];
        } catch (e) {
          return [];
        }
      }

      function saveLocalSpiritToLib(sp) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.upsertLocalSpirit === 'function') {
          return Promise.resolve(hb.upsertLocalSpirit(sp));
        }
        var list = readSpiritLibrary();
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
        try {
          win.localStorage.setItem(SPIRITS_LS, JSON.stringify(list));
        } catch (e) {}
        return Promise.resolve(list);
      }

      function removeLocalSpiritFromLib(libId) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.removeLocalSpirit === 'function') {
          return Promise.resolve(hb.removeLocalSpirit(libId));
        }
        var list = readSpiritLibrary().filter(function (x) {
          return x.libId !== libId;
        });
        try {
          win.localStorage.setItem(SPIRITS_LS, JSON.stringify(list));
        } catch (e) {}
        return Promise.resolve(list);
      }

      function readSavesStore() {
        var hb = getHostBridge(win);
        var base = { last: null, slots: [] };
        if (hb && typeof hb.getSaves === 'function') {
          try {
            base = hb.getSaves() || base;
          } catch (e) {}
        } else {
          try {
            var raw = win.localStorage.getItem(SAVES_LS);
            if (raw) base = JSON.parse(raw) || base;
          } catch (e) {}
        }
        // 合并原卡旧版「上局资料」作为兜底置顶项，确保老玩家无缝升级
        if (!base.last && store && typeof store.loadProfile === 'function') {
          var legacy = store.loadProfile();
          if (legacy) {
            base.last = { id: 'legacy-last', name: '上次开局（本机记录）', savedAt: Date.now(), draft: legacy };
          }
        }
        return base;
      }

      function writeSaveSlot(opts) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.saveSlot === 'function') {
          return Promise.resolve(hb.saveSlot(opts));
        }
        var cur = readSavesStore();
        var cloned = JSON.parse(JSON.stringify(opts.draft || {}));
        if (opts.isLast) {
          cur.last = { id: 'last', name: opts.name || '上次开局', savedAt: Date.now(), draft: cloned };
        } else {
          var id = opts.slotId || 'save_' + Date.now().toString(36);
          cur.slots = [{ id: id, name: opts.name || '开局存档', source: 'local', savedAt: Date.now(), draft: cloned }].concat(
            (cur.slots || []).filter(function (s) {
              return s.id !== id;
            }),
          ).slice(0, 30);
        }
        try {
          win.localStorage.setItem(SAVES_LS, JSON.stringify(cur));
        } catch (e) {}
        return Promise.resolve(cur);
      }

      function removeSaveSlot(slotId) {
        var hb = getHostBridge(win);
        if (hb && typeof hb.deleteSlot === 'function') {
          return Promise.resolve(hb.deleteSlot(slotId));
        }
        var cur = readSavesStore();
        cur.slots = (cur.slots || []).filter(function (s) {
          return s.id !== slotId;
        });
        try {
          win.localStorage.setItem(SAVES_LS, JSON.stringify(cur));
        } catch (e) {}
        return Promise.resolve(cur);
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
            : 'https://datealive.kdns.fr');
        var path = (opts && opts.path) || '/';
        if (opts && opts.draftPayload) {
          try {
            win.sessionStorage.setItem('dal_preview_publish_draft', JSON.stringify(opts.draftPayload));
          } catch (e) {}
        }
        win.open(fallbackUrl + path, '_blank', 'noopener');
      }

      // --- 1. 挂载 P1 封面第二排按钮（创意工坊 · 读取存档） ---
      var titleWrap = doc.getElementById('openingTitleWrap');
      var titleActions = doc.getElementById('openingTitleActions');
      var subRow = doc.createElement('div');
      subRow.className = 'dal-title-subactions';
      subRow.innerHTML =
        '<button type="button" class="dal-sub-btn" id="btnOpenWorkshop">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/></svg>' +
        '<span>创意工坊</span><span class="dal-sub-badge" id="wsCoverBadge" hidden>0</span></button>' +
        '<button type="button" class="dal-sub-btn" id="btnOpenSaves">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"/></svg>' +
        '<span>读取存档</span></button>';
      if (titleActions && titleActions.parentNode) {
        titleActions.after(subRow);
      } else if (titleWrap) {
        titleWrap.appendChild(subRow);
      }

      var otaPendingLabel = '';
      function refreshCoverBadge() {
        var badge = doc.getElementById('wsCoverBadge');
        if (!badge) return;
        if (otaPendingLabel) {
          badge.textContent = '热更';
          badge.title = '发现官方热更新 ' + otaPendingLabel;
          badge.hidden = false;
          return;
        }
        badge.title = '';
        var libCount = readSpiritLibrary().length;
        if (libCount > 0) {
          badge.textContent = String(libCount);
          badge.hidden = false;
        } else {
          badge.hidden = true;
        }
      }

      function probeCoverOta() {
        var hb = getHostBridge(win);
        if (!hb || typeof hb.checkOta !== 'function') return;
        Promise.resolve()
          .then(function () {
            return hb.checkOta();
          })
          .then(function (res) {
            otaPendingLabel = res && res.hasUpdate && res.current ? String(res.current.label || res.current.cardVersion || '新版') : '';
            refreshCoverBadge();
          })
          .catch(function () {});
      }

      doc.getElementById('btnOpenWorkshop').addEventListener('click', function () {
        openWorkshopUI(otaPendingLabel ? { path: '/imports' } : {});
      });

      // --- 2. 挂载跨聊天「读取存档」弹窗与 P7「保存存档 / 发布到工坊」 ---
      var savesDlg = doc.createElement('dialog');
      savesDlg.id = 'dalSavesDialog';
      savesDlg.className = 'dal-ws-dialog';
      savesDlg.setAttribute('aria-label', '读取与管理开局存档');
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
          '<header class="dal-editor-head" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
          '<h2 style="margin:0;font-size:18px">读取开局存档</h2>' +
          '<div style="display:flex;gap:10px;align-items:center">' +
          '<label class="dal-text-action" style="cursor:pointer;margin:0"><input type="file" id="inpImportSaveJson" accept=".json" hidden>导入 JSON</label>' +
          '<button type="button" class="dal-text-action" id="btnCloseSavesDlg">关闭</button>' +
          '</div></header>' +
          (cards.length
            ? '<div class="dal-ws-save-list">' + cards.join('') + '</div>'
            : '<p style="margin:24px 0;color:#7b7160;font-size:13.5px;text-align:center">暂无存档。可在建档最后一页「命运之页」保存常用开局，或去创意工坊一键导入他人分享的开局档。</p>');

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
                var d = (obj.parts && obj.parts[0] && obj.parts[0].data && obj.parts[0].data.draft) || obj.draft || obj;
                var nm = (obj.parts && obj.parts[0] && obj.parts[0].data && obj.parts[0].data.name) || obj.name || f.name.replace(/\.json$/i, '');
                writeSaveSlot({ name: nm, draft: d }).then(renderSavesDialog);
              } catch (err) {
                alert('存档 JSON 格式无法识别');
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
            var nextDraft = core.migrate ? core.migrate(JSON.parse(JSON.stringify(hit.draft))) : Object.assign(core.defaults(), JSON.parse(JSON.stringify(hit.draft)));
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
            var hb = getHostBridge(win);
            if (hb && typeof hb.publishSave === 'function') {
              hb.publishSave(hit.name, hit.draft);
            } else {
              openWorkshopUI({
                path: '/publish?from=card-save',
                draftPayload: { type: 'save', save: { name: hit.name, draft: hit.draft } },
              });
            }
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
            removeSaveSlot(id).then(renderSavesDialog);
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
          '<button type="button" class="dal-btn" style="min-height:32px;padding:4px 12px;font-size:12.5px" data-load-save="' + esc(slot.id) + '">载入</button>' +
          '<button type="button" class="dal-btn ghost" style="min-height:32px;padding:4px 10px;font-size:12px" data-pub-save="' + esc(slot.id) + '">发布到工坊</button>' +
          '<button type="button" class="dal-text-action" data-exp-save="' + esc(slot.id) + '">导出</button>' +
          (!isPinned ? '<button type="button" class="dal-text-action" style="color:#a93b3b" data-del-save="' + esc(slot.id) + '">删除</button>' : '') +
          '</div></div>'
        );
      }

      doc.getElementById('btnOpenSaves').addEventListener('click', function () {
        renderSavesDialog();
        savesDlg.showModal();
      });

      // 在 P7 命运之页增加「保存为开局存档」与「发布存档到工坊」按钮，并在点击「开始约会」时自动更新置顶「上次开局」
      var sumCard = doc.getElementById('sumCard');
      if (sumCard) {
        var p7Bar = doc.createElement('div');
        p7Bar.className = 'dal-ws-p7-bar';
        p7Bar.innerHTML =
          '<button type="button" class="dal-btn ghost" id="btnP7SaveSlot">保存为开局存档</button>' +
          '<button type="button" class="dal-btn ghost" id="btnP7PublishSave">发布此开局到工坊</button>';
        sumCard.after(p7Bar);

        doc.getElementById('btnP7SaveSlot').addEventListener('click', function () {
          var defName = (getDraft().nameOverride || '自定义') + ' · ' + (getDraft().openingSpirit || '通用开局');
          var nm = win.prompt('为这份开局存档命名（最多保存 30 份，跨聊天通用）：', defName);
          if (!nm || !nm.trim()) return;
          writeSaveSlot({ name: nm.trim(), draft: getDraft() }).then(function () {
            var stEl = doc.getElementById('openingSendStatus');
            if (stEl) stEl.textContent = '已存入「读取存档」列表：' + nm.trim();
          });
        });

        doc.getElementById('btnP7PublishSave').addEventListener('click', function () {
          var defName = (getDraft().nameOverride || '自定义') + '开局档';
          var nm = win.prompt('发布到工坊的存档标题：', defName);
          if (!nm || !nm.trim()) return;
          var hb = getHostBridge(win);
          if (hb && typeof hb.publishSave === 'function') {
            hb.publishSave(nm.trim(), getDraft());
          } else {
            openWorkshopUI({
              path: '/publish?from=card-save',
              draftPayload: { type: 'save', save: { name: nm.trim(), draft: getDraft() } },
            });
          }
        });
      }

      var btnCommit = doc.getElementById('btnCommit');
      if (btnCommit) {
        btnCommit.addEventListener('click', function () {
          writeSaveSlot({ name: '上次开局', draft: getDraft(), isLast: true });
        });
      }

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
          saveLocalSpiritToLib(prof).then(function () {
            syncP2WorkshopUI();
            characters.editorStatus('已存入跨局「工坊与自建」角色库，以后新开任何一局都可直接选用。');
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

      // 保存本局原创精灵时，同步刷新生命树右下翼与左侧菜单
      var btnSaveCustom = doc.getElementById('btnSaveCustom');
      if (btnSaveCustom) {
        btnSaveCustom.addEventListener('click', function () {
          setTimeout(syncP2WorkshopUI, 30);
        });
      }
      var btnDeleteCustom = doc.getElementById('btnDeleteCustom');
      if (btnDeleteCustom) {
        btnDeleteCustom.addEventListener('click', function () {
          setTimeout(syncP2WorkshopUI, 30);
        });
      }

      // --- 4. P2「Ⅰ 角色」左侧无限角色库 + 右下翼 1~3 参战精灵节点 + 专属档案抽屉 ---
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
        if ((d.customSpirits || []).length >= core.MAX_NPCS) {
          alert('单局最多同时激活 3 位原创精灵参战。请先将另一位精灵移出本局，她的档案仍会安全保留在左侧角色库中。');
          return null;
        }
        var id = 'oc-' + d.nextCustomId++;
        var clean = Object.assign(core.profile(sp), { id: id });
        if (sp.avatar) clean.avatar = sp.avatar;
        d.customSpirits.push(clean);
        saveDraft(true);
        syncP2WorkshopUI();
        return clean;
      }

      function removeSpiritFromCurrentDraft(name) {
        var d = getDraft();
        var hit = findActiveCustomByName(name);
        if (!hit) return;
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
        var isOpening = Boolean(active && getDraft().openingSpirit === active.id);
        var avaUrl = resolveAvatarSrc(win, sp.avatar, sp.diskAvatar);
        var activeCount = (getDraft().customSpirits || []).length;

        var fields = [
          ['识别代号', sp.codename ? '<' + sp.codename + '>' : ''],
          ['显现天使', sp.angel],
          ['神威灵装', sp.dress],
          ['灵力阶位', sp.powerTier ? sp.powerTier + ' 阶' : ''],
        ].filter(function (r) { return r[1]; });

        var longFields = [
          ['外貌特征', sp.appearance],
          ['性格侧写', sp.personality],
          ['身世背景', sp.background],
          ['核心能力', sp.ability],
          ['限制与代价', sp.limit],
        ].filter(function (r) { return r[1]; });

        spDlg.innerHTML =
          '<header class="dal-editor-head" style="display:flex;justify-content:space-between;align-items:center">' +
          '<span style="font-size:12px;letter-spacing:.12em;color:#8f6f2a">' + (item.source === 'workshop' ? 'WORKSHOP SPIRIT · 工坊导入' : 'CUSTOM SPIRIT · 本地自建') + '</span>' +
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
          '<button type="button" class="dal-btn major" id="btnWsChooseInit">' + (isOpening ? '已设为初始精灵 · 继续建档' : '选择她为初始精灵') + '</button>' +
          '<button type="button" class="dal-btn ghost" id="btnWsToggleJoin">' + (active ? '移出本局 (' + activeCount + '/3)' : '加入本局参战 (' + activeCount + '/3)') + '</button>' +
          '<button type="button" class="dal-text-action" id="btnWsPlayAs">扮演这位精灵</button>' +
          '<button type="button" class="dal-text-action" id="btnWsPubSp">发布到工坊</button>' +
          (item.source === 'local' && item.libId ? '<button type="button" class="dal-text-action" style="color:#a93b3b" id="btnWsDelLib">从角色库删除</button>' : '') +
          '</div>';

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
          syncP2WorkshopUI();
          spDlg.close();
          wizard.goto('p3');
        };

        spDlg.querySelector('#btnWsPlayAs').onclick = function () {
          var d = getDraft();
          d.playerKind = 'custom';
          d.playerSpirit = Object.assign(core.profile(sp), { name: sp.name });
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
            });
          };
        }

        if (!spDlg.open) spDlg.showModal();
      }

      function syncP2WorkshopUI() {
        refreshCoverBadge();
        var lib = readSpiritLibrary();
        var activeCustoms = getDraft().customSpirits || [];

        // 合并「角色库收藏」+「仅在当前草稿中自建但尚未存入库的精灵」统一展示在左侧列表
        var merged = lib.slice();
        activeCustoms.forEach(function (ac) {
          if (
            ac &&
            ac.name &&
            !merged.some(function (m) {
              return m.spirit && m.spirit.name === ac.name;
            })
          ) {
            merged.unshift({ libId: null, source: 'draft', spirit: ac });
          }
        });

        wsGroup.innerHTML =
          '<div class="dal-ws-submenu-head">' +
          '<span>角色库 (' + merged.length + ')</span>' +
          '<button type="button" class="dal-ws-submenu-open" id="btnP2QuickWs">+ 工坊</button>' +
          '</div>' +
          (merged.length
            ? merged
                .map(function (item, idx) {
                  var nm = item.spirit && item.spirit.name ? item.spirit.name : '未命名';
                  var act = findActiveCustomByName(nm);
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

        // 同步卡巴拉生命之树右下翼 1~3 个本局激活精灵节点（与左下角「创建精灵」对称呼应）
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

          var wingItems = activeCustoms.slice(0, 3);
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

            node.onclick = function () {
              openWsSpiritDossier(libHit || { source: 'draft', spirit: ac });
            };
            treeWrap.appendChild(node);
          });

          if ((hadPrevNodes || wingItems.length > 0) && tree && typeof tree.refreshGeometry === 'function') {
            tree.refreshGeometry();
          }
        }
      }

      var syncTimer = 0;
      function scheduleSyncP2() {
        if (syncTimer) return;
        syncTimer = win.setTimeout(function () {
          syncTimer = 0;
          syncP2WorkshopUI();
        }, 16);
      }

      // 仅在自身 iframe 窗口上监听宿主 postMessage 广播与本地事件，绝不向 parent 窗口挂跨帧监听器以防切聊天时泄漏
      win.addEventListener('dal-workshop-changed', scheduleSyncP2);
      function onSyncMessage(ev) {
        if (ev.data && ev.data.ns === 'dal-workshop-sync') {
          if (ev.data.detail && (ev.data.detail.scope === 'ota' || ev.data.detail.scope === 'ota-rollback')) {
            otaPendingLabel = '';
            probeCoverOta();
          }
          scheduleSyncP2();
        }
      }
      win.addEventListener('message', onSyncMessage);
      var otaProbeTimer = win.setTimeout(probeCoverOta, 1600);
      win.addEventListener(
        'pagehide',
        function () {
          if (syncTimer) win.clearTimeout(syncTimer);
          if (otaProbeTimer) win.clearTimeout(otaProbeTimer);
          win.removeEventListener('dal-workshop-changed', scheduleSyncP2);
          win.removeEventListener('message', onSyncMessage);
        },
        { once: true },
      );

      // 当切换到 P2 时确保生命树已构建完毕并挂载右下翼节点
      var p2MenuBtn = doc.querySelector('[data-p2-menu="characters"]');
      if (p2MenuBtn) {
        p2MenuBtn.addEventListener('click', function () {
          win.setTimeout(syncP2WorkshopUI, 40);
        });
      }

      win.setTimeout(syncP2WorkshopUI, 50);
    },
  };
})();
