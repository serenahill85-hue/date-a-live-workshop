// 酒馆宿主适配层（兼容标准 SillyTavern 网页端、TavernHelper 4.11+ 脚本沙箱 iframe 与移动端 TauriTavern / Android WebView）。

import { stableStringify } from '../../shared/parts.js';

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
  function writableContext() {
    const ctx = getCtx();
    if (ctx?.groupId != null || (ownerAvatar && ctx?.characters?.[ctx.characterId]?.avatar !== ownerAvatar)) {
      throw new Error('当前角色已变化或已进入群聊，请回到原角色卡重试。');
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
    const response = await win.fetch('/api/worldinfo/get', {
      method:'POST', cache:'no-store', headers:ctx.getRequestHeaders(), body:JSON.stringify({name}),
    });
    const book = response.ok && await response.json();
    if (!book?.entries || typeof book.entries !== 'object') throw new Error('无法确认世界书「' + name + '」的保存状态。');
    return book;
  }

  const flushWorldbookToDisk = async bookName => {
    const ctx = getCtx();
    if (typeof ctx?.loadWorldInfo !== 'function' || typeof ctx?.saveWorldInfo !== 'function') return;
    const data = await ctx.loadWorldInfo(bookName);
    if (!data?.entries) throw new Error('无法读取「' + bookName + '」的待保存内容。');
    writableContext();
    const result = await ctx.saveWorldInfo(bookName, data, true);
    if (result === false || result?.ok === false) throw new Error('保存世界书「' + bookName + '」失败。');
    // ST 1.19 puts new contents in cache even when the server refuses the POST.
    const confirmed = await readNativeBook(bookName);
    if (confirmed && stableStringify(confirmed.entries) !== stableStringify(data.entries))
      throw new Error('世界书「' + bookName + '」写入未确认，请检查连接后重试。');
  };

  const isTauri = Boolean(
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
    const res = await win.fetch(String(urlStr), init);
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
    const res = await win.fetch(resolveEndpointUrl('/api/images/upload'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        image: cleanB64,
        format: 'webp',
        ch_name: 'dal-workshop',
        filename: `${hash}.webp`,
      }),
    });
    if (!res.ok) {
      throw new Error(`写入酒馆本地图片失败 (${res.status})`);
    }
    const data = await res.json().catch(() => ({}));
    let path = String(data.path || `/user/images/dal-workshop/${hash}.webp`).trim();
    if (path && !path.startsWith('/') && !/^https?:/i.test(path)) {
      path = `/${path}`;
    }
    return path;
  }

  async function uploadUserAudio(hash, ext, base64Data) {
    if (!/^[a-f0-9]{64}$/.test(hash) || !['ogg', 'opus', 'mp3'].includes(ext)) throw new Error('音频文件名无效');
    const res = await win.fetch(resolveEndpointUrl('/api/files/upload'), {
      method: 'POST',
      headers: { ...getRequestHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'dal-workshop-' + hash + '.' + ext, data: base64Data }),
    });
    if (!res.ok) throw new Error('写入酒馆本地音频失败 (' + res.status + ')');
    const saved = await res.json();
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

  async function writeGlobalVar(key, value) {
    // 酒馆助手的 insertOrAssignVariables 会深合并，留下已经移除的作品。
    // 只替换本次工坊变量的完整值，其余全局变量仍由酒馆保管。
    const updateVars = api('updateVariablesWith');
    if (updateVars) {
      await updateVars(vars => {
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
  async function ensureWorldbook(bookName, { create = false, allowMissing = false } = {}) {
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
      writableContext();
      const created = await createBook(bookName, []);
      if (created === false) throw new Error('世界书列表已变化，请刷新后重试。');
      await flushWorldbookToDisk(bookName);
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

  async function saveWorldbook(bookName, entries) {
    writableContext();
    const replaceBook = api('replaceWorldbook');
    const updateBook = api('updateWorldbookWith');
    if (replaceBook) {
      await replaceBook(bookName, entries, { render: 'debounced' });
    } else if (updateBook) {
      await updateBook(bookName, () => entries, { render: 'debounced' });
    } else {
      throw new Error('未检测到酒馆助手（TavernHelper）世界书写入接口');
    }
    await flushWorldbookToDisk(bookName);
  }

  async function bindAdditionalBook(bookName) {
    const rebind = api('rebindCharWorldbooks') || api('rebindCharacterWorldbooks');
    if (!rebind) return;
    const cur = await getCharBookNames();
    if (!cur.additional.includes(bookName)) {
      cur.additional.push(bookName);
      writableContext();
      await rebind('current', cur);
      await saveSettingsNow();
    }
  }

  async function unbindAdditionalBook(bookName) {
    const rebind = api('rebindCharWorldbooks') || api('rebindCharacterWorldbooks');
    if (!rebind) return;
    const cur = await getCharBookNames();
    if (cur.additional.includes(bookName)) {
      cur.additional = cur.additional.filter(n => n !== bookName);
      writableContext();
      await rebind('current', cur);
      await saveSettingsNow();
    }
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

  async function saveCharRegexes(list) {
    let ctx = writableContext();
    if (typeof ctx?.writeExtensionField === 'function' && Array.isArray(ctx.characters?.[ctx.characterId]?.data?.extensions?.regex_scripts)) {
      const before = await getCharRegexes();
      ctx = writableContext();
      const native = ctx.characters[ctx.characterId].data.extensions.regex_scripts;
      const rows = mergeNativeRegexes(native, before, list);
      await ctx.writeExtensionField(String(ctx.characterId), 'regex_scripts', rows);
      // 走原生写入时助手不会自动重绘。只刷新仍显示的本卡消息，不重新载入聊天。
      const refresh = api('refreshOneMessage');
      if (refresh) {
        const ids = [...win.document?.querySelectorAll?.('#chat > .mes[mesid]') || []]
          .map(node => Number(node.getAttribute('mesid'))).filter(id => Number.isInteger(id) && id >= 0);
        await Promise.allSettled(ids.map(async id => {
          if (writableContext()?.chat === ctx.chat) await refresh(id);
        }));
      }
      return;
    }
    const replacer = api('replaceTavernRegexes');
    const updater = api('updateTavernRegexesWith');
    if (replacer) {
      await replacer(list, { type: 'character', scope: 'character' });
      return;
    }
    if (updater) {
      await updater(() => list, { type: 'character' });
      return;
    }
    throw new Error('当前酒馆助手版本不支持角色正则写入');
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

  async function saveCharScripts(list) {
    writableContext();
    const replacer = api('replaceScriptTrees');
    const updater = api('updateScriptTreesWith');
    if (replacer) {
      await replacer(list, { type: 'character', scope: 'character' });
      return;
    }
    if (updater) {
      await updater(() => list, { type: 'character' });
      return;
    }
    throw new Error('当前酒馆助手版本不支持角色脚本写入');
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
    bindAdditionalBook,
    unbindAdditionalBook,
    getCharRegexes,
    saveCharRegexes,
    getCharScripts,
    saveCharScripts,
    currentCardVersion,
    notifyCardChanged,
  };
}
