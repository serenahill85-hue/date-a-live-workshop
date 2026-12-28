// 通行码与跨窗口 PKCE 登录复用同一对话框。关闭时清除通行码及轮询。
import { $, esc, icon } from './dom.js';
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

const post = (path, body) => api(path, { method: 'POST', body });

function downloadCard(code) {
  const value = ['约战工坊 · 创作者恢复卡', location.origin, '', code, '',
    '在工坊登录页选择「使用已有通行码登录」。', '此码可以登录和管理作品，请勿转发。重新生成后旧码失效。'].join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF', value], { type: 'text/plain;charset=utf-8' }));
  link.download = '约战工坊-创作者恢复卡.txt';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function accountDialog() {
  const dlg = $('#loginDialog');
  if (!dlg || dlg.open) return Promise.resolve(null);
  const find = selector => $(selector, dlg);
  let poll;
  let closed = false;
  let changed = false;
  const result = new Promise(resolve => {
    dlg.addEventListener('close', () => {
      closed = true;
      clearTimeout(poll);
      dlg.replaceChildren();
      if (changed) notify();
      resolve(authState.user);
    }, { once: true });
  });

  function render(title, body) {
    dlg.setAttribute('aria-labelledby', 'wsAuthTitle');
    dlg.innerHTML = `<div class="ws-auth">
      <header><h2 id="wsAuthTitle">${title}</h2>
        <button class="btn icon-only" data-cancel aria-label="关闭">${icon('close')}</button></header>
      ${body}
      <p role="alert"></p></div>`;
    find('[data-cancel]').onclick = () => dlg.close();
    if (!dlg.open) dlg.showModal();
    find('input, [data-saved]')?.focus();
  }

  function action(selector, fn) {
    const el = find(selector);
    if (!el) return;
    const form = el.tagName === 'FORM';
    const button = form ? el.querySelector('[type=submit]') : el;
    el.addEventListener(form ? 'submit' : 'click', async event => {
      event.preventDefault();
      if (button.disabled) return;
      const controls = dlg.querySelectorAll('button:not([data-cancel])');
      for (const control of controls) control.disabled = true;
      find('[role=alert]').textContent = '';
      try {
        await fn();
      } catch (err) {
        if (el.isConnected) find('[role=alert]').textContent = err.message;
      } finally {
        for (const control of controls) control.disabled = false;
      }
    });
  }

  async function signedIn(res) {
    if (closed || !dlg.open) return;
    if (res.token) setToken(res.token);
    changed = true;
    if (res.user) authState.user = res.user;
    if (res.passcode) {
      saveScreen(res.passcode);
      return;
    }
    await refreshMe({ silent: true });
    if (!closed) dlg.close();
  }

  function saveScreen(code) {
    render('请保存你的通行码', `
      <p>换设备登录和管理作品都需要这串通行码。关闭后无法再次查看，请勿转发。</p>
      <output id="creatorCode" aria-label="创作者通行码" tabindex="0"></output>
      <div class="ws-auth-buttons">
        <button class="btn" data-copy-code>${icon('copy')}复制通行码</button>
        <button class="btn" data-download-code>${icon('download')}下载恢复卡 (.txt)</button>
      </div>
      <span role="status"></span>
      <button class="btn primary" data-saved>我已保存</button>`);
    find('#creatorCode').textContent = code;
    action('[data-copy-code]', async () => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(code);
        copied = true;
      } catch {
        const selection = window.getSelection();
        selection.selectAllChildren(find('#creatorCode'));
        try { copied = document.execCommand('copy'); } catch {}
      }
      const status = find('[role=status]');
      if (status) status.textContent = copied ? '已复制通行码' : '已选中通行码，请手动复制。';
    });
    action('[data-download-code]', () => downloadCard(code));
    action('[data-saved]', () => dlg.close());
  }

  const nameField = value => `<label class="ws-field">创作者昵称
      <input class="ws-input" id="creatorName" maxlength="32" autocomplete="nickname"
        placeholder="填写昵称，可随时修改" value="${esc(value)}" required></label>`;
  function login() {
    render('登录创作者账号', `
      <p>浏览、下载和本地试装无需登录。</p>
      <form>${nameField('')}
        <button class="btn primary" data-register type="submit">免翻墙 · 一键生成创作者通行码</button>
      </form>
      <button class="btn" data-use-code>使用已有通行码登录</button>
      ${authState.config.discord ? '<button class="btn" data-discord>使用 Discord 登录</button>' : ''}
      ${authState.config.devLogin ? '<button class="btn" data-dev-login>本机预览登录</button>' : ''}`);
    action('form', async () => {
      const res = await post('/api/auth/passcode/register', { name: find('#creatorName').value });
      await signedIn(res);
    });
    action('[data-use-code]', () => {
      render('使用通行码登录', `
        <form><label class="ws-field">创作者通行码
          <input class="ws-input" type="password" id="creatorPasscode" autocomplete="off" autocapitalize="off"
            placeholder="粘贴以 DAL 开头的通行码" spellcheck="false" required></label>
          <button class="btn primary" type="submit" data-passcode-login>登录</button>
        </form>
        <button class="btn" data-back>其他登录方式</button>`);
      action('form', async () => signedIn(await post('/api/auth/passcode/login', { passcode: find('#creatorPasscode').value })));
      action('[data-back]', login);
    });
    action('[data-discord]', () => discord(false));
    action('[data-dev-login]', async () => signedIn(await post('/api/auth/dev-login', { name: find('#creatorName').value })));
  }

  function account() {
    const user = authState.user;
    render('账号与通行码', `
      <form>${nameField(user.name)}
        <button class="btn" type="submit">保存昵称</button>
      </form>
      <p>使用通行码可在其他设备登录同一账号，继续管理你的作品。</p>
      <button class="btn primary" data-issue>${user.hasPasscode ? '重新生成通行码' : '生成备用通行码'}</button>
      ${authState.config.discord ? user.discordLinked ? '<p>已绑定 Discord</p>' : '<button class="btn" data-discord>绑定 Discord</button>' : ''}`);
    action('form', async () => {
      await post('/api/me/name', { name: find('#creatorName').value });
      await signedIn({});
    });
    action('[data-discord]', () => discord(true));
    const issue = async () => {
      const res = await post('/api/auth/passcode/issue', { replace: user.hasPasscode });
      user.hasPasscode = true;
      await signedIn(res);
    };
    action('[data-issue]', () => {
      if (!user.hasPasscode) return issue();
      render('重新生成通行码？', `
        <p>原通行码和原恢复卡会立即失效。已登录的设备可以继续使用。</p>
        <button class="btn primary" data-replace>生成新通行码</button>
        <button class="btn" data-back>保留原通行码</button>`);
      action('[data-replace]', issue);
      action('[data-back]', account);
    });
  }

  async function discord(bindDiscord) {
    const id = randomBase64Url(24);
    const verifier = randomBase64Url(32);
    const challenge = await sha256Base64Url(verifier);
    await post('/api/auth/handoff', { id, challenge, bindDiscord });
    if (closed || !dlg.open) return;
    const url = `${location.origin}/auth/discord/start?h=${encodeURIComponent(id)}`;
    render('等待 Discord 授权', `<p>请在新标签页中授权，然后返回工坊。</p>
      <a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">重新打开授权页</a>`);
    if (embedded && authState.bridge?.delegateOpen) {
      await callHost('openAuth', { url }).catch(() => window.open(url, '_blank', 'noopener'));
    } else {
      window.open(url, '_blank', 'noopener');
    }
    const waiting = find('#wsAuthTitle');
    async function redeem(code) {
      const res = await post('/api/auth/redeem', { id, verifier, code });
      if (closed || !dlg.open || (!waiting.isConnected && !code)) return;
      if (res.token || res.linked) return signedIn(res);
      if (res.needCode) {
        render('输入 6 位确认码', `
          <p>请填写授权页面显示的确认码。</p>
          <form><input class="ws-input" id="authPinCode" aria-label="确认码" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
            <button class="btn primary" type="submit" data-submit-code>${bindDiscord ? '确认绑定' : '确认登录'}</button></form>`);
        action('form', () => redeem(find('#authPinCode').value.trim()));
      } else {
        schedule();
      }
    }
    function schedule() {
      poll = setTimeout(async () => {
        if (!waiting.isConnected || !dlg.open) return;
        try { await redeem(); }
        catch (err) {
          if (!waiting.isConnected) return;
          if (err.status === 410) find('[role=alert]').textContent = err.message;
          else schedule();
        }
      }, 1300);
    }
    schedule();
  }

  if (authState.user) account();
  else login();
  return result;
}

export const openLoginDialog = async () => authState.user || accountDialog();
export const openAccountDialog = () => accountDialog();

export async function ensureAuth() {
  if (authState.user) return authState.user;
  return openLoginDialog();
}
