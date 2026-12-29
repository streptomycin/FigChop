import type { PanelRegion, Point, Rect } from '../types/project.ts';
import { createId } from '../types/project.ts';

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function clampPoint(pt: Point): Point {
  return { x: clamp01(pt.x), y: clamp01(pt.y) };
}

export function rectToPolygon(x: number, y: number, w: number, h: number): Point[] {
  const x0 = clamp01(Math.min(x, x + w));
  const y0 = clamp01(Math.min(y, y + h));
  const x1 = clamp01(Math.max(x, x + w));
  const y1 = clamp01(Math.max(y, y + h));
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

export function getPolygonBBox(poly: Point[]): Rect {
  if (poly.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
}

export function getPolygonsBBox(polygons: Point[][]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of polygons) {
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
}

export function polygonArea(poly: Point[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function panelArea(panel: PanelRegion): number {
  const outer = panel.polygons.reduce((acc, poly) => acc + polygonArea(poly), 0);
  const holes = panel.holes.reduce((acc, poly) => acc + polygonArea(poly), 0);
  return Math.max(0, outer - holes);
}

export function pointInPolygon(pt: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersects =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInPanel(pt: Point, panel: PanelRegion): boolean {
  let inOuter = false;
  for (const poly of panel.polygons) {
    if (pointInPolygon(pt, poly)) {
      inOuter = true;
      break;
    }
  }
  if (!inOuter) return false;
  for (const hole of panel.holes) {
    if (pointInPolygon(pt, hole)) return false;
  }
  return true;
}

export function perpendicularDistance(pt: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(pt.x - a.x, pt.y - a.y);
  let t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
}

function rdpOpen(pts: Point[], epsilon: number): Point[] {
  if (pts.length <= 2) return pts.slice();
  let maxDist = 0;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpendicularDistance(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpOpen(pts.slice(0, maxIdx + 1), epsilon);
    const right = rdpOpen(pts.slice(maxIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/**
 * Ramer-Douglas-Peucker simplification for open polylines or closed polygons.
 */
export function simplifyRDP(pts: Point[], epsilon: number, closed = true): Point[] {
  if (pts.length <= (closed ? 3 : 2) || epsilon <= 0) return pts.slice();
  if (!closed) return rdpOpen(pts, epsilon);

  // Split closed ring at the two farthest points for stable simplification
  let maxDist = -1;
  let idxA = 0;
  let idxB = Math.floor(pts.length / 2);
  const sampleStep = Math.max(1, Math.floor(pts.length / 64));
  for (let i = 0; i < pts.length; i += sampleStep) {
    for (let j = i + 1; j < pts.length; j += sampleStep) {
      const dx = pts[i].x - pts[j].x;
      const dy = pts[i].y - pts[j].y;
      const d = dx * dx + dy * dy;
      if (d > maxDist) {
        maxDist = d;
        idxA = i;
        idxB = j;
      }
    }
  }
  if (idxA === idxB) return pts.slice(0, 3);

  const path1: Point[] = [];
  for (let i = idxA; ; i = (i + 1) % pts.length) {
    path1.push(pts[i]);
    if (i === idxB) break;
  }
  const path2: Point[] = [];
  for (let i = idxB; ; i = (i + 1) % pts.length) {
    path2.push(pts[i]);
    if (i === idxA) break;
  }

  const s1 = rdpOpen(path1, epsilon);
  const s2 = rdpOpen(path2, epsilon);
  const combined = s1.slice(0, -1).concat(s2.slice(0, -1));
  return combined.length >= 3 ? combined : pts.slice(0, 3);
}

/**
 * Row-clustered reading-order sort (top-to-bottom, left-to-right).
 * Two panels belong to the same row when their vertical intervals overlap
 * by more than 40% of the shorter panel's height.
 */
export function sortPanelsReadingOrder(panels: PanelRegion[]): PanelRegion[] {
  if (panels.length <= 1) return panels.slice();

  const items = panels.map((panel) => ({
    panel,
    bbox: getPolygonsBBox(panel.polygons),
  }));

  items.sort((a, b) => a.bbox.y + a.bbox.h * 0.5 - (b.bbox.y + b.bbox.h * 0.5));

  const rows: Array<typeof items> = [];
  for (const item of items) {
    const aTop = item.bbox.y;
    const aBot = item.bbox.y + item.bbox.h;
    let placed = false;

    for (const row of rows) {
      const refTop = Math.min(...row.map((r) => r.bbox.y));
      const refBot = Math.max(...row.map((r) => r.bbox.y + r.bbox.h));
      const overlap = Math.min(aBot, refBot) - Math.max(aTop, refTop);
      const minH = Math.max(1e-5, Math.min(item.bbox.h, refBot - refTop));
      if (overlap > 0.4 * minH) {
        row.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) rows.push([item]);
  }

  rows.sort((ra, rb) => {
    const topA = Math.min(...ra.map((r) => r.bbox.y));
    const topB = Math.min(...rb.map((r) => r.bbox.y));
    return topA - topB;
  });

  const sorted: PanelRegion[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.bbox.x - b.bbox.x);
    for (const item of row) sorted.push(item.panel);
  }
  return sorted;
}

export function translatePanel(panel: PanelRegion, dx: number, dy: number): PanelRegion {
  const bbox = getPolygonsBBox(panel.polygons);
  const clampedDx = Math.max(-bbox.x, Math.min(1 - (bbox.x + bbox.w), dx));
  const clampedDy = Math.max(-bbox.y, Math.min(1 - (bbox.y + bbox.h), dy));
  return {
    ...panel,
    polygons: panel.polygons.map((poly) =>
      poly.map((p) => ({ x: p.x + clampedDx, y: p.y + clampedDy }))
    ),
    holes: panel.holes.map((hole) =>
      hole.map((p) => ({ x: p.x + clampedDx, y: p.y + clampedDy }))
    ),
  };
}

export function moveVertex(
  panel: PanelRegion,
  polyIndex: number,
  vertexIndex: number,
  pos: Point,
  isHole = false
): PanelRegion {
  const pt = clampPoint(pos);
  const key = isHole ? 'holes' : 'polygons';
  const list = panel[key].map((poly, pi) =>
    pi === polyIndex
      ? poly.map((v, vi) => (vi === vertexIndex ? pt : v))
      : poly
  );
  return { ...panel, [key]: list };
}

export function insertVertexOnEdge(
  panel: PanelRegion,
  polyIndex: number,
  edgeIndex: number,
  pos: Point,
  isHole = false
): PanelRegion {
  const pt = clampPoint(pos);
  const key = isHole ? 'holes' : 'polygons';
  const list = panel[key].map((poly, pi) => {
    if (pi !== polyIndex) return poly;
    const next = poly.slice();
    next.splice(edgeIndex + 1, 0, pt);
    return next;
  });
  return { ...panel, kind: 'polygon', [key]: list };
}

export function deleteVertex(
  panel: PanelRegion,
  polyIndex: number,
  vertexIndex: number,
  isHole = false
): PanelRegion {
  const key = isHole ? 'holes' : 'polygons';
  const target = panel[key][polyIndex];
  if (!target) return panel;
  if (target.length <= 3) {
    if (isHole) {
      return { ...panel, [key]: panel.holes.filter((_, pi) => pi !== polyIndex) };
    }
    if (panel.polygons.length > 1) {
      return { ...panel, polygons: panel.polygons.filter((_, pi) => pi !== polyIndex) };
    }
    return panel;
  }
  const list = panel[key].map((poly, pi) =>
    pi === polyIndex ? poly.filter((_, vi) => vi !== vertexIndex) : poly
  );
  return { ...panel, kind: 'polygon', [key]: list };
}

/**
 * Removes an edge (edgeIndex -> next) by collapsing its two endpoints into their midpoint.
 * Drops a hole or extra sub-polygon if collapsing would leave fewer than 3 vertices.
 */
export function collapseEdge(
  panel: PanelRegion,
  polyIndex: number,
  edgeIndex: number,
  isHole = false
): PanelRegion {
  const key = isHole ? 'holes' : 'polygons';
  const target = panel[key][polyIndex];
  if (!target || edgeIndex < 0 || edgeIndex >= target.length) return panel;
  if (target.length <= 3) {
    if (isHole) {
      return { ...panel, holes: panel.holes.filter((_, pi) => pi !== polyIndex) };
    }
    if (panel.polygons.length > 1) {
      return { ...panel, polygons: panel.polygons.filter((_, pi) => pi !== polyIndex) };
    }
    return panel;
  }

  const nextIdx = (edgeIndex + 1) % target.length;
  const a = target[edgeIndex];
  const b = target[nextIdx];
  const mid = clampPoint({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });

  let nextPoly: Point[];
  if (edgeIndex < nextIdx) {
    nextPoly = target.slice();
    nextPoly.splice(edgeIndex, 2, mid);
  } else {
    // Wrap-around edge connecting last vertex back to index 0
    nextPoly = [mid, ...target.slice(1, edgeIndex)];
  }

  const list = panel[key].map((poly, pi) => (pi === polyIndex ? nextPoly : poly));
  return { ...panel, kind: 'polygon', [key]: list };
}

export function mergePanels(panels: PanelRegion[]): PanelRegion | null {
  if (panels.length === 0) return null;
  if (panels.length === 1) return panels[0];
  const base = panels[0];
  const polygons: Point[][] = [];
  const holes: Point[][] = [];
  for (const p of panels) {
    for (const poly of p.polygons) polygons.push(poly.map((pt) => ({ ...pt })));
    for (const hole of p.holes) holes.push(hole.map((pt) => ({ ...pt })));
  }
  return {
    id: createId('p'),
    name: base.name,
    kind: 'polygon',
    polygons,
    holes,
    color: base.color,
    source: 'manual',
  };
}

/**
 * Moore-Neighbor outer contour tracer for a binary component label grid.
 */
export function traceOuterContourFromLabels(
  labels: Int32Array,
  w: number,
  h: number,
  compId: number,
  bbox?: { x0: number; y0: number; x1: number; y1: number }
): Point[] {
  const x0 = bbox ? Math.max(0, bbox.x0) : 0;
  const y0 = bbox ? Math.max(0, bbox.y0) : 0;
  const x1 = bbox ? Math.min(w - 1, bbox.x1) : w - 1;
  const y1 = bbox ? Math.min(h - 1, bbox.y1) : h - 1;

  let startX = -1;
  let startY = -1;
  outer: for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      if (labels[row + x] === compId) {
        startX = x;
        startY = y;
        break outer;
      }
    }
  }
  if (startX === -1) return [];

  // 8-neighbors clockwise starting from West (-1, 0)
  const dx = [-1, -1, 0, 1, 1, 1, 0, -1];
  const dy = [0, -1, -1, -1, 0, 1, 1, 1];

  const isComp = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === compId;

  const contour: Point[] = [];
  let cx = startX;
  let cy = startY;
  let backDir = 0; // arrived from West (guaranteed empty since leftmost top pixel)
  const maxSteps = Math.max(64, (x1 - x0 + y1 - y0 + 4) * 8);

  let firstStepX = -1;
  let firstStepY = -1;

  for (let step = 0; step < maxSteps; step++) {
    contour.push({ x: cx, y: cy });

    let foundDir = -1;
    for (let i = 1; i <= 8; i++) {
      const dir = (backDir + i) & 7;
      const nx = cx + dx[dir];
      const ny = cy + dy[dir];
      if (isComp(nx, ny)) {
        foundDir = dir;
        break;
      }
    }

    if (foundDir === -1) break; // isolated single pixel

    const nx = cx + dx[foundDir];
    const ny = cy + dy[foundDir];

    if (step === 0) {
      firstStepX = nx;
      firstStepY = ny;
    } else if (cx === startX && cy === startY && nx === firstStepX && ny === firstStepY) {
      contour.pop();
      break;
    }

    cx = nx;
    cy = ny;
    // Direction pointing back to the pixel we just came from
    backDir = (foundDir + 4) & 7;

    if (cx === startX && cy === startY && step > 1 && firstStepX === -1) break;
  }

  return contour;
}

function rasterizePolygonScanline(
  mask: Uint8Array,
  w: number,
  h: number,
  poly: Point[],
  value: number,
  toggle = false
): void {
  if (poly.length < 3) return;
  let minY = h;
  let maxY = -1;
  for (const p of poly) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(h - 1, Math.ceil(maxY));
  const intersections: number[] = [];

  for (let y = yStart; y <= yEnd; y++) {
    const sy = y + 0.5;
    intersections.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i].y;
      const yj = poly[j].y;
      if ((yi <= sy && yj > sy) || (yj <= sy && yi > sy)) {
        const t = (sy - yi) / (yj - yi);
        intersections.push(poly[i].x + t * (poly[j].x - poly[i].x));
      }
    }
    intersections.sort((a, b) => a - b);
    const row = y * w;
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const xs = Math.max(0, Math.ceil(intersections[k] - 0.5));
      const xe = Math.min(w - 1, Math.floor(intersections[k + 1] - 0.5));
      if (toggle) {
        for (let x = xs; x <= xe; x++) mask[row + x] ^= 1;
      } else {
        for (let x = xs; x <= xe; x++) mask[row + x] = value;
      }
    }
  }
}

function drawThickLine(
  mask: Uint8Array,
  w: number,
  h: number,
  a: Point,
  b: Point,
  radius: number,
  value: number
): void {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(dist * 2));
  const r2 = radius * radius;
  const rCeil = Math.ceil(radius);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    const cx = Math.round(px);
    const cy = Math.round(py);
    for (let dy = -rCeil; dy <= rCeil; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -rCeil; dx <= rCeil; dx++) {
        if (dx * dx + dy * dy > r2) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= w) continue;
        mask[ny * w + nx] = value;
      }
    }
  }
}

/**
 * Simple 4-connected labeling for polygon mask splitting.
 */
function label4Connected(mask: Uint8Array, w: number, h: number): {
  labels: Int32Array;
  counts: number[];
  bboxes: Array<{ x0: number; y0: number; x1: number; y1: number }>;
} {
  const labels = new Int32Array(w * h);
  const counts: number[] = [0];
  const bboxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [
    { x0: 0, y0: 0, x1: 0, y1: 0 },
  ];
  const stack: number[] = [];
  let nextLabel = 1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (mask[idx] === 1 && labels[idx] === 0) {
        const id = nextLabel++;
        let count = 0;
        let x0 = x;
        let y0 = y;
        let x1 = x;
        let y1 = y;
        stack.push(idx);
        labels[idx] = id;

        while (stack.length > 0) {
          const cur = stack.pop()!;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          count++;
          if (cx < x0) x0 = cx;
          if (cx > x1) x1 = cx;
          if (cy < y0) y0 = cy;
          if (cy > y1) y1 = cy;

          if (cx > 0 && mask[cur - 1] === 1 && labels[cur - 1] === 0) {
            labels[cur - 1] = id;
            stack.push(cur - 1);
          }
          if (cx < w - 1 && mask[cur + 1] === 1 && labels[cur + 1] === 0) {
            labels[cur + 1] = id;
            stack.push(cur + 1);
          }
          if (cy > 0 && mask[cur - w] === 1 && labels[cur - w] === 0) {
            labels[cur - w] = id;
            stack.push(cur - w);
          }
          if (cy < h - 1 && mask[cur + w] === 1 && labels[cur + w] === 0) {
            labels[cur + w] = id;
            stack.push(cur + w);
          }
        }
        counts.push(count);
        bboxes.push({ x0, y0, x1, y1 });
      }
    }
  }
  return { labels, counts, bboxes };
}

/**
 * Splits a PanelRegion using an arbitrary straight or multi-segment polyline.
 * Returns null if the polyline does not split the panel into at least 2 parts.
 */
export function splitPanelWithPolyline(
  panel: PanelRegion,
  polyline: Point[],
  nextColor?: string
): PanelRegion[] | null {
  if (polyline.length < 2) return null;
  const bbox = getPolygonsBBox(panel.polygons);
  if (bbox.w < 1e-4 || bbox.h < 1e-4) return null;

  // Fast exact rectangle split for straight horizontal or vertical cuts
  if (
    panel.kind === 'rect' &&
    panel.holes.length === 0 &&
    panel.polygons.length === 1 &&
    polyline.length === 2
  ) {
    const [a, b] = polyline;
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const horiz = dy < Math.max(0.004, bbox.h * 0.03) && dx > 0.02;
    const vert = dx < Math.max(0.004, bbox.w * 0.03) && dy > 0.02;

    if (horiz) {
      const cutY = (a.y + b.y) * 0.5;
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      if (
        cutY > bbox.y + bbox.h * 0.04 &&
        cutY < bbox.y + bbox.h * 0.96 &&
        minX <= bbox.x + bbox.w * 0.08 &&
        maxX >= bbox.x + bbox.w * 0.92
      ) {
        return [
          {
            ...panel,
            id: createId('p'),
            polygons: [rectToPolygon(bbox.x, bbox.y, bbox.w, cutY - bbox.y)],
          },
          {
            ...panel,
            id: createId('p'),
            name: `${panel.name}_2`,
            color: nextColor ?? panel.color,
            polygons: [rectToPolygon(bbox.x, cutY, bbox.w, bbox.y + bbox.h - cutY)],
          },
        ];
      }
    }

    if (vert) {
      const cutX = (a.x + b.x) * 0.5;
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      if (
        cutX > bbox.x + bbox.w * 0.04 &&
        cutX < bbox.x + bbox.w * 0.96 &&
        minY <= bbox.y + bbox.h * 0.08 &&
        maxY >= bbox.y + bbox.h * 0.92
      ) {
        return [
          {
            ...panel,
            id: createId('p'),
            polygons: [rectToPolygon(bbox.x, bbox.y, cutX - bbox.x, bbox.h)],
          },
          {
            ...panel,
            id: createId('p'),
            name: `${panel.name}_2`,
            color: nextColor ?? panel.color,
            polygons: [rectToPolygon(cutX, bbox.y, bbox.x + bbox.w - cutX, bbox.h)],
          },
        ];
      }
    }
  }

  // General raster-based split supporting concave polygons, holes, and curved polylines
  const maxDim = 420;
  const pad = 6;
  const aspect = bbox.w / bbox.h;
  const innerW = aspect >= 1 ? maxDim : Math.max(48, Math.round(maxDim * aspect));
  const innerH = aspect >= 1 ? Math.max(48, Math.round(maxDim / aspect)) : maxDim;
  const w = innerW + pad * 2;
  const h = innerH + pad * 2;

  const toGrid = (pt: Point): Point => ({
    x: pad + ((pt.x - bbox.x) / bbox.w) * innerW,
    y: pad + ((pt.y - bbox.y) / bbox.h) * innerH,
  });

  const fromGrid = (pt: Point): Point =>
    clampPoint({
      x: bbox.x + ((pt.x - pad) / innerW) * bbox.w,
      y: bbox.y + ((pt.y - pad) / innerH) * bbox.h,
    });

  const mask = new Uint8Array(w * h);
  for (const poly of panel.polygons) {
    rasterizePolygonScanline(mask, w, h, poly.map(toGrid), 1, false);
  }
  for (const hole of panel.holes) {
    rasterizePolygonScanline(mask, w, h, hole.map(toGrid), 0, false);
  }

  let totalPixels = 0;
  for (let i = 0; i < mask.length; i++) totalPixels += mask[i];
  if (totalPixels < 20) return null;

  // Slightly extend polyline endpoints so near-edge cuts cleanly sever the boundary
  const gridLine = polyline.map(toGrid);
  if (gridLine.length >= 2) {
    const ext = 24;
    const p0 = gridLine[0];
    const p1 = gridLine[1];
    const l0 = Math.hypot(p0.x - p1.x, p0.y - p1.y) || 1;
    gridLine[0] = { x: p0.x + ((p0.x - p1.x) / l0) * ext, y: p0.y + ((p0.y - p1.y) / l0) * ext };

    const pn = gridLine[gridLine.length - 1];
    const pm = gridLine[gridLine.length - 2];
    const ln = Math.hypot(pn.x - pm.x, pn.y - pm.y) || 1;
    gridLine[gridLine.length - 1] = {
      x: pn.x + ((pn.x - pm.x) / ln) * ext,
      y: pn.y + ((pn.y - pm.y) / ln) * ext,
    };
  }

  for (let i = 0; i < gridLine.length - 1; i++) {
    drawThickLine(mask, w, h, gridLine[i], gridLine[i + 1], 1.3, 0);
  }

  const { labels, counts, bboxes } = label4Connected(mask, w, h);
  const minComp = Math.max(12, Math.floor(totalPixels * 0.02));
  const significantIds: number[] = [];
  for (let id = 1; id < counts.length; id++) {
    if (counts[id] >= minComp) significantIds.push(id);
  }
  if (significantIds.length < 2) return null;

  // Restore half-pixel seam thickness by expanding each component 1px inside the cut gap
  const result: PanelRegion[] = [];
  for (let idx = 0; idx < significantIds.length; idx++) {
    const id = significantIds[idx];
    const rawContour = traceOuterContourFromLabels(labels, w, h, id, bboxes[id]);
    if (rawContour.length < 3) continue;
    const simplified = simplifyRDP(rawContour, 1.4, true).map(fromGrid);
    if (simplified.length < 3) continue;

    result.push({
      id: createId('p'),
      name: idx === 0 ? panel.name : `${panel.name}_${idx + 1}`,
      kind: 'polygon',
      polygons: [simplified],
      holes: [],
      color: idx === 0 ? panel.color : nextColor ?? panel.color,
      source: 'manual',
    });
  }

  if (result.length < 2) return null;
  return sortPanelsReadingOrder(result);
}

/**
 * Checks if a rectangle is axis-aligned and returns its Rect, or null.
 */
export function panelToRect(panel: PanelRegion): Rect | null {
  if (panel.kind !== 'rect' || panel.polygons.length !== 1 || panel.polygons[0].length !== 4) {
    return null;
  }
  return getPolygonsBBox(panel.polygons);
}

/**
 * Converts a rectangular panel into an editable polygon with 4 (or more) vertices.
 */
export function convertPanelToPolygon(panel: PanelRegion): PanelRegion {
  if (panel.kind === 'polygon') return panel;
  return { ...panel, kind: 'polygon' };
}

/**
 * Converts a polygon panel into its axis-aligned bounding rectangle.
 */
export function convertPanelToRect(panel: PanelRegion): PanelRegion {
  const bbox = getPolygonsBBox(panel.polygons);
  return {
    ...panel,
    kind: 'rect',
    polygons: [rectToPolygon(bbox.x, bbox.y, bbox.w, bbox.h)],
    holes: [],
  };
}

/**
 * Adds a cutout exclusion hole to a panel.
 */
export function addHoleToPanel(panel: PanelRegion, hole: Point[]): PanelRegion {
  if (hole.length < 3) return panel;
  return {
    ...panel,
    kind: 'polygon',
    holes: [...panel.holes, hole.map(clampPoint)],
  };
}
