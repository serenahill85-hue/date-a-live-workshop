// 只有本机通讯录调用此接口。第三方包、工坊网页和自动热更均没有席位写入动作。
import { normalizeSpirit, INVERSE_FIELDS } from '../../shared/parts.js';
import { loadSpiritLibrary } from './spirits.js';

function describe(spirit) {
  const fields = {name:'姓名',codename:'识别代号',appearance:'外貌',personality:'性格',background:'背景',
    angel:'天使',dress:'灵装',ability:'核心能力',limit:'限制或代价',powerTier:'战力', ...INVERSE_FIELDS, inversePowerTier:'反转战力'};
  return ['由 AI 扮演。', ...Object.entries(fields).filter(([key]) => spirit[key])
    .map(([key,label]) => label + '：' + spirit[key]), ...(spirit.startForm === 'inverse' ? ['以反转形态登场。'] : [])].join('\n');
}

function roleSeed(spirit) {
  const inverse = spirit.startForm === 'inverse';
  const ability = inverse ? spirit.demonAbility : spirit.ability;
  return {
    身份: spirit.codename ? '精灵 · ' + spirit.codename : '精灵',
    能力: ability ? { [inverse ? '魔王' : '天使']:ability } : {},
    在场: null, 所在地: '未明确', 当前活动:'未明确', 联系方式:true,
    服装: '未明确', 身体状态:'未明确', 心情:'未明确', 力量状态:inverse ? '反转状态' : '未明确',
    对玩家关系:{好感度:null,信任度:null,亲密度:null,欲望值:null,关系:'未明确',称呼:'未明确'},
  };
}

function summary(row) {
  return {slot:row.slot, name:row.name, libId:row.current?.libId || '',
    removable:Boolean(row.current?.enabled && row.current.name === row.name)};
}

async function inCurrentBook(host, action) {
  const win = host.win, phone = win.__DAL_PHONE_WORKSHOP__, api = win.DALOpeningWorldbook;
  const context = () => win.SillyTavern?.getContext?.();
  const start = context(), projection = phone?.getWorldbookProjection?.();
  if (!start?.chatId || !projection?.primary || !api?.npcSlots || !phone?.beginVariableEdit)
    throw new Error('请先打开约战聊天并启用当前版本的角色面板。');
  const bound = {win,context,helper:{getCharWorldbookNames:() => ({primary:phone.getWorldbookProjection()?.primary})}};
  const guard = () => {
    const now = context();
    if (start.chat !== now?.chat || start.chatId !== now.chatId || phone !== win.__DAL_PHONE_WORKSHOP__)
      throw new Error('已切换聊天，请在当前聊天重新打开角色库。');
  };
  return api.withBook(bound, (book,save) => {
    const live = phone.getWorldbookProjection();
    return action(api.npcSlots(book, live), {phone, book, save, projection:live, guard, start});
  }, guard);
}

export function getSeats(host) {
  return inCurrentBook(host, rows=>rows.map(summary));
}

export function changeSeat(host, slot, libId) {
  return inCurrentBook(host, async (rows, {phone,book,save,projection,guard,start}) => {
    const row = rows.find(s=>s.slot === Number(slot));
    if (!row) throw new Error('请选择第 1 至 3 席。');
    const joining = libId != null;
    if (joining && row.name) throw new Error('这个席位已经有人，请另选空位。');
    if (!joining && !summary(row).removable) throw new Error('只可移出本局由角色库加入的人物。');
    const edit = phone.beginVariableEdit();
    const seats = {...projection.seats};
    const roles = edit.data.角色;
    const key = 'seat-' + Date.now().toString(36) + '-' + row.uid;
    let message;
    if (joining) {
      const selected = loadSpiritLibrary(host).find(record=>record.libId === libId);
      if (!selected) throw new Error('角色库已变化，请重新选择。');
      const spirit = normalizeSpirit(selected.spirit), name = spirit.name;
      if (rows.some(s=>s.name === name)) throw new Error('这位角色已经在本局。');
      const player = start.chat?.[1]?.extra?.dal_opening?.variableContext?.player;
      if ([start.name1,player?.name,player?.catalogKey].includes(name)) throw new Error('该角色和玩家同名，请先调整姓名。');
      const keys = [...new Set([name, ...spirit.aliases.split(/[,，、\n]/).map(s=>s.trim()).filter(Boolean)])];
      const previous = roles[name];
      const retired = Object.values(seats).find(s=>!s.enabled && s.libId === libId && s.name === name);
      seats[row.uid] = {key, enabled:true, keys, name, libId, content:describe(spirit),
        ...(previous && {existing:true,contact:previous.联系方式}),
        ...(retired?.edited && {content:retired.edited.content, keys:retired.edited.keys, edited:retired.edited})};
      roles[name] = {...(previous || retired?.role || roleSeed(spirit)), 联系方式:true};
      message = '将「' + name + '」加入本局第 ' + row.slot + ' 席并开通手机联系。' +
        (previous ? '保留现有角色经历。' : '可以从通讯录移出，不会改动之前的楼层。');
    } else {
      const active = row.current, current = roles[active.name];
      if (active.existing && current) {
        if (active.contact === undefined) delete current.联系方式;
        else current.联系方式 = active.contact;
      } else if (!active.existing) delete roles[active.name];
      seats[row.uid] = {key, enabled:false, keys:[], content:'', name:active.name, libId:active.libId, role:current,
        ...(row.edited || active.edited ? {edited:row.edited || active.edited} : {})};
      message = '从第 ' + row.slot + ' 席移出「' + active.name + '」。保留角色库和聊天记录，' +
        (active.existing ? '恢复加入前的联系方式。' : '一并移除本楼新建的角色变量。');
    }
    if (!row.writable) message += '\n使用当前聊天的世界书副本，不覆盖其他分支的资料。';
    if (!host.win.confirm(message)) return {cancelled:true};
    guard();
    edit.prepare(edit.data);
    const original = book.entries[row.uid];
    const backup = structuredClone(original);
    const mirror = book.originalData?.entries?.find(r=>Number(r.id ?? r.uid)===row.uid);
    const oldMirror = mirror && structuredClone(mirror);
    try {
      if (row.writable) {
        const next = seats[row.uid];
        row.write(next);
        await save(disk => disk.entries[row.uid]?.extra?.dal_workshop_seat === key);
      }
      await edit.save(edit.data, seats);
    } catch (err) {
      if (row.writable) {
        // 仅撤销本动作写下的槽位，不拿过时的整本书覆盖其他编辑。
        const api = host.win.DALOpeningWorldbook;
        const live = await api.readFile({win:host.win,context:()=>host.win.SillyTavern.getContext()}, projection.primary);
        if (live?.entries?.[row.uid]?.extra?.dal_workshop_seat === key) {
          live.entries[row.uid] = backup;
          const index = live.originalData?.entries?.findIndex(r=>Number(r.id ?? r.uid)===row.uid);
          if (oldMirror && index >= 0) live.originalData.entries[index] = oldMirror;
          await start.saveWorldInfo(projection.primary,live,true);
        }
      }
      throw err;
    }
    host.notifyCardChanged({scope:'seats',slot:row.slot});
    return {ok:true,slot:row.slot};
  });
}
