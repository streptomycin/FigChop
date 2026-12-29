import type { NamingStyle } from '../types/project.ts';

const ROMAN_NUMERALS = [
  'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x',
  'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx',
  'xxi', 'xxii', 'xxiii', 'xxiv', 'xxv', 'xxvi', 'xxvii', 'xxviii', 'xxix', 'xxx',
];

/**
 * Sanitizes a user-provided panel name into a safe filename stem
 * while preserving readable labels such as Fig1A, Fig3e, SuppFig2_inset.
 */
export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/\.+$/g, '')
    .replace(/^\.+/g, '')
    .replace(/_+/g, '_');
  return cleaned || 'panel';
}

/**
 * Extracts a compact figure prefix from a detected caption line.
 * Examples:
 *  - "Figure 3. Representative..." -> "Fig3"
 *  - "Fig. 2 | Overview..." -> "Fig2"
 *  - "Extended Data Fig. 1. ..." -> "EDFig1"
 *  - "Supplementary Figure 4: ..." -> "SuppFig4"
 */
export function parseFigurePrefixFromCaption(caption: string): string | null {
  if (!caption) return null;
  const text = caption.replace(/\s+/g, ' ').trim();

  const extMatch = text.match(/\bExtended\s+Data\s+(?:Figure|Fig\.?)\s*(\d+[A-Za-z]?)\b/i);
  if (extMatch) return `EDFig${extMatch[1]}`;

  const suppMatch = text.match(/\b(?:Supplementary|Supplemental|Supp\.?)\s+(?:Figure|Fig\.?)\s*(S?\d+[A-Za-z]?)\b/i);
  if (suppMatch) {
    const num = suppMatch[1].replace(/^S/i, '');
    return `SuppFig${num}`;
  }

  const figMatch = text.match(/\b(?:Figure|Fig\.?)\s*(S?\d+)\b/i);
  if (figMatch) {
    const token = figMatch[1];
    return /^S/i.test(token) ? `FigS${token.slice(1)}` : `Fig${token}`;
  }

  return null;
}

function indexToAlpha(index: number, uppercase: boolean): string {
  let n = index;
  let result = '';
  do {
    const rem = n % 26;
    result = String.fromCharCode((uppercase ? 65 : 97) + rem) + result;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return result;
}

export function formatPanelSuffix(index: number, style: NamingStyle): string {
  switch (style) {
    case 'upper':
      return indexToAlpha(index, true);
    case 'lower':
      return indexToAlpha(index, false);
    case 'number':
      return String(index + 1);
    case 'roman':
      return ROMAN_NUMERALS[index] ?? String(index + 1);
  }
}

export function generatePanelNames(count: number, prefix: string, style: NamingStyle): string[] {
  const safePrefix = prefix.trim();
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    names.push(`${safePrefix}${formatPanelSuffix(i, style)}`);
  }
  return names;
}

/**
 * Ensures unique filenames by appending _2, _3, ... to duplicates (case-insensitive).
 */
export function deduplicateNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw) => {
    const base = sanitizeFilename(raw);
    const key = base.toLowerCase();
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

/**
 * Returns a Set of sanitized lowercase names that appear more than once.
 */
export function findDuplicateNames(names: string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const name of names) {
    const key = sanitizeFilename(name).toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const dupes = new Set<string>();
  for (const [key, count] of counts) {
    if (count > 1) dupes.add(key);
  }
  return dupes;
}

/**
 * Checks whether a single text token looks like a scientific panel label (A, b, C, iv).
 */
export function isLikelyPanelLabel(raw: string): boolean {
  const trimmed = raw.trim().replace(/[().:\]]$/g, '').replace(/^[(\[]/g, '');
  if (/^[A-Za-z]$/.test(trimmed)) return true;
  if (/^(?:ii|iii|iv|vi|vii|viii)$/i.test(trimmed)) return true;
  return false;
}
