// 【约战·开场建档】与创意工坊 / 跨局角色库 / 跨聊天存档抽屉桥接控制器。
(function () {
  'use strict';

  var SPIRITS_LS = 'dal-workshop-spirits:v1';
  var RIGHT_WING_SLOTS = [
    [72, 85.8],
    [62, 72.4],
    [62, 85.8],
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
      var session = ctx.session || win.DALOpeningSession;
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
      function note(message) {
        const dialog = spDlg?.open ? spDlg : savesDlg?.open ? savesDlg : null;
        const status = dialog ? dialog.querySelector('[role="status"]') :
          doc.getElementById(doc.getElementById('dalApp')?.dataset.page === 'p7' ? 'openingSendStatus' : 'draftNotice');
        if (status) status.textContent = message;
        else win.toastr?.info?.(message);
      }
      const playerName = draft=>session.fixedName(draft) || draft.name || '自定义';

      var storageHint = '请检查浏览器空间和权限。';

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

      // 兼容早期或手工导入的存档。只移除本局提示偏好，保留玩家选过的外传章节。
      function templateDraft(raw) {
        if (!raw || !Object.hasOwn(raw, 'ignoredSpinoffs')) return raw;
        const draft = {...raw};
        delete draft.ignoredSpinoffs;
        return draft;
      }
      function normalizeSave(raw) {
        const draft = core.normalize(templateDraft(raw));
        if (!(draft.identity || draft.world || draft.scene || draft.playedSpirit || draft.customSpirits.length ||
            (draft.playerKind === 'custom' && raw.playerSpirit)))
          throw new Error('没有可读取的开局资料。');
        return draft;
      }

      function writeSaveSlot(opts) {
        return win.DALOpeningSaves.write(win, opts, store, getHostBridge(win));
      }

      summary?.bindSaveOpening?.(function (draft) {
        var title = [playerName(draft), draft.openingSpirit || '开场'].join(' · ');
        return writeSaveSlot({name:title, draft:draft});
      });

      function applySave(nextDraft) {
        replaceDraft(nextDraft);
        if (wizard.restoreUI() === false) { savesDlg.close(); return; }
        syncP2WorkshopUI();
        savesDlg.close();
        if (wizard.goto(wizard.firstIncompleteDraftPage?.() || 'p7') !== false)
          store.flush(true,{replaceBlocked:true});
      }

      async function publishOpening(name, source) {
        try {
          const draft = core.confirmedDraft(source);
          if (draft.playerKind !== 'canon' && !['shido-self','shiori-self'].includes(draft.identity)) {
            draft.name = draft.nameOverride || '{{user}}';
            if (draft.playerKind === 'custom') draft.playerSpirit.name = draft.name;
          }
          const hb = getHostBridge(win);
          if (typeof hb?.publishSave === 'function') await hb.publishSave(name, draft);
          else openWorkshopUI({ path:'/publish?from=card-save', draftPayload:{type:'save',save:{name,draft}} });
          if (savesDlg.open) savesDlg.close();
        } catch (error) {
          const message = '工坊未收到，草稿已保留。' + (error?.message || '请稍后重试。');
          const hint = savesDlg.open && savesDlg.querySelector('.dal-hint');
          if (hint) hint.textContent = message;
          else saveStatus(message);
        }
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
        if (!fallbackUrl) { note('请在酒馆打开工坊。'); return; }
        var path = (opts && opts.path) || '/';
        if (opts && opts.draftPayload) {
          try {
            win.sessionStorage.setItem('dal_preview_publish_draft', JSON.stringify(opts.draftPayload));
          } catch (e) {}
        }
        win.open(fallbackUrl + path, '_blank', 'noopener');
      }

      // P1 的低频操作共享一个小面板。跳转前关闭，以便新弹窗独占焦点。
      const more = doc.getElementById('btnOpenMore'), menu = doc.getElementById('dalCoverMore');
      life.listen(more, 'click', function () {
        life.fitDialogToChat(menu);
        menu.showModal();
      });
      life.listen(doc.getElementById('btnCloseMore'), 'click', () => menu.close());
      life.listen(doc.getElementById('btnCoverAi'), 'click', function () {
        menu.close();
        doc.getElementById('btnAiSettings').click();
      });

      function refreshCoverBadge() {
        var badge = doc.getElementById('wsCoverBadge');
        if (!badge) return;
        var libCount = readSpiritLibrary().length;
        const label = libCount ? '创意工坊，角色库 ' + libCount + ' 位' : '创意工坊';
        doc.getElementById('btnOpenWorkshop').setAttribute('aria-label', label);
        if (libCount > 0) {
          badge.textContent = libCount > 99 ? '99+' : String(libCount);
          badge.hidden = false;
        } else {
          badge.hidden = true;
        }
      }

      life.listen(doc.getElementById('btnOpenWorkshop'), 'click', function () {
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
        updates.className = show ? 'has-update' : '';
        updates.setAttribute('aria-label', show ? '在线更新，有可用更新' : '在线更新');
        more.setAttribute('data-update', String(show));
        more.setAttribute('aria-label', show ? '更多，有可用更新' : '更多');
      }
      if (updates) {
        life.listen(updateHost, 'dal-updates-changed', refreshUpdateBadge);
        life.listen(updates, 'click', function () {
          menu.close();
          var updater = updateHost[updateKey];
          if (updater?.open) updater.open();
          else note('请在酒馆启用「约战 · 在线更新」脚本。');
        });
        refreshUpdateBadge();
      }

      var GUIDE_SHOTS = [
        {
          title: '① 开场',
          desc: '0 楼显示封面，点「自定义开局」进入生命树星盘。',
          url: 'guide/guide-01-opening-1dce1b3261.webp',
        },
        {
          title: '② 正文',
          desc: '顶部显示时间和地点，对白配角色立绘，琴里会随黑白发带变换形象。',
          url: 'guide/guide-02-novel-8afb5e8c2d.webp',
        },
        {
          title: '③ 面板',
          desc: '点悬浮球看故事章节、天宫市地图，或打开小手机查看短信、动态和相册。',
          url: 'guide/guide-03-panel-d83c2090c4.webp',
        },
        {
          title: '④ Gal 剧场',
          desc: '在确认页开启剧场，首轮回复后入场。按 Esc 暂回聊天，点悬浮球继续阅读。',
          url: 'guide/guide-04-gal-103d1ec59f.webp',
        },
      ];

      var guideDlg = doc.createElement('dialog');
      guideDlg.id = 'dalGuideDialog';
      guideDlg.className = 'dal-ws-dialog';
      guideDlg.setAttribute('aria-label', '迁移指南');
      doc.body.appendChild(guideDlg);

      function openGuideDialog() {
        guideDlg.innerHTML =
          '<header class="dal-editor-head"><h2>迁移指南</h2>' +
          '<button type="button" class="dal-text-action" id="btnCloseGuideDlg">关闭</button></header>' +
          '<h3>正常美化效果</h3>' +
          '<div class="dal-guide-grid">' + GUIDE_SHOTS.map(function (item) {
            return '<figure><img data-dal-src="' + esc(item.url) + '" alt="' + esc(item.title) + '" loading="lazy">' +
              '<figcaption><strong>' + esc(item.title) + '</strong>' + esc(item.desc) + '</figcaption></figure>';
          }).join('') + '</div>' +
          '<h3>换卡与迁移</h3><ol>' +
          '<li><strong>接着玩原来的故事</strong>在旧卡左下角菜单点「导出聊天」，保存 .jsonl 文件，换卡后点「导入聊天」。正文、变量、小手机短信与动态全在聊天 .jsonl 里，无需拆文件。</li>' +
          '<li><strong>带走自制头像和相册</strong>同浏览器换卡无需迁移。换设备、换浏览器或清缓存前，在「小手机 → 设置 → 迁移与本地个性化备份」导出 JSON，换好后再导入。</li>' +
          '<li><strong>复用设定与工坊作品</strong>封面的「开局模板」可套用上次的设定。迁移作品请点「创意工坊 → 已导入 → 一键迁移同步上一版作品」。</li>' +
          '</ol><h3>常见问题</h3><ul>' +
          '<li><strong>0 楼只剩文字</strong>请启用酒馆助手和本卡的「全息终端与正文演出面板」脚本。若出现重试按钮，点一下即可重新加载。</li>' +
          '<li><strong>首楼冲上 15 万+ Token</strong>请安装并启用 ST-Prompt-Template，否则条件裁剪不会生效。切勿把世界书里多卷 <code>[剧情]</code> 改成蓝灯常亮。进局后可到「小手机 → 设置 → 关于与排障」自检。</li>' +
          '<li><strong>手改过世界书，怎样更新？</strong>从封面「更多 → 在线更新」逐项核对。手改条目默认保留，勾选后才会覆盖。</li>' +
          '</ul>';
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
        // 隐藏的 dialog 没有滚动区，显示后才能回到第一幅图。
        guideDlg.scrollTop = 0;
      }

      life.listen(doc.getElementById('btnOpenGuide'), 'click', function () {
        menu.close();
        openGuideDialog();
      });

      // --- 2. 挂载跨聊天「开局模板」弹窗与 P7「保存存档 / 发布到工坊」 ---
      var savesDlg = doc.createElement('dialog');
      savesDlg.id = 'dalWsSavesDialog';
      let fileRevision = 0;
      savesDlg.className = 'dal-ws-dialog';
      savesDlg.setAttribute('aria-label', '套用与管理开局模板');
      doc.body.appendChild(savesDlg);

      function renderSavesDialog() {
        fileRevision++;
        var st = readSavesStore();
        const slots = st.slots || [];
        var cards = [];
        if (st.last && st.last.draft) {
          cards.push(renderSaveRowHtml(st.last, true));
        }
        slots.forEach(function (slot) {
          cards.push(renderSaveRowHtml(slot, false));
        });

        savesDlg.innerHTML =
          '<header class="dal-editor-head"><h2>套用开局模板</h2>' +
          '<div class="dal-ws-template-tools"><span title="普通模板数量，不含置顶开局">' + slots.length + ' / 30</span>' +
          '<button type="button" class="dal-btn ghost" id="btnImportSaveJson">导入 JSON</button></div>' +
          '<button type="button" class="dal-text-action" id="btnCloseSavesDlg">关闭</button></header>' +
          '<input type="file" id="inpImportSaveJson" accept=".json,application/json" hidden>' +
          '<p class="dal-hint" role="status">开局模板存入列表，本局设定包直接合入当前草稿。要继续故事，请打开原聊天或检查点。</p>' +
          (cards.length
            ? '<div class="dal-ws-save-list">' + cards.join('') + '</div>'
            : '<p class="dal-ws-empty"><strong>暂无模板</strong>可在建档最后一页「命运之页」保存常用开局。</p>');

        savesDlg.querySelector('#btnCloseSavesDlg').onclick = function () {
          savesDlg.close();
        };

        var fileInp = savesDlg.querySelector('#inpImportSaveJson');
        if (fileInp) {
          savesDlg.querySelector('#btnImportSaveJson').onclick = () => fileInp.click();
          fileInp.onchange = function (ev) {
            var f = ev.target.files && ev.target.files[0];
            if (!f) return;
            fileInp.value = '';
            const reader = new FileReader(), revision = ++fileRevision;
            const here = () => revision === fileRevision && !suspended && savesDlg.open &&
              fileInp.isConnected !== false && (!doc.getElementById('dalApp') || doc.getElementById('dalApp').dataset.page === 'p1');
            const report = message => { if (here()) savesDlg.querySelector('.dal-hint').textContent = message; };
            reader.onerror = () => report('读取失败，请重选文件。');
            reader.onload = function () {
              if (!here()) return;
              try {
                const obj = JSON.parse(String(reader.result || '').replace(/^\uFEFF/, ''));
                if (obj?.format === 'dal-session-settings') {
                  try {
                    const incoming = win.DALSessionPack.decode(obj);
                    const current = ctx.start.savedDraft();
                    const preview = win.DALOpeningPreview;
                    const accept = includePlayer => {
                      if (!here()) return;
                      const base = includePlayer ? incoming.base : {...incoming.base,265:''};
                      try { applySave(preview.mergeSettings(current,{...incoming,base})); }
                      catch (error) { report(error?.message || '导入失败，原草稿已保留。'); }
                    };
                    if (!preview.confirmPlayerImport(current,incoming)) return accept(true);
                    const hint = savesDlg.querySelector('.dal-hint');
                    const line = incoming.base[265].trim().split(/\r?\n/,1)[0];
                    hint.textContent = '是否合并这份玩家资料？其他设定照常导入。\n' +
                      line.slice(0,54) + (line.length > 54 ? '…' : '') + ' ';
                    for (const [label,yes] of [['跳过玩家资料',false],['合并玩家资料',true]]) {
                      const button = doc.createElement('button');
                      button.type = 'button';
                      button.className = 'dal-btn ghost';
                      button.textContent = label;
                      button.onclick = () => accept(yes);
                      hint.appendChild(button);
                      if (!yes) button.focus?.();
                    }
                  } catch (error) {
                    report(error?.message || '未能导入本局设定包，请检查文件。');
                  }
                  return;
                }
                const data = Array.isArray(obj?.parts) ? obj.parts.find(p => p?.kind === 'save' || (!p?.kind && p?.data?.draft))?.data : obj;
                if (data?.format && data.format !== 'dal-opening-save') throw new Error();
                const draft = normalizeSave(data?.draft ?? data);
                const name = String(data.name || f.name.replace(/\.json$/i, ''));
                writeSaveSlot({name,draft}).then(() => {
                  if (here()) renderSavesDialog();
                }, err => report('未能导入开局模板。' + (err?.message || storageHint)));
              } catch {
                report('未找到开局模板或本局设定包，请重选 JSON 文件。');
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
            try { applySave(normalizeSave(hit.draft)); }
            catch (err) { note('无法读取开局模板。' + err.message); }
          };
        });

        Array.prototype.forEach.call(savesDlg.querySelectorAll('[data-pub-save]'), function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-pub-save');
            var hit = (st.last && st.last.id === id ? st.last : null) || (st.slots || []).find(function (x) { return x.id === id; });
            if (!hit) return;
            publishOpening(hit.name, hit.draft);
          };
        });

        Array.prototype.forEach.call(savesDlg.querySelectorAll('[data-exp-save]'), function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-exp-save');
            var hit = (st.last && st.last.id === id ? st.last : null) || (st.slots || []).find(function (x) { return x.id === id; });
            if (!hit) return;
            const data = {name:hit.name,draft:templateDraft(hit.draft)};
            var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const filename = '约战开局存档-' + String(hit.name || '本机').replace(/[\\/:*?"<>|]/g,'-').slice(0,80) + '.json';
            try { win.DALOpeningSaves.downloadBlob(win,blob,filename); }
            catch (_) { note('未能下载开局模板，请检查浏览器下载权限。'); }
          };
        });

        Array.prototype.forEach.call(savesDlg.querySelectorAll('[data-del-save]'), function (btn) {
          btn.onclick = function () {
            var id = btn.getAttribute('data-del-save');
            win.DALOpeningSaves.remove(win,id,store,getHostBridge(win)).then(renderSavesDialog, function () { note('未能删除模板。' + storageHint); });
          };
        });
      }

      function renderSaveRowHtml(slot, isPinned) {
        var d = slot.draft || {};
        var worldLabel = { 'shido-in': '士道在场', 'shiori-in': '士织在场', none: '无原主角' }[d.world] || '默认世界';
        var ocCount = Array.isArray(d.customSpirits) ? d.customSpirits.length : 0;
        const loreCount = Array.isArray(d.extraLore) ? d.extraLore.length : 0;
        const meta = [worldLabel, d.gender && d.gender + '主', ocCount + ' 位原创精灵', loreCount + ' 条本局词条'].filter(Boolean).join(' · ');
        const name = (isPinned ? '置顶 · ' : '') + (slot.name || '开局存档');
        const chars = Array.from(name);
        const title = chars.length > 22
          ? '<details class="dal-ws-name"><summary><bdi>' + esc(chars.slice(0, 14).join('')) + '…</bdi></summary><bdi>' + esc(name) + '</bdi></details>'
          : '<strong><bdi>' + esc(name) + '</bdi></strong>';
        return (
          '<div class="dal-ws-save-card ' + (isPinned ? 'is-pinned' : '') + '">' +
          '<div>' + title + '<div class="dal-ws-save-meta">' + esc(meta) + '</div></div>' +
          '<div class="dal-ws-save-actions">' +
          '<button type="button" class="dal-btn" data-load-save="' + esc(slot.id) + '">套用</button>' +
          '<button type="button" class="dal-btn ghost" data-pub-save="' + esc(slot.id) + '">发布到工坊</button>' +
          '<button type="button" class="dal-text-action" data-exp-save="' + esc(slot.id) + '">导出</button>' +
          (!isPinned ? '<button type="button" class="dal-text-action" data-del-save="' + esc(slot.id) + '">删除</button>' : '') +
          '</div></div>'
        );
      }

      life.listen(doc.getElementById('btnOpenSaves'), 'click', function () {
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
        const tools = doc.getElementById('p7TemplateTools');
        if (tools) tools.appendChild(p7Bar);
        else sumCard.after(p7Bar);

        life.listen(doc.getElementById('btnP7SaveSlot'),'click', async function () {
          const draft=getDraft(), defName=playerName(draft)+' · '+(core.encounterName(draft) || '通用开局');
          const nm=await life.ask('保存开局模板','保存',defName,'模板名','跨聊天共用，最多 30 份。');
          if (!nm || suspended || getDraft()!==draft) return;
          writeSaveSlot({ name:nm, draft }).then(function () {
            saveStatus('已存入开局模板 · ' + nm);
          }, function (err) {
            saveStatus('未能保存开局存档，草稿已保留。' + (err?.message?.includes('30') ? err.message : storageHint));
          });
        });

        life.listen(doc.getElementById('btnP7PublishSave'),'click', async function () {
          const draft=getDraft();
          const nm=await life.ask('工坊标题','前往工坊',playerName(draft)+'开局档');
          if (nm && !suspended && getDraft()===draft) publishOpening(nm,draft);
        });
      }

      summary?.bindLastOpening?.(function (draft) {
        writeSaveSlot({ name: '上次开局', draft: draft, isLast: true }).catch(function () {
          saveStatus('开场已保留，「上次开局」未更新。' + storageHint);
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
            characters.editorStatus('请先填写姓名。');
            return;
          }
          if (!win.DALOpeningVariableSeed.isSafeVariableKey(prof.name)) {
            characters.editorStatus('姓名无法写入变量，请修改。');
            return;
          }
          saveLocalSpiritToLib(prof).then(function () {
            syncP2WorkshopUI();
            characters.editorStatus('已存入角色库，新局可用。');
          }, function () {
            characters.editorStatus('未能存入角色库，草稿已保留。' + storageHint);
          });
        };

        var btnPubSp = doc.createElement('button');
        btnPubSp.type = 'button';
        btnPubSp.className = 'dal-text-action';
        btnPubSp.textContent = '发布到工坊';
        btnPubSp.onclick = function () {
          var prof = core.profile((getDraft().npcEditor && getDraft().npcEditor.profile) || {});
          if (!prof.name) {
            characters.editorStatus('请补全姓名与设定。');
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
      const closeLibrary = doc.getElementById('btnLibraryClose');
      if (closeLibrary) life.listen(closeLibrary,'click',() => submenu.close());
      function openLibrary() {
        syncP2WorkshopUI();
        life.fitDialogToChat(submenu);
        submenu.showModal();
      }
      const libraryNode = doc.getElementById('btnSpiritLibrary');
      if (libraryNode && submenu) {
        life.listen(libraryNode,'click',openLibrary);
        libraryNode.hidden = false;
      }
      function playCustom(sp) {
        const d = getDraft();
        if (d.playerKind === 'custom') core.releasePlayerName(d);
        else characters.switchPlayerKind('custom');
        const alias = d.nameOverride;
        d.playerSpirit = Object.assign(core.profile(sp), {name:alias || sp.name});
        d.playerSealer = false;
        d.nameOverride = d.name = alias || sp.name;
        if (alias) d.customNameIsAlias = true;
        if (sp.avatar) d.playerAvatar = sp.avatar;
        removeSpiritFromCurrentDraft(sp.name);
        characters.renderPlayerBranch();
        saveDraft(true);
        if (spDlg.open) spDlg.close();
        if (submenu.open) submenu.close();
        wizard.goto(d.gender ? (d.world ? 'p5' : 'p4') : 'p3');
      }
      function useCustom(id,action) {
        const sp = core.custom(getDraft(),id);
        if (!sp) return;
        if (action === 'play') return playCustom(sp);
        if (action === 'focus') return showWingPage(id);
        openWsSpiritDossier({source:'draft', spirit:sp});
      }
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
          note('请先修改角色姓名，再加入本局。');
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
          '<header class="dal-editor-head">' +
          '<span>' + (item.source === 'draft' ? '本局档案' : item.source === 'workshop' ? '工坊导入' : '本地自建') + '</span>' +
          '<button type="button" class="dal-text-action" id="btnCloseWsSp">返回</button>' +
          '</header>' +
          '<div class="dal-ws-dossier-top">' +
          '<div class="dal-ws-dossier-ava">' +
          (avaUrl ? '<img src="' + esc(avaUrl) + '" alt="' + esc(sp.name) + '">' : esc(core.monogram(sp.name))) +
          '</div>' +
          '<div>' +
          '<h2><bdi>' + esc(sp.name) + '</bdi></h2>' +
          '<dl class="dal-ws-kv-list">' +
          fields.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') +
          '</dl>' +
          '</div></div>' +
          (longFields.length ? '<details><summary>详细档案</summary><dl class="dal-ws-kv-list">' +
            longFields.map(function (r) { return '<div class="full"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') +
            '</dl></details>' : '') +
          '<p class="dal-hint" role="status"></p><div class="dal-editor-actions">' +
          (differentForm ? '<p class="dal-hint">同名角色设定不同。初始精灵沿用本局，扮演使用角色库版本。</p>' : '') +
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
          else if (!addSpiritToCurrentDraft(sp)) return;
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
          if (submenu.open) submenu.close();
          wizard.goto('p3');
        };

        spDlg.querySelector('#btnWsPlayAs').onclick = () => playCustom(sp);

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
            }, function () { note('未能从角色库删除。' + storageHint); });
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
            : '<p class="dal-ws-empty">从工坊导入，或存入原创精灵。</p>');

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

        // 角色库与「创建精灵」左右相对，翻页只改变库下方和内侧的三个席位。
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
              var prevCoord = idx === 0 ? [72, 72.4] : idx === 1 ? [62, 58.4] : RIGHT_WING_SLOTS[1];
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
            node.dataset.spiritRef = ac.id;
            node.dataset.treeX = String(coords[0]);
            node.dataset.treeY = String(coords[1]);
            node.style.left = tx(coords[0]) + '%';
            node.style.top = coords[1] + '%';
            node.style.setProperty('--sp-c', '#9d8041');
            node.title = ac.name;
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
            node.onfocus = node.onclick = () => browse.setSpiritPreview(ac.id);
            treeWrap.appendChild(node);
          });

          if ((hadPrevNodes || wingItems.length > 0) && tree && typeof tree.refreshGeometry === 'function') {
            tree.refreshGeometry();
          }
        }
        if (selected >= 0 && focusId === draft.openingSpirit) browse.setSpiritPreview(focusId);
        browse.refreshCast?.();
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
        fileRevision++;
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

      scheduleSyncP2(50);
      return {refreshCast:syncP2WorkshopUI, useCustom};
    },
  };
})();
