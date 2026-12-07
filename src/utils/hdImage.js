/**
 * Automatically converts uploaded Product & Advert images into crisp HD format
 * (1920x1080 HD for Adverts, 1280x1280 HD for Products) with high-quality smoothing
 * and subtle color/contrast enhancement before publishing.
 */
export async function convertImageToHd(file, mode = 'product') {
  if (!file || !file.type || !file.type.startsWith('image/')) return file;
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;

  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const targetW = mode === 'advert' ? 1920 : 1280;
        const targetH = mode === 'advert' ? 1080 : 1280;
        let outW = img.naturalWidth || targetW;
        let outH = img.naturalHeight || targetH;

        if (mode === 'advert') {
          // Always render full 16:9 HD 1920x1080 cover canvas for adverts
          outW = 1920;
          outH = 1080;
        } else {
          // Ensure at least 1280px on the longest edge for crisp HD product cards
          const longest = Math.max(outW, outH);
          const scale = longest < 1280 ? 1280 / longest : longest > 1920 ? 1920 / longest : 1;
          outW = Math.round(outW * scale);
          outH = Math.round(outH * scale);
        }

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.filter = 'contrast(1.05) saturate(1.06)';

        if (mode === 'advert') {
          const srcRatio = img.naturalWidth / img.naturalHeight;
          const dstRatio = outW / outH;
          let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
          if (srcRatio > dstRatio) {
            sw = img.naturalHeight * dstRatio;
            sx = (img.naturalWidth - sw) / 2;
          } else {
            sh = img.naturalWidth / dstRatio;
            sy = (img.naturalHeight - sh) / 2;
          }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, outW, outH);
          ctx.drawImage(img, 0, 0, outW, outH);
        }

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(url);
            if (!blob) return resolve(file);
            const base = (file.name || 'ups-media').replace(/\.[^.]+$/, '');
            const hdFile = new File([blob], `${base}-HD.jpg`, { type: 'image/jpeg' });
            resolve(hdFile);
          },
          'image/jpeg',
          0.93
        );
      } catch {
        URL.revokeObjectURL(url);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}
