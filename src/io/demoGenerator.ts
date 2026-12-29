import type { TextBlockHint } from '../types/project.ts';

export interface DemoPageResult {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  thumbnailUrl: string;
  detectedCaption: string;
  suggestedFigurePrefix: string;
  textHints: TextBlockHint[];
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Generates a realistic synthetic scientific multi-panel figure page so users
 * can explore automatic non-rectangular detection, seam splitting, and masking
 * immediately with zero external downloads.
 */
export function generateDemoFigurePage(): DemoPageResult {
  const W = 1600;
  const H = 1220;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(42);

  // White paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Subtle manuscript running header (body text hint)
  ctx.fillStyle = '#64748b';
  ctx.font = '500 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('Journal of Synthetic Bioimaging  |  Vol. 12, Issue 4  |  Research Article', 72, 46);
  ctx.fillText('Page 4', W - 132, 46);

  // ── Panel A: Borderless scatter plot + floating legend (irregular L-ish shape) ──
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.fillText('A', 76, 128);

  const ax = 152;
  const ay = 148;
  const aw = 490;
  const ah = 350;

  // Faint gridlines
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  for (let i = 1; i <= 4; i++) {
    const gy = ay + (ah * i) / 5;
    ctx.beginPath();
    ctx.moveTo(ax, gy);
    ctx.lineTo(ax + aw, gy);
    ctx.stroke();
  }

  // Open L-axes (no outer box)
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(ax, ay + ah);
  ctx.lineTo(ax + aw, ay + ah);
  ctx.stroke();

  // Axis ticks & labels
  ctx.fillStyle = '#334155';
  ctx.font = '500 18px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  for (let i = 0; i <= 5; i++) {
    const x = ax + (aw * i) / 5;
    ctx.beginPath();
    ctx.moveTo(x, ay + ah);
    ctx.lineTo(x, ay + ah + 8);
    ctx.stroke();
    ctx.fillText(String(i * 20), x, ay + ah + 28);
  }
  ctx.fillText('Dose (nM)', ax + aw / 2, ay + ah + 58);

  ctx.textAlign = 'right';
  for (let i = 0; i <= 5; i++) {
    const y = ay + ah - (ah * i) / 5;
    ctx.beginPath();
    ctx.moveTo(ax - 8, y);
    ctx.lineTo(ax, y);
    ctx.stroke();
    ctx.fillText((i * 0.2).toFixed(1), ax - 14, y + 6);
  }

  ctx.save();
  ctx.translate(ax - 62, ay + ah / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText('Normalized Response', 0, 0);
  ctx.restore();

  // Scatter points + trend line (two cohorts)
  const plotGroup = (color: string, offset: number, slope: number) => {
    ctx.fillStyle = color;
    for (let i = 0; i < 36; i++) {
      const t = i / 35;
      const x = ax + 20 + t * (aw - 40) + (rand() - 0.5) * 20;
      const yVal = Math.max(0.06, Math.min(0.95, offset + slope * t + (rand() - 0.5) * 0.17));
      const y = ay + ah - yVal * ah;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(ax + 16, ay + ah - offset * ah);
    ctx.lineTo(ax + aw - 16, ay + ah - Math.min(0.95, offset + slope) * ah);
    ctx.stroke();
  };
  plotGroup('#2563eb', 0.16, 0.68);
  plotGroup('#e11d48', 0.12, 0.29);

  // Floating legend extending to the right (creates an irregular panel contour)
  const lx = ax + aw + 24;
  const ly = ay + 18;
  ctx.textAlign = 'left';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('Legend', lx, ly + 18);
  ctx.fillStyle = '#2563eb';
  ctx.beginPath();
  ctx.arc(lx + 10, ly + 46, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#334155';
  ctx.font = '500 17px system-ui, -apple-system, sans-serif';
  ctx.fillText('Wild-type', lx + 26, ly + 52);
  ctx.fillStyle = '#e11d48';
  ctx.beginPath();
  ctx.arc(lx + 10, ly + 76, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#334155';
  ctx.fillText('Mutant Δ3', lx + 26, ly + 82);

  // ── Panel B: Bar chart with error bars & significance brackets ──
  const bx = 948;
  const by = 148;
  const bw = 540;
  const bh = 350;

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('B', 874, 128);

  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx, by + bh);
  ctx.lineTo(bx + bw, by + bh);
  ctx.stroke();

  const barLabels = ['Ctrl', 'Low', 'Med', 'High'];
  const barVals = [0.24, 0.45, 0.72, 0.86];
  const barErrs = [0.06, 0.08, 0.09, 0.07];
  const barColors = ['#64748b', '#0ea5e9', '#10b981', '#6366f1'];

  for (let i = 0; i < 4; i++) {
    const cx = bx + 80 + i * 124;
    const hPx = barVals[i] * bh;
    const ePx = barErrs[i] * bh;
    ctx.fillStyle = barColors[i];
    ctx.fillRect(cx - 34, by + bh - hPx, 68, hPx);
    // Error bar
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, by + bh - hPx - ePx);
    ctx.lineTo(cx, by + bh - hPx + ePx * 0.4);
    ctx.moveTo(cx - 12, by + bh - hPx - ePx);
    ctx.lineTo(cx + 12, by + bh - hPx - ePx);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.font = '500 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(barLabels[i], cx, by + bh + 30);
  }
  // Significance bracket
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  const s1 = bx + 80;
  const s4 = bx + 80 + 3 * 124;
  ctx.beginPath();
  ctx.moveTo(s1, by + 32);
  ctx.lineTo(s1, by + 18);
  ctx.lineTo(s4, by + 18);
  ctx.lineTo(s4, by + 32);
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('***  p < 0.001', (s1 + s4) / 2, by + 12);

  // ── Panel C: Fluorescence microscopy tile (dark background) ──
  const cx0 = 136;
  const cy0 = 638;
  const cw = 580;
  const ch = 365;

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('C', 76, 636);

  ctx.fillStyle = '#060911';
  ctx.fillRect(cx0, cy0, cw, ch);

  // Glowing cells
  for (let i = 0; i < 18; i++) {
    const px = cx0 + 48 + rand() * (cw - 96);
    const py = cy0 + 46 + rand() * (ch - 92);
    const rad = 18 + rand() * 28;
    const isGreen = i % 3 !== 0;
    const grad = ctx.createRadialGradient(px, py, rad * 0.15, px, py, rad);
    if (isGreen) {
      grad.addColorStop(0, 'rgba(134, 239, 172, 0.95)');
      grad.addColorStop(0.55, 'rgba(34, 197, 94, 0.55)');
      grad.addColorStop(1, 'rgba(6, 9, 17, 0)');
    } else {
      grad.addColorStop(0, 'rgba(249, 168, 212, 0.95)');
      grad.addColorStop(0.55, 'rgba(217, 70, 239, 0.55)');
      grad.addColorStop(1, 'rgba(6, 9, 17, 0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Scale bar + label
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(cx0 + cw - 124, cy0 + ch - 30, 96, 6);
  ctx.font = '600 16px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('20 µm', cx0 + cw - 76, cy0 + ch - 40);

  // ── Panel D: Western blot + lane labels ──
  const dx0 = 918;
  const dy0 = 648;
  const dw = 570;
  const dh = 315;

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('D', 852, 636);

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(dx0, dy0, dw, 145);
  ctx.fillRect(dx0, dy0 + 170, dw, 145);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.strokeRect(dx0, dy0, dw, 145);
  ctx.strokeRect(dx0, dy0 + 170, dw, 145);

  const blotBand = (x: number, y: number, w: number, strength: number) => {
    const grad = ctx.createRadialGradient(x + w / 2, y, 2, x + w / 2, y, w * 0.65);
    grad.addColorStop(0, `rgba(15, 23, 42, ${strength})`);
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - 10, y - 16, w + 20, 32);
  };

  const lanes = ['Ctrl', '10 nM', '50 nM', '100 nM'];
  const strengths1 = [0.3, 0.58, 0.85, 0.96];
  const strengths2 = [0.85, 0.82, 0.84, 0.86];
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  for (let i = 0; i < 4; i++) {
    const lx2 = dx0 + 48 + i * 130;
    blotBand(lx2, dy0 + 74, 86, strengths1[i]);
    blotBand(lx2, dy0 + 244, 86, strengths2[i]);
    ctx.fillStyle = '#334155';
    ctx.fillText(lanes[i], lx2 + 43, dy0 + dh + 30);
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = '#1e293b';
  ctx.font = '600 17px system-ui, -apple-system, sans-serif';
  ctx.fillText('72 kDa', dx0 - 12, dy0 + 80);
  ctx.fillText('42 kDa', dx0 - 12, dy0 + 250);

  // Caption text at bottom
  const caption =
    'Figure 1. Representative synthetic multi-panel dataset demonstrating irregular legend layout (A), bar quantification (B), fluorescence microscopy (C), and Western blot lanes (D).';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '600 19px system-ui, -apple-system, sans-serif';
  ctx.fillText('Figure 1.', 76, 1110);
  ctx.font = '400 19px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText(
    'Representative synthetic multi-panel dataset demonstrating irregular legend layout (A), bar quantification (B),',
    170,
    1110
  );
  ctx.fillText(
    'fluorescence microscopy (C), and Western blot lanes (D). All panels are generated offline inside figchop.html.',
    76,
    1140
  );

  // Thumbnail
  const tCanvas = document.createElement('canvas');
  tCanvas.width = 148;
  tCanvas.height = Math.round((H / W) * 148);
  const tCtx = tCanvas.getContext('2d')!;
  tCtx.drawImage(canvas, 0, 0, tCanvas.width, tCanvas.height);

  const textHints: TextBlockHint[] = [
    {
      text: 'Journal header',
      x: 72 / W,
      y: 22 / H,
      w: 1460 / W,
      h: 34 / H,
      isBodyText: true,
      isCaption: false,
      isPanelLabel: false,
      fontSize: 18,
    },
    {
      text: caption,
      x: 68 / W,
      y: 1084 / H,
      w: 1460 / W,
      h: 72 / H,
      isBodyText: false,
      isCaption: true,
      isPanelLabel: false,
      fontSize: 19,
    },
    { text: 'A', x: 74 / W, y: 96 / H, w: 32 / W, h: 38 / H, isBodyText: false, isCaption: false, isPanelLabel: true, fontSize: 34 },
    { text: 'B', x: 872 / W, y: 96 / H, w: 32 / W, h: 38 / H, isBodyText: false, isCaption: false, isPanelLabel: true, fontSize: 34 },
    { text: 'C', x: 74 / W, y: 604 / H, w: 32 / W, h: 38 / H, isBodyText: false, isCaption: false, isPanelLabel: true, fontSize: 34 },
    { text: 'D', x: 850 / W, y: 604 / H, w: 32 / W, h: 38 / H, isBodyText: false, isCaption: false, isPanelLabel: true, fontSize: 34 },
  ];

  return {
    canvas,
    width: W,
    height: H,
    thumbnailUrl: tCanvas.toDataURL('image/jpeg', 0.78),
    detectedCaption: caption,
    suggestedFigurePrefix: 'Fig1',
    textHints,
  };
}
