import {
  ColourMode,
  PaperSize,
  PriceEstimateDTO,
  PrintSides,
  PrinterDTO,
  ShopSettingsDTO,
  calculatePrintPrice,
  parsePageSelection,
} from '@smartprint/shared';
import { AppError } from '../../middleware/errorHandler.js';

export class PricingService {
  /**
   * Computes an authoritative estimate from backend shop settings and active printers.
   */
  calculateEstimate(params: {
    totalPagesInDocument: number;
    pageSelection: string;
    copies: number;
    colourMode: ColourMode;
    sides: PrintSides;
    paperSize: PaperSize;
    settings: ShopSettingsDTO;
    printers: PrinterDTO[];
  }): PriceEstimateDTO & { normalizedPageSelection: string } {
    const { totalPagesInDocument, pageSelection, copies, colourMode, sides, paperSize, settings, printers } =
      params;

    if (copies < 1 || copies > settings.maximumCopies) {
      throw new AppError(
        `Copies must be between 1 and ${settings.maximumCopies}.`,
        400,
        'INVALID_COPIES'
      );
    }

    let parsed;
    try {
      parsed = parsePageSelection(pageSelection, totalPagesInDocument);
    } catch (err) {
      throw new AppError(
        err instanceof Error ? err.message : 'Invalid page selection.',
        400,
        'INVALID_PAGE_SELECTION'
      );
    }

    const matchingPrinter =
      printers.find(
        (p) =>
          p.isActive &&
          p.type === colourMode &&
          (p.capabilities.supportedPaperSizes?.includes(paperSize) ?? true) &&
          (sides === 'SINGLE' || p.capabilities.supportsDuplex)
      ) ||
      printers.find((p) => p.isActive && p.type === colourMode) ||
      null;

    const price = calculatePrintPrice({
      selectedPagesCount: parsed.pages.length,
      copies,
      colourMode,
      sides,
      rates: {
        bwSingleSidePrice: settings.bwSingleSidePrice,
        bwDoubleSidePrice: settings.bwDoubleSidePrice,
        colourSingleSidePrice: settings.colourSingleSidePrice,
        colourDoubleSidePrice: settings.colourDoubleSidePrice,
        additionalCopyDiscountPercent: settings.additionalCopyDiscountPercent,
        minimumOrderAmount: settings.minimumOrderAmount,
      },
    });

    return {
      normalizedPageSelection: parsed.normalized,
      totalPagesInDocument,
      selectedPageNumbers: parsed.pages,
      selectedPagesCount: parsed.pages.length,
      copies,
      totalPrintablePages: price.totalPrintablePages,
      totalSheets: price.totalSheets,
      unitPricePerPage: price.unitPricePerPage,
      subtotal: price.subtotal,
      minimumOrderApplied: price.minimumOrderApplied,
      finalPrice: price.finalPrice,
      currency: settings.currency,
      assignedPrinter: matchingPrinter
        ? {
            id: matchingPrinter.id,
            name: matchingPrinter.name,
            type: matchingPrinter.type,
            isActive: matchingPrinter.isActive,
          }
        : null,
    };
  }
}
