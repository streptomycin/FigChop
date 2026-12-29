import { morphDilateSeparable } from './preprocessing.ts';

export interface SplitComponent {
  mask: Uint8Array;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  area: number;
}

interface SeamResult {
  orientation: 'vertical' | 'horizontal';
  coords: Int32Array;
  meanEnergy: number;
}

function runVerticalSeamDP(
  energy: Float32Array,
  cw: number,
  ch: number,
  startMin: number,
  startMax: number
): { coords: Int32Array; meanEnergy: number } | null {
  if (startMax <= startMin || ch < 12) return null;

  const INF = 1e12;
  const dp = new Float32Array(cw * ch);
  dp.fill(INF);
  const back = new Int16Array(cw * ch);

  for (let x = startMin; x <= startMax; x++) {
    dp[x] = energy[x];
  }

  for (let y = 1; y < ch; y++) {
    const row = y * cw;
    const prev = (y - 1) * cw;
    for (let x = startMin; x <= startMax; x++) {
      let bestCost = INF;
      let bestPrev = x;
      for (let step = -2; step <= 2; step++) {
        const px = x + step;
        if (px < startMin || px > startMax) continue;
        const turnPenalty = Math.abs(step) * 0.35;
        const cost = dp[prev + px] + turnPenalty;
        if (cost < bestCost) {
          bestCost = cost;
          bestPrev = px;
        }
      }
      dp[row + x] = bestCost + energy[row + x];
      back[row + x] = bestPrev;
    }
  }

  const lastRow = (ch - 1) * cw;
  let endX = startMin;
  let minCost = INF;
  for (let x = startMin; x <= startMax; x++) {
    if (dp[lastRow + x] < minCost) {
      minCost = dp[lastRow + x];
      endX = x;
    }
  }

  const coords = new Int32Array(ch);
  let cx = endX;
  for (let y = ch - 1; y >= 0; y--) {
    coords[y] = cx;
    if (y > 0) cx = back[y * cw + cx];
  }

  return { coords, meanEnergy: minCost / ch };
}

function runHorizontalSeamDP(
  energy: Float32Array,
  cw: number,
  ch: number,
  startMin: number,
  startMax: number
): { coords: Int32Array; meanEnergy: number } | null {
  if (startMax <= startMin || cw < 12) return null;

  const INF = 1e12;
  const dp = new Float32Array(cw * ch);
  dp.fill(INF);
  const back = new Int16Array(cw * ch);

  for (let y = startMin; y <= startMax; y++) {
    dp[y * cw] = energy[y * cw];
  }

  for (let x = 1; x < cw; x++) {
    for (let y = startMin; y <= startMax; y++) {
      let bestCost = INF;
      let bestPrev = y;
      for (let step = -2; step <= 2; step++) {
        const py = y + step;
        if (py < startMin || py > startMax) continue;
        const turnPenalty = Math.abs(step) * 0.35;
        const cost = dp[py * cw + (x - 1)] + turnPenalty;
        if (cost < bestCost) {
          bestCost = cost;
          bestPrev = py;
        }
      }
      dp[y * cw + x] = bestCost + energy[y * cw + x];
      back[y * cw + x] = bestPrev;
    }
  }

  let endY = startMin;
  let minCost = INF;
  for (let y = startMin; y <= startMax; y++) {
    const val = dp[y * cw + (cw - 1)];
    if (val < minCost) {
      minCost = val;
      endY = y;
    }
  }

  const coords = new Int32Array(cw);
  let cy = endY;
  for (let x = cw - 1; x >= 0; x--) {
    coords[x] = cy;
    if (x > 0) cy = back[cy * cw + x];
  }

  return { coords, meanEnergy: minCost / cw };
}

function findBestWhitespaceSeam(
  fgLocal: Uint8Array,
  compLocal: Uint8Array,
  cw: number,
  ch: number
): SeamResult | null {
  // Build energy map: foreground ink = 100, 2px halo = 12, empty whitespace = 0
  const halo = morphDilateSeparable(fgLocal, cw, ch, 2, 2);
  const energy = new Float32Array(cw * ch);
  let fgCount = 0;

  for (let i = 0; i < cw * ch; i++) {
    if (compLocal[i] === 0) {
      energy[i] = 0;
      continue;
    }
    if (fgLocal[i] === 1) {
      energy[i] = 100;
      fgCount++;
    } else if (halo[i] === 1) {
      energy[i] = 12;
    } else {
      energy[i] = 0;
    }
  }

  if (fgCount < 40) return null;

  const marginX = Math.max(4, Math.floor(cw * 0.1));
  const marginY = Math.max(4, Math.floor(ch * 0.1));

  const vSeam = runVerticalSeamDP(energy, cw, ch, marginX, cw - 1 - marginX);
  const hSeam = runHorizontalSeamDP(energy, cw, ch, marginY, ch - 1 - marginY);

  const candidates: SeamResult[] = [];
  if (vSeam && vSeam.meanEnergy < 2.2) {
    let leftFg = 0;
    let rightFg = 0;
    for (let y = 0; y < ch; y++) {
      const splitX = vSeam.coords[y];
      const row = y * cw;
      for (let x = 0; x < cw; x++) {
        if (compLocal[row + x] === 1 && fgLocal[row + x] === 1) {
          if (x < splitX) leftFg++;
          else if (x > splitX) rightFg++;
        }
      }
    }
    if (leftFg >= fgCount * 0.1 && rightFg >= fgCount * 0.1) {
      candidates.push({ orientation: 'vertical', ...vSeam });
    }
  }

  if (hSeam && hSeam.meanEnergy < 2.2) {
    let topFg = 0;
    let botFg = 0;
    for (let y = 0; y < ch; y++) {
      const row = y * cw;
      for (let x = 0; x < cw; x++) {
        if (compLocal[row + x] === 1 && fgLocal[row + x] === 1) {
          const splitY = hSeam.coords[x];
          if (y < splitY) topFg++;
          else if (y > splitY) botFg++;
        }
      }
    }
    if (topFg >= fgCount * 0.1 && botFg >= fgCount * 0.1) {
      candidates.push({ orientation: 'horizontal', ...hSeam });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.meanEnergy - b.meanEnergy);
  return candidates[0];
}

function tightenSplitBBox(
  mask: Uint8Array,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { bbox: { x0: number; y0: number; x1: number; y1: number }; area: number } | null {
  let nx0 = x1;
  let ny0 = y1;
  let nx1 = x0;
  let ny1 = y0;
  let area = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      if (mask[row + x] === 1) {
        area++;
        if (x < nx0) nx0 = x;
        if (x > nx1) nx1 = x;
        if (y < ny0) ny0 = y;
        if (y > ny1) ny1 = y;
      }
    }
  }
  if (area === 0 || nx1 < nx0 || ny1 < ny0) return null;
  return { bbox: { x0: nx0, y0: ny0, x1: nx1, y1: ny1 }, area };
}

/**
 * Recursively splits a composite figure region along low-energy stepped/curved
 * whitespace seams (DP seam carving), returning individual panel masks.
 */
export function recursiveWhitespaceSeamSplit(
  fgMask: Uint8Array,
  compMask: Uint8Array,
  w: number,
  _h: number,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  minAreaPx: number,
  depth = 0,
  maxDepth = 4
): SplitComponent[] {
  const cw = bbox.x1 - bbox.x0 + 1;
  const ch = bbox.y1 - bbox.y0 + 1;
  const initInfo = tightenSplitBBox(compMask, w, bbox.x0, bbox.y0, bbox.x1, bbox.y1);
  if (!initInfo) return [];
  const current: SplitComponent = { mask: compMask, bbox: initInfo.bbox, area: initInfo.area };

  if (depth >= maxDepth || cw < 48 || ch < 48 || initInfo.area < minAreaPx * 2.2) {
    return [current];
  }

  // Downsample large components for fast DP seam finding
  const maxWork = 220;
  const scale = Math.max(cw, ch) > maxWork ? maxWork / Math.max(cw, ch) : 1;
  const sw = Math.max(16, Math.round(cw * scale));
  const sh = Math.max(16, Math.round(ch * scale));

  const fgLocal = new Uint8Array(sw * sh);
  const compLocal = new Uint8Array(sw * sh);

  for (let sy = 0; sy < sh; sy++) {
    const gy0 = bbox.y0 + Math.floor(sy / scale);
    const gy1 = Math.min(bbox.y1, bbox.y0 + Math.floor((sy + 1) / scale));
    for (let sx = 0; sx < sw; sx++) {
      const gx0 = bbox.x0 + Math.floor(sx / scale);
      const gx1 = Math.min(bbox.x1, bbox.x0 + Math.floor((sx + 1) / scale));
      let hasFg = 0;
      let hasComp = 0;
      for (let gy = gy0; gy <= gy1; gy++) {
        const row = gy * w;
        for (let gx = gx0; gx <= gx1; gx++) {
          const idx = row + gx;
          if (compMask[idx] === 1) hasComp = 1;
          if (fgMask[idx] === 1 && compMask[idx] === 1) hasFg = 1;
        }
      }
      const lIdx = sy * sw + sx;
      fgLocal[lIdx] = hasFg;
      compLocal[lIdx] = hasComp;
    }
  }

  const seam = findBestWhitespaceSeam(fgLocal, compLocal, sw, sh);
  if (!seam) return [current];

  // Partition full-resolution compMask along the discovered seam
  const maskA = new Uint8Array(compMask.length);
  const maskB = new Uint8Array(compMask.length);

  if (seam.orientation === 'vertical') {
    for (let y = bbox.y0; y <= bbox.y1; y++) {
      const sy = Math.min(sh - 1, Math.floor((y - bbox.y0) * scale));
      const splitX = bbox.x0 + Math.round(seam.coords[sy] / scale);
      const row = y * w;
      for (let x = bbox.x0; x <= bbox.x1; x++) {
        const idx = row + x;
        if (compMask[idx] === 0) continue;
        if (x < splitX) maskA[idx] = 1;
        else if (x > splitX) maskB[idx] = 1;
      }
    }
  } else {
    for (let y = bbox.y0; y <= bbox.y1; y++) {
      const row = y * w;
      for (let x = bbox.x0; x <= bbox.x1; x++) {
        const idx = row + x;
        if (compMask[idx] === 0) continue;
        const sx = Math.min(sw - 1, Math.floor((x - bbox.x0) * scale));
        const splitY = bbox.y0 + Math.round(seam.coords[sx] / scale);
        if (y < splitY) maskA[idx] = 1;
        else if (y > splitY) maskB[idx] = 1;
      }
    }
  }

  const infoA = tightenSplitBBox(maskA, w, bbox.x0, bbox.y0, bbox.x1, bbox.y1);
  const infoB = tightenSplitBBox(maskB, w, bbox.x0, bbox.y0, bbox.x1, bbox.y1);
  if (!infoA || !infoB || infoA.area < minAreaPx || infoB.area < minAreaPx) {
    return [current];
  }

  const leftParts = recursiveWhitespaceSeamSplit(
    fgMask, maskA, w, _h, infoA.bbox, minAreaPx, depth + 1, maxDepth
  );
  const rightParts = recursiveWhitespaceSeamSplit(
    fgMask, maskB, w, _h, infoB.bbox, minAreaPx, depth + 1, maxDepth
  );
  return leftParts.concat(rightParts);
}
