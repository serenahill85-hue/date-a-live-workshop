import { esc } from './dom.js';
import { buildHref } from './router.js';

const visibilityKey = 'dal-workshop-hide-intimate';
export function hideIntimate() {
  try { return localStorage.getItem(visibilityKey) === '1'; } catch { return false; }
}
let hidden = hideIntimate();
export function isHidden() { return hidden; }
export function toggleVisibility() {
  hidden = !hidden;
  try { localStorage.setItem(visibilityKey, hidden ? '1' : '0'); } catch {}
  return hidden;
}
export function intimate(work) {
  return [work.rating, ...(work.parts || []).map(p => p.data?.rating), ...(work.preview || []).map(p => p.brief?.rating)]
    .some(rating => rating === 'ecchi' || rating === 'nsfw');
}

export function authorLink(author) {
  const name = esc(author?.name || '匿名');
  if (!author?.id) return `<span>${name}</span>`;
  return `<a data-nav class="ws-author" href="${esc(buildHref(`/u/${encodeURIComponent(author.id)}`))}">${name}</a>`;
}

export function tagLinks(tags = [], max = tags.length) {
  return tags.slice(0, max).map(tag => `<a class="ws-tag" data-nav href="${esc(buildHref('/', { tag }))}">#${esc(tag)}</a>`).join('');
}
