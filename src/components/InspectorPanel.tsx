import React, { useMemo, useRef } from 'react';
import {
  AlertTriangle,
  Combine,
  Download,
  FolderUp,
  Hexagon,
  Minimize2,
  Save,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { NamingStyle, PanelRegion } from '../types/project.ts';
import { useWorkspace } from '../store/useWorkspaceStore.ts';
import {
  convertPanelToPolygon,
  convertPanelToRect,
  getPolygonsBBox,
} from '../geometry/polygonOps.ts';
import { findDuplicateNames, sanitizeFilename } from '../geometry/naming.ts';

interface InspectorPanelProps {
  onAutoDetect: () => void;
  onShrinkWrap: (panel: PanelRegion) => void;
  onAutoSplitPanel: (panel: PanelRegion) => void;
  onDownloadSingle: (panel: PanelRegion) => void;
  onSaveProject: () => void;
  onLoadProject: (file: File) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  onAutoDetect,
  onShrinkWrap,
  onAutoSplitPanel,
  onDownloadSingle,
  onSaveProject,
  onLoadProject,
}) => {
  const { state, dispatch, activePage } = useWorkspace();
  const projectFileRef = useRef<HTMLInputElement>(null);

  const dupes = useMemo(() => {
    const allNames = state.pages.flatMap((p) => p.panels.map((pn) => pn.name));
    return findDuplicateNames(allNames);
  }, [state.pages]);

  const panels = activePage?.panels ?? [];
  const selectedSet = new Set(state.selectedPanelIds);

  return (
    <aside className="inspector" aria-label="Inspector">
      {/* Panels List */}
      <section className="card">
        <div className="card-title">
          <span>Panels ({panels.length})</span>
          {state.selectedPanelIds.length >= 2 && activePage && (
            <button
              className="btn-ghost"
              style={{ height: 22, padding: '0 6px', fontSize: 10, color: 'var(--accent)' }}
              onClick={() => dispatch({ type: 'MERGE_SELECTED', pageId: activePage.id })}
              title="Merge selected regions into one compound panel"
            >
              <Combine size={12} />
              Merge ({state.selectedPanelIds.length})
            </button>
          )}
        </div>

        {panels.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.45 }}>
            Click <strong>Detect</strong> to auto-find non-rectangular panels, or draw with Rectangle (R), Polygon (P), Lasso (L), or Magic Wand (W).
          </div>
        ) : (
          <div className="panel-list">
            {panels.map((panel) => {
              const isSelected = selectedSet.has(panel.id);
              const isDupe = dupes.has(sanitizeFilename(panel.name).toLowerCase());
              const bbox = getPolygonsBBox(panel.polygons);
              const pxW = Math.round(bbox.w * (activePage?.width ?? 0));
              const pxH = Math.round(bbox.h * (activePage?.height ?? 0));

              return (
                <div
                  key={panel.id}
                  className={`panel-row ${isSelected ? 'selected' : ''}`}
                  onClick={(e) => {
                    if (e.shiftKey) dispatch({ type: 'TOGGLE_SELECT', id: panel.id });
                    else dispatch({ type: 'SET_SELECTED', ids: [panel.id] });
                  }}
                >
                  <div className="panel-row-top">
                    <span className="color-dot" style={{ background: panel.color }} />
                    <input
                      className={`panel-name-input ${isDupe ? 'dupe' : ''}`}
                      value={panel.name}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        if (!activePage) return;
                        dispatch({
                          type: 'UPDATE_PANEL',
                          pageId: activePage.id,
                          panel: { ...panel, name: e.target.value },
                          recordHistory: false,
                        });
                      }}
                      aria-label={`Panel name ${panel.name}`}
                      placeholder="Fig1A"
                    />
                    {isDupe && (
                      <span title="Duplicate panel name" style={{ color: 'var(--amber)' }}>
                        <AlertTriangle size={13} />
                      </span>
                    )}
                    <span className="shape-pill">
                      {panel.holes.length > 0
                        ? 'Mask'
                        : panel.polygons.length > 1
                        ? 'Union'
                        : panel.kind === 'rect'
                        ? 'Rect'
                        : 'Poly'}
                    </span>
                  </div>
                  <div className="panel-row-bottom">
                    <span>
                      {pxW}×{pxH}px
                    </span>
                    <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        title="Shrink-wrap tightly to ink/content"
                        onClick={() => onShrinkWrap(panel)}
                      >
                        <Minimize2 size={12} />
                      </button>
                      <button
                        title="Auto-split along whitespace seam"
                        onClick={() => onAutoSplitPanel(panel)}
                      >
                        <Scissors size={12} />
                      </button>
                      <button
                        title={
                          panel.kind === 'rect'
                            ? 'Convert to editable polygon'
                            : 'Convert to bounding rectangle'
                        }
                        onClick={() => {
                          if (!activePage) return;
                          const next =
                            panel.kind === 'rect'
                              ? convertPanelToPolygon(panel)
                              : convertPanelToRect(panel);
                          dispatch({ type: 'UPDATE_PANEL', pageId: activePage.id, panel: next });
                        }}
                      >
                        {panel.kind === 'rect' ? <Hexagon size={12} /> : <Square size={12} />}
                      </button>
                      <button
                        title="Download this panel"
                        onClick={() => onDownloadSingle(panel)}
                      >
                        <Download size={12} />
                      </button>
                      <button
                        className="danger"
                        title="Delete panel"
                        onClick={() => {
                          if (!activePage) return;
                          dispatch({ type: 'DELETE_PANELS', pageId: activePage.id, ids: [panel.id] });
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Batch Naming */}
      <section className="card">
        <div className="card-title">
          <span>Rapid Naming</span>
          <Wand2 size={12} />
        </div>
        <div className="field-row">
          <label htmlFor="batch-prefix">Prefix</label>
          <input
            id="batch-prefix"
            className="field-input"
            value={state.batchPrefix}
            onChange={(e) => dispatch({ type: 'SET_BATCH_PREFIX', prefix: e.target.value })}
            placeholder="Fig1"
          />
        </div>
        <div className="field-row">
          <label htmlFor="batch-style">Sequence</label>
          <select
            id="batch-style"
            className="field-select"
            value={state.batchStyle}
            onChange={(e) =>
              dispatch({ type: 'SET_BATCH_STYLE', style: e.target.value as NamingStyle })
            }
          >
            <option value="upper">A, B, C...</option>
            <option value="lower">a, b, c...</option>
            <option value="number">1, 2, 3...</option>
            <option value="roman">i, ii, iii...</option>
          </select>
        </div>
        <button
          className="btn-secondary"
          style={{ width: '100%' }}
          disabled={!activePage || panels.length === 0}
          onClick={() => {
            if (!activePage) return;
            dispatch({
              type: 'AUTO_NUMBER_PAGE',
              pageId: activePage.id,
              prefix: state.batchPrefix,
              style: state.batchStyle,
            });
          }}
        >
          Auto-Number (Reading Order)
        </button>
        {activePage?.detectedCaption && (
          <div className="caption-preview" title={activePage.detectedCaption}>
            {activePage.detectedCaption}
          </div>
        )}
      </section>

      {/* Auto-Detection Tuning */}
      <section className="card">
        <div className="card-title">
          <span>Detection Settings</span>
          <Sparkles size={12} />
        </div>

        <div className="field-row">
          <label htmlFor="det-bg">Background</label>
          <select
            id="det-bg"
            className="field-select"
            value={state.detectionOptions.bgMode}
            onChange={(e) =>
              dispatch({
                type: 'SET_DETECTION_OPTIONS',
                patch: { bgMode: e.target.value as 'auto' | 'light' | 'dark' },
              })
            }
          >
            <option value="auto">Auto</option>
            <option value="light">Light Paper</option>
            <option value="dark">Dark BG</option>
          </select>
        </div>

        <div className="field-row">
          <label htmlFor="det-contour">Shape</label>
          <select
            id="det-contour"
            className="field-select"
            value={state.detectionOptions.contourMode}
            onChange={(e) =>
              dispatch({
                type: 'SET_DETECTION_OPTIONS',
                patch: { contourMode: e.target.value as 'polygon' | 'rect' },
              })
            }
          >
            <option value="polygon">Polygon Contour</option>
            <option value="rect">Bounding Box</option>
          </select>
        </div>

        <div className="field-row">
          <label htmlFor="det-gap">Gap Bridge ({state.detectionOptions.gapBridge})</label>
          <input
            id="det-gap"
            type="range"
            min={3}
            max={30}
            step={1}
            value={state.detectionOptions.gapBridge}
            onChange={(e) =>
              dispatch({
                type: 'SET_DETECTION_OPTIONS',
                patch: { gapBridge: Number(e.target.value) },
              })
            }
          />
        </div>

        <div className="field-row">
          <label htmlFor="det-min">Min Size ({state.detectionOptions.minAreaPct}%)</label>
          <input
            id="det-min"
            type="range"
            min={0.1}
            max={4}
            step={0.1}
            value={state.detectionOptions.minAreaPct}
            onChange={(e) =>
              dispatch({
                type: 'SET_DETECTION_OPTIONS',
                patch: { minAreaPct: Number(e.target.value) },
              })
            }
          />
        </div>

        <label className="check-row">
          <input
            type="checkbox"
            checked={state.detectionOptions.ignoreBodyText}
            onChange={(e) =>
              dispatch({
                type: 'SET_DETECTION_OPTIONS',
                patch: { ignoreBodyText: e.target.checked },
              })
            }
          />
          <span>Ignore PDF body text & captions</span>
        </label>

        <label className="check-row">
          <input
            type="checkbox"
            checked={state.detectionOptions.autoSplitSeams}
            onChange={(e) =>
              dispatch({
                type: 'SET_DETECTION_OPTIONS',
                patch: { autoSplitSeams: e.target.checked },
              })
            }
          />
          <span>Auto-split whitespace seams</span>
        </label>

        <button
          className="btn-secondary"
          style={{ width: '100%' }}
          disabled={!activePage || Boolean(state.busyMessage)}
          onClick={onAutoDetect}
        >
          <Sparkles size={13} />
          Detect Current Page
        </button>
      </section>

      {/* View & Project Persistence */}
      <section className="card">
        <div className="card-title">
          <span>Workspace</span>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={state.showLoupe}
            onChange={(e) => dispatch({ type: 'SET_SHOW_LOUPE', value: e.target.checked })}
          />
          <span>Precision corner magnifier</span>
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="btn-secondary"
            style={{ flex: 1 }}
            disabled={state.pages.length === 0}
            onClick={onSaveProject}
            title="Save panel annotations to .figchop.json"
          >
            <Save size={13} />
            Save
          </button>
          <button
            className="btn-secondary"
            style={{ flex: 1 }}
            disabled={state.pages.length === 0}
            onClick={() => projectFileRef.current?.click()}
            title="Load panel annotations from .figchop.json"
          >
            <FolderUp size={13} />
            Load
          </button>
          <input
            ref={projectFileRef}
            type="file"
            accept=".json,.figchop.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onLoadProject(f);
              e.target.value = '';
            }}
          />
        </div>
      </section>
    </aside>
  );
};
