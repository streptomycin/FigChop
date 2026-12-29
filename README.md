# FigChop

**FigChop** is a 100% offline, single-file web tool designed to help extract clean scientific figures and irregular sub-panels from PDF manuscripts or images before feeding them into local LLMs/VLMs.

Everything runs locally inside your browser — **zero uploads, zero server, zero CDN calls**.

## Quick Start (Offline)

1. Download `figchop.html` from the [GitHub Releases](../../releases) page (or build it yourself below).
2. Double-click `figchop.html` to open it directly in any modern browser (`file://`).
3. Drop a PDF manuscript, open images, paste screenshots (`Ctrl/Cmd+V`), or click **Demo**.
4. Click **Detect**, adjust any non-rectangular polygon/mask boundaries, name panels (`Fig1A`, `Fig3e`, etc.), and click **Export** to download individual PNG/WebP/JPEG files or a batch ZIP.

## Features

- **Beyond bounding boxes**: Panels are stored as editable **polygons**, **compound unions**, or **masked cutouts** so neighboring labels, axes, and adjacent plots never bleed into the exported crop.
- **Hybrid PDF + Computer Vision detection**:
  - Uses PDF text structure (when available) to ignore body prose, headers, and captions, suggest figure prefixes (`Figure 3.` → `Fig3`), and match corner panel labels (`A`, `b`, `C`).
  - Uses adaptive foreground/edge segmentation, concave Moore-Neighbor contour tracing, and DP **whitespace seam splitting** for non-rectangular layouts.
  - Supports both light-paper figures and dark-background microscopy tiles.
- **Interactive smart editing**:
  - **Select (`V`)**: Move panels, drag rect handles or polygon vertices, click edge midpoints to insert vertices, and `Option/Alt+Click`, `Shift+Click`, Right-Click, or Double-Click a vertex or edge to remove it.
  - **Rectangle (`R`)**, **Polygon (`P`)**, **Freehand Lasso (`L`)**: Create regions manually.
  - **Knife Split (`K`)**: Slice any panel with a straight or multi-segment irregular polyline.
  - **Magic Wand (`W`)**: Single-click contour tracing around a panel.
  - **Seeded Split Brush (`B`)**: Paint green/red seeds to separate touching panels with watershed.
  - **Cutout Hole (`X`)**: Punch exclusion masks out of a selected panel.
  - **Shrink-Wrap** & **Auto-Split** per panel in the right inspector.
  - **Mask Preview (`M`)** & precision corner magnifier.
- **Batch Naming & Export**:
  - Reading-order auto-numbering (`Fig1A`, `Fig1B`, ... / `a, b, c` / `1, 2, 3` / `i, ii, iii`).
  - Live masked crop preview modal with White / Auto-BG / Transparent exterior fill and padding.
  - Single-panel download, offline batch ZIP (`fflate`), optional `manifest.json`, and `.figchop.json` project save/load.

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `V` / `R` / `P` / `L` | Select / Rectangle / Polygon / Lasso |
| `K` / `W` / `B` / `X` | Knife Split / Magic Wand / Seeded Split / Cutout Hole |
| `H` or hold `Space` | Pan canvas |
| `M` | Toggle Mask Preview |
| `Ctrl/Cmd+Z` / `Shift+Z` | Undo / Redo |
| `Delete` / `Backspace` | Delete selected panel(s) |
| `+` / `-` / `0` | Zoom in / out / Fit page |
| `Enter` / `Esc` | Finish / cancel active polygon, knife, or seed operation |
| `Option/Alt+Click` / `Shift+Click` | Remove polygon vertex or collapse edge (also Right-Click / Double-Click) |

## Development & Building

```bash
npm install
npm run dev        # Local dev server
npm run typecheck  # TypeScript check
npm test           # Unit tests (Vitest)
npm run build      # Produces standalone dist/figchop.html
```
