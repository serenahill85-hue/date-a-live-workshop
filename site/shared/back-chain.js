// 由 tools/sync-from-card-dev.mjs 从主卡维护源码生成，请勿手改。
// One physical key, one visible layer. Each owner can detach in any order.
function backRegistry(win, symbol) {
  const property = '__TAURITAVERN_HANDLE_BACK__';
  const own = Object.hasOwn(win,property), fallback = win[property], layers = [];
  function handle(...args) {
    for (const layer of layers.slice()) {
      if (layer.consume?.()) return true;
    }
    return typeof fallback === 'function' ? fallback.apply(win,args) : false;
  }
  const registry = { register(priority,consume) {
    const layer = {priority,consume};
    layers.unshift(layer);
    layers.sort((a,b)=>b.priority-a.priority);
    return function detach() {
      const index = layers.indexOf(layer);
      if (index < 0) return;
      layers.splice(index,1);
      layer.consume = null;
      if (!layers.length) {
        // Another extension may now own the property and still call handle.
        // In that case leave the forwarding function inert behind it.
        if (win[symbol] === registry) Reflect.deleteProperty(win,symbol);
        if (win[property] === handle) {
          if (own) Reflect.set(win,property,fallback);
          else Reflect.deleteProperty(win,property);
        }
      }
    };
  }};
  if (!Reflect.set(win,property,handle)) return null;
  if (!Reflect.set(win,symbol,registry)) {
    if (own) Reflect.set(win,property,fallback);
    else Reflect.deleteProperty(win,property);
    return null;
  }
  return registry;
}
export function installBackHandler(win,priority,consume) {
  const key = Symbol.for('date-a-live.back-chain');
  const registry = win[key] || backRegistry(win,key);
  return registry?.register?.(priority,consume) || (()=>{});
}
