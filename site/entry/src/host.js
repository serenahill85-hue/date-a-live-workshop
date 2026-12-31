// 酒馆宿主适配层（兼容标准 SillyTavern 网页端、TavernHelper 4.11+ 脚本沙箱 iframe 与移动端 TauriTavern / Android WebView）。

import { stableStringify, ENTRY_EXTRA_DEFAULTS, LOGIC, POSITION, ROLE, scriptId } from '../../shared/parts.js';
import { PROTECTED_OPENING_UIDS } from '../../shared/card-catalog.js';
import { writeCharExtension, syncHelperScripts } from '../../shared/card-write-lock.js';

export function resolveHostWindow(scriptWin = globalThis) {
  try {
    const parent = scriptWin?.parent;
    if (parent && parent !== scriptWin && (parent.document?.documentElement || parent.location?.origin)) {
      return parent;
    }
  } catch {
    // 跨域时留在当前窗口
  }
  return scriptWin;
}

/** 优先从 TavernHelper 注入的脚本自身窗口取 API，再回退宿主窗口上的 TavernHelper 对象 */
export function createHelperApi(scriptWin, hostWin) {
  return name => {
    try {
      const local = scriptWin?.[name];
      if (typeof local === 'function') return local.bind(scriptWin);
    } catch {}
    try {
      const th = hostWin?.TavernHelper || scriptWin?.TavernHelper;
      const fn = th?.[name];
      if (typeof fn === 'function') return fn.bind(th);
    } catch {}
    return null;
  };
}

/** 统一管理 TavernHelper eventOn 事件订阅，卸载或重跑脚本时一次性回收 */
export function createEventBinder(api) {
  const stops = [];
  return {
    on(eventName, handler) {
      const eventOn = api('eventOn');
      if (!eventOn || !eventName || typeof handler !== 'function') return;
      try {
        const res = eventOn(eventName, handler);
        if (typeof res === 'function') stops.push(res);
        else if (typeof res?.stop === 'function') stops.push(() => res.stop());
      } catch {}
    },
    stopAll() {
      for (const stop of stops.splice(0)) {
        try {
          stop();
        } catch {}
      }
    },
  };
}

// 助手 4.13.1 的 from_tavern_regex 会把 substituteRegex 固定成 0。
// 仅映射被改动的公开字段，未改行连同宿主自有字段和 placement 顺序一起保留。
function mergeNativeRegexes(native, before, next) {
  const key = row => row.id ? 'id:' + row.id : 'name:' + row.script_name;
  const previous = new Map();
  if (native.length !== before.length) throw new Error('角色正则列表已变化，请刷新后重试。');
  before.forEach((row,i) => {
    if (native[i].id !== row.id) throw new Error('角色正则顺序已变化，请刷新后重试。');
    const id = key(row);
    if (!previous.has(id)) previous.set(id, []);
    previous.get(id).push({row, raw:native[i]});
  });
  const fields = {
    script_name:'scriptName', find_regex:'findRegex', replace_string:'replaceString',
    trim_strings:'trimStrings', run_on_edit:'runOnEdit', min_depth:'minDepth', max_depth:'maxDepth',
  };
  return next.map(row => {
    const prev = previous.get(key(row))?.shift();
    const result = prev ? {...prev.raw} : {id:row.id, substituteRegex:0};
    const changed = k => !prev || (row[k] !== prev.row[k] &&
      (typeof row[k] !== 'object' || stableStringify(row[k]) !== stableStringify(prev.row[k])));
    for (const [field, target] of Object.entries(fields)) if (changed(field)) result[target] = row[field];
    if (changed('enabled')) result.disabled = row.enabled === false;
    if (changed('source')) {
      const placement = {user_input:1, ai_output:2, slash_command:3, world_info:5, reasoning:6};
      result.placement = Object.keys(placement).filter(k => row.source?.[k]).map(k => placement[k]);
    }
    if (changed('destination')) {
      result.markdownOnly = !!row.destination?.display;
      result.promptOnly = !!row.destination?.prompt;
    }
    return result;
  });
}

// 4.13.1 的 replaceWorldbook 会重建整本书，丢掉原生扩展和 originalData。
// 先把助手视图前后两版投到同一组公开字段，差异才写进原生条目。
function nativeFields(row) {
  const {strategy:s={},position:p={},recursion:r={},effect:f={}} = row;
  const secondary = s.keys_secondary || {};
  const data = {
    comment:row.name ?? '', disable:row.enabled === false, content:row.content ?? '',
    constant:!s.type || s.type === 'constant', selective:s.type === 'selective', vectorized:s.type === 'vectorized',
    key:s.keys || [], keysecondary:secondary.keys || [], selectiveLogic:LOGIC.indexOf(secondary.logic || 'and_any'),
    scanDepth:s.scan_depth === 'same_as_global' ? null : s.scan_depth ?? null,
    position:POSITION.indexOf(p.type || 'before_character_definition'), role:ROLE.indexOf(p.role || 'system'),
    depth:p.depth ?? 4, order:p.order ?? 100, useProbability:true, probability:row.probability ?? 100,
    excludeRecursion:!!r.prevent_incoming, preventRecursion:!!r.prevent_outgoing, delayUntilRecursion:r.delay_until ?? false,
    sticky:f.sticky ?? null, cooldown:f.cooldown ?? null, delay:f.delay ?? null,
  };
  for (const [key,value] of Object.entries(ENTRY_EXTRA_DEFAULTS))
    data[key]=row[key] ?? (value && typeof value==='object' ? structuredClone(value) : value);
  return data;
}

function mergeNativeBook(book, before, next) {
  const raw = book.entries;
  // 少数兼容宿主直接以助手数组存书。
  if (Array.isArray(raw) && raw.every(r=>r.name != null && r.comment == null)) return {...book, entries:next};
  const entries = Array.isArray(raw) ? Object.fromEntries(raw.map(r=>[r.uid,r])) : {...raw};
  const previous = new Map(before.map(r=>[r.uid,r]));
  let index = Object.values(entries).reduce((n,r)=>Math.max(n,Number(r.displayIndex)||0),0);
  let free = 0;
  for (const row of next) {
    let uid = row.uid;
    const old = uid == null ? null : previous.get(uid);
    previous.delete(uid);
    if (row === old || old && stableStringify(row) === stableStringify(old)) continue;
    if (old) {
      const current = entries[uid];
      if (!current) throw new Error('世界书内容已变化，请刷新后再试。');
      const patched = {...current}, prior = nativeFields(old);
      for (const [k,v] of Object.entries(nativeFields(row))) {
        if (stableStringify(prior[k]) !== stableStringify(v)) patched[k] = v;
      }
      entries[uid] = patched;
    } else {
      if (!Number.isSafeInteger(uid) || uid < 0 || uid in entries || PROTECTED_OPENING_UIDS.has(uid)) {
        while (free in entries || PROTECTED_OPENING_UIDS.has(free)) free++;
        if (free >= 1_000_000) throw new Error('世界书已无空闲编号。');
        uid = free++;
      }
      entries[uid] = {uid,displayIndex:++index,...nativeFields(row)};
    }
  }
  // 直接从当前文件继承助手未返回的特殊条目，只有原视图中确定撤下的才移除。
  for (const uid of previous.keys()) if (uid != null) delete entries[uid];
  return {...book, entries:Array.isArray(raw) ? Object.values(entries) : entries};
}

// ST may expose the exact object passed to saveWorldInfo in its editor.
// Capture only changed rows before that call, then undo a field only if its
// current value is still ours. New rows, new extension keys and edits survive.
const same=(a,b)=>a===b || (a!==undefined && b!==undefined && stableStringify(a)===stableStringify(b));
function reverseBook(before,after) {
  const rows=book=>Array.isArray(book.entries)
    ? Object.fromEntries(book.entries.map((r,i)=>[r.uid??i,r])) : book.entries;
  const start=rows(before), end=rows(after), diff=[];
  for(const uid of new Set([...Object.keys(start),...Object.keys(end)])) {
    if(!same(start[uid],end[uid]))diff.push(JSON.parse(JSON.stringify([uid,start[uid],end[uid]])));
  }
  return live=>{
    const entries={...rows(live)};
    let changed=false;
    for(const [uid,old,written] of diff) {
      const now=entries[uid];
      if(!old || !written) {
        if(!same(now??null,written))continue;
        if(!old)delete entries[uid];
        else entries[uid]=old;
        changed=true;
      } else if(now) {
        const row={...now};
        for(const field of new Set([...Object.keys(old),...Object.keys(written)])) {
          if(same(old[field],written[field]) || !same(now[field],written[field]))continue;
          if(Object.hasOwn(old,field))row[field]=old[field];else delete row[field];
          changed=true;
        }
        entries[uid]=row;
      }
    }
    return changed ? {...live,entries:Array.isArray(live.entries)?Object.values(entries):entries} : null;
  };
}

function check(signal) {
  if(signal?.aborted)throw signal.reason || new Error('本次操作已结束。');
}

export function createStHost(scriptOrHostWin = globalThis) {
  const scriptWin = scriptOrHostWin || globalThis;
  const win = resolveHostWindow(scriptWin);
  const api = createHelperApi(scriptWin, win);

  const getCtx = () => {
    try {
      return win.SillyTavern?.getContext?.() || scriptWin.SillyTavern?.getContext?.() || null;
    } catch {
      return null;
    }
  };

  const owner = getCtx();
  const ownerAvatar = owner?.characters?.[owner.characterId]?.avatar;
  function writableContext(scope) {
    const ctx = getCtx();
    if (ctx?.groupId != null || (ownerAvatar && ctx?.characters?.[ctx.characterId]?.avatar !== ownerAvatar)) {
      throw new Error('当前角色已变化或已进入群聊，请回到原角色卡重试。');
    }
    if (scope === 'script') {
      const pending = win[Symbol.for('date-a-live.update.pending-refresh')];
      if (pending?.avatar && pending.avatar === ctx?.characters?.[ctx.characterId]?.avatar) {
        let profile;
        try {
          const handle = ctx.currentUser?.handle, id = !handle && ctx.accountStorage?.getItem('dal-updates-v1.account');
          profile = handle ? 'user:'+handle : id ? 'profile:'+id : '';
        } catch {}
        if (!pending.profile || !profile || pending.profile === profile) throw new Error('角色脚本刚更新，请刷新酒馆页面后再操作脚本。');
      }
    }
    return ctx;
  }

  const saveSettingsNow = async () => {
    for (const getter of [() => scriptWin?.builtin, () => win?.TavernHelper?.builtin]) {
      try {
        const fn = getter()?.saveSettings;
        if (typeof fn === 'function') {
          await fn();
          return;
        }
      } catch {}
    }
  };

  async function readNativeBook(name) {
    const ctx = getCtx();
    if (!ctx?.getRequestHeaders || !ctx.loadWorldInfo || !ctx.saveWorldInfo || !win.fetch) return null;
    const book = await fetchJson('/api/worldinfo/get', {
      method:'POST', cache:'no-store', headers:ctx.getRequestHeaders(), body:JSON.stringify({name}),
    });
    if (!book?.entries || typeof book.entries !== 'object') throw new Error('无法确认世界书「' + name + '」的保存状态。');
    return book;
  }

  const immediate = run=>run();
  const writeNativeBook = async (bookName,data,write) => {
    const result = await write(()=>writableContext().saveWorldInfo(bookName, data, true));
    if (result === false || result?.ok === false) throw new Error('保存世界书「' + bookName + '」失败。');
    // ST 1.19 puts new contents in cache even when the server refuses the POST.
    const confirmed = await readNativeBook(bookName);
    if (confirmed && stableStringify(confirmed.entries) !== stableStringify(data.entries))
      throw new Error('世界书「' + bookName + '」写入未确认，请检查连接后重试。');
    try { await writableContext().reloadWorldInfoEditor?.(bookName); } catch {} // 刷新编辑器失败不重写已确认的文件。
  };

  const isTauri = Boolean(
    win.__TAURITAVERN__ ||
    win.__TAURI__ ||
      win.__TAURI_INTERNALS__ ||
      /^tauri:|^app:/i.test(String(win.location?.protocol || '')) ||
      /Tauri|; wv\)/i.test(String(win.navigator?.userAgent || '')),
  );

  const getRequestHeaders = () => {
    const ctx = getCtx();
    if (typeof ctx?.getRequestHeaders === 'function') return ctx.getRequestHeaders();
    if (typeof win.getRequestHeaders === 'function') return win.getRequestHeaders();
    return { 'Content-Type': 'application/json' };
  };

  const resolveEndpointUrl = pathOrUrl => {
    const raw = String(pathOrUrl || '');
    if (/^https?:/i.test(raw)) return raw;
    try {
      if (win.location?.href && /^https?:/i.test(win.location.href)) {
        return new URL(raw, win.location.href).href;
      }
    } catch {}
    return raw;
  };

  // TauriTavern 兼容点 1 & 2：一律向宿主 fetch 传纯字符串 URL（跨 iframe 不传 URL 实例），且严格拦截 HTML 回退页伪装成 JSON
  async function fetchJson(urlStr, init = {}) {
    const controller = new (win.AbortController || AbortController)();
    const cancel = () => controller.abort(init.signal.reason);
    if (init.signal?.aborted) cancel();
    else init.signal?.addEventListener('abort',cancel,{once:true});
    let timer;
    try {
      // 有的 WebView 只中断连接，不结束正文读取，两个阶段共用一个截止时间。
      const timeout = new Promise((_,reject)=>{
        timer = setTimeout(()=>{
          reject(new Error('工坊请求超时，请检查网络后重试。'));
          controller.abort();
        },15_000);
      });
      const response = parseJson(win.fetch(String(urlStr), {...init,signal:controller.signal}),urlStr);
      return await Promise.race([response,timeout]);
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort',cancel);
    }
  }

  async function parseJson(response,urlStr) {
    const res = await response;
    if (res.ok && !res.text) return res.json();
    const ctype = String(res.headers?.get?.('content-type') || '');
    const text = await res.text();
    if (ctype.includes('text/html') || /^\s*<!doctype|^\s*<html/i.test(text)) {
      throw new Error(`接口返回了网页而非 JSON（可能离线或地址不可达）：${String(urlStr)}`);
    }
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`解析响应 JSON 失败：${String(urlStr)}`);
    }
    if (!res.ok) {
      throw new Error(data.message || `请求失败 (${res.status})`);
    }
    return data;
  }

  // TauriTavern 兼容点 3：上传图片后强制补齐前导斜杠 /user/images/...
  async function uploadUserImage(hash, base64Data) {
    const cleanB64 = String(base64Data || '').replace(/^data:[^,]+,/, '');
    const headers = { ...getRequestHeaders(), 'Content-Type': 'application/json' };
    const data = await fetchJson(resolveEndpointUrl('/api/images/upload'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        image: cleanB64,
        format: 'webp',
        ch_name: 'dal-workshop',
        filename: `${hash}.webp`,
      }),
    });
    let path = String(data.path || `/user/images/dal-workshop/${hash}.webp`).trim();
    if (path && !path.startsWith('/') && !/^https?:/i.test(path)) {
      path = `/${path}`;
    }
    return path;
  }

  async function uploadUserAudio(hash, ext, base64Data) {
    if (!/^[a-f0-9]{64}$/.test(hash) || !['ogg', 'opus', 'mp3'].includes(ext)) throw new Error('音频文件名无效');
    const saved = await fetchJson(resolveEndpointUrl('/api/files/upload'), {
      method: 'POST',
      headers: { ...getRequestHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'dal-workshop-' + hash + '.' + ext, data: base64Data }),
    });
    if (!saved?.path) throw new Error('未能确认音频文件已保存。');
  }

  function readGlobalVar(key, fallback = null) {
    try {
      const getVars = api('getVariables');
      if (getVars) {
        const vars = getVars({ type: 'global' }) || {};
        if (vars[key] !== undefined) return vars[key];
      }
    } catch {}
    return fallback;
  }

  async function writeGlobalVar(key, value, signal) {
    check(signal);
    // 酒馆助手的 insertOrAssignVariables 会深合并，留下已经移除的作品。
    // 只替换本次工坊变量的完整值，其余全局变量仍由酒馆保管。
    const updateVars = api('updateVariablesWith');
    if (updateVars) {
      await updateVars(vars => {
        check(signal);
        const next = vars && typeof vars === 'object' ? vars : {};
        next[key] = value;
        return next;
      }, { type: 'global' });
      await saveSettingsNow();
      return true;
    }
    const assignVars = api('insertOrAssignVariables');
    if (assignVars) {
      await assignVars({ [key]: value }, { type: 'global' });
      await saveSettingsNow();
      return true;
    }
    return false;
  }

  async function getCharBookNames() {
    const getter = api('getCharWorldbookNames') || api('getCharacterWorldbookNames');
    if (getter) {
      const res = await getter('current');
      return {
        primary: res?.primary || null,
        additional: Array.isArray(res?.additional) ? [...res.additional] : [],
      };
    }
    return { primary: null, additional: [] };
  }

  // A card can be bound before ST refreshes world_names. A missing name
  // must never authorize a write during a probe, a preview or a rollback.
  async function ensureWorldbook(bookName, { create = false, allowMissing = false } = {}, write = immediate) {
    const getNames = api('getWorldbookNames');
    const createBook = api('createWorldbook');
    const getBook = api('getWorldbook');
    if (!getBook) throw new Error('未检测到酒馆助手（TavernHelper）世界书接口');
    const names = await getNames?.();
    if (Array.isArray(names) && !names.includes(bookName)) {
      if (allowMissing) {
        const disk = await readNativeBook(bookName);
        if (!disk || !Object.keys(disk.entries).length) return [];
        throw new Error('备份书仍在刷新，请稍后重试。');
      }
      if (!create || !createBook || bookName === (await getCharBookNames()).primary) {
        throw new Error('世界书列表尚未就绪或未找到指定书，请确认主世界书已导入后重试。');
      }
      // A missing backup name can be the same list-refresh race as the
      // primary book. Never replace a nonempty file with a blank template.
      const existing = await readNativeBook(bookName);
      if (existing && Object.keys(existing.entries).length) {
        await getCtx()?.updateWorldInfoList?.();
        if (!(await getNames()).includes(bookName)) throw new Error('已有同名世界书，酒馆列表仍在刷新，请稍后重试。');
        return ensureWorldbook(bookName);
      }
      const created = await write(()=>{writableContext();return createBook(bookName, [])});
      if (created === false) throw new Error('世界书列表已变化，请刷新后重试。');
      const ctx = writableContext();
      if (typeof ctx?.loadWorldInfo === 'function' && typeof ctx.saveWorldInfo === 'function') {
        const data = await ctx.loadWorldInfo(bookName);
        if (!data?.entries) throw new Error('无法读取「' + bookName + '」的待保存内容。');
        await writeNativeBook(bookName,data,write);
      }
    }
    // 助手把正则触发词读作宿主窗口的 RegExp。入快照前恢复为 /表达式/标志，
    // 否则 JSON 序列化会把它变成 {}，写回后变为字面量 [object Object]。
    const asText = key => Object.prototype.toString.call(key) === '[object RegExp]' ? String(key) : key;
    const rows = await getBook(bookName);
    if (!Array.isArray(rows)) throw new Error('无法读取世界书，请刷新后重试。');
    if (!rows.length) {
      const file = await readNativeBook(bookName);
      const count = file && Object.keys(file.entries).length;
      if (count) throw Object.assign(new Error('酒馆显示 0 条，但「' + bookName + '」文件中还有 ' + count + ' 条。请保留草稿，刷新酒馆后重试，无需重新导入。'), {storedEntries:count});
    }
    return rows.map(entry => {
      const strategy = entry.strategy;
      if (!strategy) return entry;
      const next = { ...strategy };
      if (Array.isArray(strategy.keys)) next.keys = strategy.keys.map(asText);
      if (Array.isArray(strategy.keys_secondary?.keys)) {
        next.keys_secondary = { ...strategy.keys_secondary, keys: strategy.keys_secondary.keys.map(asText) };
      }
      return { ...entry, strategy: next };
    });
  }

  async function saveWorldbook(bookName, entries, before, remember, write = immediate) {
    const ctx = writableContext();
    if (typeof ctx?.loadWorldInfo === 'function' && typeof ctx.saveWorldInfo === 'function') {
      remember?.(null); // 尚未读取原件时不安排回写。
      before ??= await ensureWorldbook(bookName);
      const book = await ctx.loadWorldInfo(bookName);
      if (!book?.entries) throw new Error('无法读取「' + bookName + '」的待保存内容。');
      const next = mergeNativeBook(book,before,entries);
      if(remember){
        const reverse=reverseBook(book,next);
        remember(async()=>{
          const state=await writableContext().loadWorldInfo(bookName);
          const restored=reverse(state);
          if(restored)await writeNativeBook(bookName,restored,write);
        });
      }
      return writeNativeBook(bookName,next,write);
    }
    const replaceBook = api('replaceWorldbook');
    const updateBook = api('updateWorldbookWith');
    if (replaceBook) {
      await write(()=>{writableContext();return replaceBook(bookName, entries, { render: 'debounced' })});
    } else if (updateBook) {
      await write(()=>{writableContext();return updateBook(bookName, () => entries, { render: 'debounced' })});
    } else {
      throw new Error('未检测到酒馆助手（TavernHelper）世界书写入接口');
    }
  }

  // JSR 的 rebind 连附加书也会触发整卡保存。优先使用宿主自己已加载的模块，
  // 不在助手 iframe 内重新初始化 world-info。
  async function auxSetter(ctx) {
    if (ctx?.charSetAuxWorlds) return ctx.charSetAuxWorlds;
    const doc = win.document, key = Symbol.for('date-a-live.workshop.aux-books');
    if (!doc?.head || !doc.baseURI) return;
    try {
      if (!win[key]) {
        const script = doc.createElement('script');
        script.textContent = "window[Symbol.for('date-a-live.workshop.aux-books')] = import(new URL('scripts/world-info.js',document.baseURI).href)";
        doc.head.appendChild(script);
        script.remove();
      }
      return (await win[key])?.charSetAuxWorlds;
    } catch { delete win[key]; }
  }
  async function updateAdditional(bookName, add, signal) {
    const cur = await getCharBookNames();
    if (cur.additional.includes(bookName) === add) return;
    const next = add ? [...cur.additional,bookName] : cur.additional.filter(n=>n!==bookName);
    const native = await auxSetter(writableContext());
    const available = async () => {
      const names = await api('getWorldbookNames')?.();
      if (!Array.isArray(names) || !names.length || add && !names.includes(bookName)) return;
      return next.filter(n=>names.includes(n));
    };
    if (native && ownerAvatar) {
      const books = await available();
      check(signal);
      writableContext();
      await native(ownerAvatar.replace(/\.[^/.]+$/, ''), books || next);
    } else {
      const rebind = api('rebindCharWorldbooks') || api('rebindCharacterWorldbooks');
      if (!rebind) throw new Error('当前酒馆暂时无法绑定附加书。');
      check(signal);
      writableContext();
      try { await rebind('current', {additional:next}); }
      catch (err) {
        if (!err.message?.includes('未找到以下世界书')) throw err;
        const books = await available();
        if (!books || books.length===next.length) throw err;
        check(signal);
        writableContext();
        await rebind('current', {additional:books});
      }
    }
    await saveSettingsNow();
  }

  async function getCharRegexes() {
    const getter = api('getTavernRegexes');
    if (!getter) return [];
    try {
      return (await getter({ type: 'character', scope: 'character' })) || [];
    } catch {
      return (await getter({ scope: 'character' })) || [];
    }
  }

  // The disk read is only needed after loss of an acknowledgement. Keep the
  // recovery note on this host (never in a work export), scoped to the original
  // account and card. A retry never rolls back an unrelated later player edit.
  const pendingKey=Symbol.for('date-a-live.workshop.pending-extension');
  function recoveryKey(field) {
    let account=owner?.currentUser?.handle;
    try { account ||= owner?.accountStorage?.getItem('dal-updates-v1.account'); } catch {}
    return JSON.stringify([account,ownerAvatar,field]);
  }
  async function recoverExtension(field,signal) {
    const records=win[pendingKey];
    if(!records?.size)return;
    const key=recoveryKey(field),record=records.get(key);
    if(!record)return;
    const ctx=()=>writableContext(field==='tavern_helper'?'script':undefined);
    check(signal);
    ctx();
    const card=await fetchJson('/api/characters/get',{
      method:'POST',cache:'no-store',headers:getRequestHeaders(),signal,
      body:JSON.stringify({avatar_url:ownerAvatar}),
    });
    check(signal);
    if(!card?.data?.extensions || (card.avatar && card.avatar!==ownerAvatar))
      throw new Error('未能确认原角色卡，已保留恢复记录。');
    const current=card.data.extensions[field];
    if(same(current,record.written))await writeCharExtension(win,ctx,field,record.before,signal);
    // Neither version matches: preserve the other writer's result. Do not
    // leave a replayable undo note for this changed field.
    records.delete(key);
    if(!same(current,record.written) && !same(current,record.before))throw new Error('原件已有其他改动，已保留备份，请刷新页面核对。');
  }
  async function saveExtension(field,value,signal) {
    await recoverExtension(field,signal);
    check(signal);
    const context=()=>writableContext(field==='tavern_helper'?'script':undefined);
    const ctx=context(), before=ctx.characters[ctx.characterId].data.extensions[field] ??
      (field==='tavern_helper'?{scripts:[],variables:{}}:[]);
    try { await writeCharExtension(win,context,field,value,signal); }
    catch(error) {
      const records=win[pendingKey]??=new Map();
      records.set(recoveryKey(field),{before,written:value});
      try { await recoverExtension(field,signal); }
      catch {error.unconfirmed=field==='tavern_helper'?'saveCharScripts':'saveCharRegexes'}
      throw error;
    }
  }
  async function saveCharRegexes(list,signal) {
    writableContext();
    const before = await getCharRegexes(),ctx = writableContext();
    const native = ctx?.characters?.[ctx.characterId]?.data?.extensions?.regex_scripts || [];
    check(signal);
    await saveExtension('regex_scripts',mergeNativeRegexes(native,before,list),signal);
    // 只刷新仍显示的本卡消息，不重新载入聊天。
    const refresh = api('refreshOneMessage');
    if (refresh) {
      const ids = [...win.document?.querySelectorAll?.('#chat > .mes[mesid]') || []]
        .map(node => Number(node.getAttribute('mesid'))).filter(id => Number.isInteger(id) && id >= 0);
      await Promise.allSettled(ids.map(async id => {
        if (writableContext()?.chat === ctx.chat) await refresh(id);
      }));
    }
  }

  async function getCharScripts() {
    const getter = api('getScriptTrees');
    if (!getter) return [];
    try {
      return (await getter({ type: 'character', scope: 'character' })) || [];
    } catch {
      return (await getter({ scope: 'character' })) || [];
    }
  }

  function scriptTree(rows) {
    return rows.map(row=>{
      if(row?.type!=='folder') {
        if(!row || row.id && String(row.id).trim() && row.id!=='null')return row;
        return {...row,id:scriptId(row.id)};
      }
      const copy={...row};
      for(const key of ['value','scripts'])if(Array.isArray(row[key]))copy[key]=scriptTree(row[key]);
      return copy;
    });
  }
  async function saveCharScripts(list,signal) {
    const context = ()=>writableContext('script');
    const ctx = context(), get = api('getScriptTrees');
    const replacer = api('replaceScriptTrees');
    if (!get || !replacer) throw new Error('当前酒馆助手版本不支持角色脚本写入');
    const before = ctx.characters[ctx.characterId].data.extensions.tavern_helper ?? {scripts:[],variables:{}};
    list=scriptTree(list);
    await saveExtension('tavern_helper',{...before,scripts:list},signal);
    check(signal);
    const live = context();
    try { await syncHelperScripts(win,live.characters[live.characterId],list,replacer,get); }
    catch (err) {
      check(signal);
      await saveExtension('tavern_helper',before,signal);
      throw err;
    }
  }

  function currentCardVersion() {
    const ctx = getCtx();
    const ch = ctx?.characters?.[ctx?.characterId];
    return ch?.data?.extensions?.dal_update?.version || ch?.data?.character_version || ch?.character_version || '1.6.0';
  }

  function notifyCardChanged(detail = {}) {
    try {
      const Ev = win.CustomEvent || CustomEvent;
      win.dispatchEvent(new Ev('dal-workshop-changed', { detail }));
    } catch {}
    try {
      const frames = win.document?.querySelectorAll?.('iframe') || [];
      for (const f of frames) {
        f.contentWindow?.postMessage({ ns: 'dal-workshop-sync', detail }, '*');
      }
    } catch {}
  }

  return {
    win,
    scriptWin,
    api,
    isTauri,
    writableContext,
    fetchJson,
    uploadUserImage,
    uploadUserAudio,
    readGlobalVar,
    writeGlobalVar,
    getCharBookNames,
    ensureWorldbook,
    saveWorldbook,
    bindAdditionalBook:(name,signal)=>updateAdditional(name,true,signal),
    unbindAdditionalBook:(name,signal)=>updateAdditional(name,false,signal),
    getCharRegexes,
    saveCharRegexes,
    getCharScripts,
    saveCharScripts,
    currentCardVersion,
    notifyCardChanged,
  };
}
