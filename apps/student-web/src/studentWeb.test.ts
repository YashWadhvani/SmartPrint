import { describe, expect, it } from 'vitest';
import { calculatePrintPrice, parsePageSelection } from '@smartprint/shared';

describe('Student Web domain integration helpers', () => {
  it('validates odd/even/custom pages cleanly for UI preview', () => {
    expect(parsePageSelection('ODD', 6).pages).toEqual([1, 3, 5]);
    expect(parsePageSelection('2-4, 6', 6).pages).toEqual([2, 3, 4, 6]);
  });

  it('computes consistent display totals matching backend rates', () => {
    const res = calculatePrintPrice({
      selectedPagesCount: 3,
      copies: 1,
      colourMode: 'BW',
      sides: 'SINGLE',
      rates: {
        bwSingleSidePrice: '2.00',
        bwDoubleSidePrice: '1.50',
        colourSingleSidePrice: '10.00',
        colourDoubleSidePrice: '8.00',
        minimumOrderAmount: '5.00',
      },
    });
    expect(res.finalPrice).toBe('6.00');
  });
});
