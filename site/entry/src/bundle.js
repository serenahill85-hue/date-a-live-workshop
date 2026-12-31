// 作品清单只存作者交付的内容。大段文本放在原备份书，素材始终按哈希从本机取。
import { KIND_OPS, oneLine, normalizePart, partName, checkTargetGuard } from '../../shared/parts.js';
import { PROTECTED_OPENING_UIDS } from '../../shared/card-catalog.js';
import { collectMedia } from './media.js';
import { loadSavesStore } from './saves.js';
import { loadSpiritLibrary } from './spirits.js';
import { BACKUP_BOOK_NAME, loadCurrentLedger, modBackups } from './store.js';

export function protectTarget(kind, op, row) {
  if (!row) return;
  if (kind === 'entry' && PROTECTED_OPENING_UIDS.has(Number(row.uid))) throw new Error('工坊作品不能写入 [本局] 预留槽。');
  if (kind === 'script' && row.type === 'folder') throw new Error('请选取单个脚本，不能覆盖整个脚本文件夹。');
  checkTargetGuard(kind, op, row.id, row.name);
  checkTargetGuard(kind, op, row.name || row.comment);
}

// 只把脚本视为目标。助手导出的文件夹既有 scripts 也有 value，两种都可嵌套。
export function findScript(list, matches, path = []) {
  for (const [index, row] of list.entries()) {
    if (row?.type !== 'folder') {
      if (row && matches(row)) return {list,index,path};
      continue;
    }
    for (const field of ['scripts','value']) if (Array.isArray(row[field])) {
      const found = findScript(row[field], matches, [...path,[row.id,row.name,field]]);
      if (found) return found;
    }
  }
}

export function checkWorkId(id) {
  if (!id || ['constructor','prototype','__proto__'].includes(id)) throw new Error('作品标识无效。');
  return id;
}

// 外部作品、试装草稿和手动选取的 JSON 都只采纳部件协议字段。
export function incomingPart(raw, index = 0) {
  const kind = raw?.kind;
  const op = raw?.op || 'add';
  if (!Object.hasOwn(KIND_OPS, kind) || !KIND_OPS[kind].includes(op)) throw new Error('不支持的部件或操作：' + (kind || '未知'));
  protectTarget(kind, op, raw.data);
  const ord = Number.isSafeInteger(raw.ord) ? raw.ord : index;
  const data = op === 'disable' ? null : normalizePart(kind, raw.data, ord);
  const row = {
    kind, op, data, ord,
    name: data ? partName(kind, data) : oneLine(raw.name || raw.targetName || raw.targetKey),
  };
  for (const key of ['targetKey','targetName','targetAlt','targetHash','hash']) {
    if (typeof raw[key] === 'string' && raw[key]) row[key] = oneLine(raw[key], 256);
  }
  if (op !== 'add' && !row.targetKey) row.targetKey = row.targetName || data?.id || row.name;
  return row;
}

export function bundleIdentity(work, trial = false) {
  const title = oneLine(work.title, 120) || '未命名作品';
  let id = oneLine(work.id, 180) || ('local:' + title);
  if (trial && !id.startsWith('local:')) id = 'local:' + id;
  const wbMode = work.wbMode === 'separate' ? 'separate' : 'merge';
  const bookName = wbMode === 'separate' ? oneLine(work.bookName, 120) : '';
  if (bookName === BACKUP_BOOK_NAME) throw new Error('工坊备份书不能用作扩展书。');
  return {id: checkWorkId(id), title, version:oneLine(work.version,32) || '1', wbMode, bookName};
}

function packageKey(id) {
  return { kind:'package', targetKey:id };
}

export async function storeParts(backups, id, parts) {
  const texts = [];
  const manifest = parts.map(p => {
    if (!p.data || !['entry','regex','script','story_pack','save'].includes(p.kind)) return p;
    const {data, ...header} = p;
    return {...header, textIndex:texts.push(data) - 1};
  });
  if (texts.length) (await backups.open(packageKey(id))).stash(texts);
  return manifest;
}

export async function forgetParts(backups, inst) {
  if (inst.parts?.some(p => p.textIndex != null)) (await backups.open(packageKey(inst.workId))).remove();
}

// 旧版没有随附清单。只认本作品的库记录和覆盖层，不能把别件作品的上层或玩家脚本设置导出。
async function legacyParts(host, ledger, inst, backups) {
  const id = inst.workId;
  const parts = [];
  const add = (kind, data, meta = {}) => parts.push({kind, op:'add', data, ord:parts.length, ...meta});
  for (const row of loadSpiritLibrary(host).filter(row => row.workId === id)) {
    const { diskAvatar, ...spirit } = row.spirit;
    add('spirit', {...spirit, avatar:String(spirit.avatar || '').replace(/^avatar:/,'')});
  }
  for (const row of loadSavesStore(host).slots.filter(row => row.workId === id)) add('save',{name:row.name, draft:row.draft});
  for (const row of ledger.cgs.filter(row => row.workId === id)) {
    const {diskPath, workId, ...cg} = row;
    add('cg',cg);
  }
  const extras = ledger.avatars.extras.filter(row => row.workId === id);
  const lists = new Map();
  for (const rec of inst.records || []) {
    const {kind,op,targetKey,name} = rec;
    if (kind === 'spirit' || kind === 'save' || kind === 'cg') continue;
    let data;
    if (kind === 'avatar') {
      const index = extras.findIndex(e=>e.hash === rec.hash || e.diskPath === rec.diskPath);
      if (index >= 0) {
        const row = extras.splice(index,1)[0];
        data = {roleName:row.roleName, variant:row.variant, image:row.hash};
      }
    } else if (op !== 'disable') {
      const layers = (await backups.open(rec)).layers;
      const layer = layers?.find(l=>l.workId===id);
      if (layer) data = layer.data;
      else if (!layers) {
        const key = rec.book || kind;
        if (!lists.has(key)) lists.set(key, kind === 'entry' ? await host.ensureWorldbook(rec.book)
          : kind === 'regex' ? await host.getCharRegexes() : await host.getCharScripts());
        const matches = e => rec.id ? rec.id === e.id : name === (e.name || e.script_name);
        const list = lists.get(key);
        const found = kind === 'script' && findScript(list,matches);
        data = kind === 'script' ? found?.list[found.index] : list.find(matches);
      }
      if (kind === 'script' && data) data = {...data, data:{}};
    }
    if (!data && op !== 'disable') throw new Error('旧版清单找不到「' + name + '」，请先从原作品补齐。');
    add(kind, data, {op,targetKey,name});
  }
  if (!parts.length) throw new Error('旧版没有可还原的作品清单，请先从原作品补齐。');
  return parts;
}

export async function installedParts(host, ledger, inst, backups = modBackups(host, ledger, {readOnly:true})) {
  if (!inst.parts) return legacyParts(host, ledger, inst, backups);
  if (!inst.parts.some(p => p.textIndex != null)) return inst.parts;
  const texts = (await backups.open(packageKey(inst.workId))).original;
  return inst.parts.map(({textIndex,...header}) => {
    if (textIndex == null) return header;
    if (!texts?.[textIndex]) throw new Error('作品的本地备份缺失，请从原文件重新导入。');
    return {...header, data:texts[textIndex]};
  });
}

export async function exportWork(host, workId) {
  const ledger = await loadCurrentLedger(host);
  const inst = ledger.installed[checkWorkId(workId)];
  if (!inst) throw new Error('当前主书中未安装该作品。');
  const work = bundleIdentity({...inst, id:workId});
  const parts = (await installedParts(host, ledger, inst)).map(incomingPart);
  return {work, parts, ...await collectMedia(host, parts)};
}
