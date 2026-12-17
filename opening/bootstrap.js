// 【约战·开场建档】启动引导层（100% 兼容原卡 24 个 UMD 模块，并在初始化后挂载创意工坊与跨局角色库扩展）。
!(function () {
  'use strict';

  var cachedDalArt = undefined;
  window.__DAL_ART_URL__ = function (url) {
    var prefix = 'https://birdimage.kdns.fr/PicGo/DateaLive/panel/';
    if (typeof url !== 'string' || !url.startsWith(prefix)) return url;
    var rel = url.slice(48);
    try {
      var parentWin = window.parent;
      if (parentWin && parentWin !== window && typeof parentWin.__DAL_ART_URL__ === 'function') {
        try {
          var fromParent = parentWin.__DAL_ART_URL__(url);
          if (typeof fromParent === 'string' && fromParent && fromParent !== url && fromParent !== rel) {
            return fromParent;
          }
        } catch (err) {}
      }
      if (cachedDalArt === undefined) {
        var stCtx = (parentWin || window).SillyTavern?.getContext?.();
        var scripts = stCtx?.characters?.[stCtx.characterId]?.data?.extensions?.tavern_helper?.scripts;
        cachedDalArt =
          scripts?.find(function (s) {
            return s.id === 'dal-panel-terminal-v2';
          })?.data?.dal_art || null;
      }
      var b64 = cachedDalArt?.[rel];
      if (typeof b64 === 'string' && b64) {
        return b64.startsWith('data:') ? b64 : 'data:image/webp;base64,' + b64;
      }
      if (window.__DAL_PREVIEW_ART_BASE__) {
        return window.__DAL_PREVIEW_ART_BASE__.replace(/\/+$/, '') + '/' + rel;
      }
    } catch (err) {}
    return url;
  };

  var core = window.DALOpeningCore;
  var scenes = window.DALOpeningScenes;
  var session = window.DALOpeningSession;
  var catalog = window.DALOpeningCatalog;
  var lifetime = window.DALOpeningLifetime;
  var mods = {
    state: window.DALOpeningState,
    rules: window.DALOpeningSetupRules,
    worldbook: window.DALOpeningWorldbook,
    preview: window.DALOpeningPreview,
    firstTurn: window.DALOpeningFirstTurn,
    portraits: window.DALOpeningPortraits,
    tree: window.DALOpeningTree,
    browse: window.DALOpeningBrowse,
    fields: window.DALOpeningFields,
    characters: window.DALOpeningCharacters,
    methods: window.DALOpeningMethods,
    wizard: window.DALOpeningWizard,
    summary: window.DALOpeningSummary,
    start: window.DALOpeningDraftStart,
    assist: window.DALOpeningAssistView,
    shell: window.DALOpeningShell,
  };

  if (
    !core ||
    !scenes ||
    !session ||
    !catalog ||
    !lifetime ||
    Object.keys(mods).some(function (k) {
      return !mods[k];
    })
  ) {
    document.getElementById('page-p1').classList.add('on');
    var errEl = document.createElement('p');
    errEl.className = 'dal-draft-notice';
    errEl.dataset.error = 'true';
    errEl.setAttribute('role', 'alert');
    errEl.textContent = '建档内容未能加载，请刷新后重试；已有草稿不会被修改。';
    document.getElementById('btnStart').after(errEl);
    document.getElementById('btnStart').disabled = true;
    document.getElementById('btnResume').disabled = true;
    document.getElementById('btnClassic').disabled = true;
    return;
  }

  function bindPersona(draft) {
    draft.name = draft.nameOverride || session.personaName(window) || core.PLAYER_REF;
    if (draft.playerKind === 'custom') {
      draft.playerSpirit.name = draft.name;
    }
    return draft;
  }

  if (location.search.indexOf('still=1') >= 0) {
    document.documentElement.classList.add('still');
  }

  var state = mods.state.create(function () {
    return bindPersona(core.defaults());
  });
  var getDraft = state.get;

  function syncPersona() {
    var prev = getDraft().name;
    return bindPersona(getDraft()).name !== prev;
  }

  var startCtrl, browseCtrl, charsCtrl, wizardCtrl, summaryCtrl;
  var rules = mods.rules.create({ core: core, catalog: catalog });
  var firstTurn = mods.firstTurn.create(window);
  var store = session.createDraftStore({
    core: core,
    key: firstTurn.draftKey,
    profileFrom: rules.profileFrom,
    classicProfile: rules.profileFrom(rules.classicDraft()),
    getStorage: function () {
      return window.localStorage;
    },
    getDraft: getDraft,
    getSection: function () { return wizardCtrl?.currentSection(); },
    onStatus: function (msg, err) {
      startCtrl.draftStatus(msg, err);
    },
  });

  function saveDraft(immediate) {
    store.save(immediate);
  }

  function replaceDraft(next) {
    state.replace(bindPersona(next));
  }

  var portraits = mods.portraits.create({ document: document, window: window, catalog: catalog });
  var tree = mods.tree.create({
    document: document,
    window: window,
    core: core,
    catalog: catalog,
    portraits: portraits,
    onPreview: function (idx) {
      browseCtrl.setSpiritPreview(idx);
    },
    onDetail: function (idx) {
      browseCtrl.showSpiritDetail(idx);
    },
    onCreateCustom: function () {
      charsCtrl.openCustomEditor();
    },
  });
  var fields = mods.fields.create({ document: document, window: window, lifetime: lifetime, core: core, catalog: catalog });

  browseCtrl = mods.browse.create({
    document: document,
    window: window,
    lifetime: lifetime,
    core: core,
    catalog: catalog,
    getDraft: getDraft,
    saveDraft: saveDraft,
    portraits: portraits,
    tree: tree,
    sephira: mods.tree.TREE_SEPHIRA,
    onEncounterChanged: function () {
      wizardCtrl.applySceneRecommendation();
    },
    onContinue: function (page) {
      wizardCtrl.finishDraftEdit(page);
    },
    isSummaryEdit: function () {
      return wizardCtrl.isSummaryEdit();
    },
  });

  charsCtrl = mods.characters.create({
    document: document,
    window: window,
    lifetime: lifetime,
    core: core,
    catalog: catalog,
    getDraft: getDraft,
    saveDraft: saveDraft,
    rules: rules,
    fields: fields,
    go: function (p) {
      wizardCtrl.goto(p);
    },
    clearError: function (p) {
      wizardCtrl.clearResolvedError(p);
    },
    refreshAccess: function (p) {
      wizardCtrl.updateProgressAccess(p);
    },
    finishEdit: function (p) {
      wizardCtrl.finishDraftEdit(p);
    },
    beginSummaryEdit: function (el) {
      wizardCtrl.beginSummaryEdit(el);
    },
    refreshScenes: function () {
      wizardCtrl.renderSceneCopies();
    },
    browseSelect: browseCtrl.selectP2View,
    getPreviewIndex: browseCtrl.getPreviewIndex,
    hideDetail: browseCtrl.hideSpiritDetail,
    refreshSelection: browseCtrl.updateOpeningSpiritVisual,
    clearSelection: browseCtrl.clearOpeningSpirit,
    syncMotion: tree.syncMotion,
  });

  wizardCtrl = mods.wizard.create({
    document: document,
    window: window,
    lifetime: lifetime,
    core: core,
    catalog: catalog,
    methods: mods.methods,
    getDraft: getDraft,
    saveDraft: saveDraft,
    rules: rules,
    scenes: scenes,
    fields: fields,
    syncPersona: syncPersona,
    refreshIdentityCards: charsCtrl.refreshIdentityCards,
    renderPlayer: charsCtrl.renderPlayerBranch,
    refreshNameNote: charsCtrl.refreshNameNote,
    editorDirty: charsCtrl.editorDirty,
    openEditor: charsCtrl.openCustomEditor,
    editorStatus: charsCtrl.editorStatus,
    browseSelect: browseCtrl.selectP2View,
    hideDetail: browseCtrl.hideSpiritDetail,
    isDetailOpen: browseCtrl.isDetailOpen,
    restartPrologue: browseCtrl.restartP2Prologue,
    layout: browseCtrl.updateP2StartPlacement,
    centerTree: browseCtrl.centerP2TreeCanvas,
    refreshSelection: browseCtrl.updateOpeningSpiritVisual,
    syncSelection: browseCtrl.syncSpiritSelectionUI,
    syncMotion: tree.syncMotion,
    renderSummary: function () {
      summaryCtrl.renderSummary();
    },
  });

  summaryCtrl = mods.summary.create({
    document: document,
    window: window,
    lifetime: lifetime,
    core: core,
    catalog: catalog,
    getDraft: getDraft,
    saveDraft: saveDraft,
    rules: rules,
    scenes: scenes,
    session: session,
    delivery: firstTurn,
    preview: mods.preview,
    syncPersona: syncPersona,
    firstIncompleteDraftPage: wizardCtrl.firstIncompleteDraftPage,
    go: wizardCtrl.goto,
    focusInvalidField: wizardCtrl.focusInvalidField,
    flushDraft: function (immediate) {
      return store.flush(immediate);
    },
  });

  startCtrl = mods.start.create({
    document: document,
    window: window,
    lifetime: lifetime,
    core: core,
    catalog: catalog,
    getDraft: getDraft,
    saveDraft: saveDraft,
    replaceDraft: replaceDraft,
    rules: rules,
    store: store,
    resetSummaryEdit: wizardCtrl.resetSummaryEdit,
    restoreUI: wizardCtrl.restoreUI,
    browseSelect: browseCtrl.selectP2View,
    go: wizardCtrl.goto,
    maxAccessiblePageIndex: wizardCtrl.maxAccessiblePageIndex,
    editorStatus: charsCtrl.editorStatus,
  });

  var assistCtrl = mods.assist.create({
    document: document,
    window: window,
    lifetime: lifetime,
    core: core,
    catalog: catalog,
    getDraft: getDraft,
    saveDraft: saveDraft,
    rules: rules,
    scenes: scenes,
    fields: fields,
    adoptOpeningBody: wizardCtrl.adoptOpeningBody,
    clearError: wizardCtrl.clearResolvedError,
    renderPlayer: charsCtrl.renderPlayerBranch,
    renderEditor: charsCtrl.renderCustomEditor,
    editorStatus: charsCtrl.editorStatus,
  });

  var shellCtrl = mods.shell.create({ document: document, window: window, lifetime: lifetime, catalog: catalog });

  var allCtrls = [portraits, tree, browseCtrl, fields, charsCtrl, wizardCtrl, summaryCtrl, startCtrl, assistCtrl, shellCtrl];
  allCtrls.forEach(function (c) {
    c.init();
  });
  charsCtrl.renderPlayerBranch();
  wizardCtrl.goto('p1');

  // 挂载创意工坊、无限角色库与跨聊天存档扩展
  if (window.DALOpeningWorkshopExt && typeof window.DALOpeningWorkshopExt.mount === 'function') {
    window.DALOpeningWorkshopExt.mount({
      document: document,
      window: window,
      core: core,
      getDraft: getDraft,
      saveDraft: saveDraft,
      replaceDraft: replaceDraft,
      store: store,
      tree: tree,
      browse: browseCtrl,
      characters: charsCtrl,
      wizard: wizardCtrl,
      summary: summaryCtrl,
      start: startCtrl,
    });
  }

  var destroyed = false;
  function refreshPersona() {
    if (syncPersona()) {
      var curPage = document.getElementById('dalApp').dataset.page;
      if (curPage === 'p5') {
        charsCtrl.refreshNameNote();
        wizardCtrl.clearResolvedError('p5');
      }
      if (curPage === 'p7') summaryCtrl.renderSummary();
      if (curPage === 'p1') startCtrl.renderDraftNotice();
    }
  }

  var unwatchPersona = session.watchPersona(window, refreshPersona);
  window.addEventListener('focus', refreshPersona);
  window.addEventListener('pageshow', refreshPersona);
  window.addEventListener('pagehide', function onPageHide(ev) {
    store.flush(false);
    if (!ev.persisted && !destroyed) {
      destroyed = true;
      store.cancelPending();
      allCtrls.slice().reverse().forEach(function (c) {
        c.destroy();
      });
      unwatchPersona();
      window.removeEventListener('focus', refreshPersona);
      window.removeEventListener('pageshow', refreshPersona);
      window.removeEventListener('pagehide', onPageHide);
    }
  });
})();
