import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Check, FlaskConical, FolderOpen, Trash2 } from 'lucide-react';
import type { PageItem, PanelRegion, Point } from '../types/project.ts';
import { createId, pickPanelColor } from '../types/project.ts';
import { useWorkspace } from '../store/useWorkspaceStore.ts';
import {
  addHoleToPanel,
  clampPoint,
  collapseEdge,
  deleteVertex,
  getPolygonsBBox,
  insertVertexOnEdge,
  moveVertex,
  pointInPanel,
  rectToPolygon,
  simplifyRDP,
  splitPanelWithPolyline,
  translatePanel,
} from '../geometry/polygonOps.ts';

export interface CanvasViewportHandle {
  fitToView: () => void;
  zoomBy: (factor: number) => void;
}

interface CanvasViewportProps {
  sourceCanvas: HTMLCanvasElement | null;
  onZoomChange: (zoom: number) => void;
  onMagicWandClick: (pt: Point) => void;
  onApplySeedSplit: () => void;
  onFilesDropped: (files: File[]) => void;
  onOpenFiles: () => void;
  onLoadDemo: () => void;
}

type DragState =
  | { type: 'pan'; startX: number; startY: number; origX: number; origY: number }
  | { type: 'drawRect'; start: Point; current: Point }
  | { type: 'lasso'; points: Point[] }
  | { type: 'seed'; label: 1 | 2; points: Point[] }
  | { type: 'movePanel'; panelId: string; startPt: Point; origPanel: PanelRegion; snapshot: PageItem[] }
  | {
      type: 'dragVertex';
      panelId: string;
      polyIndex: number;
      vertexIndex: number;
      isHole: boolean;
      snapshot: PageItem[];
      moved: boolean;
      pointerId?: number;
      startClientX: number;
      startClientY: number;
    }
  | {
      type: 'dragRectHandle';
      panelId: string;
      handle: string;
      origBBox: { x: number; y: number; w: number; h: number };
      snapshot: PageItem[];
    };

function polyToSvgPoints(poly: Point[], w: number, h: number): string {
  return poly.map((p) => `${(p.x * w).toFixed(2)},${(p.y * h).toFixed(2)}`).join(' ');
}

function panelToSvgPath(panel: PanelRegion, w: number, h: number): string {
  let d = '';
  for (const poly of panel.polygons) {
    if (poly.length < 3) continue;
    d += `M ${(poly[0].x * w).toFixed(2)} ${(poly[0].y * h).toFixed(2)} `;
    for (let i = 1; i < poly.length; i++) {
      d += `L ${(poly[i].x * w).toFixed(2)} ${(poly[i].y * h).toFixed(2)} `;
    }
    d += 'Z ';
  }
  for (const hole of panel.holes) {
    if (hole.length < 3) continue;
    d += `M ${(hole[0].x * w).toFixed(2)} ${(hole[0].y * h).toFixed(2)} `;
    for (let i = 1; i < hole.length; i++) {
      d += `L ${(hole[i].x * w).toFixed(2)} ${(hole[i].y * h).toFixed(2)} `;
    }
    d += 'Z ';
  }
  return d;
}

const TOOL_HINTS: Record<string, string> = {
  select: 'Drag vertices to reshape · Click midpoint to add · Option/Alt+Click or Shift+Click vertex/edge to remove',
  rect: 'Click and drag to draw a rectangular panel box',
  polygon: 'Click to add vertices · Click first point, double-click, or Enter to close · Esc to cancel',
  lasso: 'Drag freely around an irregular figure panel — auto-simplifies into editable vertices',
  knife: 'Click 2+ points across a panel to slice it · Double-click or Enter to apply cut',
  wand: 'Click inside or near any panel to auto-trace its whitespace contour',
  seed: 'Left-drag to mark Panel 1 (green) · Right/Alt-drag for Panel 2 (red) · Enter to split',
  cutout: 'Click vertices inside the selected panel to carve out an unwanted region/label',
  pan: 'Drag to pan · Scroll wheel to zoom',
};

export const CanvasViewport = React.forwardRef<CanvasViewportHandle, CanvasViewportProps>(
  (
    {
      sourceCanvas,
      onZoomChange,
      onMagicWandClick,
      onApplySeedSplit,
      onFilesDropped,
      onOpenFiles,
      onLoadDemo,
    },
    ref
  ) => {
    const { state, dispatch, activePage, notify } = useWorkspace();
    const containerRef = useRef<HTMLDivElement>(null);
    const displayCanvasRef = useRef<HTMLCanvasElement>(null);
    const loupeCanvasRef = useRef<HTMLCanvasElement>(null);

    const [view, setView] = useState({ x: 40, y: 40, zoom: 0.65 });
    const [drag, setDrag] = useState<DragState | null>(null);
    const [activePoints, setActivePoints] = useState<Point[]>([]);
    const [hoverPt, setHoverPt] = useState<Point | null>(null);
    const [spaceDown, setSpaceDown] = useState(false);
    const [removeModDown, setRemoveModDown] = useState(false);
    const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
    const [dragOver, setDragOver] = useState(false);
    const lastFittedPageId = useRef<string | null>(null);
    const lastVertexClickRef = useRef<{ key: string; time: number } | null>(null);

    const pageW = activePage?.width ?? 1;
    const pageH = activePage?.height ?? 1;

    const fitToView = useCallback(() => {
      const el = containerRef.current;
      if (!el || !activePage) return;
      const rect = el.getBoundingClientRect();
      const pad = 42;
      const zx = (rect.width - pad * 2) / Math.max(1, activePage.width);
      const zy = (rect.height - pad * 2) / Math.max(1, activePage.height);
      const zoom = Math.max(0.1, Math.min(2.5, Math.min(zx, zy)));
      const x = (rect.width - activePage.width * zoom) * 0.5;
      const y = (rect.height - activePage.height * zoom) * 0.5;
      setView({ x, y, zoom });
      onZoomChange(zoom);
    }, [activePage, onZoomChange]);

    const zoomBy = useCallback(
      (factor: number) => {
        const el = containerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const cx = rect.width * 0.5;
        const cy = rect.height * 0.5;
        setView((prev) => {
          const nextZoom = Math.max(0.08, Math.min(8, prev.zoom * factor));
          const ratio = nextZoom / prev.zoom;
          onZoomChange(nextZoom);
          return {
            x: cx - (cx - prev.x) * ratio,
            y: cy - (cy - prev.y) * ratio,
            zoom: nextZoom,
          };
        });
      },
      [onZoomChange]
    );

    useImperativeHandle(ref, () => ({ fitToView, zoomBy }), [fitToView, zoomBy]);

    // Draw sourceCanvas onto visible canvas
    useEffect(() => {
      const target = displayCanvasRef.current;
      if (!target || !sourceCanvas) return;
      if (target.width !== sourceCanvas.width || target.height !== sourceCanvas.height) {
        target.width = sourceCanvas.width;
        target.height = sourceCanvas.height;
      }
      const ctx = target.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.drawImage(sourceCanvas, 0, 0);
    }, [sourceCanvas, activePage?.id]);

    // Auto-fit when switching to a newly loaded page
    useEffect(() => {
      if (activePage && activePage.id !== lastFittedPageId.current) {
        lastFittedPageId.current = activePage.id;
        requestAnimationFrame(fitToView);
      }
    }, [activePage, fitToView]);

    // Reset unfinished polyline drafts when tool or page changes
    useEffect(() => {
      setActivePoints([]);
      setDrag(null);
    }, [state.tool, state.activePageId]);

    // Track Spacebar for temporary pan and Alt/Shift for edge/vertex removal affordance
    useEffect(() => {
      const onDown = (e: KeyboardEvent) => {
        if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
          e.preventDefault();
          setSpaceDown(true);
        }
        if (e.altKey || e.shiftKey) {
          setRemoveModDown(true);
        }
      };
      const onUp = (e: KeyboardEvent) => {
        if (e.code === 'Space') setSpaceDown(false);
        if (!e.altKey && !e.shiftKey) {
          setRemoveModDown(false);
        }
      };
      const onBlur = () => {
        setSpaceDown(false);
        setRemoveModDown(false);
      };
      window.addEventListener('keydown', onDown);
      window.addEventListener('keyup', onUp);
      window.addEventListener('blur', onBlur);
      return () => {
        window.removeEventListener('keydown', onDown);
        window.removeEventListener('keyup', onUp);
        window.removeEventListener('blur', onBlur);
      };
    }, []);

    // Update corner loupe when precision drawing
    const showLoupeNow =
      state.showLoupe &&
      Boolean(sourceCanvas) &&
      Boolean(hoverPt) &&
      (state.tool === 'polygon' ||
        state.tool === 'knife' ||
        state.tool === 'cutout' ||
        drag?.type === 'dragVertex' ||
        drag?.type === 'dragRectHandle');

    useEffect(() => {
      if (!showLoupeNow || !loupeCanvasRef.current || !sourceCanvas || !hoverPt) return;
      const lc = loupeCanvasRef.current;
      const ctx = lc.getContext('2d');
      if (!ctx) return;
      const size = lc.width;
      const srcRadius = Math.max(24, Math.min(72, 48 / Math.max(0.4, view.zoom)));
      const cx = hoverPt.x * sourceCanvas.width;
      const cy = hoverPt.y * sourceCanvas.height;

      ctx.fillStyle = '#0b0e14';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(
        sourceCanvas,
        cx - srcRadius,
        cy - srcRadius,
        srcRadius * 2,
        srcRadius * 2,
        0,
        0,
        size,
        size
      );
      // Crosshair
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(size * 0.5, 0);
      ctx.lineTo(size * 0.5, size);
      ctx.moveTo(0, size * 0.5);
      ctx.lineTo(size, size * 0.5);
      ctx.stroke();
    }, [showLoupeNow, sourceCanvas, hoverPt, view.zoom]);

    const clientToNorm = useCallback(
      (clientX: number, clientY: number): Point => {
        const el = containerRef.current;
        if (!el || !activePage) return { x: 0, y: 0 };
        const rect = el.getBoundingClientRect();
        const px = (clientX - rect.left - view.x) / view.zoom;
        const py = (clientY - rect.top - view.y) / view.zoom;
        return { x: px / activePage.width, y: py / activePage.height };
      },
      [activePage, view]
    );

    const finalizeActivePolygon = useCallback(
      (pts: Point[]) => {
        if (!activePage || pts.length < 3) {
          setActivePoints([]);
          return;
        }
        if (state.tool === 'cutout') {
          const targetId = state.selectedPanelIds[0];
          const target = activePage.panels.find((p) => p.id === targetId);
          if (!target) {
            notify('Select a panel first before carving a cutout hole', 'error');
            setActivePoints([]);
            return;
          }
          dispatch({
            type: 'UPDATE_PANEL',
            pageId: activePage.id,
            panel: addHoleToPanel(target, pts),
          });
          notify(`Cutout mask added to ${target.name}`);
          setActivePoints([]);
          return;
        }

        const idx = activePage.panels.length;
        const panel: PanelRegion = {
          id: createId('p'),
          name: `${state.batchPrefix}${String.fromCharCode(65 + (idx % 26))}`,
          kind: 'polygon',
          polygons: [pts.map(clampPoint)],
          holes: [],
          color: pickPanelColor(idx),
          source: 'manual',
        };
        dispatch({ type: 'ADD_PANEL', pageId: activePage.id, panel });
        setActivePoints([]);
      },
      [activePage, dispatch, notify, state.batchPrefix, state.selectedPanelIds, state.tool]
    );

    const finalizeKnifeCut = useCallback(
      (pts: Point[]) => {
        if (!activePage || pts.length < 2) {
          setActivePoints([]);
          return;
        }
        // Prefer currently selected panel(s), otherwise try all panels intersecting the cut
        const candidates =
          state.selectedPanelIds.length > 0
            ? activePage.panels.filter((p) => state.selectedPanelIds.includes(p.id))
            : activePage.panels;

        let splitCount = 0;
        for (const panel of candidates) {
          const nextColor = pickPanelColor(activePage.panels.length + splitCount + 1);
          const pieces = splitPanelWithPolyline(panel, pts, nextColor);
          if (pieces && pieces.length >= 2) {
            dispatch({
              type: 'REPLACE_PANEL_WITH_MANY',
              pageId: activePage.id,
              panelId: panel.id,
              replacements: pieces,
            });
            splitCount++;
            break;
          }
        }
        if (splitCount === 0) {
          notify('Draw the knife line completely across a panel to split it', 'error');
        } else {
          notify('Panel split along knife path');
        }
        setActivePoints([]);
      },
      [activePage, dispatch, notify, state.selectedPanelIds]
    );

    // Enter / Escape keyboard finalization for polygon, knife, cutout, seed
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
        if (e.key === 'Escape') {
          setActivePoints([]);
          setDrag(null);
          if (state.tool === 'seed') dispatch({ type: 'CLEAR_SEED_STROKES' });
          dispatch({ type: 'SET_RENAMING_PANEL', id: null });
        } else if (e.key === 'Enter') {
          if (state.tool === 'polygon' || state.tool === 'cutout') {
            finalizeActivePolygon(activePoints);
          } else if (state.tool === 'knife') {
            finalizeKnifeCut(activePoints);
          } else if (state.tool === 'seed') {
            onApplySeedSplit();
          }
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [
      activePoints,
      dispatch,
      finalizeActivePolygon,
      finalizeKnifeCut,
      onApplySeedSplit,
      state.tool,
    ]);

    const handleWheel = (e: React.WheelEvent) => {
      if (!activePage) return;
      e.preventDefault();
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setView((prev) => {
        const nextZoom = Math.max(0.08, Math.min(8, prev.zoom * factor));
        const ratio = nextZoom / prev.zoom;
        onZoomChange(nextZoom);
        return {
          x: mx - (mx - prev.x) * ratio,
          y: my - (my - prev.y) * ratio,
          zoom: nextZoom,
        };
      });
    };

    const handlePointerDown = (e: React.PointerEvent) => {
      if (!activePage) return;
      if (e.target instanceof HTMLInputElement) return;

      // Middle click, Space, or Pan tool
      if (e.button === 1 || spaceDown || state.tool === 'pan') {
        setDrag({
          type: 'pan',
          startX: e.clientX,
          startY: e.clientY,
          origX: view.x,
          origY: view.y,
        });
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }

      const pt = clientToNorm(e.clientX, e.clientY);

      if (state.tool === 'seed') {
        const label: 1 | 2 = e.button === 2 || e.altKey ? 2 : state.seedLabel;
        setDrag({ type: 'seed', label, points: [clampPoint(pt)] });
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }

      if (e.button !== 0) return;

      if (state.tool === 'rect') {
        const c = clampPoint(pt);
        setDrag({ type: 'drawRect', start: c, current: c });
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }

      if (state.tool === 'lasso') {
        setDrag({ type: 'lasso', points: [clampPoint(pt)] });
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }

      if (state.tool === 'polygon' || state.tool === 'cutout') {
        const clamped = clampPoint(pt);
        if (activePoints.length >= 3) {
          const p0 = activePoints[0];
          const distPx = Math.hypot((clamped.x - p0.x) * pageW, (clamped.y - p0.y) * pageH) * view.zoom;
          if (distPx < 12) {
            finalizeActivePolygon(activePoints);
            return;
          }
        }
        setActivePoints((prev) => [...prev, clamped]);
        return;
      }

      if (state.tool === 'knife') {
        setActivePoints((prev) => [...prev, pt]);
        return;
      }

      if (state.tool === 'wand') {
        onMagicWandClick(clampPoint(pt));
        return;
      }

      if (state.tool === 'select') {
        // Hit-test panels (topmost first)
        for (let i = activePage.panels.length - 1; i >= 0; i--) {
          const panel = activePage.panels[i];
          if (pointInPanel(pt, panel)) {
            if (e.shiftKey) {
              dispatch({ type: 'TOGGLE_SELECT', id: panel.id });
            } else {
              dispatch({ type: 'SET_SELECTED', ids: [panel.id] });
              setDrag({
                type: 'movePanel',
                panelId: panel.id,
                startPt: pt,
                origPanel: panel,
                snapshot: state.pages,
              });
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }
            return;
          }
        }
        dispatch({ type: 'SET_SELECTED', ids: [] });
        dispatch({ type: 'SET_RENAMING_PANEL', id: null });
      }
    };

    const handlePointerMove = (e: React.PointerEvent) => {
      const pt = clientToNorm(e.clientX, e.clientY);
      setHoverPt(clampPoint(pt));
      if (!drag || !activePage) return;

      if (drag.type === 'pan') {
        setView((prev) => ({
          ...prev,
          x: drag.origX + (e.clientX - drag.startX),
          y: drag.origY + (e.clientY - drag.startY),
        }));
      } else if (drag.type === 'drawRect') {
        setDrag({ ...drag, current: clampPoint(pt) });
      } else if (drag.type === 'lasso') {
        const last = drag.points[drag.points.length - 1];
        const distPx = Math.hypot((pt.x - last.x) * pageW, (pt.y - last.y) * pageH) * view.zoom;
        if (distPx > 3) {
          setDrag({ ...drag, points: [...drag.points, clampPoint(pt)] });
        }
      } else if (drag.type === 'seed') {
        setDrag({ ...drag, points: [...drag.points, clampPoint(pt)] });
      } else if (drag.type === 'movePanel') {
        const dx = pt.x - drag.startPt.x;
        const dy = pt.y - drag.startPt.y;
        dispatch({
          type: 'UPDATE_PANEL',
          pageId: activePage.id,
          panel: translatePanel(drag.origPanel, dx, dy),
          recordHistory: false,
        });
      } else if (drag.type === 'dragVertex') {
        const target = activePage.panels.find((p) => p.id === drag.panelId);
        if (!target) return;
        const dist = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
        if (!drag.moved) {
          if (dist < 2.5) return;
          if (drag.pointerId !== undefined) {
            try {
              containerRef.current?.setPointerCapture(drag.pointerId);
            } catch {
              // ignore if pointer is no longer active
            }
          }
          setDrag({ ...drag, moved: true });
        }
        dispatch({
          type: 'UPDATE_PANEL',
          pageId: activePage.id,
          panel: moveVertex(target, drag.polyIndex, drag.vertexIndex, pt, drag.isHole),
          recordHistory: false,
        });
      } else if (drag.type === 'dragRectHandle') {
        const target = activePage.panels.find((p) => p.id === drag.panelId);
        if (!target) return;
        const c = clampPoint(pt);
        let { x: x0, y: y0, w, h } = drag.origBBox;
        let x1 = x0 + w;
        let y1 = y0 + h;
        if (drag.handle.includes('w')) x0 = Math.min(c.x, x1 - 0.01);
        if (drag.handle.includes('e')) x1 = Math.max(c.x, x0 + 0.01);
        if (drag.handle.includes('n')) y0 = Math.min(c.y, y1 - 0.01);
        if (drag.handle.includes('s')) y1 = Math.max(c.y, y0 + 0.01);
        dispatch({
          type: 'UPDATE_PANEL',
          pageId: activePage.id,
          panel: { ...target, polygons: [rectToPolygon(x0, y0, x1 - x0, y1 - y0)] },
          recordHistory: false,
        });
      }
    };

    const handlePointerUp = () => {
      if (!drag || !activePage) return;

      if (drag.type === 'drawRect') {
        const x = Math.min(drag.start.x, drag.current.x);
        const y = Math.min(drag.start.y, drag.current.y);
        const w = Math.abs(drag.current.x - drag.start.x);
        const h = Math.abs(drag.current.y - drag.start.y);
        if (w * pageW > 10 && h * pageH > 10) {
          const idx = activePage.panels.length;
          const panel: PanelRegion = {
            id: createId('p'),
            name: `${state.batchPrefix}${String.fromCharCode(65 + (idx % 26))}`,
            kind: 'rect',
            polygons: [rectToPolygon(x, y, w, h)],
            holes: [],
            color: pickPanelColor(idx),
            source: 'manual',
          };
          dispatch({ type: 'ADD_PANEL', pageId: activePage.id, panel });
        }
      } else if (drag.type === 'lasso') {
        if (drag.points.length >= 4) {
          const eps = 3 / Math.max(pageW, pageH) / Math.max(0.4, view.zoom);
          const simplified = simplifyRDP(drag.points, eps, true);
          if (simplified.length >= 3) {
            const idx = activePage.panels.length;
            const panel: PanelRegion = {
              id: createId('p'),
              name: `${state.batchPrefix}${String.fromCharCode(65 + (idx % 26))}`,
              kind: 'polygon',
              polygons: [simplified.map(clampPoint)],
              holes: [],
              color: pickPanelColor(idx),
              source: 'manual',
            };
            dispatch({ type: 'ADD_PANEL', pageId: activePage.id, panel });
          }
        }
      } else if (drag.type === 'seed') {
        dispatch({
          type: 'ADD_SEED_STROKE',
          stroke: {
            label: drag.label,
            points: drag.points,
            radius: state.seedBrushRadius,
          },
        });
      } else if (drag.type === 'dragVertex') {
        if (drag.moved) {
          dispatch({ type: 'COMMIT_HISTORY_SNAPSHOT', snapshot: drag.snapshot });
        }
      } else if (
        drag.type === 'movePanel' ||
        drag.type === 'dragRectHandle'
      ) {
        dispatch({ type: 'COMMIT_HISTORY_SNAPSHOT', snapshot: drag.snapshot });
      }

      setDrag(null);
    };

    const handleDoubleClick = () => {
      if (state.tool === 'polygon' || state.tool === 'cutout') {
        if (activePoints.length >= 3) finalizeActivePolygon(activePoints);
      } else if (state.tool === 'knife') {
        if (activePoints.length >= 2) finalizeKnifeCut(activePoints);
      }
    };

    const invZoom = 1 / Math.max(0.1, view.zoom);
    const handleR = 5.5 * invZoom;
    const strokeW = 2 * invZoom;

    const maskVeilPath = useMemo(() => {
      if (!state.maskPreview || !activePage) return '';
      let d = `M 0 0 L ${pageW} 0 L ${pageW} ${pageH} L 0 ${pageH} Z `;
      for (const panel of activePage.panels) {
        d += panelToSvgPath(panel, pageW, pageH);
      }
      return d;
    }, [state.maskPreview, activePage, pageW, pageH]);

    const cursorStyle =
      spaceDown || drag?.type === 'pan' || state.tool === 'pan'
        ? drag?.type === 'pan'
          ? 'grabbing'
          : 'grab'
        : state.tool === 'select'
        ? 'default'
        : 'crosshair';

    const renamingPanel =
      state.renamingPanelId && activePage
        ? activePage.panels.find((p) => p.id === state.renamingPanelId)
        : null;

    return (
      <div
        ref={containerRef}
        className="viewport"
        style={{ cursor: cursorStyle }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const files = Array.from(e.dataTransfer.files);
          if (files.length > 0) onFilesDropped(files);
        }}
      >
        {!activePage ? (
          <div className="empty-state">
            <div className="empty-card">
              <h2>Extract Scientific Figure Panels Offline</h2>
              <p>
                Open any PDF manuscript or raster image (or paste with <strong>Ctrl/Cmd+V</strong>).
                FigChop detects non-rectangular boundaries, lets you refine polygons or split
                touching panels, and exports cleanly named images like <code>Fig1A.png</code>.
              </p>
              <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                <button className="btn-primary" style={{ height: 36, padding: '0 16px' }} onClick={onOpenFiles}>
                  <FolderOpen size={15} />
                  Open PDF or Images
                </button>
                <button className="btn-secondary" style={{ height: 36, padding: '0 16px' }} onClick={onLoadDemo}>
                  <FlaskConical size={15} />
                  Try Demo Figure
                </button>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6 }}>
                100% client-side · Zero uploads · Zero network requests
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="tool-hint-pill">{TOOL_HINTS[state.tool]}</div>

            <div
              className="viewport-inner"
              style={{
                width: pageW,
                height: pageH,
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
              }}
            >
              <canvas ref={displayCanvasRef} className="viewport-canvas" />

              <svg
                className="viewport-overlay"
                viewBox={`0 0 ${pageW} ${pageH}`}
                width={pageW}
                height={pageH}
              >
                {/* Mask Preview Veil */}
                {state.maskPreview && maskVeilPath && (
                  <path
                    d={maskVeilPath}
                    fill="rgba(7, 10, 16, 0.72)"
                    fillRule="evenodd"
                    pointerEvents="none"
                  />
                )}

                {/* Existing Panels */}
                {activePage.panels.map((panel) => {
                  const selected = state.selectedPanelIds.includes(panel.id);
                  const d = panelToSvgPath(panel, pageW, pageH);
                  const bbox = getPolygonsBBox(panel.polygons);
                  const pillX = bbox.x * pageW;
                  const pillY = Math.max(0, bbox.y * pageH - 22 * invZoom);

                  return (
                    <g key={panel.id}>
                      <path
                        d={d}
                        fill={panel.color}
                        fillOpacity={state.maskPreview ? 0.04 : selected ? 0.16 : 0.09}
                        fillRule="evenodd"
                        stroke={panel.color}
                        strokeWidth={selected ? strokeW * 1.35 : strokeW}
                        strokeLinejoin="round"
                        pointerEvents="none"
                      />

                      {/* Floating Name Pill */}
                      <g
                        style={{ cursor: 'text' }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dispatch({ type: 'SET_SELECTED', ids: [panel.id] });
                          dispatch({ type: 'SET_RENAMING_PANEL', id: panel.id });
                        }}
                      >
                        <rect
                          x={pillX}
                          y={pillY}
                          width={Math.max(46, panel.name.length * 8 + 14) * invZoom}
                          height={20 * invZoom}
                          rx={4 * invZoom}
                          fill={selected ? panel.color : '#0f172a'}
                          fillOpacity={0.92}
                          stroke={panel.color}
                          strokeWidth={invZoom}
                        />
                        <text
                          x={pillX + 7 * invZoom}
                          y={pillY + 14 * invZoom}
                          fill={selected ? '#06121d' : '#f8fafc'}
                          fontSize={12 * invZoom}
                          fontWeight={700}
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {panel.name}
                        </text>
                      </g>

                      {/* Selection Handles */}
                      {selected && state.tool === 'select' && (
                        panel.kind === 'rect' && panel.polygons.length === 1 && panel.holes.length === 0 ? (
                          (() => {
                            const handles = [
                              { id: 'nw', x: bbox.x, y: bbox.y },
                              { id: 'n', x: bbox.x + bbox.w * 0.5, y: bbox.y },
                              { id: 'ne', x: bbox.x + bbox.w, y: bbox.y },
                              { id: 'e', x: bbox.x + bbox.w, y: bbox.y + bbox.h * 0.5 },
                              { id: 'se', x: bbox.x + bbox.w, y: bbox.y + bbox.h },
                              { id: 's', x: bbox.x + bbox.w * 0.5, y: bbox.y + bbox.h },
                              { id: 'sw', x: bbox.x, y: bbox.y + bbox.h },
                              { id: 'w', x: bbox.x, y: bbox.y + bbox.h * 0.5 },
                            ];
                            return handles.map((hd) => (
                              <rect
                                key={hd.id}
                                x={hd.x * pageW - handleR}
                                y={hd.y * pageH - handleR}
                                width={handleR * 2}
                                height={handleR * 2}
                                rx={1.5 * invZoom}
                                fill="#0b0e14"
                                stroke={panel.color}
                                strokeWidth={1.8 * invZoom}
                                style={{ cursor: `${hd.id}-resize` }}
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  setDrag({
                                    type: 'dragRectHandle',
                                    panelId: panel.id,
                                    handle: hd.id,
                                    origBBox: bbox,
                                    snapshot: state.pages,
                                  });
                                  (containerRef.current as HTMLElement)?.setPointerCapture(e.pointerId);
                                }}
                              />
                            ));
                          })()
                        ) : (
                          <>
                            {/* Polygon outer + hole edges, midpoints, and vertex handles */}
                            {[
                              ...panel.polygons.map((poly, pi) => ({ poly, pi, isHole: false })),
                              ...panel.holes.map((poly, pi) => ({ poly, pi, isHole: true })),
                            ].map(({ poly, pi, isHole }) => {
                              const handleEdgeRemove = (vi: number) => {
                                const next = collapseEdge(panel, pi, vi, isHole);
                                if (next === panel) {
                                  notify(
                                    'Polygons need at least 3 vertices (press Delete to remove the panel)',
                                    'info'
                                  );
                                  return;
                                }
                                dispatch({
                                  type: 'UPDATE_PANEL',
                                  pageId: activePage.id,
                                  panel: next,
                                });
                              };

                              const handleVertexRemove = (vi: number) => {
                                const next = deleteVertex(panel, pi, vi, isHole);
                                if (next === panel) {
                                  notify(
                                    'Polygons need at least 3 vertices (press Delete to remove the panel)',
                                    'info'
                                  );
                                  return;
                                }
                                dispatch({
                                  type: 'UPDATE_PANEL',
                                  pageId: activePage.id,
                                  panel: next,
                                });
                              };

                              return (
                                <g key={`${isHole ? 'h' : 'p'}_${pi}`}>
                                  {/* Invisible wide edge hit targets for collapsing edges */}
                                  {poly.map((v, vi) => {
                                    const next = poly[(vi + 1) % poly.length];
                                    const edgeKey = `${panel.id}_${isHole ? 'h' : 'p'}_${pi}_${vi}`;
                                    const isHovered = hoveredEdgeKey === edgeKey;
                                    const showDanger = removeModDown && isHovered;
                                    return (
                                      <line
                                        key={`e_${vi}`}
                                        x1={v.x * pageW}
                                        y1={v.y * pageH}
                                        x2={next.x * pageW}
                                        y2={next.y * pageH}
                                        stroke={showDanger ? '#fb7185' : 'transparent'}
                                        strokeWidth={showDanger ? 4 * invZoom : 10 * invZoom}
                                        strokeLinecap="round"
                                        style={{ cursor: removeModDown ? 'pointer' : 'default' }}
                                        onPointerEnter={() => setHoveredEdgeKey(edgeKey)}
                                        onPointerLeave={() =>
                                          setHoveredEdgeKey((prev) => (prev === edgeKey ? null : prev))
                                        }
                                        onPointerDown={(e) => {
                                          if (e.altKey || e.shiftKey || e.button === 2 || e.detail >= 2) {
                                            e.stopPropagation();
                                            e.preventDefault();
                                            handleEdgeRemove(vi);
                                          }
                                        }}
                                      >
                                        <title>
                                          Option/Alt+Click, Shift+Click, Right-Click, or Double-Click to remove edge
                                        </title>
                                      </line>
                                    );
                                  })}

                                  {/* Midpoint insert (or remove with modifier) handles */}
                                  {poly.map((v, vi) => {
                                    const next = poly[(vi + 1) % poly.length];
                                    const mx = (v.x + next.x) * 0.5 * pageW;
                                    const my = (v.y + next.y) * 0.5 * pageH;
                                    const segLenPx =
                                      Math.hypot((next.x - v.x) * pageW, (next.y - v.y) * pageH) *
                                      view.zoom;
                                    if (segLenPx < 24) return null;
                                    return (
                                      <circle
                                        key={`m_${vi}`}
                                        cx={mx}
                                        cy={my}
                                        r={3.5 * invZoom}
                                        fill={removeModDown ? '#fb7185' : isHole ? '#fb7185' : panel.color}
                                        fillOpacity={removeModDown ? 0.85 : 0.55}
                                        style={{ cursor: removeModDown ? 'pointer' : 'copy' }}
                                        onPointerDown={(e) => {
                                          e.stopPropagation();
                                          if (e.altKey || e.shiftKey || e.button === 2) {
                                            e.preventDefault();
                                            handleEdgeRemove(vi);
                                            return;
                                          }
                                          const mid = { x: (v.x + next.x) * 0.5, y: (v.y + next.y) * 0.5 };
                                          const updated = insertVertexOnEdge(panel, pi, vi, mid, isHole);
                                          dispatch({
                                            type: 'UPDATE_PANEL',
                                            pageId: activePage.id,
                                            panel: updated,
                                          });
                                          setDrag({
                                            type: 'dragVertex',
                                            panelId: panel.id,
                                            polyIndex: pi,
                                            vertexIndex: vi + 1,
                                            isHole,
                                            snapshot: state.pages,
                                            moved: true,
                                            pointerId: e.pointerId,
                                            startClientX: e.clientX,
                                            startClientY: e.clientY,
                                          });
                                          (containerRef.current as HTMLElement)?.setPointerCapture(e.pointerId);
                                        }}
                                      >
                                        <title>
                                          Click to add vertex · Option/Alt+Click, Shift+Click, or Right-Click to remove edge
                                        </title>
                                      </circle>
                                    );
                                  })}

                                  {/* Vertex drag / delete handles */}
                                  {poly.map((v, vi) => {
                                    const vKey = `${panel.id}_${isHole ? 'h' : 'p'}_${pi}_${vi}`;
                                    return (
                                      <circle
                                        key={`v_${vi}`}
                                        cx={v.x * pageW}
                                        cy={v.y * pageH}
                                        r={handleR}
                                        fill="#0b0e14"
                                        stroke={removeModDown || isHole ? '#fb7185' : panel.color}
                                        strokeWidth={removeModDown ? 2.4 * invZoom : 1.8 * invZoom}
                                        style={{ cursor: removeModDown ? 'pointer' : 'move' }}
                                        onPointerDown={(e) => {
                                          e.stopPropagation();
                                          const now = performance.now();
                                          const prevClick = lastVertexClickRef.current;
                                          const isRapidDouble =
                                            prevClick !== null &&
                                            prevClick.key === vKey &&
                                            now - prevClick.time < 350;

                                          if (
                                            e.altKey ||
                                            e.shiftKey ||
                                            e.button === 2 ||
                                            e.detail >= 2 ||
                                            isRapidDouble
                                          ) {
                                            e.preventDefault();
                                            lastVertexClickRef.current = null;
                                            handleVertexRemove(vi);
                                            return;
                                          }

                                          lastVertexClickRef.current = { key: vKey, time: now };
                                          setDrag({
                                            type: 'dragVertex',
                                            panelId: panel.id,
                                            polyIndex: pi,
                                            vertexIndex: vi,
                                            isHole,
                                            snapshot: state.pages,
                                            moved: false,
                                            pointerId: e.pointerId,
                                            startClientX: e.clientX,
                                            startClientY: e.clientY,
                                          });
                                        }}
                                      >
                                        <title>
                                          Drag to move · Option/Alt+Click, Shift+Click, Right-Click, or Double-Click to delete
                                        </title>
                                      </circle>
                                    );
                                  })}
                                </g>
                              );
                            })}
                          </>
                        )
                      )}
                    </g>
                  );
                })}

                {/* Active Rect Preview */}
                {drag?.type === 'drawRect' && (
                  <rect
                    x={Math.min(drag.start.x, drag.current.x) * pageW}
                    y={Math.min(drag.start.y, drag.current.y) * pageH}
                    width={Math.abs(drag.current.x - drag.start.x) * pageW}
                    height={Math.abs(drag.current.y - drag.start.y) * pageH}
                    fill="rgba(56, 189, 248, 0.14)"
                    stroke="#38bdf8"
                    strokeWidth={strokeW}
                    strokeDasharray={`${6 * invZoom} ${4 * invZoom}`}
                    pointerEvents="none"
                  />
                )}

                {/* Active Lasso Preview */}
                {drag?.type === 'lasso' && drag.points.length > 1 && (
                  <polygon
                    points={polyToSvgPoints(drag.points, pageW, pageH)}
                    fill="rgba(56, 189, 248, 0.14)"
                    stroke="#38bdf8"
                    strokeWidth={strokeW}
                    pointerEvents="none"
                  />
                )}

                {/* Active Polygon / Cutout / Knife Draft */}
                {activePoints.length > 0 && (
                  <g pointerEvents="none">
                    <polyline
                      points={polyToSvgPoints(
                        hoverPt ? [...activePoints, hoverPt] : activePoints,
                        pageW,
                        pageH
                      )}
                      fill={state.tool === 'cutout' ? 'rgba(251, 113, 133, 0.12)' : 'none'}
                      stroke={
                        state.tool === 'knife'
                          ? '#fbbf24'
                          : state.tool === 'cutout'
                          ? '#fb7185'
                          : '#38bdf8'
                      }
                      strokeWidth={strokeW * 1.2}
                      strokeDasharray={state.tool === 'knife' ? `${7 * invZoom} ${4 * invZoom}` : undefined}
                    />
                    {activePoints.map((pt, i) => (
                      <circle
                        key={i}
                        cx={pt.x * pageW}
                        cy={pt.y * pageH}
                        r={(i === 0 ? 6.5 : 4.5) * invZoom}
                        fill={i === 0 ? '#34d399' : '#0b0e14'}
                        stroke="#38bdf8"
                        strokeWidth={1.6 * invZoom}
                      />
                    ))}
                  </g>
                )}

                {/* Seeded Watershed Strokes */}
                {[
                  ...state.seedStrokes,
                  ...(drag?.type === 'seed'
                    ? [{ label: drag.label, points: drag.points, radius: state.seedBrushRadius }]
                    : []),
                ].map((s, idx) => (
                  <polyline
                    key={idx}
                    points={polyToSvgPoints(s.points, pageW, pageH)}
                    fill="none"
                    stroke={s.label === 1 ? '#34d399' : '#fb7185'}
                    strokeOpacity={0.78}
                    strokeWidth={s.radius * Math.max(pageW, pageH) * 2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pointerEvents="none"
                  />
                ))}
              </svg>
            </div>

            {/* Inline Canvas Rename Input */}
            {renamingPanel && (() => {
              const bb = getPolygonsBBox(renamingPanel.polygons);
              const left = view.x + bb.x * pageW * view.zoom;
              const top = Math.max(8, view.y + bb.y * pageH * view.zoom - 26);
              return (
                <input
                  autoFocus
                  className="canvas-rename-input"
                  style={{ left, top }}
                  value={renamingPanel.name}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_PANEL',
                      pageId: activePage.id,
                      panel: { ...renamingPanel, name: e.target.value },
                      recordHistory: false,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Escape') {
                      dispatch({ type: 'SET_RENAMING_PANEL', id: null });
                    }
                  }}
                  onBlur={() => dispatch({ type: 'SET_RENAMING_PANEL', id: null })}
                />
              );
            })()}

            {/* Floating Action Bar for Seed Split Tool */}
            {state.tool === 'seed' && (
              <div className="floating-bar" onPointerDown={(e) => e.stopPropagation()}>
                <button
                  className={`btn-ghost ${state.seedLabel === 1 ? 'active' : ''}`}
                  style={{ color: state.seedLabel === 1 ? '#34d399' : undefined }}
                  onClick={() => dispatch({ type: 'SET_SEED_LABEL', label: 1 })}
                >
                  ● Panel 1
                </button>
                <button
                  className={`btn-ghost ${state.seedLabel === 2 ? 'active' : ''}`}
                  style={{ color: state.seedLabel === 2 ? '#fb7185' : undefined }}
                  onClick={() => dispatch({ type: 'SET_SEED_LABEL', label: 2 })}
                >
                  ● Panel 2
                </button>
                <div className="tool-divider" />
                <button
                  className="btn-primary"
                  style={{ height: 26 }}
                  disabled={state.seedStrokes.length < 2}
                  onClick={onApplySeedSplit}
                >
                  <Check size={13} />
                  Apply Split
                </button>
                <button
                  className="btn-ghost"
                  style={{ height: 26 }}
                  onClick={() => dispatch({ type: 'CLEAR_SEED_STROKES' })}
                >
                  <Trash2 size={13} />
                  Clear
                </button>
              </div>
            )}

            {/* Floating Action Bar for Knife / Polygon Drafts */}
            {(state.tool === 'knife' || state.tool === 'polygon' || state.tool === 'cutout') &&
              activePoints.length >= (state.tool === 'knife' ? 2 : 3) && (
                <div className="floating-bar" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    className="btn-primary"
                    style={{ height: 26 }}
                    onClick={() =>
                      state.tool === 'knife'
                        ? finalizeKnifeCut(activePoints)
                        : finalizeActivePolygon(activePoints)
                    }
                  >
                    <Check size={13} />
                    {state.tool === 'knife' ? 'Apply Cut' : 'Close Shape'}
                  </button>
                  <button
                    className="btn-ghost"
                    style={{ height: 26 }}
                    onClick={() => setActivePoints([])}
                  >
                    Cancel
                  </button>
                </div>
              )}

            {/* Precision Corner Magnifier */}
            {showLoupeNow && (
              <div className="loupe-wrap">
                <canvas ref={loupeCanvasRef} width={148} height={148} />
              </div>
            )}
          </>
        )}

        {dragOver && <div className="drop-veil">Drop PDF or images to open offline</div>}
      </div>
    );
  }
);
