import { describe, expect, it } from 'vitest';
import type { AnalysisImage } from '../types/project.ts';
import { DEFAULT_DETECTION_OPTIONS } from '../types/project.ts';
import { rectToPolygon } from '../geometry/polygonOps.ts';
import { detectPanels } from './segmentation.ts';
import { seededWatershedSplit, shrinkWrapPanel } from './interactive.ts';

function createBuffer(w: number, h: number, fill: [number, number, number]): AnalysisImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { data, width: w, height: h };
}

function paintRect(
  img: AnalysisImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: [number, number, number]
): void {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
      const o = (y * img.width + x) * 4;
      img.data[o] = rgb[0];
      img.data[o + 1] = rgb[1];
      img.data[o + 2] = rgb[2];
    }
  }
}

describe('vision segmentation', () => {
  it('detects multiple separated panels on a light page as polygons', () => {
    const img = createBuffer(400, 300, [255, 255, 255]);
    paintRect(img, 30, 30, 170, 140, [30, 100, 220]);
    paintRect(img, 220, 30, 370, 140, [220, 60, 80]);
    paintRect(img, 30, 175, 360, 270, [20, 160, 110]);

    const res = detectPanels(img, { ...DEFAULT_DETECTION_OPTIONS, gapBridge: 6 }, [], 'Fig1');
    expect(res.isDark).toBe(false);
    expect(res.panels.length).toBe(3);
    expect(res.panels[0].kind).toBe('polygon');
    expect(res.panels.map((p) => p.name)).toEqual(['Fig1A', 'Fig1B', 'Fig1C']);
  });

  it('detects bright fluorescence panels on a dark background', () => {
    const img = createBuffer(400, 260, [8, 10, 14]);
    paintRect(img, 30, 40, 175, 210, [40, 220, 120]);
    paintRect(img, 220, 40, 365, 210, [230, 80, 220]);

    const res = detectPanels(img, { ...DEFAULT_DETECTION_OPTIONS, gapBridge: 6 }, [], 'Fig2');
    expect(res.isDark).toBe(true);
    expect(res.panels.length).toBe(2);
  });

  it('shrink-wraps a loose rectangle tightly to the ink inside it', () => {
    const img = createBuffer(300, 200, [255, 255, 255]);
    paintRect(img, 100, 60, 180, 130, [20, 20, 20]);

    const loose = {
      id: 'p1',
      name: 'Fig1A',
      kind: 'rect' as const,
      polygons: [rectToPolygon(0.1, 0.1, 0.8, 0.8)],
      holes: [],
      color: '#38bdf8',
      source: 'manual' as const,
    };

    const tight = shrinkWrapPanel(img, loose, 'light', 2);
    const xs = tight.polygons[0].map((p) => p.x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    expect(minX).toBeGreaterThan(0.3);
    expect(maxX).toBeLessThan(0.65);
  });

  it('splits two touching regions using seeded watershed strokes', () => {
    const img = createBuffer(300, 200, [255, 255, 255]);
    paintRect(img, 40, 40, 148, 160, [30, 90, 200]);
    paintRect(img, 152, 40, 260, 160, [200, 60, 60]);

    const result = seededWatershedSplit(
      img,
      [
        { label: 1, points: [{ x: 0.25, y: 0.5 }, { x: 0.35, y: 0.5 }], radius: 0.02 },
        { label: 2, points: [{ x: 0.65, y: 0.5 }, { x: 0.75, y: 0.5 }], radius: 0.02 },
      ],
      null,
      'light',
      0
    );
    expect(result).not.toBeNull();
    expect(result!.length).toBe(2);
  });
});
