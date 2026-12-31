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
  const controller=new AbortController();
  let timer;
  async function request() {
    const res = await fetch(path, { method, headers: reqHeaders, body: payload, signal:controller.signal });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      if (!controller.signal.aborted && res.status === 401 && token && token===getToken()) setToken('');
      const err = new Error(data?.message || `请求失败 (${res.status})`);
      err.code = data?.error || 'http-error';
      err.status = res.status;
      throw err;
    }
    if(!data || typeof data!=='object')throw new Error('工坊未返回有效的 JSON，请检查网络后重试。');
    return data;
  }
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>{
      reject(new Error('工坊请求超时，请检查网络后重试。'));
      controller.abort();
    },12_000);
  });
  try { return await Promise.race([request(),timeout]); }
  finally { clearTimeout(timer); }
}

export function qs(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') sp.set(k, String(v));
  }
  return sp.toString();
}
