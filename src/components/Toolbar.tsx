import React from 'react';
import {
  Brush,
  Download,
  Eraser,
  Eye,
  FolderOpen,
  Hand,
  Hexagon,
  Lasso,
  Maximize2,
  MousePointer2,
  Redo2,
  Scissors,
  Sparkles,
  Square,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
  FlaskConical,
} from 'lucide-react';
import type { ToolMode } from '../types/project.ts';
import { useWorkspace } from '../store/useWorkspaceStore.ts';

interface ToolbarProps {
  onOpenFiles: () => void;
  onLoadDemo: () => void;
  onAutoDetect: () => void;
  onOpenExport: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitZoom: () => void;
  onDpiChange: (dpi: number) => void;
  hasPdfPages: boolean;
}

const TOOLS: Array<{ id: ToolMode; label: string; key: string; icon: React.ReactNode }> = [
  { id: 'select', label: 'Select / Edit', key: 'V', icon: <MousePointer2 size={15} /> },
  { id: 'rect', label: 'Rectangle', key: 'R', icon: <Square size={15} /> },
  { id: 'polygon', label: 'Polygon', key: 'P', icon: <Hexagon size={15} /> },
  { id: 'lasso', label: 'Freehand Lasso', key: 'L', icon: <Lasso size={15} /> },
  { id: 'knife', label: 'Knife Split', key: 'K', icon: <Scissors size={15} /> },
  { id: 'wand', label: 'Magic Wand', key: 'W', icon: <Wand2 size={15} /> },
  { id: 'seed', label: 'Seeded Split Brush', key: 'B', icon: <Brush size={15} /> },
  { id: 'cutout', label: 'Cutout Hole', key: 'X', icon: <Eraser size={15} /> },
  { id: 'pan', label: 'Pan Canvas', key: 'H', icon: <Hand size={15} /> },
];

export const Toolbar: React.FC<ToolbarProps> = ({
  onOpenFiles,
  onLoadDemo,
  onAutoDetect,
  onOpenExport,
  zoom,
  onZoomIn,
  onZoomOut,
  onFitZoom,
  onDpiChange,
  hasPdfPages,
}) => {
  const { state, dispatch, activePage } = useWorkspace();
  const totalPanels = state.pages.reduce((sum, p) => sum + p.panels.length, 0);

  return (
    <header className="toolbar">
      <div className="toolbar-group">
        <div className="brand">
          <span className="brand-mark">
            <Hexagon size={14} strokeWidth={2.3} />
          </span>
          <span>FigChop</span>
        </div>
        <button className="btn-secondary" onClick={onOpenFiles} title="Open PDF or image files">
          <FolderOpen size={14} />
          <span>Open</span>
        </button>
        <button className="btn-ghost" onClick={onLoadDemo} title="Load synthetic multi-panel demo page">
          <FlaskConical size={14} />
          <span>Demo</span>
        </button>
      </div>

      <div className="toolbar-group" role="toolbar" aria-label="Editing tools">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            className={`btn-icon ${state.tool === t.id ? 'active' : ''}`}
            onClick={() => dispatch({ type: 'SET_TOOL', tool: t.id })}
            title={`${t.label} (${t.key})`}
            aria-label={t.label}
            aria-pressed={state.tool === t.id}
          >
            {t.icon}
          </button>
        ))}

        <div className="tool-divider" />

        <button
          className="btn-icon"
          disabled={state.history.length === 0}
          onClick={() => dispatch({ type: 'UNDO' })}
          title="Undo (Ctrl/Cmd+Z)"
          aria-label="Undo"
        >
          <Undo2 size={15} />
        </button>
        <button
          className="btn-icon"
          disabled={state.future.length === 0}
          onClick={() => dispatch({ type: 'REDO' })}
          title="Redo (Ctrl/Cmd+Shift+Z)"
          aria-label="Redo"
        >
          <Redo2 size={15} />
        </button>
      </div>

      <div className="toolbar-group">
        <button
          className="btn-secondary"
          disabled={!activePage || Boolean(state.busyMessage)}
          onClick={onAutoDetect}
          title="Auto-detect non-rectangular figures and sub-panels on current page"
        >
          <Sparkles size={14} />
          <span>Detect</span>
        </button>

        <button
          className={`btn-icon ${state.maskPreview ? 'active' : ''}`}
          disabled={!activePage}
          onClick={() => dispatch({ type: 'SET_MASK_PREVIEW', value: !state.maskPreview })}
          title="Toggle Mask Preview (M)"
          aria-label="Toggle mask preview"
        >
          <Eye size={15} />
        </button>

        {hasPdfPages && (
          <select
            className="toolbar-select"
            value={state.pdfDpi}
            onChange={(e) => onDpiChange(Number(e.target.value))}
            title="PDF render DPI for crisp VLM exports"
            aria-label="PDF DPI"
          >
            <option value={150}>150 DPI</option>
            <option value={200}>200 DPI</option>
            <option value={300}>300 DPI</option>
            <option value={400}>400 DPI</option>
          </select>
        )}

        <div className="tool-divider" />

        <button className="btn-icon" disabled={!activePage} onClick={onZoomOut} title="Zoom Out (-)" aria-label="Zoom out">
          <ZoomOut size={14} />
        </button>
        <span className="zoom-label">{Math.round(zoom * 100)}%</span>
        <button className="btn-icon" disabled={!activePage} onClick={onZoomIn} title="Zoom In (+)" aria-label="Zoom in">
          <ZoomIn size={14} />
        </button>
        <button className="btn-icon" disabled={!activePage} onClick={onFitZoom} title="Fit Page (0)" aria-label="Fit page">
          <Maximize2 size={14} />
        </button>

        <div className="tool-divider" />

        <button
          className="btn-primary"
          disabled={totalPanels === 0}
          onClick={onOpenExport}
          title="Preview and export cropped panels"
        >
          <Download size={14} />
          <span>Export ({totalPanels})</span>
        </button>
      </div>
    </header>
  );
};
