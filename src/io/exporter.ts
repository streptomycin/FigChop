import { zipSync, strToU8 } from 'fflate';
import type {
  ExportOptions,
  PageItem,
  PanelRegion,
  SerializedProject,
} from '../types/project.ts';
import { getPolygonsBBox } from '../geometry/polygonOps.ts';
import { deduplicateNames, sanitizeFilename } from '../geometry/naming.ts';

function formatToMime(format: ExportOptions['format']): string {
  switch (format) {
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'jpeg':
      return 'image/jpeg';
  }
}

function formatToExt(format: ExportOptions['format']): string {
  return format === 'jpeg' ? 'jpg' : format;
}

/**
 * Renders a single PanelRegion cropped and masked cleanly to its polygon/compound
 * boundary (including exclusion holes) with optional padding and background fill.
 */
export function renderPanelToCanvas(
  sourceCanvas: HTMLCanvasElement,
  panel: PanelRegion,
  exportOpts: ExportOptions,
  bgRgb: [number, number, number] = [255, 255, 255]
): HTMLCanvasElement {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const bbox = getPolygonsBBox(panel.polygons);

  const sx = Math.max(0, Math.floor(bbox.x * sw));
  const sy = Math.max(0, Math.floor(bbox.y * sh));
  const sx2 = Math.min(sw, Math.ceil((bbox.x + bbox.w) * sw));
  const sy2 = Math.min(sh, Math.ceil((bbox.y + bbox.h) * sh));
  const cropW = Math.max(1, sx2 - sx);
  const cropH = Math.max(1, sy2 - sy);

  const pad = Math.max(0, Math.round(exportOpts.paddingPx));
  const outW = cropW + pad * 2;
  const outH = cropH + pad * 2;

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Unable to create export canvas context');

  const fillMode =
    exportOpts.format === 'jpeg' && exportOpts.exteriorFill === 'transparent'
      ? 'white'
      : exportOpts.exteriorFill;

  if (fillMode === 'white') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
  } else if (fillMode === 'auto') {
    ctx.fillStyle = `rgb(${bgRgb[0]}, ${bgRgb[1]}, ${bgRgb[2]})`;
    ctx.fillRect(0, 0, outW, outH);
  } else {
    ctx.clearRect(0, 0, outW, outH);
  }

  // Build compound clip path using evenodd rule so holes exclude unwanted pixels
  ctx.save();
  const path = new Path2D();
  for (const poly of panel.polygons) {
    if (poly.length < 3) continue;
    path.moveTo(poly[0].x * sw - sx + pad, poly[0].y * sh - sy + pad);
    for (let i = 1; i < poly.length; i++) {
      path.lineTo(poly[i].x * sw - sx + pad, poly[i].y * sh - sy + pad);
    }
    path.closePath();
  }
  for (const hole of panel.holes) {
    if (hole.length < 3) continue;
    path.moveTo(hole[0].x * sw - sx + pad, hole[0].y * sh - sy + pad);
    for (let i = 1; i < hole.length; i++) {
      path.lineTo(hole[i].x * sw - sx + pad, hole[i].y * sh - sy + pad);
    }
    path.closePath();
  }
  ctx.clip(path, 'evenodd');
  ctx.drawImage(sourceCanvas, sx, sy, cropW, cropH, pad, pad, cropW, cropH);
  ctx.restore();

  return out;
}

export function canvasToUint8(
  canvas: HTMLCanvasElement,
  exportOpts: ExportOptions
): Promise<Uint8Array> {
  const mime = formatToMime(exportOpts.format);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode exported image'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      mime,
      exportOpts.quality
    );
  });
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportSinglePanel(
  sourceCanvas: HTMLCanvasElement,
  panel: PanelRegion,
  exportOpts: ExportOptions,
  bgRgb?: [number, number, number]
): Promise<void> {
  const rendered = renderPanelToCanvas(sourceCanvas, panel, exportOpts, bgRgb);
  const bytes = await canvasToUint8(rendered, exportOpts);
  const ext = formatToExt(exportOpts.format);
  const filename = `${sanitizeFilename(panel.name)}.${ext}`;
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  triggerDownload(new Blob([ab], { type: formatToMime(exportOpts.format) }), filename);
}

export async function exportBatchZip(
  pages: PageItem[],
  getPageCanvas: (pageId: string) => Promise<HTMLCanvasElement | null>,
  exportOpts: ExportOptions,
  documentName: string
): Promise<number> {
  const ext = formatToExt(exportOpts.format);
  const entries: Array<{ page: PageItem; panel: PanelRegion }> = [];
  for (const page of pages) {
    for (const panel of page.panels) {
      entries.push({ page, panel });
    }
  }
  if (entries.length === 0) return 0;

  const uniqueStems = deduplicateNames(entries.map((e) => e.panel.name));
  const files: Record<string, Uint8Array> = {};
  const manifestPanels: Array<Record<string, unknown>> = [];

  for (let i = 0; i < entries.length; i++) {
    const { page, panel } = entries[i];
    const canvas = await getPageCanvas(page.id);
    if (!canvas) continue;
    const rendered = renderPanelToCanvas(canvas, panel, exportOpts, page.bgRgb);
    const bytes = await canvasToUint8(rendered, exportOpts);
    const filename = `${uniqueStems[i]}.${ext}`;
    files[filename] = bytes;

    if (exportOpts.includeManifest) {
      const bbox = getPolygonsBBox(panel.polygons);
      manifestPanels.push({
        name: uniqueStems[i],
        filename,
        pageLabel: page.label,
        pdfPage: page.pdfPageNumber ?? null,
        width: rendered.width,
        height: rendered.height,
        bboxNormalized: [
          Number(bbox.x.toFixed(4)),
          Number(bbox.y.toFixed(4)),
          Number((bbox.x + bbox.w).toFixed(4)),
          Number((bbox.y + bbox.h).toFixed(4)),
        ],
        polygonsNormalized: panel.polygons.map((poly) =>
          poly.map((p) => [Number(p.x.toFixed(4)), Number(p.y.toFixed(4))])
        ),
        detectedCaption: page.detectedCaption ?? null,
      });
    }
  }

  if (exportOpts.includeManifest) {
    const manifest = {
      sourceFile: documentName,
      exportedAt: new Date().toISOString(),
      format: exportOpts.format,
      panels: manifestPanels,
    };
    files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  }

  const zipped = zipSync(files, { level: 0 });
  const zipStem = sanitizeFilename(documentName.replace(/\.[^.]+$/, '') || 'figchop');
  const ab = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
  triggerDownload(new Blob([ab], { type: 'application/zip' }), `${zipStem}_panels.zip`);
  return manifestPanels.length || entries.length;
}

export function downloadProjectJson(pages: PageItem[], documentName: string): void {
  const payload: SerializedProject = {
    version: 1,
    documentName,
    savedAt: new Date().toISOString(),
    pages: pages.map((p) => ({
      id: p.id,
      label: p.label,
      sourceType: p.sourceType,
      pdfPageNumber: p.pdfPageNumber,
      width: p.width,
      height: p.height,
      dpi: p.dpi,
      detectedCaption: p.detectedCaption,
      suggestedFigurePrefix: p.suggestedFigurePrefix,
      panels: p.panels,
    })),
  };
  const stem = sanitizeFilename(documentName.replace(/\.[^.]+$/, '') || 'project');
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerDownload(blob, `${stem}.figchop.json`);
}

export function parseProjectJson(text: string): SerializedProject {
  const parsed = JSON.parse(text) as SerializedProject;
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.pages)) {
    throw new Error('Invalid .figchop.json project file');
  }
  return parsed;
}
