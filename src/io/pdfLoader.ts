import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerRaw from 'pdfjs-dist/build/pdf.worker.min.mjs?raw';
import type { TextBlockHint } from '../types/project.ts';
import { isLikelyPanelLabel, parseFigurePrefixFromCaption } from '../geometry/naming.ts';

let workerConfigured = false;

function ensureOfflinePdfWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  try {
    const blob = new Blob([pdfWorkerRaw], { type: 'text/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    try {
      const worker = new Worker(workerUrl, { type: 'module' });
      pdfjsLib.GlobalWorkerOptions.workerPort = worker;
    } catch {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
    }
  } catch {
    // Allow pdf.js to fall back to fake worker if Blob workers are disallowed
  }
}

export interface LoadedPdf {
  doc: pdfjsLib.PDFDocumentProxy;
  numPages: number;
  name: string;
}

export async function loadPdfFile(file: File): Promise<LoadedPdf> {
  ensureOfflinePdfWorker();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: false,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  return {
    doc,
    numPages: doc.numPages,
    name: file.name,
  };
}

export async function renderPdfThumbnail(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  targetWidth = 148
): Promise<string> {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = targetWidth / Math.max(1, base.width);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.72);
}

interface RawTextItem {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
}

function classifyPdfTextHints(
  rawItems: RawTextItem[]
): {
  textHints: TextBlockHint[];
  detectedCaption?: string;
  suggestedFigurePrefix?: string;
} {
  if (rawItems.length === 0) return { textHints: [] };

  // Estimate body font size as median weighted by char count
  const sizes: number[] = [];
  for (const item of rawItems) {
    const reps = Math.min(20, Math.max(1, item.text.trim().length));
    for (let i = 0; i < reps; i++) sizes.push(item.fontSize);
  }
  sizes.sort((a, b) => a - b);
  const bodySize = sizes[sizes.length >> 1] || 10;

  // Group horizontally close items on the same baseline into lines
  const sorted = rawItems.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Array<{ items: RawTextItem[]; x: number; y: number; x2: number; y2: number; text: string }> = [];

  for (const item of sorted) {
    const t = item.text.trim();
    if (!t) continue;
    let placed = false;
    for (const line of lines) {
      const sameBaseline = Math.abs(item.y - line.y) < Math.max(0.008, item.h * 0.75);
      const closeX = item.x - line.x2 < 0.045 && item.x >= line.x - 0.01;
      if (sameBaseline && closeX) {
        line.items.push(item);
        line.x2 = Math.max(line.x2, item.x + item.w);
        line.y2 = Math.max(line.y2, item.y + item.h);
        line.text = `${line.text} ${t}`;
        placed = true;
        break;
      }
    }
    if (!placed) {
      lines.push({
        items: [item],
        x: item.x,
        y: item.y,
        x2: item.x + item.w,
        y2: item.y + item.h,
        text: t,
      });
    }
  }

  let detectedCaption: string | undefined;
  let suggestedFigurePrefix: string | undefined;
  let inCaptionBlock = false;
  let lastCaptionY = -1;

  const captionLines: string[] = [];
  const textHints: TextBlockHint[] = [];

  for (const line of lines) {
    const lineText = line.text.trim();
    const lw = Math.max(0.001, line.x2 - line.x);
    const lh = Math.max(0.001, line.y2 - line.y);
    const avgFont = line.items.reduce((s, it) => s + it.fontSize, 0) / line.items.length;

    const startsCaption = /^(?:Extended\s+Data\s+|Supplementary\s+|Supplemental\s+|Supp\.?\s+)?(?:Figure|Fig\.?)\s*S?\d+[A-Za-z]?\s*[.|:—–-]/i.test(
      lineText
    );

    let isCaption = false;
    if (startsCaption) {
      isCaption = true;
      inCaptionBlock = true;
      lastCaptionY = line.y2;
      captionLines.push(lineText);
      const prefix = parseFigurePrefixFromCaption(lineText);
      if (prefix && !suggestedFigurePrefix) suggestedFigurePrefix = prefix;
    } else if (
      inCaptionBlock &&
      line.y - lastCaptionY < Math.max(0.028, lh * 2.2) &&
      lw > 0.22
    ) {
      isCaption = true;
      lastCaptionY = line.y2;
      if (captionLines.length < 6) captionLines.push(lineText);
    } else {
      inCaptionBlock = false;
    }

    // Long prose lines are treated as body text to keep figures clean
    const wordCount = lineText.split(/\s+/).length;
    const isRunningHeaderOrFooter = (line.y < 0.055 || line.y > 0.945) && !startsCaption;
    const isBodyText =
      !isCaption &&
      (isRunningHeaderOrFooter ||
        (wordCount >= 6 && lw > 0.28 && avgFont <= bodySize * 1.25));

    // Individual short isolated panel markers (A, b, C, iv)
    for (const item of line.items) {
      const token = item.text.trim();
      if (
        !isBodyText &&
        !isCaption &&
        wordCount <= 2 &&
        isLikelyPanelLabel(token) &&
        item.fontSize >= bodySize * 0.95
      ) {
        textHints.push({
          text: token,
          x: item.x,
          y: item.y,
          w: item.w,
          h: item.h,
          isBodyText: false,
          isCaption: false,
          isPanelLabel: true,
          fontSize: item.fontSize,
        });
      }
    }

    if (isBodyText || isCaption) {
      textHints.push({
        text: lineText,
        x: line.x,
        y: line.y,
        w: lw,
        h: lh,
        isBodyText,
        isCaption,
        isPanelLabel: false,
        fontSize: avgFont,
      });
    }
  }

  if (captionLines.length > 0) {
    detectedCaption = captionLines.join(' ').slice(0, 600);
  }

  return { textHints, detectedCaption, suggestedFigurePrefix };
}

export interface RenderedPdfPage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  textHints: TextBlockHint[];
  detectedCaption?: string;
  suggestedFigurePrefix?: string;
}

export async function renderPdfPage(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  dpi = 200
): Promise<RenderedPdfPage> {
  const page = await doc.getPage(pageNumber);
  const scale = dpi / 72;
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.round(viewport.width));
  const height = Math.max(1, Math.round(viewport.height));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create 2D canvas context for PDF rendering');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  await page.render({ canvasContext: ctx, viewport }).promise;

  let rawItems: RawTextItem[] = [];
  try {
    const content = await page.getTextContent();
    const baseVP = page.getViewport({ scale: 1 });
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(baseVP.transform, item.transform);
      const fontSize = Math.hypot(tx[0], tx[1]) || item.height || 10;
      const x = tx[4] / baseVP.width;
      const yBottom = tx[5] / baseVP.height;
      const h = Math.max(fontSize / baseVP.height, (item.height || 0) / baseVP.height);
      const w = Math.max(0.002, (item.width || fontSize * 0.5) / baseVP.width);
      const y = yBottom - h;
      if (x < -0.02 || x > 1.02 || y < -0.02 || y > 1.02) continue;
      rawItems.push({
        text: item.str,
        x: Math.max(0, x),
        y: Math.max(0, y),
        w: Math.min(1, w),
        h: Math.min(1, h),
        fontSize,
      });
    }
  } catch {
    // Graceful fallback if text extraction fails on a malformed PDF page
  }

  const { textHints, detectedCaption, suggestedFigurePrefix } = classifyPdfTextHints(rawItems);

  return {
    canvas,
    width,
    height,
    textHints,
    detectedCaption,
    suggestedFigurePrefix,
  };
}
