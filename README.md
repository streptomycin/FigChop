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

## Open-Source Acknowledgments & Third-Party Licenses

FigChop is built exclusively with **permissive open-source software** (`MIT`, `ISC`, and `Apache-2.0` — no copyleft/GPL dependencies). All third-party packages remain the property of their respective copyright holders and are governed by their original open-source licenses.

### Bundled Runtime Dependencies

These packages are bundled inside the standalone `dist/figchop.html` release artifact:

| Package | Version | Purpose | License | Copyright / Project |
|---|---|---|---|---|
| [`react`](https://react.dev) | `18.3.1` | UI framework | **MIT** | Copyright (c) Meta Platforms, Inc. / Facebook, Inc. and its affiliates |
| [`react-dom`](https://react.dev) | `18.3.1` | DOM renderer *(includes transitive `scheduler` `0.23.2`, MIT)* | **MIT** | Copyright (c) Meta Platforms, Inc. / Facebook, Inc. and its affiliates |
| [`pdfjs-dist`](https://mozilla.github.io/pdf.js/) | `4.10.38` | Offline PDF parsing, text extraction & canvas rendering | **Apache-2.0** | Mozilla Foundation & PDF.js Contributors |
| [`fflate`](https://101arrowz.github.io/fflate) | `0.8.4` | Client-side ZIP archive creation | **MIT** | Copyright (c) 2026 Arjun Barrett |
| [`lucide-react`](https://lucide.dev) | `0.469.0` | Inline SVG icons | **ISC** | Lucide Contributors *(portions derived from Feather Icons, Copyright (c) 2013–2022 Cole Bemis, **MIT**)* |

### Development & Build Tooling

These packages are used only for development, type-checking, testing, and bundling, and are **not** distributed inside the runtime `figchop.html` file:

| Package | Version | Role | License |
|---|---|---|---|
| [`vite`](https://vite.dev) | `6.4.6` | Build tool & dev server | **MIT** |
| [`@vitejs/plugin-react`](https://github.com/vitejs/vite-plugin-react) | `4.7.0` | Vite React integration | **MIT** |
| [`vite-plugin-singlefile`](https://github.com/richardtallent/vite-plugin-singlefile) | `2.3.4` | Single-file HTML bundler | **MIT** |
| [`typescript`](https://www.typescriptlang.org/) | `5.9.3` | Static type checking | **Apache-2.0** |
| [`vitest`](https://vitest.dev) | `2.1.9` | Unit test runner | **MIT** |
| [`@types/react`](https://github.com/DefinitelyTyped/DefinitelyTyped) | `18.3.33` | TypeScript definitions for React | **MIT** |
| [`@types/react-dom`](https://github.com/DefinitelyTyped/DefinitelyTyped) | `18.3.7` | TypeScript definitions for ReactDOM | **MIT** |

### Third-Party Redistribution Notice

- The standalone `dist/figchop.html` file redistributes the bundled runtime dependencies above **unmodified** in minified/inlined form under their respective `MIT`, `ISC`, and `Apache-2.0` license terms.
- Full license texts and copyright notices for all bundled runtime dependencies are provided verbatim in [`THIRD_PARTY_NOTICES.txt`](./THIRD_PARTY_NOTICES.txt) and locally in `node_modules/<package>/LICENSE` after running `npm install`.
- Use and acknowledgment of these libraries do **not** imply any endorsement, sponsorship, or affiliation by their respective authors, maintainers, or organizations (including Mozilla, Meta, or Lucide Contributors).
- All product names, logos, and trademarks belong to their respective owners.

## Disclaimers & Limitation of Liability

### No Warranty ("AS IS") & No Liability

FigChop is freely distributed via GitHub on an **"AS IS" AND "AS AVAILABLE" BASIS**, without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, accuracy, reliability, completeness, or non-infringement.

In no event shall the author(s), maintainer(s), or contributors be held liable for any claim, damages, or other liability — whether in an action of contract, tort, negligence, strict liability, or otherwise — arising from, out of, or in connection with the software or the use or other dealings in the software, including without limitation direct, indirect, incidental, special, exemplary, or consequential damages, loss of data, misidentified or clipped figure boundaries, or downstream errors in LLM/VLM outputs or scientific analyses.

### Scientific & Visual Verification

Automatic figure boundary detection, body-text suppression, whitespace seam splitting, panel-label matching, and caption parsing rely on heuristic computer-vision and PDF-layout algorithms. **Users are solely responsible for visually inspecting, correcting, and verifying all extracted panels, boundaries, and filenames** before using them in research, publications, reports, or automated LLM/VLM pipelines.

### Copyright & Manuscript Rights

FigChop is a general-purpose local utility. It does **not** grant any rights or licenses to third-party documents, figures, or images opened in the tool. Users are solely responsible for ensuring they hold the necessary legal rights, licenses, or fair-use/fair-dealing permissions to open, crop, extract, store, analyze, or redistribute figures from any PDF manuscript or copyrighted scientific publication.

### Local Execution & Privacy

All document processing, rendering, contour detection, and export packaging occur strictly locally inside your browser with zero telemetry, zero uploads, and zero external network requests. Users remain solely responsible for the security of their own device, browser environment, and exported files.

## License

FigChop is released under the [MIT License](./LICENSE). Full verbatim licenses for all bundled third-party runtime dependencies are provided in [`THIRD_PARTY_NOTICES.txt`](./THIRD_PARTY_NOTICES.txt).
