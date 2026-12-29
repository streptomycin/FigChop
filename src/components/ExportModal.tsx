import React, { useEffect, useState } from 'react';
import { Download, FileArchive, X } from 'lucide-react';
import type { PageItem, PanelRegion } from '../types/project.ts';
import { useWorkspace } from '../store/useWorkspaceStore.ts';
import { exportBatchZip, exportSinglePanel, renderPanelToCanvas } from '../io/exporter.ts';
import { deduplicateNames } from '../geometry/naming.ts';

interface ExportModalProps {
  onClose: () => void;
  getPageCanvas: (pageId: string) => Promise<HTMLCanvasElement | null>;
}

interface PreviewCardItem {
  id: string;
  page: PageItem;
  panel: PanelRegion;
  filename: string;
  dataUrl: string;
  width: number;
  height: number;
}

export const ExportModal: React.FC<ExportModalProps> = ({ onClose, getPageCanvas }) => {
  const { state, dispatch, activePage, notify } = useWorkspace();
  const [previews, setPreviews] = useState<PreviewCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const opts = state.exportOptions;
  const targetPages =
    opts.scope === 'current' && activePage ? [activePage] : state.pages;
  const ext = opts.format === 'jpeg' ? 'jpg' : opts.format;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    (async () => {
      const items: Array<{ page: PageItem; panel: PanelRegion }> = [];
      for (const p of targetPages) {
        for (const pn of p.panels) {
          items.push({ page: p, panel: pn });
        }
      }
      const uniqueNames = deduplicateNames(items.map((i) => i.panel.name));
      const next: PreviewCardItem[] = [];

      for (let i = 0; i < items.length; i++) {
        if (cancelled) return;
        const { page, panel } = items[i];
        const src = await getPageCanvas(page.id);
        if (!src) continue;
        const cropped = renderPanelToCanvas(src, panel, opts, page.bgRgb);

        // Downscale thumbnail preview for snappy modal rendering
        const maxThumb = 280;
        const scale = Math.min(1, maxThumb / Math.max(cropped.width, cropped.height));
        const t = document.createElement('canvas');
        t.width = Math.max(1, Math.round(cropped.width * scale));
        t.height = Math.max(1, Math.round(cropped.height * scale));
        const tCtx = t.getContext('2d')!;
        tCtx.drawImage(cropped, 0, 0, t.width, t.height);

        next.push({
          id: `${page.id}_${panel.id}`,
          page,
          panel,
          filename: `${uniqueNames[i]}.${ext}`,
          dataUrl: t.toDataURL(opts.format === 'jpeg' ? 'image/jpeg' : 'image/png', 0.85),
          width: cropped.width,
          height: cropped.height,
        });
      }

      if (!cancelled) {
        setPreviews(next);
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    opts.format,
    opts.exteriorFill,
    opts.paddingPx,
    opts.scope,
    opts.quality,
    state.pages,
    state.activePageId,
    getPageCanvas,
    ext,
  ]);

  const handleExportZip = async () => {
    setExporting(true);
    try {
      const count = await exportBatchZip(
        targetPages,
        getPageCanvas,
        opts,
        state.documentName
      );
      notify(`Exported ${count} panel${count === 1 ? '' : 's'} as ZIP`);
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h3>Export Masked Figure Panels</h3>
          <button className="btn-icon" onClick={onClose} aria-label="Close export modal">
            <X size={16} />
          </button>
        </div>

        <div className="modal-controls">
          <div className="field-row">
            <label htmlFor="exp-scope">Scope</label>
            <select
              id="exp-scope"
              className="field-select"
              value={opts.scope}
              onChange={(e) =>
                dispatch({
                  type: 'SET_EXPORT_OPTIONS',
                  patch: { scope: e.target.value as 'current' | 'all' },
                })
              }
            >
              <option value="all">All Pages</option>
              <option value="current">Current Page</option>
            </select>
          </div>

          <div className="field-row">
            <label htmlFor="exp-fmt">Format</label>
            <select
              id="exp-fmt"
              className="field-select"
              value={opts.format}
              onChange={(e) =>
                dispatch({
                  type: 'SET_EXPORT_OPTIONS',
                  patch: { format: e.target.value as 'png' | 'webp' | 'jpeg' },
                })
              }
            >
              <option value="png">PNG</option>
              <option value="webp">WebP</option>
              <option value="jpeg">JPEG</option>
            </select>
          </div>

          <div className="field-row">
            <label htmlFor="exp-fill">Outside Mask</label>
            <select
              id="exp-fill"
              className="field-select"
              value={opts.exteriorFill}
              onChange={(e) =>
                dispatch({
                  type: 'SET_EXPORT_OPTIONS',
                  patch: {
                    exteriorFill: e.target.value as 'white' | 'auto' | 'transparent',
                  },
                })
              }
            >
              <option value="white">Solid White</option>
              <option value="auto">Auto Background</option>
              <option value="transparent" disabled={opts.format === 'jpeg'}>
                Transparent Alpha
              </option>
            </select>
          </div>

          <div className="field-row">
            <label htmlFor="exp-pad">Padding ({opts.paddingPx}px)</label>
            <input
              id="exp-pad"
              type="range"
              min={0}
              max={48}
              step={2}
              value={opts.paddingPx}
              onChange={(e) =>
                dispatch({
                  type: 'SET_EXPORT_OPTIONS',
                  patch: { paddingPx: Number(e.target.value) },
                })
              }
            />
          </div>

          <label className="check-row">
            <input
              type="checkbox"
              checked={opts.includeManifest}
              onChange={(e) =>
                dispatch({
                  type: 'SET_EXPORT_OPTIONS',
                  patch: { includeManifest: e.target.checked },
                })
              }
            />
            <span>Include manifest.json</span>
          </label>
        </div>

        <div className="export-grid">
          {loading ? (
            <div style={{ color: 'var(--text-muted)', padding: 20 }}>Rendering previews...</div>
          ) : previews.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', padding: 20 }}>No panels to export.</div>
          ) : (
            previews.map((item) => (
              <div key={item.id} className="export-card">
                <div className="export-thumb">
                  <img src={item.dataUrl} alt={item.filename} />
                </div>
                <div className="export-card-meta">
                  <span className="export-filename" title={item.filename}>
                    {item.filename}
                  </span>
                  <button
                    className="btn-icon"
                    style={{ width: 24, height: 24 }}
                    title={`Download ${item.filename}`}
                    onClick={async () => {
                      const src = await getPageCanvas(item.page.id);
                      if (src) await exportSinglePanel(src, item.panel, opts, item.page.bgRgb);
                    }}
                  >
                    <Download size={13} />
                  </button>
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
                  {item.width}×{item.height}px · {item.page.label}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {previews.length} panel{previews.length === 1 ? '' : 's'} ready · 100% offline export
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              className="btn-primary"
              disabled={previews.length === 0 || exporting}
              onClick={handleExportZip}
            >
              <FileArchive size={14} />
              {exporting ? 'Packaging ZIP...' : `Download ZIP (${previews.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
