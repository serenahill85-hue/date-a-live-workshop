// 跨版迁移只读取原安装的勾选和备份。旧卡、旧扩展书和聊天均不作为写入目标。
import { bundleIdentity, checkWorkId, incomingPart, installedParts } from './bundle.js';
import { buildImportPlan, buildSyncPlan, changeWork, executeImportPlan, planForBundle } from './core.js';
import { installedBooks, loadCurrentLedger, loadLedger, modBackups, saveLedger } from './store.js';

function versionOf(book) {
  const match = /^约会大作战P-v(\d+)\.(\d+)(?:\.(\d+))?(?:-Gal)?(?:-(beta|rc|p|preview)(?:[.-]?(\d+))?)?(?:-Gal)?(预览版)?$/i.exec(book);
  if (!match) return null;
  const suffix=match[4]?.toLowerCase() || (match[6]?'preview':'stable');
  return [Number(match[1]),Number(match[2]),Number(match[3] || 0),
    ['beta','preview','rc','stable','p'].indexOf(suffix),Number(match[5] || 0)];
}
function compare(a,b) {
  for(let i=0;i<a.length;i++) if(a[i]!==b[i])return a[i]-b[i];
  return 0;
}

function previousEdition(host, current) {
  const version = versionOf(current.bookName);
  if (!version) return null;
  let last;
  for (const [source,book] of Object.entries(installedBooks(host))) {
    const candidate = versionOf(source);
    if (!candidate || compare(candidate,version) >= 0) continue;
    const items = Object.entries(book.installed || {}).filter(([,item]) => item && !item.paused);
    if (!items.length) continue;
    if (last && compare(candidate,last.version) < 0) continue;
    if (last && !compare(candidate,last.version) && /-Gal/i.test(last.source) === /-Gal/i.test(current.bookName)) continue;
    const pending = items.filter(([id])=>!Object.hasOwn(current.installed,id))
      .sort((a,b)=>(a[1].installedAt || 0)-(b[1].installedAt || 0));
    last = {source, version:candidate, pending};
  }
  return last?.pending.length ? last : null;
}

async function missingOriginal(backups, item) {
  if (item.paused) return false;
  for (const rec of item.records || []) {
    if (!['entry','regex','script','avatar'].includes(rec.kind) || !['replace','disable'].includes(rec.op)) continue;
    try {
      if (!(await backups.open({...rec,targetKey:rec.targetKey || rec.id || rec.name})).original) return true;
    } catch (error) {
      if (error instanceof SyntaxError) return true;
      throw error;
    }
  }
  return false;
}

// 网页只拿摘要。切书、确认和等待写锁期间都可能发生变化，执行前再次检查。
export async function managementInfo(host, ledger) {
  const old = previousEdition(host,ledger);
  const migration = old ? {source:old.source,count:old.pending.length} : null;
  const backups = modBackups(host,ledger,{readOnly:true});
  const missingBackups = [];
  try {
    for (const [id,item] of Object.entries(ledger.installed)) {
      if (await missingOriginal(backups,item)) missingBackups.push(id);
    }
    return {migration,missingBackups};
  } catch {
    return {migration,missingBackups,warning:'暂时无法读取备份书，请稍后再试。'};
  }
}

async function requireCurrent(host, bookName) {
  const current = await loadCurrentLedger(host);
  if (bookName !== current.bookName) throw new Error('主书已切换，请重新打开已导入页。');
  return current;
}

export async function clearRecord(host, dialogs, bookName, workId) {
  const before = await requireCurrent(host,bookName);
  const item = before.installed[checkWorkId(workId)];
  async function verify(ledger) {
    if (!item || JSON.stringify(ledger.installed[workId]) !== JSON.stringify(item)) throw new Error('安装记录已变化，请刷新。');
    if (!await missingOriginal(modBackups(host,ledger,{readOnly:true}),item)) {
      throw new Error('原件备份完好，请使用「卸载并还原」。');
    }
  }
  await verify(before);
  const ok = await dialogs.confirmArmed({
    title:'仅清记录 · ' + (item.title || workId),
    summaryLines:['找不到原件备份，无法安全卸载。','只移除当前主书中的安装记录。已有条目、脚本、正则和备份都会保留，今后不能再用这条记录还原。'],
    actionLabel:'仅清记录',
  });
  if (!ok) return {cancelled:true};
  return changeWork(host, async working => {
    const ledger = await requireCurrent(working,bookName);
    await verify(ledger);
    delete ledger.installed[workId];
    await saveLedger(working,ledger);
    working.notifyCardChanged({scope:'record',workId});
    return {ok:true};
  },bookName);
}

async function previousPlan(host, old, id, item, backups, siteOrigin) {
  const work = bundleIdentity({...item,id});
  try {
    // 没有清单的老记录不能把当前卡的同名脚本或正则当作旧作品。
    if (!item.parts && item.records?.some(r=>r.kind==='script' || r.kind==='regex')) {
      throw new Error('缺少这件作品的原始脚本或正则清单。');
    }
    const parts = (await installedParts(host,old,{...item,workId:id},backups)).map(incomingPart);
    const plan = buildImportPlan(host,{work,parts});
    return {...plan,local:Boolean(item.local || id.startsWith('local:'))};
  } catch (error) {
    // 只向工坊取这件已安装的公开作品，绝不上传旧书名、正文或勾选清单。
    if (!siteOrigin || item.local || id.startsWith('local:')) throw error;
    const bundle = await host.fetchJson(siteOrigin+'/api/works/'+encodeURIComponent(id)+'/bundle');
    if (String(bundle.work?.id) !== id) throw new Error('作品标识已变化。');
    const selected = buildSyncPlan(host,bundle,item);
    return planForBundle(host,{...bundle,parts:selected.parts});
  }
}

export async function migrateWorks(host, dialogs, target, source, siteOrigin) {
  const current = await requireCurrent(host,target);
  const previous = previousEdition(host,current);
  if (!previous || previous.source !== source) throw new Error('上一版安装记录已变化，请刷新。');
  const old = loadLedger(host,source);
  const backups = modBackups(host,old,{readOnly:true});
  const plans = [], failures = [];
  for (const [id,item] of previous.pending) {
    try {
      const plan = await previousPlan(host,old,id,item,backups,siteOrigin);
      plans.push({...plan,migration:{source,target,backups}});
    } catch (err) {
      failures.push((item.title || id)+' · '+err.message);
    }
  }
  if (!plans.length) return {count:0,failures};
  const lines = ['从「'+source+'」同步到「'+target+'」。沿用原勾选，跳过暂停、已装和冲突的作品。'];
  for (const plan of plans) {
    const flags = [plan.hasCode && '含代码',plan.touchesCore && '改核心组件',
      plan.hasRemote && ('含外链 '+plan.remoteUrls.join('、'))].filter(Boolean);
    lines.push(plan.work.title+' · '+plan.parts.length+' 个部件'+(flags.length?' · '+flags.join('，'):''));
  }
  if (!await dialogs.confirmArmed({title:'迁移上一版作品',summaryLines:lines,actionLabel:'确认迁移'})) {
    return {cancelled:true};
  }
  await requireCurrent(host,target);
  let count = 0;
  for (const plan of plans) {
    try {
      const record = loadLedger(host,source).installed[plan.work.id];
      if (JSON.stringify(record) !== JSON.stringify(old.installed[plan.work.id])) throw new Error('上一版安装记录已变化。');
      await executeImportPlan(host,plan);
      count++;
    } catch (err) {
      if (err.worldbookPending || host.writeSignal?.aborted) throw err;
      failures.push(plan.work.title+' · '+err.message);
    }
  }
  return {count,failures};
}
