import React, { useCallback, useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import type { PageItem, PanelRegion, Point } from './types/project.ts';
import { createId } from './types/project.ts';
import { useWorkspace } from './store/useWorkspaceStore.ts';
import { loadPdfFile, renderPdfPage, renderPdfThumbnail } from './io/pdfLoader.ts';
import { isImageFile, isPdfFile, loadImageFile } from './io/imageLoader.ts';
import { generateDemoFigurePage } from './io/demoGenerator.ts';
import {
  downloadProjectJson,
  exportSinglePanel,
  parseProjectJson,
} from './io/exporter.ts';
import {
  canvasToAnalysisImage,
  runAutoSplitPanel,
  runDetectPanels,
  runMagicWand,
  runSeededSplit,
  runShrinkWrap,
} from './vision/workerClient.ts';
import { Toolbar } from './components/Toolbar.tsx';
import { PageFilmstrip } from './components/PageFilmstrip.tsx';
import { CanvasViewport, type CanvasViewportHandle } from './components/CanvasViewport.tsx';
import { InspectorPanel } from './components/InspectorPanel.tsx';
import { ExportModal } from './components/ExportModal.tsx';

export const App: React.FC = () => {
  const { state, dispatch, activePage, notify } = useWorkspace();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<CanvasViewportHandle>(null);

  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const pageCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const pageDpiRef = useRef<Map<string, number>>(new Map());

  const [activeCanvas, setActiveCanvas] = useState<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(0.65);
  const [showExport, setShowExport] = useState(false);

  const ensurePageCanvas = useCallback(
    async (pageId: string): Promise<HTMLCanvasElement | null> => {
      const page = state.pages.find((p) => p.id === pageId);
      if (!page) return null;

      const existing = pageCanvasesRef.current.get(pageId);
      const cachedDpi = pageDpiRef.current.get(pageId);
      if (existing && (page.sourceType !== 'pdf' || cachedDpi === state.pdfDpi)) {
        return existing;
      }

      if (page.sourceType === 'pdf' && pdfDocRef.current && page.pdfPageNumber) {
        const rendered = await renderPdfPage(pdfDocRef.current, page.pdfPageNumber, state.pdfDpi);
        pageCanvasesRef.current.set(pageId, rendered.canvas);
        pageDpiRef.current.set(pageId, state.pdfDpi);
        dispatch({
          type: 'UPDATE_PAGE_META',
          pageId,
          patch: {
            width: rendered.width,
            height: rendered.height,
            dpi: state.pdfDpi,
            textHints: rendered.textHints,
            detectedCaption: rendered.detectedCaption,
            suggestedFigurePrefix: rendered.suggestedFigurePrefix,
          },
        });
        return rendered.canvas;
      }
      return existing ?? null;
    },
    [dispatch, state.pages, state.pdfDpi]
  );

  // Sync active canvas when active page or DPI changes
  useEffect(() => {
    if (!state.activePageId) {
      setActiveCanvas(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const page = state.pages.find((p) => p.id === state.activePageId);
      if (!page) return;
      if (page.sourceType === 'pdf' && pageDpiRef.current.get(page.id) !== state.pdfDpi) {
        dispatch({ type: 'SET_BUSY', message: `Rendering PDF at ${state.pdfDpi} DPI...` });
      }
      try {
        const c = await ensurePageCanvas(page.id);
        if (!cancelled) setActiveCanvas(c);
      } catch (err) {
        if (!cancelled) {
          notify(err instanceof Error ? err.message : 'Failed to render page', 'error');
        }
      } finally {
        if (!cancelled) dispatch({ type: 'SET_BUSY', message: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state.activePageId, state.pdfDpi, state.pages.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLoadDemo = useCallback(async () => {
    dispatch({ type: 'SET_BUSY', message: 'Generating demo figure...' });
    try {
      const demo = generateDemoFigurePage();
      const pageId = createId('pg');
      pageCanvasesRef.current.clear();
      pdfDocRef.current = null;
      pageCanvasesRef.current.set(pageId, demo.canvas);

      const demoPage: PageItem = {
        id: pageId,
        label: 'Demo Figure 1',
        sourceType: 'demo',
        width: demo.width,
        height: demo.height,
        dpi: 200,
        thumbnailUrl: demo.thumbnailUrl,
        detectedCaption: demo.detectedCaption,
        suggestedFigurePrefix: demo.suggestedFigurePrefix,
        textHints: demo.textHints,
        panels: [],
      };

      dispatch({
        type: 'LOAD_DOCUMENT',
        documentName: 'demo_article',
        pages: [demoPage],
        activePageId: pageId,
        batchPrefix: demo.suggestedFigurePrefix,
      });
      setActiveCanvas(demo.canvas);

      // Run initial non-rectangular auto-detection right away so user sees it work
      const img = canvasToAnalysisImage(demo.canvas, 1000);
      const det = await runDetectPanels(
        img,
        state.detectionOptions,
        demo.textHints,
        demo.suggestedFigurePrefix
      );
      dispatch({
        type: 'UPDATE_PAGE_META',
        pageId,
        patch: { bgRgb: det.bgRgb },
      });
      dispatch({
        type: 'SET_PAGE_PANELS',
        pageId,
        panels: det.panels,
        recordHistory: false,
      });
      notify(`Demo loaded — detected ${det.panels.length} figure panels`);
    } finally {
      dispatch({ type: 'SET_BUSY', message: null });
    }
  }, [dispatch, notify, state.detectionOptions]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const pdfFile = files.find(isPdfFile);
      const imgFiles = files.filter(isImageFile);

      if (pdfFile) {
        dispatch({ type: 'SET_BUSY', message: `Opening ${pdfFile.name}...` });
        try {
          const loaded = await loadPdfFile(pdfFile);
          pdfDocRef.current = loaded.doc;
          pageCanvasesRef.current.clear();
          pageDpiRef.current.clear();

          const pages: PageItem[] = [];
          for (let i = 1; i <= loaded.numPages; i++) {
            pages.push({
              id: createId('pg'),
              label: `Page ${i}`,
              sourceType: 'pdf',
              pdfPageNumber: i,
              width: 1200,
              height: 1600,
              dpi: state.pdfDpi,
              textHints: [],
              panels: [],
            });
          }

          const firstRendered = await renderPdfPage(loaded.doc, 1, state.pdfDpi);
          pageCanvasesRef.current.set(pages[0].id, firstRendered.canvas);
          pageDpiRef.current.set(pages[0].id, state.pdfDpi);
          pages[0] = {
            ...pages[0],
            width: firstRendered.width,
            height: firstRendered.height,
            textHints: firstRendered.textHints,
            detectedCaption: firstRendered.detectedCaption,
            suggestedFigurePrefix: firstRendered.suggestedFigurePrefix,
          };

          dispatch({
            type: 'LOAD_DOCUMENT',
            documentName: loaded.name,
            pages,
            activePageId: pages[0].id,
            batchPrefix: firstRendered.suggestedFigurePrefix ?? 'Fig1',
          });
          setActiveCanvas(firstRendered.canvas);
          notify(`Opened ${loaded.name} (${loaded.numPages} pages)`);

          // Lazily generate thumbnails in background
          (async () => {
            for (const pg of pages) {
              if (!pg.pdfPageNumber || pdfDocRef.current !== loaded.doc) break;
              try {
                const thumb = await renderPdfThumbnail(loaded.doc, pg.pdfPageNumber, 148);
                dispatch({
                  type: 'UPDATE_PAGE_META',
                  pageId: pg.id,
                  patch: { thumbnailUrl: thumb },
                });
              } catch {
                // ignore single thumb error
              }
            }
          })();
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Failed to open PDF', 'error');
        } finally {
          dispatch({ type: 'SET_BUSY', message: null });
        }
        return;
      }

      if (imgFiles.length > 0) {
        dispatch({ type: 'SET_BUSY', message: `Loading ${imgFiles.length} image(s)...` });
        try {
          const newPages: PageItem[] = [];
          for (const f of imgFiles) {
            const loaded = await loadImageFile(f);
            const id = createId('pg');
            pageCanvasesRef.current.set(id, loaded.canvas);
            newPages.push({
              id,
              label: loaded.label,
              sourceType: 'image',
              width: loaded.width,
              height: loaded.height,
              dpi: 200,
              thumbnailUrl: loaded.thumbnailUrl,
              textHints: [],
              panels: [],
            });
          }

          if (state.pages.length === 0) {
            dispatch({
              type: 'LOAD_DOCUMENT',
              documentName: imgFiles[0].name,
              pages: newPages,
              activePageId: newPages[0].id,
            });
            setActiveCanvas(pageCanvasesRef.current.get(newPages[0].id) ?? null);
          } else {
            dispatch({ type: 'APPEND_PAGES', pages: newPages, activateFirst: true });
            setActiveCanvas(pageCanvasesRef.current.get(newPages[0].id) ?? null);
          }
          notify(`Loaded ${newPages.length} image${newPages.length === 1 ? '' : 's'}`);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Failed to load image', 'error');
        } finally {
          dispatch({ type: 'SET_BUSY', message: null });
        }
      }
    },
    [dispatch, notify, state.pages.length, state.pdfDpi]
  );

  // Clipboard paste support for screenshots/copied PDF figures
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const pasted: File[] = [];
      for (const item of items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && (isImageFile(f) || isPdfFile(f))) pasted.push(f);
        }
      }
      if (pasted.length > 0) {
        e.preventDefault();
        handleFiles(pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFiles]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) dispatch({ type: 'REDO' });
        else dispatch({ type: 'UNDO' });
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'REDO' });
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (activePage && state.selectedPanelIds.length > 0) {
          e.preventDefault();
          dispatch({
            type: 'DELETE_PANELS',
            pageId: activePage.id,
            ids: state.selectedPanelIds,
          });
        }
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'v': dispatch({ type: 'SET_TOOL', tool: 'select' }); break;
        case 'r': dispatch({ type: 'SET_TOOL', tool: 'rect' }); break;
        case 'p': dispatch({ type: 'SET_TOOL', tool: 'polygon' }); break;
        case 'l': dispatch({ type: 'SET_TOOL', tool: 'lasso' }); break;
        case 'k': dispatch({ type: 'SET_TOOL', tool: 'knife' }); break;
        case 'w': dispatch({ type: 'SET_TOOL', tool: 'wand' }); break;
        case 'b': dispatch({ type: 'SET_TOOL', tool: 'seed' }); break;
        case 'x': dispatch({ type: 'SET_TOOL', tool: 'cutout' }); break;
        case 'h': dispatch({ type: 'SET_TOOL', tool: 'pan' }); break;
        case 'm': dispatch({ type: 'SET_MASK_PREVIEW', value: !state.maskPreview }); break;
        case '0': viewportRef.current?.fitToView(); break;
        case '=':
        case '+': viewportRef.current?.zoomBy(1.2); break;
        case '-': viewportRef.current?.zoomBy(1 / 1.2); break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePage, dispatch, state.maskPreview, state.selectedPanelIds]);

  const handleAutoDetect = useCallback(async () => {
    if (!activePage || !activeCanvas) return;
    dispatch({ type: 'SET_BUSY', message: 'Detecting figure contours...' });
    try {
      const img = canvasToAnalysisImage(activeCanvas, 1000);
      const prefix = activePage.suggestedFigurePrefix ?? state.batchPrefix;
      const result = await runDetectPanels(
        img,
        state.detectionOptions,
        activePage.textHints,
        prefix
      );
      dispatch({
        type: 'UPDATE_PAGE_META',
        pageId: activePage.id,
        patch: { bgRgb: result.bgRgb },
      });
      dispatch({
        type: 'SET_PAGE_PANELS',
        pageId: activePage.id,
        panels: result.panels,
      });
      notify(
        result.panels.length > 0
          ? `Detected ${result.panels.length} panel${result.panels.length === 1 ? '' : 's'}`
          : 'No panels detected — try lowering Min Size or adjusting Background'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Detection failed', 'error');
    } finally {
      dispatch({ type: 'SET_BUSY', message: null });
    }
  }, [activeCanvas, activePage, dispatch, notify, state.batchPrefix, state.detectionOptions]);

  const handleShrinkWrap = useCallback(
    async (panel: PanelRegion) => {
      if (!activePage || !activeCanvas) return;
      dispatch({ type: 'SET_BUSY', message: `Shrink-wrapping ${panel.name}...` });
      try {
        const img = canvasToAnalysisImage(activeCanvas, 1000);
        const wrapped = await runShrinkWrap(img, panel, state.detectionOptions.bgMode, 4);
        dispatch({ type: 'UPDATE_PANEL', pageId: activePage.id, panel: wrapped });
        notify(`Tightened contour for ${panel.name}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Shrink-wrap failed', 'error');
      } finally {
        dispatch({ type: 'SET_BUSY', message: null });
      }
    },
    [activeCanvas, activePage, dispatch, notify, state.detectionOptions.bgMode]
  );

  const handleAutoSplitPanel = useCallback(
    async (panel: PanelRegion) => {
      if (!activePage || !activeCanvas) return;
      dispatch({ type: 'SET_BUSY', message: `Splitting ${panel.name} along whitespace seam...` });
      try {
        const img = canvasToAnalysisImage(activeCanvas, 1000);
        const parts = await runAutoSplitPanel(
          img,
          panel,
          state.detectionOptions.bgMode,
          activePage.panels.length
        );
        if (!parts || parts.length < 2) {
          notify('No clear whitespace seam found inside this panel — try Knife (K) or Seed Brush (B)', 'error');
          return;
        }
        dispatch({
          type: 'REPLACE_PANEL_WITH_MANY',
          pageId: activePage.id,
          panelId: panel.id,
          replacements: parts,
        });
        notify(`Split ${panel.name} into ${parts.length} panels`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Auto-split failed', 'error');
      } finally {
        dispatch({ type: 'SET_BUSY', message: null });
      }
    },
    [activeCanvas, activePage, dispatch, notify, state.detectionOptions.bgMode]
  );

  const handleMagicWandClick = useCallback(
    async (pt: Point) => {
      if (!activePage || !activeCanvas) return;
      dispatch({ type: 'SET_BUSY', message: 'Tracing panel contour...' });
      try {
        const img = canvasToAnalysisImage(activeCanvas, 1000);
        const idx = activePage.panels.length;
        const name = `${state.batchPrefix}${String.fromCharCode(65 + (idx % 26))}`;
        const panel = await runMagicWand(
          img,
          pt,
          state.detectionOptions,
          activePage.textHints,
          idx,
          name
        );
        if (!panel) {
          notify('No figure found at that location', 'error');
          return;
        }
        dispatch({ type: 'ADD_PANEL', pageId: activePage.id, panel });
        notify(`Traced ${panel.name}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Magic wand failed', 'error');
      } finally {
        dispatch({ type: 'SET_BUSY', message: null });
      }
    },
    [activeCanvas, activePage, dispatch, notify, state.batchPrefix, state.detectionOptions]
  );

  const handleApplySeedSplit = useCallback(async () => {
    if (!activePage || !activeCanvas) return;
    const has1 = state.seedStrokes.some((s) => s.label === 1);
    const has2 = state.seedStrokes.some((s) => s.label === 2);
    if (!has1 || !has2) {
      notify('Paint at least one green stroke (Panel 1) and one red stroke (Panel 2)', 'error');
      return;
    }
    dispatch({ type: 'SET_BUSY', message: 'Running watershed split...' });
    try {
      const img = canvasToAnalysisImage(activeCanvas, 900);
      const selectedPanel =
        state.selectedPanelIds.length === 1
          ? activePage.panels.find((p) => p.id === state.selectedPanelIds[0]) ?? null
          : null;
      const parts = await runSeededSplit(
        img,
        state.seedStrokes,
        selectedPanel,
        state.detectionOptions.bgMode,
        activePage.panels.length
      );
      if (!parts || parts.length < 2) {
        notify('Could not separate seeds cleanly — try painting wider strokes', 'error');
        return;
      }
      if (selectedPanel) {
        dispatch({
          type: 'REPLACE_PANEL_WITH_MANY',
          pageId: activePage.id,
          panelId: selectedPanel.id,
          replacements: parts,
        });
      } else {
        for (const p of parts) {
          dispatch({ type: 'ADD_PANEL', pageId: activePage.id, panel: p });
        }
      }
      dispatch({ type: 'CLEAR_SEED_STROKES' });
      dispatch({ type: 'SET_TOOL', tool: 'select' });
      notify('Watershed split applied');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Watershed split failed', 'error');
    } finally {
      dispatch({ type: 'SET_BUSY', message: null });
    }
  }, [activeCanvas, activePage, dispatch, notify, state.detectionOptions.bgMode, state.seedStrokes, state.selectedPanelIds]);

  const handleDownloadSingle = useCallback(
    async (panel: PanelRegion) => {
      if (!activePage || !activeCanvas) return;
      try {
        await exportSinglePanel(activeCanvas, panel, state.exportOptions, activePage.bgRgb);
        notify(`Downloaded ${panel.name}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Download failed', 'error');
      }
    },
    [activeCanvas, activePage, notify, state.exportOptions]
  );

  const handleLoadProject = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const proj = parseProjectJson(text);
        const byId = new Map<string, PanelRegion[]>();
        const byNum = new Map<number, PanelRegion[]>();
        for (const pg of proj.pages) {
          byId.set(pg.id, pg.panels);
          if (pg.pdfPageNumber) byNum.set(pg.pdfPageNumber, pg.panels);
        }
        dispatch({ type: 'APPLY_PROJECT_PANELS', pagesPanels: byId, byPdfPage: byNum });
        notify(`Loaded annotations from ${file.name}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Invalid project file', 'error');
      }
    },
    [dispatch, notify]
  );

  const hasPdfPages = state.pages.some((p) => p.sourceType === 'pdf');

  return (
    <div className="app-shell">
      <Toolbar
        onOpenFiles={() => fileInputRef.current?.click()}
        onLoadDemo={handleLoadDemo}
        onAutoDetect={handleAutoDetect}
        onOpenExport={() => setShowExport(true)}
        zoom={zoom}
        onZoomIn={() => viewportRef.current?.zoomBy(1.2)}
        onZoomOut={() => viewportRef.current?.zoomBy(1 / 1.2)}
        onFitZoom={() => viewportRef.current?.fitToView()}
        onDpiChange={(dpi) => dispatch({ type: 'SET_PDF_DPI', dpi })}
        hasPdfPages={hasPdfPages}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,image/png,image/jpeg,image/webp,image/bmp"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length > 0) handleFiles(list);
          e.target.value = '';
        }}
      />

      <div className="workspace-body">
        <PageFilmstrip />
        <CanvasViewport
          ref={viewportRef}
          sourceCanvas={activeCanvas}
          onZoomChange={setZoom}
          onMagicWandClick={handleMagicWandClick}
          onApplySeedSplit={handleApplySeedSplit}
          onFilesDropped={handleFiles}
          onOpenFiles={() => fileInputRef.current?.click()}
          onLoadDemo={handleLoadDemo}
        />
        <InspectorPanel
          onAutoDetect={handleAutoDetect}
          onShrinkWrap={handleShrinkWrap}
          onAutoSplitPanel={handleAutoSplitPanel}
          onDownloadSingle={handleDownloadSingle}
          onSaveProject={() => downloadProjectJson(state.pages, state.documentName)}
          onLoadProject={handleLoadProject}
        />
      </div>

      {showExport && (
        <ExportModal
          onClose={() => setShowExport(false)}
          getPageCanvas={ensurePageCanvas}
        />
      )}

      {state.busyMessage && (
        <div className="busy-chip">
          <span className="spinner" />
          <span>{state.busyMessage}</span>
        </div>
      )}

      {state.toast && (
        <div className={`toast ${state.toast.kind === 'error' ? 'error' : ''}`}>
          {state.toast.text}
        </div>
      )}
    </div>
  );
};
