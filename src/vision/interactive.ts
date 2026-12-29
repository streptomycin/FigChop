import type {
  AnalysisImage,
  DetectionOptions,
  PanelRegion,
  Point,
  SeedStroke,
  TextBlockHint,
} from '../types/project.ts';
import { createId, pickPanelColor } from '../types/project.ts';
import {
  clampPoint,
  getPolygonsBBox,
  pointInPanel,
  rectToPolygon,
  sortPanelsReadingOrder,
} from '../geometry/polygonOps.ts';
import {
  computeForegroundMask,
  computeGradientMagnitude,
  despeckleMask,
  estimateBackgroundRGB,
  morphDilateSeparable,
  morphErodeSeparable,
} from './preprocessing.ts';
import { extractPolygonFromBinaryMask, labelConnectedComponents } from './segmentation.ts';
import { recursiveWhitespaceSeamSplit } from './seamSplit.ts';

function buildPanelMaskOnGrid(
  panel: PanelRegion,
  w: number,
  h: number
): Uint8Array {
  const mask = new Uint8Array(w * h);
  const bbox = getPolygonsBBox(panel.polygons);
  const x0 = Math.max(0, Math.floor(bbox.x * w));
  const y0 = Math.max(0, Math.floor(bbox.y * h));
  const x1 = Math.min(w - 1, Math.ceil((bbox.x + bbox.w) * w));
  const y1 = Math.min(h - 1, Math.ceil((bbox.y + bbox.h) * h));
  for (let y = y0; y <= y1; y++) {
    const ny = (y + 0.5) / h;
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const nx = (x + 0.5) / w;
      if (pointInPanel({ x: nx, y: ny }, panel)) {
        mask[row + x] = 1;
      }
    }
  }
  return mask;
}

/**
 * Tightly wraps an existing loose rectangle or polygon around the actual
 * foreground content inside it (preserving shape kind).
 */
export function shrinkWrapPanel(
  image: AnalysisImage,
  panel: PanelRegion,
  bgMode: 'auto' | 'light' | 'dark',
  paddingPx = 4
): PanelRegion {
  const { data, width: w, height: h } = image;
  const bg = estimateBackgroundRGB(data, w, h, bgMode);
  const fg = despeckleMask(computeForegroundMask(data, w, h, bg.rgb, [], false), w, h);
  const inside = buildPanelMaskOnGrid(panel, w, h);

  const maskedFg = new Uint8Array(w * h);
  let fgCount = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (inside[i] === 1 && fg[i] === 1) {
        maskedFg[i] = 1;
        fgCount++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }

  if (fgCount < 10 || x1 < x0 || y1 < y0) return panel;

  if (panel.kind === 'rect') {
    const rx0 = Math.max(0, x0 - paddingPx) / w;
    const ry0 = Math.max(0, y0 - paddingPx) / h;
    const rx1 = Math.min(w, x1 + 1 + paddingPx) / w;
    const ry1 = Math.min(h, y1 + 1 + paddingPx) / h;
    return {
      ...panel,
      polygons: [rectToPolygon(rx0, ry0, rx1 - rx0, ry1 - ry0)],
      source: 'smart',
    };
  }

  const closed = morphErodeSeparable(morphDilateSeparable(maskedFg, w, h, 7, 7), w, h, 4, 4);
  const { labels, components } = labelConnectedComponents(closed, w, h);
  if (components.length === 0) return panel;

  // Keep all meaningful components inside the loose boundary (e.g., plot + legend)
  const totalArea = components.reduce((s, c) => s + c.area, 0);
  const keep = components.filter((c) => c.area >= Math.max(18, totalArea * 0.04));
  const useComps = keep.length > 0 ? keep : [components.sort((a, b) => b.area - a.area)[0]];

  const newPolygons: Point[][] = [];
  for (const comp of useComps) {
    const compMask = new Uint8Array(w * h);
    for (let y = comp.y0; y <= comp.y1; y++) {
      const row = y * w;
      for (let x = comp.x0; x <= comp.x1; x++) {
        if (labels[row + x] === comp.id) compMask[row + x] = 1;
      }
    }
    const poly = extractPolygonFromBinaryMask(compMask, w, h, comp, 3.0, paddingPx);
    if (poly) newPolygons.push(poly);
  }

  if (newPolygons.length === 0) return panel;
  return {
    ...panel,
    polygons: newPolygons,
    holes: [],
    source: 'smart',
  };
}

/**
 * Magic Wand: clicks inside (or very near) a figure panel and extracts its
 * natural non-rectangular contour bounded by surrounding whitespace.
 */
export function magicWandAtPoint(
  image: AnalysisImage,
  normPt: Point,
  options: DetectionOptions,
  textHints: TextBlockHint[] = [],
  colorIndex = 0,
  suggestedName = 'Panel'
): PanelRegion | null {
  const { data, width: w, height: h } = image;
  const bg = estimateBackgroundRGB(data, w, h, options.bgMode);
  const fg = despeckleMask(
    computeForegroundMask(data, w, h, bg.rgb, textHints, options.ignoreBodyText),
    w,
    h
  );
  const dilateR = Math.max(2, Math.round(options.gapBridge));
  const erodeR = Math.max(0, Math.round(dilateR * 0.45));
  const closed = morphErodeSeparable(
    morphDilateSeparable(fg, w, h, dilateR, dilateR),
    w,
    h,
    erodeR,
    erodeR
  );

  const { labels, components } = labelConnectedComponents(closed, w, h);
  if (components.length === 0) return null;

  const px = Math.max(0, Math.min(w - 1, Math.round(normPt.x * (w - 1))));
  const py = Math.max(0, Math.min(h - 1, Math.round(normPt.y * (h - 1))));
  let targetId = labels[py * w + px];

  // If clicked on whitespace inside a plot, find nearest component within 4.5% radius
  if (targetId === 0) {
    const maxR = Math.max(12, Math.round(Math.max(w, h) * 0.045));
    let bestDist = Infinity;
    for (let dy = -maxR; dy <= maxR; dy++) {
      const ny = py + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -maxR; dx <= maxR; dx++) {
        const nx = px + dx;
        if (nx < 0 || nx >= w) continue;
        const id = labels[ny * w + nx];
        if (id > 0) {
          const d = dx * dx + dy * dy;
          if (d < bestDist) {
            bestDist = d;
            targetId = id;
          }
        }
      }
    }
  }

  if (targetId === 0) return null;
  const comp = components[targetId - 1];
  const compMask = new Uint8Array(w * h);
  for (let y = comp.y0; y <= comp.y1; y++) {
    const row = y * w;
    for (let x = comp.x0; x <= comp.x1; x++) {
      if (labels[row + x] === targetId) compMask[row + x] = 1;
    }
  }

  const poly = extractPolygonFromBinaryMask(
    compMask,
    w,
    h,
    { x0: comp.x0, y0: comp.y0, x1: comp.x1, y1: comp.y1 },
    options.simplifyEpsilon,
    2.5
  );
  if (!poly) return null;

  return {
    id: createId('p'),
    name: suggestedName,
    kind: 'polygon',
    polygons: [poly],
    holes: [],
    color: pickPanelColor(colorIndex),
    source: 'smart',
  };
}

/**
 * Automatically splits an existing panel along internal whitespace seams.
 */
export function autoSplitPanelBySeams(
  image: AnalysisImage,
  panel: PanelRegion,
  bgMode: 'auto' | 'light' | 'dark',
  nextColorIndex = 1
): PanelRegion[] | null {
  const { data, width: w, height: h } = image;
  const bg = estimateBackgroundRGB(data, w, h, bgMode);
  const fg = despeckleMask(computeForegroundMask(data, w, h, bg.rgb, [], false), w, h);
  const compMask = buildPanelMaskOnGrid(panel, w, h);
  const bbox = getPolygonsBBox(panel.polygons);
  const gx0 = Math.max(0, Math.floor(bbox.x * w));
  const gy0 = Math.max(0, Math.floor(bbox.y * h));
  const gx1 = Math.min(w - 1, Math.ceil((bbox.x + bbox.w) * w));
  const gy1 = Math.min(h - 1, Math.ceil((bbox.y + bbox.h) * h));
  const minAreaPx = Math.max(60, Math.round((gx1 - gx0) * (gy1 - gy0) * 0.08));

  const parts = recursiveWhitespaceSeamSplit(
    fg,
    compMask,
    w,
    h,
    { x0: gx0, y0: gy0, x1: gx1, y1: gy1 },
    minAreaPx,
    0,
    3
  );
  if (parts.length < 2) return null;

  const out: PanelRegion[] = [];
  for (let i = 0; i < parts.length; i++) {
    const poly = extractPolygonFromBinaryMask(parts[i].mask, w, h, parts[i].bbox, 3.0, 2);
    if (!poly) continue;
    out.push({
      id: createId('p'),
      name: i === 0 ? panel.name : `${panel.name}_${i + 1}`,
      kind: 'polygon',
      polygons: [poly],
      holes: [],
      color: i === 0 ? panel.color : pickPanelColor(nextColorIndex + i),
      source: 'smart',
    });
  }
  if (out.length < 2) return null;
  return sortPanelsReadingOrder(out);
}

function drawSeedStroke(
  labels: Uint8Array,
  w: number,
  h: number,
  stroke: SeedStroke,
  clipMask: Uint8Array | null
): number {
  let placed = 0;
  const r = Math.max(2, Math.round(stroke.radius * Math.max(w, h)));
  const r2 = r * r;
  for (let i = 0; i < stroke.points.length; i++) {
    const a = stroke.points[i];
    const b = i + 1 < stroke.points.length ? stroke.points[i + 1] : a;
    const ax = a.x * w;
    const ay = a.y * h;
    const bx = b.x * w;
    const by = b.y * h;
    const dist = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(dist * 0.5));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = Math.round(ax + (bx - ax) * t);
      const cy = Math.round(ay + (by - ay) * t);
      for (let dy = -r; dy <= r; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= w) continue;
          const idx = ny * w + nx;
          if (clipMask && clipMask[idx] === 0) continue;
          labels[idx] = stroke.label;
          placed++;
        }
      }
    }
  }
  return placed;
}

/**
 * Bucketed priority-queue Seeded Watershed Split (O(N)).
 * Uses green (label 1) and red (label 2) user strokes to compute the natural
 * non-rectangular boundary separating two adjacent or touching panels.
 */
export function seededWatershedSplit(
  image: AnalysisImage,
  seeds: SeedStroke[],
  clipPanel: PanelRegion | null,
  bgMode: 'auto' | 'light' | 'dark',
  nextColorIndex = 1
): PanelRegion[] | null {
  const has1 = seeds.some((s) => s.label === 1 && s.points.length > 0);
  const has2 = seeds.some((s) => s.label === 2 && s.points.length > 0);
  if (!has1 || !has2) return null;

  const { data, width: w, height: h } = image;
  const n = w * h;
  const bg = estimateBackgroundRGB(data, w, h, bgMode);
  const fg = despeckleMask(computeForegroundMask(data, w, h, bg.rgb, [], false), w, h);
  const grad = computeGradientMagnitude(data, w, h);
  const clipMask = clipPanel ? buildPanelMaskOnGrid(clipPanel, w, h) : null;

  // Build priority cost (0..255): low on whitespace corridors, high on strong ink/edges
  const cost = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const base = fg[i] === 1 ? 30 : 2;
    cost[i] = Math.min(255, Math.max(0, base + Math.round(grad[i] * 0.85)));
  }

  const labels = new Uint8Array(n); // 0 = unassigned, 1 = panel A, 2 = panel B
  let seedCount1 = 0;
  let seedCount2 = 0;
  for (const s of seeds) {
    const count = drawSeedStroke(labels, w, h, s, clipMask);
    if (s.label === 1) seedCount1 += count;
    else seedCount2 += count;
  }
  if (seedCount1 === 0 || seedCount2 === 0) return null;

  // 256 FIFO buckets for O(N) Meyer-style seeded watershed
  const buckets: number[][] = Array.from({ length: 256 }, () => []);
  const queued = new Uint8Array(n);

  const enqueueNeighbors = (idx: number): void => {
    const x = idx % w;
    const y = (idx - x) / w;
    const tryPush = (nIdx: number): void => {
      if (labels[nIdx] !== 0 || queued[nIdx] === 1) return;
      if (clipMask && clipMask[nIdx] === 0) return;
      queued[nIdx] = 1;
      buckets[cost[nIdx]].push(nIdx);
    };
    if (x > 0) tryPush(idx - 1);
    if (x < w - 1) tryPush(idx + 1);
    if (y > 0) tryPush(idx - w);
    if (y < h - 1) tryPush(idx + w);
  };

  for (let i = 0; i < n; i++) {
    if (labels[i] !== 0) enqueueNeighbors(i);
  }

  let currentBucket = 0;
  while (currentBucket < 256) {
    const b = buckets[currentBucket];
    if (b.length === 0) {
      currentBucket++;
      continue;
    }
    const idx = b.pop()!;
    if (labels[idx] !== 0) continue;

    // Assign label from lowest-cost already-labeled neighbor
    const x = idx % w;
    const y = (idx - x) / w;
    let chosenLabel = 0;
    let bestNeighborCost = 256;

    const inspect = (nIdx: number): void => {
      const nl = labels[nIdx];
      if (nl === 0) return;
      if (cost[nIdx] < bestNeighborCost) {
        bestNeighborCost = cost[nIdx];
        chosenLabel = nl;
      }
    };
    if (x > 0) inspect(idx - 1);
    if (x < w - 1) inspect(idx + 1);
    if (y > 0) inspect(idx - w);
    if (y < h - 1) inspect(idx + w);

    if (chosenLabel !== 0) {
      labels[idx] = chosenLabel;
      const nx = idx % w;
      const ny = (idx - nx) / w;
      const pushNext = (nIdx: number): void => {
        if (labels[nIdx] !== 0 || queued[nIdx] === 1) return;
        if (clipMask && clipMask[nIdx] === 0) return;
        queued[nIdx] = 1;
        const c = cost[nIdx];
        buckets[c].push(nIdx);
        if (c < currentBucket) currentBucket = c;
      };
      if (nx > 0) pushNext(idx - 1);
      if (nx < w - 1) pushNext(idx + 1);
      if (ny > 0) pushNext(idx - w);
      if (ny < h - 1) pushNext(idx + w);
    }
  }

  const extractForLabel = (targetLabel: 1 | 2): Point[] | null => {
    const mask = new Uint8Array(n);
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    let count = 0;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        if (labels[i] === targetLabel && (clipMask || fg[i] === 1)) {
          mask[i] = 1;
          count++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (count < 20 || x1 < x0 || y1 < y0) return null;

    const useMask = clipMask
      ? mask
      : morphErodeSeparable(morphDilateSeparable(mask, w, h, 6, 6), w, h, 3, 3);
    const pad = clipMask ? 0 : 2.5;
    return extractPolygonFromBinaryMask(useMask, w, h, { x0, y0, x1, y1 }, 3.0, pad);
  };

  const poly1 = extractForLabel(1);
  const poly2 = extractForLabel(2);
  if (!poly1 || !poly2) return null;

  const baseName = clipPanel ? clipPanel.name : 'Panel';
  const result: PanelRegion[] = [
    {
      id: createId('p'),
      name: baseName,
      kind: 'polygon',
      polygons: [poly1.map(clampPoint)],
      holes: [],
      color: clipPanel ? clipPanel.color : pickPanelColor(nextColorIndex),
      source: 'smart',
    },
    {
      id: createId('p'),
      name: `${baseName}_2`,
      kind: 'polygon',
      polygons: [poly2.map(clampPoint)],
      holes: [],
      color: pickPanelColor(nextColorIndex + 1),
      source: 'smart',
    },
  ];

  return sortPanelsReadingOrder(result);
}
