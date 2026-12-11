// 登录状态与跨窗口 PKCE 兑换（支持本机 devLogin 与移动端 TauriTavern delegateOpen）。
import { $, esc, toast } from './dom.js';
import { api, getToken, setToken } from './api.js';
import { callHost, embedded } from './bridge.js';

export const authState = {
  user: null,
  likes: [],
  works: [],
  config: { discord: false, devLogin: false },
  bridge: null,
};

const listeners = new Set();
export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify() {
  for (const fn of listeners) fn(authState.user);
}

export async function initAuth() {
  authState.config = await api('/api/auth/config').catch(() => ({ discord: false, devLogin: false }));
  if (getToken()) {
    await refreshMe();
  }
}

export async function refreshMe({ silent = false } = {}) {
  try {
    const res = await api('/api/me');
    authState.user = res.user || null;
    authState.works = res.works || [];
    authState.likes = res.likes || [];
  } catch {
    authState.user = null;
  }
  if (!silent) notify();
  return authState.user;
}

export async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  setToken('');
  authState.user = null;
  authState.works = [];
  authState.likes = [];
  notify();
}

function randomBase64Url(bytes = 32) {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  let bin = '';
  for (const b of arr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Base64Url(str) {
  // 纯 JS 兜底兼容非 HTTPS 局域网，优先使用 crypto.subtle
  if (crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    let bin = '';
    for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  throw new Error('当前环境需要 HTTPS 或 localhost 以计算安全挑战码');
}

export async function openLoginDialog() {
  if (authState.user) return authState.user;
  const dlg = $('#loginDialog');
  if (!dlg) return null;

  // 若本地开启了开发登录且未配置 Discord，直接提供极简一键登录
  if (authState.config.devLogin && !authState.config.discord) {
    return new Promise(resolve => {
      dlg.innerHTML = `
        <h3 style="margin:0 0 8px;font-size:16px">登录创作者账号</h3>
        <p style="margin:0 0 14px;color:var(--ink-2);font-size:13px">本地预览模式：输入昵称即可登录体验发布与点赞。</p>
        <div class="ws-field" style="margin-bottom:14px">
          <label for="devLoginName">创作者昵称</label>
          <input id="devLoginName" class="ws-input" value="天宫市观测者" maxlength="24">
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn" data-cancel>取消</button>
          <button type="button" class="btn primary" data-go>登录</button>
        </div>`;
      const finish = u => {
        dlg.close();
        resolve(u);
      };
      dlg.querySelector('[data-cancel]').onclick = () => finish(null);
      dlg.querySelector('[data-go]').onclick = async () => {
        try {
          const name = dlg.querySelector('#devLoginName').value.trim() || '天宫市观测者';
          const res = await api('/api/auth/dev-login', { method: 'POST', body: { name } });
          setToken(res.token);
          await refreshMe();
          finish(authState.user);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      dlg.showModal();
    });
  }

  // 标准 Discord PKCE 交接流程
  const id = randomBase64Url(24);
  const verifier = randomBase64Url(32);
  const challenge = await sha256Base64Url(verifier);
  await api('/api/auth/handoff', { method: 'POST', body: { id, challenge } });

  const startUrl = `${location.origin}/auth/discord/start?h=${encodeURIComponent(id)}`;
  if (embedded && authState.bridge?.delegateOpen) {
    await callHost('openAuth', { url: startUrl }).catch(() => window.open(startUrl, '_blank', 'noopener'));
  } else {
    window.open(startUrl, '_blank', 'noopener');
  }

  return new Promise(resolve => {
    let stopped = false;
    const stop = user => {
      if (stopped) return;
      stopped = true;
      if (dlg.open) dlg.close();
      resolve(user);
    };

    const renderWaiting = (needCode = false, errText = '') => {
      dlg.innerHTML = `
        <h3 style="margin:0 0 8px;font-size:16px">${needCode ? '输入 6 位确认码' : '等待 Discord 授权'}</h3>
        <p style="margin:0 0 14px;color:var(--ink-2);font-size:13px">
          ${needCode ? '请填入新标签页显示的 6 位数字确认码：' : '已在新标签页打开 Discord 授权，完成后自动返回。'}
        </p>
        ${
          needCode
            ? `<div class="ws-field" style="margin-bottom:12px">
                <label for="authPinCode">确认码</label>
                <input id="authPinCode" class="ws-input" inputmode="numeric" maxlength="6" placeholder="000000">
                ${errText ? `<span style="color:var(--danger);font-size:12px">${esc(errText)}</span>` : ''}
              </div>`
            : ''
        }
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn" data-cancel>取消</button>
          ${needCode ? '<button type="button" class="btn primary" data-submit-code>确认</button>' : ''}
        </div>`;
      dlg.querySelector('[data-cancel]').onclick = () => stop(null);
      dlg.querySelector('[data-submit-code]')?.addEventListener('click', async () => {
        const code = dlg.querySelector('#authPinCode')?.value.trim() || '';
        try {
          const res = await api('/api/auth/redeem', { method: 'POST', body: { id, verifier, code } });
          if (res.token) {
            setToken(res.token);
            await refreshMe();
            stop(authState.user);
          }
        } catch (err) {
          renderWaiting(true, err.message);
        }
      });
    };

    renderWaiting(false);
    dlg.showModal();

    (async () => {
      while (!stopped) {
        await new Promise(r => setTimeout(r, 1300));
        if (stopped) break;
        try {
          const res = await api('/api/auth/redeem', { method: 'POST', body: { id, verifier } });
          if (res.token) {
            setToken(res.token);
            await refreshMe();
            stop(authState.user);
            return;
          }
          if (res.needCode && !dlg.querySelector('#authPinCode')) {
            renderWaiting(true);
          }
        } catch (err) {
          if (err.status === 410) {
            toast(err.message, 'error');
            stop(null);
            return;
          }
        }
      }
    })();
  });
}

export async function ensureAuth() {
  if (authState.user) return authState.user;
  return openLoginDialog();
}
