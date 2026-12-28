// 正式作品下载和本地安装导出共用相同文件格式。
export function downloadBundle(bundle) {
  const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const title = String(bundle.work.title || '我的作品').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
  a.download = `约战工坊-${title}-v${Number(bundle.work.version) || 1}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// 整包下载不重写元数据。只勾选部分部件时，不附带其余图包及音频。
export function selectBundle(bundle, selectedOrds, partImageHashes) {
  const selected = new Set(selectedOrds);
  const parts = bundle.parts.filter((p, i) => selected.has(Number(p.ord ?? i)));
  if (parts.length === bundle.parts.length) return bundle;
  const images = {}, audio = {};
  for (const { kind, data } of parts) {
    if (!data) continue;
    for (const hash of partImageHashes(kind, data)) {
      if (bundle.images?.[hash]) images[hash] = bundle.images[hash];
    }
    if (kind === 'audio' && data.hash && bundle.audio?.[data.hash]) audio[data.hash] = bundle.audio[data.hash];
  }
  const work = { ...bundle.work };
  if (work.cover && !Object.hasOwn(images, String(work.cover).replace(/^\/api\/images\/|\.webp$/g, ''))) delete work.cover;
  return { ...bundle, work, parts, images, audio };
}
