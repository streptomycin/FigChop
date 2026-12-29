import type { TextBlockHint } from '../types/project.ts';

export interface BackgroundEstimate {
  rgb: [number, number, number];
  isDark: boolean;
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) * 0.5) : sorted[mid];
}

/**
 * Estimates page background RGB by sampling outer border pixels and falling
 * back to luminance quantiles when figures touch the page edge.
 */
export function estimateBackgroundRGB(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  bgMode: 'auto' | 'light' | 'dark'
): BackgroundEstimate {
  if (bgMode === 'light') return { rgb: [255, 255, 255], isDark: false };
  if (bgMode === 'dark') return { rgb: [12, 14, 18], isDark: true };

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const strideX = Math.max(1, Math.floor(w / 60));
  const strideY = Math.max(1, Math.floor(h / 60));
  const border = Math.max(2, Math.min(8, Math.floor(Math.min(w, h) * 0.02)));

  for (let x = 0; x < w; x += strideX) {
    for (let y = 0; y < border; y++) {
      const i = (y * w + x) * 4;
      if (rgba[i + 3] > 200) {
        rs.push(rgba[i]);
        gs.push(rgba[i + 1]);
        bs.push(rgba[i + 2]);
      }
      const j = ((h - 1 - y) * w + x) * 4;
      if (rgba[j + 3] > 200) {
        rs.push(rgba[j]);
        gs.push(rgba[j + 1]);
        bs.push(rgba[j + 2]);
      }
    }
  }
  for (let y = border; y < h - border; y += strideY) {
    for (let x = 0; x < border; x++) {
      const i = (y * w + x) * 4;
      if (rgba[i + 3] > 200) {
        rs.push(rgba[i]);
        gs.push(rgba[i + 1]);
        bs.push(rgba[i + 2]);
      }
      const j = (y * w + (w - 1 - x)) * 4;
      if (rgba[j + 3] > 200) {
        rs.push(rgba[j]);
        gs.push(rgba[j + 1]);
        bs.push(rgba[j + 2]);
      }
    }
  }

  const r = median(rs);
  const g = median(gs);
  const b = median(bs);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { rgb: [r, g, b], isDark: lum < 120 };
}

/**
 * Computes a binary foreground mask combining color distance from background
 * and 3x3 Sobel gradient magnitude so faint axes, ticks, and borders survive.
 */
export function computeForegroundMask(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  bgRgb: [number, number, number],
  textHints: TextBlockHint[] = [],
  ignoreBodyText = true
): Uint8Array {
  const n = w * h;
  const mask = new Uint8Array(n);
  const gray = new Float32Array(n);
  const [br, bg, bb] = bgRgb;

  const isDarkBg = 0.2126 * br + 0.7152 * bg + 0.0722 * bb < 120;
  const colorDistThresh = isDarkBg ? 28 : 26;
  const edgeThresh = isDarkBg ? 52 : 55;

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a = rgba[o + 3];
    if (a < 32) {
      gray[i] = isDarkBg ? 0 : 255;
      continue;
    }
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    gray[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    const dr = r - br;
    const dg = g - bg;
    const db = b - bb;
    const dist = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
    if (dist > colorDistThresh * 1.45) {
      mask[i] = 1;
    }
  }

  // Sobel edge supplement (catches subtle lines, faint gridlines, low-contrast plots)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (mask[idx] === 1) continue;
      const tl = gray[idx - w - 1];
      const tc = gray[idx - w];
      const tr = gray[idx - w + 1];
      const ml = gray[idx - 1];
      const mr = gray[idx + 1];
      const bl = gray[idx + w - 1];
      const bc = gray[idx + w];
      const brg = gray[idx + w + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + brg;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + brg;
      if (Math.abs(gx) + Math.abs(gy) > edgeThresh * 1.7) {
        mask[idx] = 1;
      }
    }
  }

  // Suppress detected PDF body prose & captions while preserving sparse plot/axis text
  if (ignoreBodyText && textHints.length > 0) {
    for (const hint of textHints) {
      if (!hint.isBodyText && !hint.isCaption) continue;
      const x0 = Math.max(0, Math.floor(hint.x * w) - 1);
      const y0 = Math.max(0, Math.floor(hint.y * h) - 1);
      const x1 = Math.min(w - 1, Math.ceil((hint.x + hint.w) * w) + 1);
      const y1 = Math.min(h - 1, Math.ceil((hint.y + hint.h) * h) + 1);
      for (let y = y0; y <= y1; y++) {
        const row = y * w;
        for (let x = x0; x <= x1; x++) {
          mask[row + x] = 0;
        }
      }
    }
  }

  return mask;
}

/**
 * Separable O(W*H) binary dilation using running sums.
 */
export function morphDilateSeparable(
  src: Uint8Array,
  w: number,
  h: number,
  rx: number,
  ry = rx
): Uint8Array {
  const irx = Math.max(0, Math.round(rx));
  const iry = Math.max(0, Math.round(ry));
  if (irx === 0 && iry === 0) return src.slice();

  const temp = new Uint8Array(w * h);
  if (irx === 0) {
    temp.set(src);
  } else {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      const initEnd = Math.min(w - 1, irx);
      for (let x = 0; x <= initEnd; x++) sum += src[row + x];
      for (let x = 0; x < w; x++) {
        if (sum > 0) temp[row + x] = 1;
        const removeX = x - irx;
        const addX = x + irx + 1;
        if (removeX >= 0) sum -= src[row + removeX];
        if (addX < w) sum += src[row + addX];
      }
    }
  }

  if (iry === 0) return temp;

  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    const initEnd = Math.min(h - 1, iry);
    for (let y = 0; y <= initEnd; y++) sum += temp[y * w + x];
    for (let y = 0; y < h; y++) {
      if (sum > 0) out[y * w + x] = 1;
      const removeY = y - iry;
      const addY = y + iry + 1;
      if (removeY >= 0) sum -= temp[removeY * w + x];
      if (addY < h) sum += temp[addY * w + x];
    }
  }
  return out;
}

/**
 * Separable O(W*H) binary erosion using running sums.
 */
export function morphErodeSeparable(
  src: Uint8Array,
  w: number,
  h: number,
  rx: number,
  ry = rx
): Uint8Array {
  const irx = Math.max(0, Math.round(rx));
  const iry = Math.max(0, Math.round(ry));
  if (irx === 0 && iry === 0) return src.slice();

  const temp = new Uint8Array(w * h);
  if (irx === 0) {
    temp.set(src);
  } else {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      let count = 0;
      const initEnd = Math.min(w - 1, irx);
      for (let x = 0; x <= initEnd; x++) {
        sum += src[row + x];
        count++;
      }
      for (let x = 0; x < w; x++) {
        if (sum === count) temp[row + x] = 1;
        const removeX = x - irx;
        const addX = x + irx + 1;
        if (removeX >= 0) {
          sum -= src[row + removeX];
          count--;
        }
        if (addX < w) {
          sum += src[row + addX];
          count++;
        }
      }
    }
  }

  if (iry === 0) return temp;

  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(h - 1, iry);
    for (let y = 0; y <= initEnd; y++) {
      sum += temp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      if (sum === count) out[y * w + x] = 1;
      const removeY = y - iry;
      const addY = y + iry + 1;
      if (removeY >= 0) {
        sum -= temp[removeY * w + x];
        count--;
      }
      if (addY < h) {
        sum += temp[addY * w + x];
        count++;
      }
    }
  }
  return out;
}

/**
 * Removes tiny isolated speck noise (single 1px dots) from a binary mask.
 */
export function despeckleMask(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = src.slice();
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (src[idx] === 0) continue;
      const neighbors =
        src[idx - w - 1] + src[idx - w] + src[idx - w + 1] +
        src[idx - 1] + src[idx + 1] +
        src[idx + w - 1] + src[idx + w] + src[idx + w + 1];
      if (neighbors === 0) out[idx] = 0;
    }
  }
  return out;
}

/**
 * Computes a grayscale gradient magnitude map (0..255) for watershed splitting.
 */
export function computeGradientMagnitude(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): Uint8Array {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    lum[i] = 0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2];
  }
  const grad = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx =
        -lum[idx - w - 1] + lum[idx - w + 1] -
        2 * lum[idx - 1] + 2 * lum[idx + 1] -
        lum[idx + w - 1] + lum[idx + w + 1];
      const gy =
        -lum[idx - w - 1] - 2 * lum[idx - w] - lum[idx - w + 1] +
        lum[idx + w - 1] + 2 * lum[idx + w] + lum[idx + w + 1];
      const mag = Math.min(255, Math.round(Math.hypot(gx, gy) * 0.25));
      grad[idx] = mag;
    }
  }
  return grad;
}
