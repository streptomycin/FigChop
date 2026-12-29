export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ShapeKind = 'rect' | 'polygon';

export type PanelSource = 'auto' | 'manual' | 'smart';

export interface PanelRegion {
  id: string;
  name: string;
  kind: ShapeKind;
  /** One or more outer polygons in normalized [0, 1] page coordinates. */
  polygons: Point[][];
  /** Optional cutout exclusion holes in normalized [0, 1] page coordinates (evenodd). */
  holes: Point[][];
  color: string;
  source: PanelSource;
}

export interface TextBlockHint {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  isBodyText: boolean;
  isCaption: boolean;
  isPanelLabel: boolean;
  fontSize: number;
}

export interface PageItem {
  id: string;
  label: string;
  sourceType: 'pdf' | 'image' | 'demo';
  pdfPageNumber?: number;
  width: number;
  height: number;
  dpi: number;
  thumbnailUrl?: string;
  detectedCaption?: string;
  suggestedFigurePrefix?: string;
  textHints: TextBlockHint[];
  panels: PanelRegion[];
  bgRgb?: [number, number, number];
}

export type ToolMode =
  | 'select'
  | 'rect'
  | 'polygon'
  | 'lasso'
  | 'knife'
  | 'wand'
  | 'seed'
  | 'cutout'
  | 'pan';

export interface DetectionOptions {
  bgMode: 'auto' | 'light' | 'dark';
  gapBridge: number;
  minAreaPct: number;
  contourMode: 'polygon' | 'rect';
  simplifyEpsilon: number;
  ignoreBodyText: boolean;
  autoSplitSeams: boolean;
}

export interface ExportOptions {
  format: 'png' | 'webp' | 'jpeg';
  quality: number;
  exteriorFill: 'white' | 'auto' | 'transparent';
  paddingPx: number;
  includeManifest: boolean;
  scope: 'current' | 'all';
}

export type NamingStyle = 'upper' | 'lower' | 'number' | 'roman';

export interface SeedStroke {
  label: 1 | 2;
  points: Point[];
  radius: number;
}

export interface AnalysisImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface SerializedProject {
  version: 1;
  documentName: string;
  savedAt: string;
  pages: Array<{
    id: string;
    label: string;
    sourceType: 'pdf' | 'image' | 'demo';
    pdfPageNumber?: number;
    width: number;
    height: number;
    dpi: number;
    detectedCaption?: string;
    suggestedFigurePrefix?: string;
    panels: PanelRegion[];
  }>;
}

export const PANEL_COLORS = [
  '#38bdf8', // sky
  '#34d399', // emerald
  '#fbbf24', // amber
  '#f472b6', // pink
  '#a78bfa', // violet
  '#fb7185', // rose
  '#22d3ee', // cyan
  '#a3e635', // lime
  '#fb923c', // orange
  '#818cf8', // indigo
];

export const DEFAULT_DETECTION_OPTIONS: DetectionOptions = {
  bgMode: 'auto',
  gapBridge: 12,
  minAreaPct: 0.4,
  contourMode: 'polygon',
  simplifyEpsilon: 4,
  ignoreBodyText: true,
  autoSplitSeams: true,
};

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: 'png',
  quality: 0.92,
  exteriorFill: 'white',
  paddingPx: 12,
  includeManifest: false,
  scope: 'all',
};

export function pickPanelColor(index: number): string {
  return PANEL_COLORS[Math.abs(index) % PANEL_COLORS.length];
}

export function createId(prefix = 'p'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}
