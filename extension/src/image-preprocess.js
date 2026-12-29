/**
 * Client-side canvas preprocessing for Passport MRZ OCR.
 * Crops to the MRZ guide band, rescales to an optimal OCR width, and generates
 * contrast-enhanced grayscale + adaptive threshold variants for glossy passport pages.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MRZPreprocess = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Compute source crop rectangle from a video/image displayed with object-fit: cover
   * given normalized guide box coordinates (0..1 relative to the visible viewport).
   */
  function computeCoverCrop(mediaWidth, mediaHeight, viewWidth, viewHeight, guideBox) {
    const scale = Math.max(viewWidth / mediaWidth, viewHeight / mediaHeight);
    const visibleSrcW = viewWidth / scale;
    const visibleSrcH = viewHeight / scale;
    const offsetX = (mediaWidth - visibleSrcW) / 2;
    const offsetY = (mediaHeight - visibleSrcH) / 2;

    const sx = Math.max(0, Math.round(offsetX + visibleSrcW * guideBox.left));
    const sy = Math.max(0, Math.round(offsetY + visibleSrcH * guideBox.top));
    const sw = Math.min(mediaWidth - sx, Math.round(visibleSrcW * guideBox.width));
    const sh = Math.min(mediaHeight - sy, Math.round(visibleSrcH * guideBox.height));

    return { sx, sy, sw: Math.max(1, sw), sh: Math.max(1, sh) };
  }

  /**
   * Draw cropped region onto targetCanvas at target OCR width (default 1100px).
   */
  function cropToCanvas(source, crop, targetCanvas, targetWidth) {
    const maxW = targetWidth || 1100;
    const scale = Math.min(2.0, maxW / crop.sw);
    const outW = Math.max(1, Math.round(crop.sw * scale));
    const outH = Math.max(1, Math.round(crop.sh * scale));

    targetCanvas.width = outW;
    targetCanvas.height = outH;
    const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);
    return ctx;
  }

  /**
   * Pass 1: Grayscale + percentile contrast stretch (fast, great in normal/bright light).
   */
  function enhanceGrayscale(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    const n = canvas.width * canvas.height;
    const gray = new Uint8Array(n);
    const hist = new Uint32Array(256);

    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      gray[p] = y;
      hist[y]++;
    }

    // Find 2nd and 98th percentile for robust contrast stretching
    const lowCut = Math.floor(n * 0.02);
    const highCut = Math.floor(n * 0.98);
    let acc = 0;
    let minV = 0;
    let maxV = 255;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= lowCut) { minV = v; break; }
    }
    acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= highCut) { maxV = v; break; }
    }

    const range = Math.max(1, maxV - minV);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      let val = ((gray[p] - minV) * 255) / range;
      if (val < 0) val = 0;
      else if (val > 255) val = 255;
      d[i] = d[i + 1] = d[i + 2] = val;
      d[i + 3] = 255;
    }

    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  /**
   * Pass 2: Integral-image Bradley adaptive threshold (rescues uneven lighting & glare).
   */
  function adaptiveThreshold(sourceCanvas, outCanvas, windowRatio, thresholdOffset) {
    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    outCanvas.width = w;
    outCanvas.height = h;

    const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    const srcImg = srcCtx.getImageData(0, 0, w, h);
    const outImg = outCtx.createImageData(w, h);
    const sData = srcImg.data;
    const oData = outImg.data;

    // Build integral image of grayscale intensity
    const integral = new Int32Array((w + 1) * (h + 1));
    const gray = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const yOff = y * w;
      const intRow = (y + 1) * (w + 1);
      const prevIntRow = y * (w + 1);
      for (let x = 0; x < w; x++) {
        const idx = (yOff + x) * 4;
        const g = (sData[idx] * 77 + sData[idx + 1] * 150 + sData[idx + 2] * 29) >> 8;
        gray[yOff + x] = g;
        rowSum += g;
        integral[intRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
      }
    }

    const halfWin = Math.max(8, Math.round(Math.min(w, h) * (windowRatio || 0.14)));
    const tFactor = 1 - (thresholdOffset || 0.12);

    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - halfWin);
      const y2 = Math.min(h - 1, y + halfWin);
      const r1 = y1 * (w + 1);
      const r2 = (y2 + 1) * (w + 1);
      const yOff = y * w;

      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - halfWin);
        const x2 = Math.min(w - 1, x + halfWin);
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum =
          integral[r2 + x2 + 1] -
          integral[r2 + x1] -
          integral[r1 + x2 + 1] +
          integral[r1 + x1];

        const bin = gray[yOff + x] * count < sum * tFactor ? 0 : 255;
        const idx = (yOff + x) * 4;
        oData[idx] = oData[idx + 1] = oData[idx + 2] = bin;
        oData[idx + 3] = 255;
      }
    }

    outCtx.putImageData(outImg, 0, 0);
    return outCanvas;
  }

  /**
   * Rotate a canvas by 90, 180, or 270 degrees clockwise (helps when iPhone photos
   * are captured vertically or sideways relative to the passport MRZ orientation).
   */
  function rotateCanvas(sourceCanvas, degrees, outCanvas) {
    const rad = ((degrees % 360) * Math.PI) / 180;
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const swap = degrees === 90 || degrees === 270;
    outCanvas.width = swap ? sh : sw;
    outCanvas.height = swap ? sw : sh;
    const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
    ctx.save();
    ctx.translate(outCanvas.width / 2, outCanvas.height / 2);
    ctx.rotate(rad);
    ctx.drawImage(sourceCanvas, -sw / 2, -sh / 2);
    ctx.restore();
    return outCanvas;
  }

  return {
    computeCoverCrop,
    cropToCanvas,
    enhanceGrayscale,
    adaptiveThreshold,
    rotateCanvas
  };
});
