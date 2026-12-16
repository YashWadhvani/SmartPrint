import { describe, expect, it } from 'vitest';
import {
  buildResumePagePlan,
  parsePageSelection,
  calculatePhysicalSheets,
  calculatePrintPrice,
} from './index.js';

describe('parsePageSelection', () => {
  it('handles ALL, ODD, EVEN', () => {
    expect(parsePageSelection('all', 4).pages).toEqual([1, 2, 3, 4]);
    expect(parsePageSelection('ODD', 5).pages).toEqual([1, 3, 5]);
    expect(parsePageSelection('even', 5).pages).toEqual([2, 4]);
  });

  it('parses custom ranges, deduplicates, and normalizes', () => {
    const res = parsePageSelection('1-3, 2, 5, 7-9', 10);
    expect(res.pages).toEqual([1, 2, 3, 5, 7, 8, 9]);
    expect(res.normalized).toBe('1-3, 5, 7-9');
  });

  it('rejects out-of-bounds or invalid ranges', () => {
    expect(() => parsePageSelection('0-3', 5)).toThrow();
    expect(() => parsePageSelection('4-2', 5)).toThrow();
    expect(() => parsePageSelection('6', 5)).toThrow();
    expect(() => parsePageSelection('even', 1)).toThrow();
  });
});

describe('buildResumePagePlan', () => {
  it('computes remaining pages for single and multi-copy interrupted jobs', () => {
    const all100 = Array.from({ length: 100 }, (_, i) => i + 1);
    const singlePlan = buildResumePagePlan({
      parsedPageNumbers: all100,
      totalCopies: 1,
      resumeFromPage: 51,
      resumeFromCopy: 1,
    });
    expect(singlePlan.firstCopyPages).toHaveLength(50);
    expect(singlePlan.firstCopyPages[0]).toBe(51);
    expect(singlePlan.remainingFullCopies).toBe(0);
    expect(singlePlan.totalRemainingPages).toBe(50);

    const multiPlan = buildResumePagePlan({
      parsedPageNumbers: [1, 2, 3, 4, 5],
      totalCopies: 3,
      resumeFromPage: 4,
      resumeFromCopy: 2,
    });
    expect(multiPlan.firstCopyPages).toEqual([4, 5]);
    expect(multiPlan.remainingFullCopies).toBe(1);
    expect(multiPlan.totalRemainingPages).toBe(7);
  });
});

describe('pricing & sheets', () => {
  it('calculates physical sheets accurately for single and double sided', () => {
    expect(calculatePhysicalSheets(5, 'SINGLE', 2)).toBe(10);
    expect(calculatePhysicalSheets(5, 'DOUBLE', 2)).toBe(6);
  });

  it('calculates decimal-safe print price with minimum order and extra copy discount', () => {
    const res = calculatePrintPrice({
      selectedPagesCount: 5,
      copies: 2,
      colourMode: 'BW',
      sides: 'DOUBLE',
      rates: {
        bwSingleSidePrice: '2.00',
        bwDoubleSidePrice: '1.50',
        colourSingleSidePrice: '8.00',
        colourDoubleSidePrice: '7.00',
        additionalCopyDiscountPercent: '10',
        minimumOrderAmount: '5.00',
      },
    });
    // Copy 1: 5 * 1.50 = 7.50 (750 paise), Copy 2: 750 * 0.9 = 675 paise => 14.25
    expect(res.totalPrintablePages).toBe(10);
    expect(res.totalSheets).toBe(6);
    expect(res.finalPrice).toBe('14.25');
  });
});
