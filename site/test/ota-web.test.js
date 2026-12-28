import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

globalThis.window = { parent: {}, addEventListener() {} };
globalThis.document = { addEventListener() {}, querySelector() {} };
globalThis.location = new URL('https://workshop.example/imports?embed=1&st=http://localhost:8000');

const { renderImports, recoverOtaResult } = await import('../web/js/views/imports.js');
const before = { bookName: '主书 A', cardVer: '1.9', baseCardVer: '1.9' };
const updated = { entries: 6, preservedEntries: 2, relocatedEntries: 1 };
const after = {
  ...before, cardVer: '1.9.3',
  ota: { appliedVersion: '1.9.3', appliedAt: 17, canRollback: true, prevVersion: '1.9', counts: updated },
};

// 模拟已导入页真正渲染出的控件、点击与端口，不绕开网页端桥接。
async function page(status, handle, check = {}) {
  const controls = new Map();
  const container = {
    set innerHTML(html) {
      this.html = html;
      controls.clear();
      const boxes = [...html.matchAll(/data-ota-index="(\d+)"/g)].map(([, otaIndex]) => ({
        dataset: { otaIndex }, checked: false, addEventListener(event, fn) { this[event] = fn; },
      }));
      controls.set('[data-ota-index]', boxes);
      for (const [, id] of html.matchAll(/id="(\w+)"/g)) {
        controls.set('#' + id, { id, addEventListener(event, fn) { this[event] = fn; },
          dataset: id === 'localBundleFile' ? { book: html.match(/data-book="([^"]+)"/)?.[1] } : {},
          replaceWith(node) { controls.set('#' + id, node); },
        });
      }
    },
    querySelector(key) { return controls.get(key); },
    querySelectorAll(keys) {
      if (keys === '[data-ota-index]') return controls.get(keys);
      return keys.split(',').map(k => controls.get(k)).filter(Boolean); },
  };
  const app = {
    hostStatus: status, async refreshHostStatus() {},
    otaStatus: { ok: true, hasUpdate: status === before, current: { cardVersion: '1.9.3', label: 'v1.9.3' }, ...check },
  };
  window.parent.postMessage = (msg, origin, [port]) => {
    const result = handle(msg, app);
    if (result) port.postMessage({ ns: 'dal-workshop', dir: 'res', id: msg.id, ok: true, result });
    port.close();
  };
  await renderImports(container, app);
  return container;
}

test('已导入页默认保护手改、入口升级后持续提供第 2 步，勾选可覆盖，跳过后可一键覆盖', async () => {
  const sent = [];
  const view = await page(before, ({ payload }, app) => {
    sent.push(payload.preserveUserEdits);
    if (sent.length === 1) return { updaterOnly: true };
    app.hostStatus = after;
    app.otaStatus.hasUpdate = false;
    return { appliedVersion: '1.9.3', updated };
  });
  assert.doesNotMatch(view.html, /id="forceOta"[^>]*checked/);
  await view.querySelector('#btnApplyOta').click();
  assert.match(view.html, /第 1\/2 步入口脚本已就绪/);
  assert.match(view.html, /第 2\/2 步：同步最新世界书/);
  assert.match(view.html, /刷新酒馆页面/);
  view.querySelector('#forceOta').checked = true;
  await view.querySelector('#btnApplyOta').click();
  assert.match(view.html, /已自动顺延保留 1 条自建世界书条目/);
  assert.match(view.html, /保留了 2 条手改条目未覆盖/);
  await view.querySelector('#btnForceOta').click();
  view.querySelector('#forceOta').checked = true;
  await view.querySelector('#btnResyncOta').click();
  assert.deepEqual(sent, [true, false, false, false]);
});

test('入口重载后读取旧台账的第一步标签；备份损坏和 Gal 版限制均可见', async () => {
  const blocked = await page(before, null, { hasUpdate:false, bookUnavailable:true, blockedReason:'请恢复 0 条的主世界书' });
  assert.match(blocked.html,/请先检查主世界书/);
  assert.match(blocked.html,/请恢复 0 条的主世界书/);
  assert.doesNotMatch(blocked.html,/已是云端最新|btnApplyOta|btnForceOta|btnResyncOta/);
  const old = await page({ ...before, ota: { appliedLabel: '工坊入口更新（第 1/2 步）' } });
  assert.match(old.html, /第 2\/2 步/);
  assert.doesNotMatch(old.html, /已是云端最新/);
  const gal = await page({ ...after, ota: { ...after.ota, backupWarning: '备份损坏 <不可读>' } },
    null, { blockedReason: 'Gal 试玩卡将在 v2.0 合流' });
  assert.match(gal.html, /备份损坏 &lt;不可读&gt;/);
  assert.match(gal.html, /v2.0 合流/);
  assert.doesNotMatch(gal.html, /已是云端最新|btnApplyOta|btnResyncOta|btnForceOta|forceOta/);
});

test('热更或回退原端口消失时，自动重连查询状态，只发一次写请求', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const rollback of [false, true]) {
    const sent = [];
    const view = await page(rollback ? after : before, ({ action }, app) => {
      sent.push(action);
      if (action !== 'status') return;
      app.hostStatus = rollback ? before : after;
      return app.hostStatus;
    });
    const completed = view.querySelector(rollback ? '#btnRollbackOta' : '#btnApplyOta').click();
    t.mock.timers.tick(2000);
    await completed;
    assert.deepEqual(sent, [rollback ? 'rollbackOtaUpdate' : 'applyOtaUpdate', 'status']);
    assert.match(view.html, rollback ? /已回退至 v1.9/ : /已同步至 v1.9.3/);
  }
});

test('同版本强制同步等待新台账并明确展示留档，确认中不误报成功', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let polls = 0;
  const view = await page(after, ({ action, payload }, app) => {
    if (action === 'applyOtaUpdate') {
      assert.deepEqual(payload, { bookName: '主书 A', preserveUserEdits: false });
      return;
    }
    assert.equal(payload.otaProbe, true);
    if (++polls === 1) return { otaBusy: true };
    app.hostStatus = { ...after, ota: { ...after.ota, appliedAt: 21, counts: { archivedEntries: 2 } } };
    return app.hostStatus;
  });
  const complete = view.querySelector('#btnForceOta').click();
  t.mock.timers.tick(2000);
  await setImmediate();
  await setImmediate();
  assert.doesNotMatch(view.html, /旧手改已存/);
  t.mock.timers.tick(2000);
  await complete;
  assert.match(view.html, /2 条旧手改已存为停用的 \[手改留档\]/);
  assert.equal(view.querySelector('#btnForceOta'), undefined);
});

test('仅按本书已完成的变更认领回执，同版本重刷不能凭目标版本相同误判', () => {
  for (const state of [after, { ...after, otaBusy: true }, { ...after, bookName: '主书 B' },
    { ...after, ota: { ...after.ota, appliedAt: 18, pendingRecovery: true } }]) {
    assert.equal(recoverOtaResult(after, state, '1.9.3', false), null);
  }
  const resync = { ...after, ota: { ...after.ota, appliedAt: 18 } };
  assert.equal(recoverOtaResult(after, resync, '1.9.3', false).appliedVersion, '1.9.3');
  assert.equal(recoverOtaResult(before, { ...before, ota: { updaterOnly: true, pendingRecovery: true } }, '1.9.3', false).updaterOnly, true);
});

test('沙箱重载后只为近期同书写入重开已导入页，旧版未提交入口快照可续更', async t => {
  const { startWorkshopEntry } = await import('../entry/src/main.js');
  const { BACKUP_BOOK_NAME } = await import('../entry/src/store.js');
  const fresh = { bookName: before.bookName, at: Date.now(), result: { appliedVersion: '1.9.3' } };
  for (const [resume, opens] of [[fresh, true], [{ ...fresh, bookName: '主书 B' }, false],
    [{ ...fresh, result: { restoredVersion: '1.9' } }, true],
    [{ ...fresh, result: { appliedVersion: '1.9.1' } }, false],
    [{ ...fresh, at: 1 }, false], [null, true]]) {
    const iframe = { contentWindow: {}, style: {} };
    const noop = () => {};
    const node = {
      style: { setProperty: noop }, classList: { add: noop, remove: noop },
      addEventListener: noop, removeEventListener: noop, remove: noop, setAttribute: noop,
      attachShadow: () => ({ append: noop }), querySelector: s => s === 'iframe' ? iframe : node,
      createElement: () => node, querySelectorAll: () => [], body: { appendChild: noop },
    };
    let onMessage;
    const host = { document: node, location: { origin: 'http://localhost:8000' }, __DAL_OTA_RESUME__: resume,
      SillyTavern: { getContext: () => ({ characterId: 0, characters: [{ character_version: '1.9' }] }) },
      addEventListener(name, fn) { if (name === 'message') onMessage = fn; }, removeEventListener: noop };
    const { cleanup } = startWorkshopEntry({
      parent: host, getCharWorldbookNames: () => ({ primary: before.bookName }), getWorldbookNames: () => resume ? [] : [BACKUP_BOOK_NAME],
      getVariables: () => resume?.result.appliedVersion ? { dal_workshop: { books: { [before.bookName]: { ota: after.ota } } } } : {},
      getWorldbook: () => [{ name: '[ota-backup] snapshot', content: JSON.stringify({
        committed: false, savedAt: Date.now(), primaryBook: before.bookName, targetVersion: '1.9', prevVersion: '1.9',
        scripts: [{ id: 'dal-workshop-v1' }],
      }) }],
    });
    t.after(cleanup);
    await setImmediate();
    assert.equal(Boolean(iframe.src?.includes('/imports?embed=1')), opens);
    if (opens) {
      let status;
      await onMessage({
        origin: new URL(iframe.src).origin, source: iframe.contentWindow,
        data: { ns: 'dal-workshop', dir: 'req', action: 'status', id: 'probe' },
        ports: [{ postMessage(reply) { status = reply.result; }, close: noop }],
      });
      assert.equal(status.bookName, before.bookName);
      const view = await page(status);
      if (resume?.result.restoredVersion) assert.match(view.html, /已回退至 v1.9/);
      else assert.match(view.html, resume ? /已同步至 v1.9.3/ : /第 2\/2 步/);
    }
    cleanup();
  }
});

test('刷新本书时保持文件读取和勾选，主书切换时丢弃待导入内容', async () => {
  const status = { ...before, capabilities: { local:true } };
  const view = await page(status, () => ({ok:true}));
  const file = view.querySelector('#localBundleFile');
  const preview = view.querySelector('#localBundlePreview');
  const app = { hostStatus:status, async refreshHostStatus() {} };
  await renderImports(view, app);
  assert.equal(view.querySelector('#localBundleFile'), file);
  assert.equal(view.querySelector('#localBundlePreview'), preview);
  app.hostStatus = { ...status, bookName:'主书 B' };
  await renderImports(view, app);
  assert.notEqual(view.querySelector('#localBundleFile'), file);
  assert.notEqual(view.querySelector('#localBundlePreview'), preview);
});

test('逐条冲突保留未勾选项，取消全选中的一项后只按精确名称同步', async () => {
  const sent = [];
  const conflicts = [
    { name: '本地手改甲', local: '甲', official: '甲新版' },
    { name: '乙 <test>', local: '乙', official: '乙新版', position: true },
  ];
  const view = await page({ ...before, capabilities: { selectiveOta: true } }, ({ payload }) => {
    sent.push(payload);
    return { cancelled: true };
  }, { hasUpdate: true, conflicts });
  assert.match(view.html, /乙 &lt;test&gt; · 位置有变动/);
  assert.doesNotMatch(view.html, /乙 <test>/);
  const boxes = view.querySelectorAll('[data-ota-index]');
  assert.equal(boxes.length, 2);
  await view.querySelector('#btnApplyOta').click();
  assert.deepEqual(sent[0].overwriteNames, []);
  const all = view.querySelector('#forceOta');
  all.checked = true;
  all.change();
  assert.ok(boxes.every(el => el.checked));
  boxes[0].checked = false;
  boxes[0].change();
  assert.equal(all.indeterminate, true);
  assert.equal(all.checked, false);
  await view.querySelector('#btnApplyOta').click();
  assert.deepEqual(sent[1], { bookName: before.bookName, preserveUserEdits: true, overwriteNames: ['乙 <test>'] });
});
