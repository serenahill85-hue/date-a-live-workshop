import { api } from './api.js';

// 只上送公开作品的编号和已装版本。私有试装、文件名、书名和正文不参与查新。
export async function checkWorkUpdates(status, request = api) {
  const items = Object.values(status?.installed || {}).filter(x=>!x.local && !String(x.workId).startsWith('local:'))
    .map(({workId,version})=>({workId,version}));
  const updates = new Map();
  for (let i = 0; i < items.length; i += 100) {
    const result = await request('/api/works/check-updates', {method:'POST',body:{items:items.slice(i,i+100)}});
    for (const item of result.updates || []) updates.set(item.workId,item.latestVersion);
  }
  return updates;
}

// 作品列表先完成绘制。慢桥接或离线只影响安装标记，不拦住搜索和浏览。
export async function showHome(ctx, draw, request) {
  const markInstalled = await draw();
  if (ctx.isRouteStale()) return;
  ctx.refreshHostStatus().then(async status => {
    if (!status || ctx.isRouteStale()) return;
    markInstalled?.(status.installed || {});
    const updates = await checkWorkUpdates(status,request);
    if (!ctx.isRouteStale()) ctx.onUpdates(updates);
  }).catch(()=>{});
}
