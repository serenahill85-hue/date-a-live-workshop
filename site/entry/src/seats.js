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

async function inCurrentChat(host, action) {
  const win = host.win, phone = win.__DAL_PHONE_WORKSHOP__, api = win.DALOpeningWorldbook;
  const context = () => win.SillyTavern?.getContext?.();
  const start = context(), projection = phone?.getWorldbookProjection?.();
  if (!start?.chatId || start.groupId != null || !projection || !api?.npcSlots || !phone?.beginVariableEdit)
    throw new Error('请先打开约战单人聊天并启用当前版本的角色面板。');
  const {chat,chatId} = start, avatar = start.characters?.[start.characterId]?.avatar;
  const opening = projection.openingId;
  const guard = () => {
    const now = context();
    if (!now || now.groupId != null || chat !== now.chat || chatId !== now.chatId ||
        avatar !== now.characters?.[now.characterId]?.avatar || phone !== win.__DAL_PHONE_WORKSHOP__ ||
        opening !== phone.getWorldbookProjection()?.openingId)
      throw new Error('聊天或角色卡已切换，请在当前聊天重新打开角色库。');
  };
  return action(api.npcSlots(projection), {phone, projection, guard, start});
}

export function getSeats(host) {
  return inCurrentChat(host, rows=>rows.map(summary));
}

async function confirmSeat(host, ctx, message, label) {
  const doc=host.win.document, note=doc.createElement('p');
  note.textContent=message;
  if (ctx.callGenericPopup && ctx.POPUP_TYPE?.CONFIRM != null) {
    const answer=await ctx.callGenericPopup(note,ctx.POPUP_TYPE.CONFIRM,'',{okButton:label,cancelButton:'取消'});
    return answer===(ctx.POPUP_RESULT?.AFFIRMATIVE ?? 1);
  }
  const dialog=doc.createElement('dialog');
  dialog.className='popup';
  dialog.append(note);
  for (const [text,choice] of [['取消',''],[label,'yes']]) {
    const button=doc.createElement('button');
    button.className='menu_button';button.textContent=text;
    button.onclick=()=>dialog.close(choice);
    dialog.append(button);
  }
  doc.body.append(dialog);
  try {
    dialog.showModal();
    await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
    return dialog.returnValue==='yes';
  } finally {dialog.remove();}
}

export function changeSeat(host, slot, libId) {
  return inCurrentChat(host, async (rows, {phone,projection,guard,start}) => {
    const row = rows.find(s=>s.slot === Number(slot));
    if (!row) throw new Error('席位已变化，请重新选择可用席位。');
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
      if ([start.name1,player?.name,player?.catalogKey,start.chat?.[1]?.extra?.dal_opening?.openingDraft?.nameOverride].includes(name)) throw new Error('该角色和玩家同名，请先调整姓名。');
      const keys = [...new Set([name, ...spirit.aliases.split(/[,，、\n]/).map(s=>s.trim()).filter(Boolean)])];
      const previous = roles[name];
      const retired = Object.values(seats).find(s=>!s.enabled && s.libId === libId && s.name === name);
      seats[row.uid] = {key, slot:row.slot, enabled:true, keys, name, libId, content:describe(spirit),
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
      seats[row.uid] = {key, slot:row.slot, enabled:false, keys:[], content:'', name:active.name, libId:active.libId, role:current,
        ...(active.edited ? {edited:active.edited} : {})};
      message = '从第 ' + row.slot + ' 席移出「' + active.name + '」。保留角色库和聊天记录，' +
        (active.existing ? '恢复加入前的联系方式。' : '一并移除本楼新建的角色变量。');
    }
    if (!await confirmSeat(host,start,message,joining?'加入本局':'移出本局')) return {cancelled:true};
    guard();
    edit.prepare(edit.data);
    // The panel preflights and commits both records in the same chat write.
    await edit.save(edit.data, seats);
    guard();
    host.notifyCardChanged({scope:'seats',slot:row.slot});
    return {ok:true,slot:row.slot};
  });
}
