import type {
  AnalysisImage,
  DetectionOptions,
  PanelRegion,
  Point,
  TextBlockHint,
} from '../types/project.ts';
import { createId, pickPanelColor } from '../types/project.ts';
import {
  clampPoint,
  getPolygonsBBox,
  rectToPolygon,
  simplifyRDP,
  sortPanelsReadingOrder,
  traceOuterContourFromLabels,
} from '../geometry/polygonOps.ts';
import {
  computeForegroundMask,
  despeckleMask,
  estimateBackgroundRGB,
  morphDilateSeparable,
  morphErodeSeparable,
} from './preprocessing.ts';
import { recursiveWhitespaceSeamSplit } from './seamSplit.ts';

export interface ComponentInfo {
  id: number;
  area: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * 8-connected two-pass Union-Find connected component labeling.
 */
export function labelConnectedComponents(
  mask: Uint8Array,
  w: number,
  h: number
): { labels: Int32Array; components: ComponentInfo[] } {
  const n = w * h;
  const raw = new Int32Array(n);
  const parent: number[] = [0];

  const find = (a: number): number => {
    let r = a;
    while (parent[r] !== r) r = parent[r];
    let cur = a;
    while (parent[cur] !== r) {
      const next = parent[cur];
      parent[cur] = r;
      cur = next;
    }
    return r;
  };

  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent[rb] = ra;
    else parent[ra] = rb;
  };

  let nextId = 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (mask[idx] === 0) continue;

      let minLabel = 0;
      const check = (label: number): void => {
        if (label === 0) return;
        if (minLabel === 0) {
          minLabel = label;
        } else {
          union(minLabel, label);
          if (label < minLabel) minLabel = label;
        }
      };

      if (x > 0) check(raw[idx - 1]);
      if (y > 0) {
        check(raw[idx - w]);
        if (x > 0) check(raw[idx - w - 1]);
        if (x < w - 1) check(raw[idx - w + 1]);
      }

      if (minLabel === 0) {
        parent.push(nextId);
        raw[idx] = nextId++;
      } else {
        raw[idx] = minLabel;
      }
    }
  }

  const rootToCompact = new Int32Array(nextId);
  const components: ComponentInfo[] = [];

  for (let i = 0; i < n; i++) {
    const l = raw[i];
    if (l === 0) continue;
    const root = find(l);
    let cid = rootToCompact[root];
    if (cid === 0) {
      cid = components.length + 1;
      rootToCompact[root] = cid;
      const x = i % w;
      const y = (i - x) / w;
      components.push({ id: cid, area: 0, x0: x, y0: y, x1: x, y1: y });
    }
    raw[i] = cid;
    const comp = components[cid - 1];
    comp.area++;
    const x = i % w;
    const y = (i - x) / w;
    if (x < comp.x0) comp.x0 = x;
    if (x > comp.x1) comp.x1 = x;
    if (y < comp.y0) comp.y0 = y;
    if (y > comp.y1) comp.y1 = y;
  }

  return { labels: raw, components };
}

/**
 * Slightly pushes polygon vertices outward from their centroid to keep thin
 * outer ticks/labels from getting grazed during masking.
 */
function expandPolygonOutward(poly: Point[], padPx: number, w: number, h: number): Point[] {
  if (padPx <= 0 || poly.length < 3) return poly;
  let cx = 0;
  let cy = 0;
  for (const p of poly) {
    cx += p.x;
    cy += p.y;
  }
  cx /= poly.length;
  cy /= poly.length;

  return poly.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return clampPoint({
      x: (p.x + (dx / len) * padPx) / w,
      y: (p.y + (dy / len) * padPx) / h,
    });
  });
}

export function extractPolygonFromBinaryMask(
  mask: Uint8Array,
  w: number,
  h: number,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  simplifyEpsilon: number,
  padPx: number
): Point[] | null {
  const labels = new Int32Array(w * h);
  for (let y = bbox.y0; y <= bbox.y1; y++) {
    const row = y * w;
    for (let x = bbox.x0; x <= bbox.x1; x++) {
      if (mask[row + x] === 1) labels[row + x] = 1;
    }
  }
  const contour = traceOuterContourFromLabels(labels, w, h, 1, bbox);
  if (contour.length < 3) return null;
  const simplified = simplifyRDP(contour, simplifyEpsilon, true);
  if (simplified.length < 3) return null;
  return expandPolygonOutward(simplified, padPx, w, h);
}

/**
 * Attempts to match an isolated PDF panel-label hint (e.g., "A", "b") located
 * inside the top-left corner of each detected region.
 */
function matchPanelLabelHint(
  panel: PanelRegion,
  hints: TextBlockHint[]
): string | null {
  const labelHints = hints.filter((h) => h.isPanelLabel);
  if (labelHints.length === 0) return null;
  const bbox = getPolygonsBBox(panel.polygons);
  const candidates = labelHints.filter((h) => {
    const cx = h.x + h.w * 0.5;
    const cy = h.y + h.h * 0.5;
    return (
      cx >= bbox.x - 0.01 &&
      cx <= bbox.x + Math.min(0.14, bbox.w * 0.45) &&
      cy >= bbox.y - 0.01 &&
      cy <= bbox.y + Math.min(0.14, bbox.h * 0.4)
    );
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.y + a.x - (b.y + b.x));
  const raw = candidates[0].text.trim().replace(/[().:\[\]]/g, '');
  return raw || null;
}

export interface DetectionResult {
  panels: PanelRegion[];
  bgRgb: [number, number, number];
  isDark: boolean;
}

/**
 * Main automatic scientific figure & sub-panel segmentation pipeline.
 * Produces polygonal (non-rectangular) contours by default and optionally splits
 * composite figures along stepped/curved whitespace seams.
 */
export function detectPanels(
  image: AnalysisImage,
  options: DetectionOptions,
  textHints: TextBlockHint[] = [],
  prefix = 'Fig1'
): DetectionResult {
  const { data, width: w, height: h } = image;
  const bg = estimateBackgroundRGB(data, w, h, options.bgMode);

  const rawFg = computeForegroundMask(
    data,
    w,
    h,
    bg.rgb,
    textHints,
    options.ignoreBodyText
  );
  const cleanFg = despeckleMask(rawFg, w, h);

  const dilateR = Math.max(2, Math.round(options.gapBridge));
  const erodeR = Math.max(0, Math.round(dilateR * 0.45));
  const closed = morphErodeSeparable(
    morphDilateSeparable(cleanFg, w, h, dilateR, dilateR),
    w,
    h,
    erodeR,
    erodeR
  );

  const { labels, components } = labelConnectedComponents(closed, w, h);
  const minAreaPx = Math.max(80, Math.round((w * h * options.minAreaPct) / 100));

  const panels: PanelRegion[] = [];

  for (const comp of components) {
    if (comp.area < minAreaPx) continue;
    // Ignore thin page-spanning divider lines / borders
    const bw = comp.x1 - comp.x0 + 1;
    const bh = comp.y1 - comp.y0 + 1;
    if (bw < 12 || bh < 12) continue;
    const aspect = bw / bh;
    if (aspect > 20 || aspect < 0.05) continue;

    // Ignore near-full-page empty frame borders
    const fillsAlmostAll = bw > w * 0.96 && bh > h * 0.96;
    if (fillsAlmostAll) {
      let fgInside = 0;
      for (let i = 0; i < w * h; i++) if (cleanFg[i] === 1) fgInside++;
      if (fgInside < w * h * 0.04) continue;
    }

    const compMask = new Uint8Array(w * h);
    for (let y = comp.y0; y <= comp.y1; y++) {
      const row = y * w;
      for (let x = comp.x0; x <= comp.x1; x++) {
        if (labels[row + x] === comp.id) compMask[row + x] = 1;
      }
    }

    const subMasks = options.autoSplitSeams
      ? recursiveWhitespaceSeamSplit(
          cleanFg,
          compMask,
          w,
          h,
          { x0: comp.x0, y0: comp.y0, x1: comp.x1, y1: comp.y1 },
          minAreaPx
        )
      : [
          {
            mask: compMask,
            bbox: { x0: comp.x0, y0: comp.y0, x1: comp.x1, y1: comp.y1 },
            area: comp.area,
          },
        ];

    for (const sub of subMasks) {
      if (options.contourMode === 'rect') {
        const pad = 2;
        const x0 = Math.max(0, sub.bbox.x0 - pad) / w;
        const y0 = Math.max(0, sub.bbox.y0 - pad) / h;
        const x1 = Math.min(w, sub.bbox.x1 + 1 + pad) / w;
        const y1 = Math.min(h, sub.bbox.y1 + 1 + pad) / h;
        panels.push({
          id: createId('p'),
          name: '',
          kind: 'rect',
          polygons: [rectToPolygon(x0, y0, x1 - x0, y1 - y0)],
          holes: [],
          color: '',
          source: 'auto',
        });
      } else {
        const poly = extractPolygonFromBinaryMask(
          sub.mask,
          w,
          h,
          sub.bbox,
          options.simplifyEpsilon,
          2.5
        );
        if (!poly) continue;
        panels.push({
          id: createId('p'),
          name: '',
          kind: 'polygon',
          polygons: [poly],
          holes: [],
          color: '',
          source: 'auto',
        });
      }
    }
  }

  const sorted = sortPanelsReadingOrder(panels);
  const usedNames = new Set<string>();

  const named = sorted.map((panel, idx) => {
    const matchedLabel = matchPanelLabelHint(panel, textHints);
    const defaultSuffix = String.fromCharCode(65 + (idx % 26)) + (idx >= 26 ? Math.floor(idx / 26) : '');
    let candidate = matchedLabel ? `${prefix}${matchedLabel}` : `${prefix}${defaultSuffix}`;
    if (usedNames.has(candidate.toLowerCase())) {
      candidate = `${prefix}${defaultSuffix}`;
    }
    usedNames.add(candidate.toLowerCase());
    return {
      ...panel,
      name: candidate,
      color: pickPanelColor(idx),
    };
  });

  return { panels: named, bgRgb: bg.rgb, isDark: bg.isDark };
}
