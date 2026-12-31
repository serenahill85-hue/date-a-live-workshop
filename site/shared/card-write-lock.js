// 由 tools/sync-from-card-dev.mjs 从主卡维护源码生成，请勿手改。
// One FIFO for all card writers in this host, including the workshop iframe.
// Each ticket resolves even after an error; a later waiter owns the tail.
export async function withCardWriteLock(win, operation, lifetime = globalThis, parent) {
  const key = Symbol.for('date-a-live.card-write-lock');
  const previous = win[key];
  // The host survives a script iframe being replaced by its own update.
  const P = win.Promise || Promise;
  const controller = new (win.AbortController || AbortController)();
  let release, stop, gone = false;
  const ticket = new P(resolve => { release = resolve; });
  const closed = new P(resolve => { stop = resolve; });
  let report, saving = false;
  const notice = new P((_, reject) => { report = reject; });
  function check() {
    if (gone) throw controller.signal.reason || new Error('操作已结束。');
  }
  async function observeBook(write) {
    check();
    saving = true;
    try {
      const result = await write();
      check();
      return result;
    }
    finally {
      saving = false;
      if (gone) stop();
    }
  }
  observeBook.signal = controller.signal;
  observeBook.check = check;
  win[key] = ticket;
  function finish() {
    if (win[key] === ticket) {
      if (previous && !started) win[key] = previous;
      else delete win[key];
    }
    // Cancelling a queued writer must not bypass the writer before it.
    release(previous);
  }
  let started = false;
  function end(error) {
    if (gone) return;
    gone = true;
    if (error) {
      if (saving) {
        const message = '酒馆保存世界书长时间无响应，为防并发写坏已暂停后续写入，请检查酒馆服务并刷新页面核对。';
        try { Object.assign(error,{message,worldbookPending:true}); }
        catch { error=Object.assign(new Error(message),{worldbookPending:true}); } // DOMException.message is read-only.
      }
      report(error);
    }
    controller.abort(error);
    if (!saving) stop();
  }
  const onHide = event => { if (!event.persisted) end(); };
  const expire = () => end(parent?.reason || new Error('等待酒馆读写超时，已停止后续写入，请核对后重试。'));
  const timer = setTimeout(expire, 15_000);
  if (parent?.aborted) expire();
  else parent?.addEventListener('abort',expire,{once:true});
  lifetime.addEventListener?.('pagehide', onHide);
  // Only the caller can time out. Neither the ticket nor the browser lock
  // may be handed off while ST's non-cancellable saveWorldInfo is in flight.
  return P.race([hold(), notice]);
  async function hold() {
    try {
      if (previous) await P.race([previous,closed]);
      if (gone) return;
      started = true;
      const run = () => gone ? undefined : P.race([operation(observeBook), closed]);
      // Browser locks also cover another tab editing this account, when available.
      const locks = win.navigator?.locks;
      if (locks?.request) return await P.race([locks.request('date-a-live.card-write-lock', run),closed]);
      return await run();
    } finally {
      clearTimeout(timer);
      parent?.removeEventListener('abort',expire);
      lifetime.removeEventListener?.('pagehide', onHide);
      finish();
    }
  }
}

// One budget across reads, downloads and writes. Only time spent waiting for
// the player's own confirmation is excluded.
export async function withWriteBudget(run, ms = 15_000, parent) {
  const controller = new AbortController();
  let timer, started, reject;
  const expired = new Promise((_,fail)=>{reject=fail});
  const abort = () => {
    const error = parent?.reason || new Error('等待酒馆响应超时，已停止后续操作，请核对后重试。');
    controller.abort(error);
    reject(error);
  };
  const arm = () => {
    started = Date.now();
    timer = setTimeout(abort,ms);
  };
  const pause = async ask => {
    clearTimeout(timer);
    ms = Math.max(0,ms-Math.max(0,Date.now()-started));
    try { return await ask(); }
    finally { if (!controller.signal.aborted) arm(); }
  };
  if (parent?.aborted) throw parent.reason || new Error('本次操作已中止。');
  parent?.addEventListener('abort',abort,{once:true});
  arm();
  try { return await Promise.race([run(controller.signal,pause),expired]); }
  finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort',abort);
  }
}

// Update only this field in the live card and the two native editor mirrors.
function mirrorExtension(win, card, field, value) {
  card.data.extensions[field] = value;
  const patch = text => {
    try {
      const copy = JSON.parse(text);
      (copy.data.extensions ??= {})[field] = value;
      return JSON.stringify(copy);
    } catch { return text; } // Preserve incomplete player input.
  };
  const editor = win.document?.getElementById?.('character_json_data');
  const original = card.json_data;
  if (original) card.json_data = patch(original);
  if (editor?.value) editor.value = editor.value === original ? card.json_data : patch(editor.value);
}

// writeExtensionField mutates memory before POST and swallows HTTP failures.
export async function writeCharExtension(win, context, field, value, signal) {
  const ctx = context(), avatar = ctx?.characters?.[ctx.characterId]?.avatar;
  if (!avatar) throw new Error('未找到当前角色卡，未写入扩展。');
  const res = await withWriteBudget(s=>win.fetch('/api/characters/merge-attributes', {
    method:'POST', headers:ctx.getRequestHeaders?.() || {'Content-Type':'application/json'}, signal:s,
    body:JSON.stringify({avatar, data:{extensions:{[field]:value}}}),
  }), 15_000, signal);
  if (signal?.aborted) throw signal.reason;
  if (!res.ok) throw new Error('酒馆未确认保存角色字段，请检查连接后重试。');
  const live = context(), card = live.characters[live.characterId];
  if (card.avatar !== avatar) throw new Error('角色已切换，请回原卡核对。');
  mirrorExtension(win, card, field, value);
}

// JSR parses defaults and strips unknown fields. Align its exact parsed tree
// synchronously so the watcher sees equality and skips its full-card edit.
export function syncHelperScripts(win, card, scripts, replace, get) {
  const options = {type:'character'}, variables = card.data.extensions.tavern_helper?.variables ?? {};
  const result = replace(scripts, options);
  mirrorExtension(win, card, 'tavern_helper', {scripts:get(options), variables});
  return result;
}
