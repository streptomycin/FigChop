import React, { createContext, useCallback, useContext, useReducer, useRef } from 'react';
import type {
  DetectionOptions,
  ExportOptions,
  NamingStyle,
  PageItem,
  PanelRegion,
  SeedStroke,
  ToolMode,
} from '../types/project.ts';
import {
  DEFAULT_DETECTION_OPTIONS,
  DEFAULT_EXPORT_OPTIONS,
  pickPanelColor,
} from '../types/project.ts';
import { mergePanels, sortPanelsReadingOrder } from '../geometry/polygonOps.ts';
import { generatePanelNames } from '../geometry/naming.ts';

const MAX_HISTORY = 50;

export interface WorkspaceState {
  documentName: string;
  pages: PageItem[];
  activePageId: string | null;
  selectedPanelIds: string[];
  tool: ToolMode;
  detectionOptions: DetectionOptions;
  exportOptions: ExportOptions;
  maskPreview: boolean;
  showLoupe: boolean;
  pdfDpi: number;
  seedLabel: 1 | 2;
  seedBrushRadius: number;
  seedStrokes: SeedStroke[];
  busyMessage: string | null;
  toast: { text: string; kind: 'info' | 'error' } | null;
  history: PageItem[][];
  future: PageItem[][];
  renamingPanelId: string | null;
  batchPrefix: string;
  batchStyle: NamingStyle;
}

const initialState: WorkspaceState = {
  documentName: 'demo_article',
  pages: [],
  activePageId: null,
  selectedPanelIds: [],
  tool: 'select',
  detectionOptions: DEFAULT_DETECTION_OPTIONS,
  exportOptions: DEFAULT_EXPORT_OPTIONS,
  maskPreview: false,
  showLoupe: true,
  pdfDpi: 200,
  seedLabel: 1,
  seedBrushRadius: 0.012,
  seedStrokes: [],
  busyMessage: null,
  toast: null,
  history: [],
  future: [],
  renamingPanelId: null,
  batchPrefix: 'Fig1',
  batchStyle: 'upper',
};

function pushHistory(state: WorkspaceState, nextPages: PageItem[]): Partial<WorkspaceState> {
  const history = [...state.history.slice(-(MAX_HISTORY - 1)), state.pages];
  return { pages: nextPages, history, future: [] };
}

type Action =
  | { type: 'LOAD_DOCUMENT'; documentName: string; pages: PageItem[]; activePageId: string | null; batchPrefix?: string }
  | { type: 'APPEND_PAGES'; pages: PageItem[]; activateFirst?: boolean }
  | { type: 'SET_ACTIVE_PAGE'; pageId: string }
  | { type: 'UPDATE_PAGE_META'; pageId: string; patch: Partial<PageItem> }
  | { type: 'SET_TOOL'; tool: ToolMode }
  | { type: 'SET_SELECTED'; ids: string[] }
  | { type: 'TOGGLE_SELECT'; id: string }
  | { type: 'SET_PAGE_PANELS'; pageId: string; panels: PanelRegion[]; recordHistory?: boolean; selectIds?: string[] }
  | { type: 'ADD_PANEL'; pageId: string; panel: PanelRegion; select?: boolean }
  | { type: 'UPDATE_PANEL'; pageId: string; panel: PanelRegion; recordHistory?: boolean }
  | { type: 'REPLACE_PANEL_WITH_MANY'; pageId: string; panelId: string; replacements: PanelRegion[] }
  | { type: 'DELETE_PANELS'; pageId: string; ids: string[] }
  | { type: 'MERGE_SELECTED'; pageId: string }
  | { type: 'AUTO_NUMBER_PAGE'; pageId: string; prefix: string; style: NamingStyle }
  | { type: 'COMMIT_HISTORY_SNAPSHOT'; snapshot: PageItem[] }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'SET_DETECTION_OPTIONS'; patch: Partial<DetectionOptions> }
  | { type: 'SET_EXPORT_OPTIONS'; patch: Partial<ExportOptions> }
  | { type: 'SET_MASK_PREVIEW'; value: boolean }
  | { type: 'SET_SHOW_LOUPE'; value: boolean }
  | { type: 'SET_PDF_DPI'; dpi: number }
  | { type: 'SET_SEED_LABEL'; label: 1 | 2 }
  | { type: 'SET_SEED_RADIUS'; radius: number }
  | { type: 'ADD_SEED_STROKE'; stroke: SeedStroke }
  | { type: 'CLEAR_SEED_STROKES' }
  | { type: 'SET_BUSY'; message: string | null }
  | { type: 'SET_TOAST'; toast: { text: string; kind: 'info' | 'error' } | null }
  | { type: 'SET_RENAMING_PANEL'; id: string | null }
  | { type: 'SET_BATCH_PREFIX'; prefix: string }
  | { type: 'SET_BATCH_STYLE'; style: NamingStyle }
  | { type: 'APPLY_PROJECT_PANELS'; pagesPanels: Map<string, PanelRegion[]>; byPdfPage: Map<number, PanelRegion[]> };

function reducer(state: WorkspaceState, action: Action): WorkspaceState {
  switch (action.type) {
    case 'LOAD_DOCUMENT':
      return {
        ...state,
        documentName: action.documentName,
        pages: action.pages,
        activePageId: action.activePageId,
        selectedPanelIds: [],
        seedStrokes: [],
        history: [],
        future: [],
        renamingPanelId: null,
        batchPrefix: action.batchPrefix ?? state.batchPrefix,
      };
    case 'APPEND_PAGES': {
      const pages = [...state.pages, ...action.pages];
      const activePageId =
        action.activateFirst && action.pages.length > 0
          ? action.pages[0].id
          : state.activePageId ?? action.pages[0]?.id ?? null;
      return { ...state, pages, activePageId, seedStrokes: [] };
    }
    case 'SET_ACTIVE_PAGE': {
      const page = state.pages.find((p) => p.id === action.pageId);
      return {
        ...state,
        activePageId: action.pageId,
        selectedPanelIds: [],
        seedStrokes: [],
        renamingPanelId: null,
        batchPrefix: page?.suggestedFigurePrefix ?? state.batchPrefix,
      };
    }
    case 'UPDATE_PAGE_META':
      return {
        ...state,
        pages: state.pages.map((p) =>
          p.id === action.pageId ? { ...p, ...action.patch } : p
        ),
      };
    case 'SET_TOOL':
      return {
        ...state,
        tool: action.tool,
        seedStrokes: action.tool === 'seed' ? state.seedStrokes : [],
        renamingPanelId: null,
      };
    case 'SET_SELECTED':
      return { ...state, selectedPanelIds: action.ids };
    case 'TOGGLE_SELECT': {
      const exists = state.selectedPanelIds.includes(action.id);
      return {
        ...state,
        selectedPanelIds: exists
          ? state.selectedPanelIds.filter((x) => x !== action.id)
          : [...state.selectedPanelIds, action.id],
      };
    }
    case 'SET_PAGE_PANELS': {
      const nextPages = state.pages.map((p) =>
        p.id === action.pageId ? { ...p, panels: action.panels } : p
      );
      const hist = action.recordHistory === false ? { pages: nextPages } : pushHistory(state, nextPages);
      return {
        ...state,
        ...hist,
        selectedPanelIds: action.selectIds ?? state.selectedPanelIds.filter((id) =>
          action.panels.some((pn) => pn.id === id)
        ),
      };
    }
    case 'ADD_PANEL': {
      const nextPages = state.pages.map((p) =>
        p.id === action.pageId ? { ...p, panels: [...p.panels, action.panel] } : p
      );
      return {
        ...state,
        ...pushHistory(state, nextPages),
        selectedPanelIds: action.select === false ? state.selectedPanelIds : [action.panel.id],
      };
    }
    case 'UPDATE_PANEL': {
      const nextPages = state.pages.map((p) =>
        p.id === action.pageId
          ? {
              ...p,
              panels: p.panels.map((pn) => (pn.id === action.panel.id ? action.panel : pn)),
            }
          : p
      );
      const hist = action.recordHistory === false ? { pages: nextPages } : pushHistory(state, nextPages);
      return { ...state, ...hist };
    }
    case 'REPLACE_PANEL_WITH_MANY': {
      const nextPages = state.pages.map((p) => {
        if (p.id !== action.pageId) return p;
        const idx = p.panels.findIndex((pn) => pn.id === action.panelId);
        if (idx === -1) return p;
        const next = p.panels.slice();
        next.splice(idx, 1, ...action.replacements);
        return { ...p, panels: next };
      });
      return {
        ...state,
        ...pushHistory(state, nextPages),
        selectedPanelIds: action.replacements.map((r) => r.id),
      };
    }
    case 'DELETE_PANELS': {
      const delSet = new Set(action.ids);
      const nextPages = state.pages.map((p) =>
        p.id === action.pageId
          ? { ...p, panels: p.panels.filter((pn) => !delSet.has(pn.id)) }
          : p
      );
      return {
        ...state,
        ...pushHistory(state, nextPages),
        selectedPanelIds: state.selectedPanelIds.filter((id) => !delSet.has(id)),
      };
    }
    case 'MERGE_SELECTED': {
      const page = state.pages.find((p) => p.id === action.pageId);
      if (!page || state.selectedPanelIds.length < 2) return state;
      const selSet = new Set(state.selectedPanelIds);
      const toMerge = page.panels.filter((pn) => selSet.has(pn.id));
      const merged = mergePanels(toMerge);
      if (!merged) return state;
      const firstIdx = page.panels.findIndex((pn) => selSet.has(pn.id));
      const remaining = page.panels.filter((pn) => !selSet.has(pn.id));
      remaining.splice(firstIdx, 0, merged);
      const nextPages = state.pages.map((p) =>
        p.id === action.pageId ? { ...p, panels: remaining } : p
      );
      return {
        ...state,
        ...pushHistory(state, nextPages),
        selectedPanelIds: [merged.id],
      };
    }
    case 'AUTO_NUMBER_PAGE': {
      const page = state.pages.find((p) => p.id === action.pageId);
      if (!page || page.panels.length === 0) return state;
      const sorted = sortPanelsReadingOrder(page.panels);
      const names = generatePanelNames(sorted.length, action.prefix, action.style);
      const renamed = sorted.map((pn, i) => ({
        ...pn,
        name: names[i],
        color: pickPanelColor(i),
      }));
      const nextPages = state.pages.map((p) =>
        p.id === action.pageId ? { ...p, panels: renamed } : p
      );
      return { ...state, ...pushHistory(state, nextPages) };
    }
    case 'COMMIT_HISTORY_SNAPSHOT': {
      const history = [...state.history.slice(-(MAX_HISTORY - 1)), action.snapshot];
      return { ...state, history, future: [] };
    }
    case 'UNDO': {
      if (state.history.length === 0) return state;
      const prev = state.history[state.history.length - 1];
      return {
        ...state,
        pages: prev,
        history: state.history.slice(0, -1),
        future: [state.pages, ...state.future.slice(0, MAX_HISTORY - 1)],
        selectedPanelIds: [],
      };
    }
    case 'REDO': {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        ...state,
        pages: next,
        history: [...state.history, state.pages],
        future: state.future.slice(1),
        selectedPanelIds: [],
      };
    }
    case 'SET_DETECTION_OPTIONS':
      return { ...state, detectionOptions: { ...state.detectionOptions, ...action.patch } };
    case 'SET_EXPORT_OPTIONS':
      return { ...state, exportOptions: { ...state.exportOptions, ...action.patch } };
    case 'SET_MASK_PREVIEW':
      return { ...state, maskPreview: action.value };
    case 'SET_SHOW_LOUPE':
      return { ...state, showLoupe: action.value };
    case 'SET_PDF_DPI':
      return { ...state, pdfDpi: action.dpi };
    case 'SET_SEED_LABEL':
      return { ...state, seedLabel: action.label };
    case 'SET_SEED_RADIUS':
      return { ...state, seedBrushRadius: action.radius };
    case 'ADD_SEED_STROKE':
      return { ...state, seedStrokes: [...state.seedStrokes, action.stroke] };
    case 'CLEAR_SEED_STROKES':
      return { ...state, seedStrokes: [] };
    case 'SET_BUSY':
      return { ...state, busyMessage: action.message };
    case 'SET_TOAST':
      return { ...state, toast: action.toast };
    case 'SET_RENAMING_PANEL':
      return { ...state, renamingPanelId: action.id };
    case 'SET_BATCH_PREFIX':
      return { ...state, batchPrefix: action.prefix };
    case 'SET_BATCH_STYLE':
      return { ...state, batchStyle: action.style };
    case 'APPLY_PROJECT_PANELS': {
      const nextPages = state.pages.map((p) => {
        const byId = action.pagesPanels.get(p.id);
        const byNum = p.pdfPageNumber ? action.byPdfPage.get(p.pdfPageNumber) : undefined;
        const found = byId ?? byNum;
        return found ? { ...p, panels: found } : p;
      });
      return { ...state, ...pushHistory(state, nextPages), selectedPanelIds: [] };
    }
    default:
      return state;
  }
}

interface WorkspaceContextValue {
  state: WorkspaceState;
  dispatch: React.Dispatch<Action>;
  activePage: PageItem | null;
  notify: (text: string, kind?: 'info' | 'error') => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(reducer, initialState);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    dispatch({ type: 'SET_TOAST', toast: { text, kind } });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      dispatch({ type: 'SET_TOAST', toast: null });
    }, 3200);
  }, []);

  const activePage = state.pages.find((p) => p.id === state.activePageId) ?? null;

  return React.createElement(
    WorkspaceContext.Provider,
    { value: { state, dispatch, activePage, notify } },
    children
  );
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
