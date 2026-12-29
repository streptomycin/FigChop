import type {
  AnalysisImage,
  DetectionOptions,
  PanelRegion,
  Point,
  SeedStroke,
  TextBlockHint,
} from '../types/project.ts';
import type { DetectionResult } from './segmentation.ts';
import { detectPanels } from './segmentation.ts';
import {
  autoSplitPanelBySeams,
  magicWandAtPoint,
  seededWatershedSplit,
  shrinkWrapPanel,
} from './interactive.ts';
import type { WorkerRequest, WorkerResponse } from './detectWorker.ts';
import DetectWorker from './detectWorker.ts?worker&inline';

let workerInstance: Worker | null = null;
let workerFailed = false;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (reason?: unknown) => void }
>();

function getWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;
  try {
    const w = new DetectWorker();
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const resp = event.data;
      const entry = pending.get(resp.id);
      if (!entry) return;
      pending.delete(resp.id);
      if (resp.ok) entry.resolve(resp.result);
      else entry.reject(new Error(resp.error));
    };
    w.onerror = () => {
      workerFailed = true;
      for (const [, entry] of pending) {
        entry.reject(new Error('Vision worker unavailable, falling back to main thread'));
      }
      pending.clear();
      workerInstance = null;
    };
    workerInstance = w;
    return w;
  } catch {
    workerFailed = true;
    return null;
  }
}

function sendOrFallback<T>(req: Omit<WorkerRequest, 'id'>, fallback: () => T): Promise<T> {
  const worker = getWorker();
  if (!worker) {
    return new Promise<T>((resolve, reject) => {
      setTimeout(() => {
        try {
          resolve(fallback());
        } catch (err) {
          reject(err);
        }
      }, 0);
    });
  }
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: (v) => resolve(v as T),
      reject: () => {
        try {
          resolve(fallback());
        } catch (err) {
          reject(err);
        }
      },
    });
    try {
      worker.postMessage({ ...req, id } as WorkerRequest);
    } catch {
      pending.delete(id);
      try {
        resolve(fallback());
      } catch (err) {
        reject(err);
      }
    }
  });
}

/**
 * Downsamples a source HTMLCanvasElement to max 1000px for fast CV analysis.
 */
export function canvasToAnalysisImage(
  canvas: HTMLCanvasElement,
  maxDim = 1000
): AnalysisImage {
  const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
  const w = Math.max(32, Math.round(canvas.width * scale));
  const h = Math.max(32, Math.round(canvas.height * scale));
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Unable to create 2D canvas context');
  ctx.drawImage(canvas, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  return { data: img.data, width: w, height: h };
}

export function runDetectPanels(
  image: AnalysisImage,
  options: DetectionOptions,
  textHints: TextBlockHint[],
  prefix: string
): Promise<DetectionResult> {
  return sendOrFallback(
    { type: 'detect', image, options, textHints, prefix } as Omit<WorkerRequest, 'id'>,
    () => detectPanels(image, options, textHints, prefix)
  );
}

export function runShrinkWrap(
  image: AnalysisImage,
  panel: PanelRegion,
  bgMode: 'auto' | 'light' | 'dark',
  paddingPx = 4
): Promise<PanelRegion> {
  return sendOrFallback(
    { type: 'shrinkWrap', image, panel, bgMode, paddingPx } as Omit<WorkerRequest, 'id'>,
    () => shrinkWrapPanel(image, panel, bgMode, paddingPx)
  );
}

export function runMagicWand(
  image: AnalysisImage,
  point: Point,
  options: DetectionOptions,
  textHints: TextBlockHint[],
  colorIndex: number,
  suggestedName: string
): Promise<PanelRegion | null> {
  return sendOrFallback(
    {
      type: 'magicWand',
      image,
      point,
      options,
      textHints,
      colorIndex,
      suggestedName,
    } as Omit<WorkerRequest, 'id'>,
    () => magicWandAtPoint(image, point, options, textHints, colorIndex, suggestedName)
  );
}

export function runSeededSplit(
  image: AnalysisImage,
  seeds: SeedStroke[],
  clipPanel: PanelRegion | null,
  bgMode: 'auto' | 'light' | 'dark',
  nextColorIndex: number
): Promise<PanelRegion[] | null> {
  return sendOrFallback(
    {
      type: 'seededSplit',
      image,
      seeds,
      clipPanel,
      bgMode,
      nextColorIndex,
    } as Omit<WorkerRequest, 'id'>,
    () => seededWatershedSplit(image, seeds, clipPanel, bgMode, nextColorIndex)
  );
}

export function runAutoSplitPanel(
  image: AnalysisImage,
  panel: PanelRegion,
  bgMode: 'auto' | 'light' | 'dark',
  nextColorIndex: number
): Promise<PanelRegion[] | null> {
  return sendOrFallback(
    {
      type: 'autoSplitPanel',
      image,
      panel,
      bgMode,
      nextColorIndex,
    } as Omit<WorkerRequest, 'id'>,
    () => autoSplitPanelBySeams(image, panel, bgMode, nextColorIndex)
  );
}
