// 浏览器端图片裁切与高清 WebP 编码（方形头像 256×256；插画/相册/封面海报等比保留高清细节，最长边 ≤ 1440，高质量 0.90）。

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法读取该图片文件'));
    };
    img.src = url;
  });
}

export async function encodeImageToWebpBlob(file, kind = 'avatar') {
  const img = await loadImage(file);
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  if (!sw || !sh) throw new Error('图片尺寸无效');

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }

  if (kind === 'avatar') {
    const side = 256;
    canvas.width = side;
    canvas.height = side;
    const minSide = Math.min(sw, sh);
    const sx = Math.floor((sw - minSide) / 2);
    // 动漫立绘头像偏上裁切（0.20），优先框住脸部与双眸
    const sy = Math.floor((sh - minSide) * 0.2);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, side, side);
  } else if (kind === 'sticker') {
    const side = Math.max(64, Math.min(512, Math.max(sw, sh)));
    const scale = side / Math.max(sw, sh);
    canvas.width = canvas.height = side;
    ctx.drawImage(img, (side - sw * scale) / 2, (side - sh * scale) / 2, sw * scale, sh * scale);
  } else {
    const maxEdge = kind === 'standee' || kind === 'scene' ? 2048 : 1440;
    const scale = Math.min(1, maxEdge / Math.max(sw, sh));
    canvas.width = Math.max(64, Math.round(sw * scale));
    canvas.height = Math.max(64, Math.round(sh * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }

  const quality = kind === 'avatar' ? 0.86 : 0.9;
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
  if (!blob || blob.type !== 'image/webp') {
    throw new Error('当前浏览器不支持 WebP 编码');
  }
  return { blob, width: canvas.width, height: canvas.height, naturalWidth: sw, naturalHeight: sh };
}
