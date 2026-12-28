const TOKEN_KEY = 'dalcygf-token';
let pageToken;

export function getToken() {
  if (pageToken !== undefined) return pageToken;
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  pageToken = token || '';
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    pageToken = undefined;
  } catch {}
}

export async function api(path, { method = 'GET', body = null, headers = {}, rawBody = false } = {}) {
  const reqHeaders = { ...headers };
  const token = getToken();
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body != null && !rawBody) {
    reqHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(path, { method, headers: reqHeaders, body: payload });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) setToken('');
    const err = new Error(data.message || `请求失败 (${res.status})`);
    err.code = data.error || 'http-error';
    err.status = res.status;
    throw err;
  }
  return data;
}

export function qs(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') sp.set(k, String(v));
  }
  return sp.toString();
}
