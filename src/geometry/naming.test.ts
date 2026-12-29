import { describe, expect, it } from 'vitest';
import {
  deduplicateNames,
  findDuplicateNames,
  generatePanelNames,
  isLikelyPanelLabel,
  parseFigurePrefixFromCaption,
  sanitizeFilename,
} from './naming.ts';

describe('naming', () => {
  it('sanitizes filenames while preserving Fig1A / Fig3e style labels', () => {
    expect(sanitizeFilename('Fig1A')).toBe('Fig1A');
    expect(sanitizeFilename('Fig3e')).toBe('Fig3e');
    expect(sanitizeFilename('Fig 2/a: inset*')).toBe('Fig_2_a_inset_');
    expect(sanitizeFilename('   ')).toBe('panel');
  });

  it('extracts figure prefixes from common scientific caption formats', () => {
    expect(parseFigurePrefixFromCaption('Figure 3. Representative plots')).toBe('Fig3');
    expect(parseFigurePrefixFromCaption('Fig. 2 | Dose response')).toBe('Fig2');
    expect(parseFigurePrefixFromCaption('Supplementary Figure 4: Controls')).toBe('SuppFig4');
    expect(parseFigurePrefixFromCaption('Extended Data Fig. 1. Architecture')).toBe('EDFig1');
    expect(parseFigurePrefixFromCaption('Random text without caption')).toBeNull();
  });

  it('generates panel sequences across styles', () => {
    expect(generatePanelNames(3, 'Fig1', 'upper')).toEqual(['Fig1A', 'Fig1B', 'Fig1C']);
    expect(generatePanelNames(3, 'Fig3', 'lower')).toEqual(['Fig3a', 'Fig3b', 'Fig3c']);
    expect(generatePanelNames(3, 'Fig2_', 'number')).toEqual(['Fig2_1', 'Fig2_2', 'Fig2_3']);
    expect(generatePanelNames(3, 'Fig4', 'roman')).toEqual(['Fig4i', 'Fig4ii', 'Fig4iii']);
  });

  it('detects and deduplicates colliding names case-insensitively', () => {
    const names = ['Fig1A', 'Fig1B', 'fig1a', 'Fig1A'];
    expect(findDuplicateNames(names).has('fig1a')).toBe(true);
    expect(deduplicateNames(names)).toEqual(['Fig1A', 'Fig1B', 'fig1a_2', 'Fig1A_3']);
  });

  it('recognizes likely single-letter and roman panel labels', () => {
    expect(isLikelyPanelLabel('A')).toBe(true);
    expect(isLikelyPanelLabel('(b)')).toBe(true);
    expect(isLikelyPanelLabel('C.')).toBe(true);
    expect(isLikelyPanelLabel('iv')).toBe(true);
    expect(isLikelyPanelLabel('Dose')).toBe(false);
  });
});
