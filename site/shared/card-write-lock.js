// 由 tools/sync-from-card-dev.mjs 从主卡维护源码生成，请勿手改。
// One FIFO for all card writers in this host, including the workshop iframe.
// Each ticket resolves even after an error; a later waiter owns the tail.
export async function withCardWriteLock(win, operation, lifetime = globalThis) {
  const key = Symbol.for('date-a-live.card-write-lock');
  const previous = win[key];
  // The host survives a script iframe being replaced by its own update.
  const P = win.Promise || Promise;
  let release, stop, gone = false;
  const ticket = new P(resolve => { release = resolve; });
  const closed = new P(resolve => { stop = resolve; });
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
  function onHide(event) {
    if (event.persisted) return;
    gone = true;
    stop();
    finish();
  }
  lifetime.addEventListener?.('pagehide', onHide);
  try {
    if (previous) await previous;
    started = true;
    if (gone) return;
    const run = () => gone ? undefined : P.race([operation(), closed]);
    // Browser locks also cover another tab editing this account, when available.
    const locks = win.navigator?.locks;
    if (locks?.request) return await locks.request('date-a-live.card-write-lock', run);
    return await run();
  } finally {
    lifetime.removeEventListener?.('pagehide', onHide);
    finish();
  }
}
