import assert from 'node:assert/strict';
import test from 'node:test';
import { buildImportPlan, executeImportPlan, executeUninstallWork } from '../entry/src/core.js';
import { BACKUP_BOOK_NAME, loadCurrentLedger, loadLedger, saveLedger } from '../entry/src/store.js';
import { applyOfficialOta, rollbackOfficialOta } from '../entry/src/ota.js';
import { loadSpiritLibrary } from '../entry/src/spirits.js';

function fixture() {
  let primary = '甲';
  const vars = {};
  const books = {
    甲: [{ uid: 42, name: '人物目录', content: '甲原版', enabled: true }],
    乙: [{ uid: 42, name: '人物目录', content: '乙原版', enabled: true }],
  };
  let regexes = [{ id: 'rx', script_name: '正则', replace_string: '原版' }];
  let scripts = [{ id: 'sc', name: '脚本', type: 'script', content: '原版', data: { player: 1 } }];
  const host = {
    win: { DALCgCatalog: { assets: [] } },
    currentCardVersion: () => '1.8',
    readGlobalVar: (key, fallback) => vars[key] ?? fallback,
    writeGlobalVar: async (key, data) => { vars[key] = structuredClone(data); return true; },
    getCharBookNames: async () => ({ primary }),
    ensureWorldbook: async name => structuredClone(books[name] || []),
    saveWorldbook: async (name, data) => { books[name] = structuredClone(data); },
    getCharRegexes: async () => structuredClone(regexes),
    saveCharRegexes: async list => { regexes = list; },
    getCharScripts: async () => structuredClone(scripts),
    saveCharScripts: async list => { scripts = list; },
    notifyCardChanged() {},
  };
  return {
    host, vars, books,
    change: name => { primary = name; },
    install: (id, parts) => executeImportPlan(host, buildImportPlan(host, { work: { id, title: id, version: 1 }, parts })),
    remove: id => executeUninstallWork(host, id),
  };
}

const entry = content => ({ kind: 'entry', op: 'replace', targetKey: '人物目录', data: { name: '人物目录', content } });
const partsOf = id => [
  entry(id),
  { kind: 'entry', op: 'add', data: { name: '额外设定', content: id } },
  { kind: 'regex', op: 'replace', targetKey: 'rx', data: { id: 'rx', script_name: '正则', replace_string: id } },
  { kind: 'script', op: 'replace', targetKey: 'sc', data: { id: 'sc', name: '脚本', content: id, data: { [id]: true } } },
  { kind: 'cg', op: 'add', data: { id: '同一插画', image: id, title: id } },
  { kind: 'avatar', op: 'replace', data: { roleName: '十香', image: id } },
];

test('同名模组在两本主书分别安装、独立备份和卸载，共用角色库只在最后一次卸载清理', async () => {
  const h = fixture();
  const spirit = { kind: 'spirit', op: 'add', data: { name: '星', background: '与{{user}}相识' } };
  await h.install('同一作品', [entry('甲内容'), spirit]);
  const first = await loadCurrentLedger(h.host);
  await saveLedger(h.host, { ...first, ota: { appliedVersion: '1.9.1' } });
  h.change('乙');
  const second = await loadCurrentLedger(h.host);
  assert.deepEqual(second.installed, {});
  assert.equal(second.ota, undefined);
  await h.install('同一作品', [entry('乙内容'), spirit]);
  assert.equal(h.books[BACKUP_BOOK_NAME].length, 2);
  h.change('甲');
  await h.remove('同一作品');
  assert.equal(h.books.甲[0].content, '甲原版');
  assert.equal(h.books.乙[0].content, '乙内容');
  assert.equal(loadSpiritLibrary(h.host)[0].spirit.background, '与{{user}}相识');
  assert.equal(loadLedger(h.host).ota.appliedVersion, '1.9.1');
  h.change('乙');
  await h.remove('同一作品');
  assert.equal(h.books.乙[0].content, '乙原版');
  assert.equal(loadSpiritLibrary(h.host).length, 0);
  assert.equal(h.books[BACKUP_BOOK_NAME].length, 0);
  assert.equal(h.vars.dal_workshop.books.乙.ota, undefined);
});

test('扁平旧台账仅由记录的主书或唯一旧快照认领，先写另一张卡不能抢走旧数据', async () => {
  for (const source of ['bookName', 'record', 'snapshot', 'ambiguous', 'unknown']) {
    const h = fixture();
    const legacy = { installed: {}, ota: { appliedVersion: '1.9.1' } };
    if (source === 'bookName') legacy.bookName = '甲';
    if (source === 'record') legacy.installed.x = { records: [{ kind: 'entry', book: '甲' }] };
    if (source === 'snapshot' || source === 'ambiguous') {
      const names = source === 'snapshot' ? ['甲'] : ['甲', '乙'];
      h.books[BACKUP_BOOK_NAME] = [{ name: '[ota-backup] snapshot', content: JSON.stringify({ frames: names.map(primaryBook => ({ primaryBook })) }) }];
    }
    h.vars.dal_workshop = legacy;
    h.change('乙');
    const second = await loadCurrentLedger(h.host);
    assert.equal(second.ota, undefined);
    h.books[BACKUP_BOOK_NAME] = [{ name: '[ota-backup] snapshot', content: JSON.stringify({ primaryBook: '乙' }) }];
    await saveLedger(h.host, second);
    h.change('甲');
    const first = await loadCurrentLedger(h.host);
    if (source === 'unknown' || source === 'ambiguous') {
      assert.equal(first.ota, undefined);
      assert.deepEqual(h.vars.dal_workshop.unassigned, legacy);
    } else assert.equal(first.ota.appliedVersion, '1.9.1', source);
    assert.equal(h.vars.dal_workshop.books.乙.ota, undefined);
  }
});

test('台账的两种存储均不可用时，不能报写入成功', async () => {
  const h = fixture();
  h.host.writeGlobalVar = async () => false;
  await assert.rejects(saveLedger(h.host, await loadCurrentLedger(h.host)), /台账保存失败/);
});

test('三层模组覆盖同一条目、同名新增项、正则、脚本配置和头像，六种卸载次序均还原原版', async () => {
  for (const order of ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA']) {
    const h = fixture();
    const original = structuredClone(h.books.甲);
    const originalRx = await h.host.getCharRegexes();
    const originalSc = await h.host.getCharScripts();
    let installed = [...'ABC'];
    for (const id of installed) await h.install(id, partsOf(id));
    for (const id of order) {
      await h.remove(id);
      installed = installed.filter(x => x !== id);
      if (!installed.length) break;
      const active = installed.at(-1);
      assert.deepEqual(h.books.甲.map(e => e.content), [active, active], order);
      assert.equal((await h.host.getCharRegexes())[0].replace_string, active, order);
      const script = (await h.host.getCharScripts())[0];
      assert.equal(script.content, active, order);
      assert.deepEqual(script.data, { player: 1, ...Object.fromEntries(installed.map(key => [key, true])) }, order);
      assert.ok(loadLedger(h.host).avatars.replacedDefaults.十香.endsWith(active + '.webp'));
      assert.equal(h.host.win.__DAL_CG_CATALOG_OVERRIDE__[0].title, active);
    }
    assert.deepEqual(h.books.甲, original, order);
    assert.deepEqual(await h.host.getCharRegexes(), originalRx);
    assert.deepEqual(await h.host.getCharScripts(), originalSc);
    assert.deepEqual(loadLedger(h.host).avatars.replacedDefaults, {});
    assert.equal(h.books[BACKUP_BOOK_NAME].length, 0);
  }
});

test('上层只停用条目时，先卸载下层应恢复原文并保留停用状态', async () => {
  const h = fixture();
  await h.install('A', [entry('A 内容')]);
  await h.install('B', [{ kind: 'entry', op: 'disable', targetKey: '人物目录' }]);
  await h.remove('A');
  assert.equal(h.books.甲[0].content, '甲原版');
  assert.equal(h.books.甲[0].enabled, false);
  await h.remove('B');
  assert.equal(h.books.甲[0].enabled, true);
});

test('多层模组同时遇到官方更新与回退，只替换最底层基线', async () => {
  for (const rollback of [false, true]) {
    const h = fixture();
    await h.install('A', [entry('A 内容')]);
    await h.install('B', [entry('B 内容')]);
    await applyOfficialOta(h.host, {
      original: { cardVersion: '1.9.3', label: '新版' },
      entries: [{ name: '人物目录', data: entry('新版正文').data }],
    });
    await h.remove('A');
    assert.equal(h.books.甲[0].content, 'B 内容');
    if (rollback) await rollbackOfficialOta(h.host);
    assert.equal(h.books.甲[0].content, 'B 内容');
    await h.remove('B');
    assert.equal(h.books.甲[0].content, rollback ? '甲原版' : '新版正文');
  }
});

test('老版模组使用原名称备份，后来安装同一目标的模组仍能还原旧基线', async () => {
  const h = fixture();
  h.vars.dal_workshop = { installed: { A: { records: [{ kind: 'entry', op: 'replace', book: '甲', targetKey: '人物目录', name: '人物目录' }] } } };
  h.books[BACKUP_BOOK_NAME] = [{ name: '[backup] entry:人物目录', content: JSON.stringify({ payload: h.books.甲[0] }) }];
  h.books.甲[0].content = 'A 内容';
  await h.install('B', [entry('B 内容')]);
  await h.remove('A');
  assert.equal(h.books.甲[0].content, 'B 内容');
  await h.remove('B');
  assert.equal(h.books.甲[0].content, '甲原版');
  assert.equal(h.books[BACKUP_BOOK_NAME].length, 0);
});
