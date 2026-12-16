import { ColourMode, PrintSides } from './types.js';

export interface PricingRatesInput {
  bwSingleSidePrice: string | number;
  bwDoubleSidePrice: string | number;
  colourSingleSidePrice: string | number;
  colourDoubleSidePrice: string | number;
  additionalCopyDiscountPercent?: string | number;
  minimumOrderAmount?: string | number;
}

export interface PriceCalculationResult {
  unitPricePerPagePaise: number;
  unitPricePerPage: string;
  totalPrintablePages: number;
  totalSheets: number;
  subtotalPaise: number;
  subtotal: string;
  minimumOrderApplied: boolean;
  finalPricePaise: number;
  finalPrice: string;
}

/**
 * Converts a decimal currency string or number (e.g. "2.50" or 2.5) into integer minor units (paise/cents).
 * Avoids IEEE-754 floating-point drift during arithmetic.
 */
export function toMinorUnits(value: string | number): number {
  const normalized = typeof value === 'number' ? value.toFixed(2) : value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`Invalid monetary amount: "${value}"`);
  }
  const [wholePart = '0', fracPart = ''] = normalized.split('.');
  const paddedFrac = (fracPart + '00').slice(0, 2);
  return Number(wholePart) * 100 + Number(paddedFrac);
}

export function fromMinorUnits(minorUnits: number): string {
  const safe = Math.round(minorUnits);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

/**
 * Computes physical sheets needed for a single copy given selectedPagesCount and sides,
 * multiplied by copies. Each copy starts on a fresh sheet.
 */
export function calculatePhysicalSheets(
  selectedPagesCount: number,
  sides: PrintSides,
  copies: number
): number {
  if (selectedPagesCount < 1 || copies < 1) {
    throw new Error('Selected pages and copies must be at least 1.');
  }
  const sheetsPerCopy = sides === 'DOUBLE' ? Math.ceil(selectedPagesCount / 2) : selectedPagesCount;
  return sheetsPerCopy * copies;
}

/**
 * Authoritative decimal-safe pricing calculation using integer minor units.
 */
export function calculatePrintPrice(params: {
  selectedPagesCount: number;
  copies: number;
  colourMode: ColourMode;
  sides: PrintSides;
  rates: PricingRatesInput;
}): PriceCalculationResult {
  const { selectedPagesCount, copies, colourMode, sides, rates } = params;
  if (selectedPagesCount < 1 || copies < 1) {
    throw new Error('Pages and copies must be >= 1.');
  }

  let rateInput: string | number;
  if (colourMode === 'BW' && sides === 'SINGLE') {
    rateInput = rates.bwSingleSidePrice;
  } else if (colourMode === 'BW' && sides === 'DOUBLE') {
    rateInput = rates.bwDoubleSidePrice;
  } else if (colourMode === 'COLOUR' && sides === 'SINGLE') {
    rateInput = rates.colourSingleSidePrice;
  } else {
    rateInput = rates.colourDoubleSidePrice;
  }

  const unitPricePerPagePaise = toMinorUnits(rateInput);
  const totalPrintablePages = selectedPagesCount * copies;
  const totalSheets = calculatePhysicalSheets(selectedPagesCount, sides, copies);

  // First copy at full price, additional copies eligible for optional discount
  const firstCopyPaise = selectedPagesCount * unitPricePerPagePaise;
  const discountPct = rates.additionalCopyDiscountPercent
    ? Number(rates.additionalCopyDiscountPercent)
    : 0;
  const clampedDiscountPct = Math.max(0, Math.min(90, discountPct));
  const extraCopies = copies - 1;
  const extraCopiesRawPaise = extraCopies * selectedPagesCount * unitPricePerPagePaise;
  const extraCopiesDiscountedPaise = Math.round(
    (extraCopiesRawPaise * (100 - clampedDiscountPct)) / 100
  );

  const subtotalPaise = firstCopyPaise + extraCopiesDiscountedPaise;
  const minOrderPaise = rates.minimumOrderAmount ? toMinorUnits(rates.minimumOrderAmount) : 0;
  const minimumOrderApplied = subtotalPaise < minOrderPaise;
  const finalPricePaise = minimumOrderApplied ? minOrderPaise : subtotalPaise;

  return {
    unitPricePerPagePaise,
    unitPricePerPage: fromMinorUnits(unitPricePerPagePaise),
    totalPrintablePages,
    totalSheets,
    subtotalPaise,
    subtotal: fromMinorUnits(subtotalPaise),
    minimumOrderApplied,
    finalPricePaise,
    finalPrice: fromMinorUnits(finalPricePaise),
  };
}
