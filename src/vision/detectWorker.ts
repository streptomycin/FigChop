import type {
  AnalysisImage,
  DetectionOptions,
  PanelRegion,
  Point,
  SeedStroke,
  TextBlockHint,
} from '../types/project.ts';
import { detectPanels } from './segmentation.ts';
import {
  autoSplitPanelBySeams,
  magicWandAtPoint,
  seededWatershedSplit,
  shrinkWrapPanel,
} from './interactive.ts';

export type WorkerRequest =
  | {
      id: number;
      type: 'detect';
      image: AnalysisImage;
      options: DetectionOptions;
      textHints: TextBlockHint[];
      prefix: string;
    }
  | {
      id: number;
      type: 'shrinkWrap';
      image: AnalysisImage;
      panel: PanelRegion;
      bgMode: 'auto' | 'light' | 'dark';
      paddingPx: number;
    }
  | {
      id: number;
      type: 'magicWand';
      image: AnalysisImage;
      point: Point;
      options: DetectionOptions;
      textHints: TextBlockHint[];
      colorIndex: number;
      suggestedName: string;
    }
  | {
      id: number;
      type: 'seededSplit';
      image: AnalysisImage;
      seeds: SeedStroke[];
      clipPanel: PanelRegion | null;
      bgMode: 'auto' | 'light' | 'dark';
      nextColorIndex: number;
    }
  | {
      id: number;
      type: 'autoSplitPanel';
      image: AnalysisImage;
      panel: PanelRegion;
      bgMode: 'auto' | 'light' | 'dark';
      nextColorIndex: number;
    };

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    let result: unknown;
    switch (req.type) {
      case 'detect':
        result = detectPanels(req.image, req.options, req.textHints, req.prefix);
        break;
      case 'shrinkWrap':
        result = shrinkWrapPanel(req.image, req.panel, req.bgMode, req.paddingPx);
        break;
      case 'magicWand':
        result = magicWandAtPoint(
          req.image,
          req.point,
          req.options,
          req.textHints,
          req.colorIndex,
          req.suggestedName
        );
        break;
      case 'seededSplit':
        result = seededWatershedSplit(
          req.image,
          req.seeds,
          req.clipPanel,
          req.bgMode,
          req.nextColorIndex
        );
        break;
      case 'autoSplitPanel':
        result = autoSplitPanelBySeams(
          req.image,
          req.panel,
          req.bgMode,
          req.nextColorIndex
        );
        break;
    }
    const resp: WorkerResponse = { id: req.id, ok: true, result };
    self.postMessage(resp);
  } catch (err) {
    const resp: WorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(resp);
  }
};
