// 轻量安全 DOM 工具与统一线性图标集（stroke-width: 1.6，零 Emoji）。

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const ICONS = {
  mask: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path d="M12 9v6"/>',
  hide: '<path d="M3 3l18 18M9 6.4a11.2 11.2 0 0 1 3-.4c6.5 0 10 6 10 6s-1 1.7-2.9 3.3M6 7.9C3.4 9.7 2 12 2 12s3.5 6 10 6a11 11 0 0 0 4.2-.8M9.8 9.8a3 3 0 0 0 4.4 4.4"/>',
  spark: '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20c1.4-3.6 4-5.4 7-5.4s5.6 1.8 7 5.4"/>',
  bookmark: '<path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="8.5" cy="9.5" r="1.4"/><path d="M20.5 16l-4.5-4.5L7 19.5"/>',
  book: '<path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v16.5H7a2.5 2.5 0 0 0-2.5 2.5z"/><path d="M4.5 19.5A2.5 2.5 0 0 1 7 17h12.5"/>',
  code: '<path d="M8.5 8L4 12l4.5 4M15.5 8L20 12l-4.5 4M13.5 5l-3 14"/>',
  terminal: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M7.5 9.5l3 2.5-3 2.5M12.5 14.5h4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.2 4.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  download: '<path d="M12 4v11M7.5 11.5L12 16l4.5-4.5M5 20h14"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.8"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  shield: '<path d="M12 3l7.5 3.2v5.3c0 4.8-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.7-7.5-9.5V6.2z"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.spark}</svg>`;
}

export function toast(message, tone = 'info') {
  const root = $('#toastRoot');
  if (!root) return;
  const item = document.createElement('div');
  item.className = `ws-toast ${tone}`;
  item.textContent = message;
  root.appendChild(item);
  setTimeout(() => item.remove(), 3400);
}

// 复用登录框的样式、Esc 和卡内返回键。只有主动提交会返回内容。
export function actionDialog({title,message,input,value='',action,rows=4}) {
  const dlg = $('#loginDialog');
  if (!dlg || dlg.open) return Promise.resolve(null);
  dlg.setAttribute('aria-labelledby','wsActionTitle');
  dlg.innerHTML = `<div class="ws-auth">
    <header><h2 id="wsActionTitle">${esc(title)}</h2></header>
    <form>
      ${message ? '<p>'+esc(message)+'</p>' : ''}
      ${input ? `<label class="ws-field">${esc(input)}<textarea class="ws-textarea" rows="${rows}">${esc(value)}</textarea></label>` : ''}
      <div class="ws-auth-buttons">
        <button type="button" class="btn" data-cancel>取消</button>
        <button type="submit" class="btn primary">${esc(action)}</button>
      </div>
    </form></div>`;
  const field = input && $('textarea',dlg), cancel = $('[data-cancel]',dlg);
  return new Promise(resolve=>{
    let answer=null;
    dlg.addEventListener('close',()=>{
      dlg.replaceChildren();
      resolve(answer);
    },{once:true});
    cancel.onclick=()=>dlg.close();
    $('form',dlg).addEventListener('submit',event=>{
      event.preventDefault();
      answer=field ? field.value : true;
      dlg.close();
    });
    dlg.showModal();
    (field || cancel).focus?.();
  });
}
