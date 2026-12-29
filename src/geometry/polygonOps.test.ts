import { describe, expect, it } from 'vitest';
import {
  addHoleToPanel,
  collapseEdge,
  deleteVertex,
  mergePanels,
  pointInPanel,
  pointInPolygon,
  rectToPolygon,
  sortPanelsReadingOrder,
  splitPanelWithPolyline,
} from './polygonOps.ts';
import type { PanelRegion } from '../types/project.ts';

function makeRectPanel(id: string, name: string, x: number, y: number, w: number, h: number): PanelRegion {
  return {
    id,
    name,
    kind: 'rect',
    polygons: [rectToPolygon(x, y, w, h)],
    holes: [],
    color: '#38bdf8',
    source: 'manual',
  };
}

describe('polygonOps', () => {
  it('checks point-in-polygon including concave L-shape', () => {
    const lShape = [
      { x: 0.1, y: 0.1 },
      { x: 0.5, y: 0.1 },
      { x: 0.5, y: 0.3 },
      { x: 0.3, y: 0.3 },
      { x: 0.3, y: 0.6 },
      { x: 0.1, y: 0.6 },
    ];
    expect(pointInPolygon({ x: 0.2, y: 0.2 }, lShape)).toBe(true);
    expect(pointInPolygon({ x: 0.2, y: 0.5 }, lShape)).toBe(true);
    expect(pointInPolygon({ x: 0.45, y: 0.2 }, lShape)).toBe(true);
    expect(pointInPolygon({ x: 0.45, y: 0.45 }, lShape)).toBe(false);
  });

  it('respects cutout holes in pointInPanel', () => {
    const base = makeRectPanel('p1', 'Fig1A', 0.1, 0.1, 0.4, 0.4);
    const withHole = addHoleToPanel(base, rectToPolygon(0.2, 0.2, 0.2, 0.2));
    expect(pointInPanel({ x: 0.15, y: 0.15 }, withHole)).toBe(true);
    expect(pointInPanel({ x: 0.3, y: 0.3 }, withHole)).toBe(false);
  });

  it('sorts staggered multi-row panels in reading order', () => {
    const pD = makeRectPanel('d', 'D', 0.55, 0.58, 0.35, 0.3);
    const pB = makeRectPanel('b', 'B', 0.55, 0.12, 0.35, 0.32);
    const pC = makeRectPanel('c', 'C', 0.08, 0.55, 0.36, 0.32);
    const pA = makeRectPanel('a', 'A', 0.08, 0.10, 0.36, 0.34);
    const sorted = sortPanelsReadingOrder([pD, pB, pC, pA]);
    expect(sorted.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('splits a rectangle exactly with a vertical knife line', () => {
    const p = makeRectPanel('p1', 'Fig1A', 0.1, 0.1, 0.8, 0.4);
    const pieces = splitPanelWithPolyline(
      p,
      [
        { x: 0.5, y: 0.05 },
        { x: 0.5, y: 0.55 },
      ],
      '#34d399'
    );
    expect(pieces).not.toBeNull();
    expect(pieces!.length).toBe(2);
    expect(pieces![0].kind).toBe('rect');
    expect(pieces![1].kind).toBe('rect');
  });

  it('splits a concave L-shaped polygon with a stepped polyline', () => {
    const lPanel: PanelRegion = {
      id: 'l1',
      name: 'Fig2',
      kind: 'polygon',
      polygons: [
        [
          { x: 0.1, y: 0.1 },
          { x: 0.7, y: 0.1 },
          { x: 0.7, y: 0.35 },
          { x: 0.45, y: 0.35 },
          { x: 0.45, y: 0.8 },
          { x: 0.1, y: 0.8 },
        ],
      ],
      holes: [],
      color: '#38bdf8',
      source: 'auto',
    };
    const pieces = splitPanelWithPolyline(
      lPanel,
      [
        { x: 0.05, y: 0.4 },
        { x: 0.35, y: 0.4 },
        { x: 0.48, y: 0.05 },
      ],
      '#fbbf24'
    );
    expect(pieces).not.toBeNull();
    expect(pieces!.length).toBe(2);
  });

  it('merges multiple panels into one compound union region', () => {
    const a = makeRectPanel('a', 'Fig1A', 0.1, 0.1, 0.2, 0.2);
    const b = makeRectPanel('b', 'legend', 0.35, 0.1, 0.1, 0.15);
    const merged = mergePanels([a, b]);
    expect(merged).not.toBeNull();
    expect(merged!.polygons.length).toBe(2);
    expect(merged!.name).toBe('Fig1A');
  });

  it('deletes vertices, enforces 3-vertex floor on outer polygon, and removes <=3-vertex hole', () => {
    const poly: PanelRegion = {
      id: 'p_del',
      name: 'Poly',
      kind: 'polygon',
      polygons: [
        [
          { x: 0.1, y: 0.1 },
          { x: 0.5, y: 0.1 },
          { x: 0.5, y: 0.5 },
          { x: 0.1, y: 0.5 },
        ],
      ],
      holes: [],
      color: '#38bdf8',
      source: 'manual',
    };

    const tri = deleteVertex(poly, 0, 1, false);
    expect(tri.polygons[0].length).toBe(3);
    expect(tri.polygons[0]).toEqual([
      { x: 0.1, y: 0.1 },
      { x: 0.5, y: 0.5 },
      { x: 0.1, y: 0.5 },
    ]);

    // Outer single polygon keeps minimum 3 vertices
    const floored = deleteVertex(tri, 0, 0, false);
    expect(floored.polygons[0].length).toBe(3);

    // Deleting a vertex on a 3-vertex hole removes the hole entirely
    const withTriHole = addHoleToPanel(poly, [
      { x: 0.2, y: 0.2 },
      { x: 0.3, y: 0.2 },
      { x: 0.25, y: 0.3 },
    ]);
    expect(withTriHole.holes.length).toBe(1);
    const holeRemoved = deleteVertex(withTriHole, 0, 0, true);
    expect(holeRemoved.holes.length).toBe(0);
  });

  it('collapses edges into their midpoint including wrap-around edge and respects 3-vertex floor', () => {
    const pent: PanelRegion = {
      id: 'p_pent',
      name: 'Pent',
      kind: 'polygon',
      polygons: [
        [
          { x: 0.1, y: 0.1 },
          { x: 0.3, y: 0.1 },
          { x: 0.5, y: 0.3 },
          { x: 0.4, y: 0.6 },
          { x: 0.1, y: 0.6 },
        ],
      ],
      holes: [],
      color: '#38bdf8',
      source: 'manual',
    };

    const quad = collapseEdge(pent, 0, 0, false);
    expect(quad.polygons[0].length).toBe(4);
    expect(quad.polygons[0][0].x).toBeCloseTo(0.2);
    expect(quad.polygons[0][0].y).toBeCloseTo(0.1);

    // Wrap-around last edge (index 3 -> index 0)
    const tri = collapseEdge(quad, 0, 3, false);
    expect(tri.polygons[0].length).toBe(3);
    expect(tri.polygons[0][0].x).toBeCloseTo(0.15);
    expect(tri.polygons[0][0].y).toBeCloseTo(0.35);

    // Cannot collapse below 3 vertices on sole outer polygon
    const unchanged = collapseEdge(tri, 0, 0, false);
    expect(unchanged.polygons[0].length).toBe(3);
  });
});
