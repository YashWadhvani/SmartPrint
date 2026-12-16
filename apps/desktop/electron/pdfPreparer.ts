import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { PaperSize, PrintSides } from '@smartprint/shared';

function defaultPageDimensions(paperSize: PaperSize): [number, number] {
  switch (paperSize) {
    case 'A3':
      return [841.89, 1190.55];
    case 'LETTER':
      return [612, 792];
    case 'A4':
    default:
      return [595.28, 841.89];
  }
}

export interface PreparePdfOptions {
  pdfBuffer: Buffer;
  expectedSha256: string;
  pageNumbers: number[];
  firstCopyPageNumbers?: number[];
  jobId: string;
  sides?: PrintSides;
  copies?: number;
  paperSize?: PaperSize;
  includeSeparatorPages?: boolean;
  includeLeadingSeparator?: boolean;
  includeTrailingSeparator?: boolean;
}

/**
 * Verifies SHA-256 checksum, extracts requested 1-based pages, expands copies
 * (including partial first copy when resuming an interrupted job), and inserts
 * blank white separator sheets before and after each order.
 */
export async function preparePdfForPrinting(params: PreparePdfOptions): Promise<string> {
  const {
    pdfBuffer,
    expectedSha256,
    pageNumbers,
    firstCopyPageNumbers,
    jobId,
    sides = 'SINGLE',
    copies = 1,
    paperSize = 'A4',
    includeSeparatorPages = true,
    includeLeadingSeparator = includeSeparatorPages,
    includeTrailingSeparator = includeSeparatorPages,
  } = params;

  const actualSha = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
  if (actualSha !== expectedSha256) {
    throw new Error('Downloaded PDF SHA-256 checksum verification failed.');
  }

  const srcDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false });
  const totalPages = srcDoc.getPageCount();
  const outDoc = await PDFDocument.create();

  const toZeroBased = (pages: number[]) =>
    pages.map((p) => {
      if (p < 1 || p > totalPages) {
        throw new Error(`Requested page ${p} exceeds PDF total pages (${totalPages}).`);
      }
      return p - 1;
    });

  const fullIndices = toZeroBased(pageNumbers);
  const firstIndices = firstCopyPageNumbers ? toZeroBased(firstCopyPageNumbers) : fullIndices;

  const sampleIdx = firstIndices[0] ?? fullIndices[0];
  const firstSrcPage = sampleIdx !== undefined ? srcDoc.getPage(sampleIdx) : null;
  const blankSize: [number, number] = firstSrcPage
    ? [firstSrcPage.getWidth(), firstSrcPage.getHeight()]
    : defaultPageDimensions(paperSize);

  const pagesPerSheet = sides === 'DOUBLE' ? 2 : 1;

  if (includeLeadingSeparator) {
    for (let i = 0; i < pagesPerSheet; i++) {
      outDoc.addPage(blankSize);
    }
  }

  for (let copyIndex = 0; copyIndex < copies; copyIndex++) {
    const indices = copyIndex === 0 ? firstIndices : fullIndices;
    const copiedPages = await outDoc.copyPages(srcDoc, indices);
    for (const page of copiedPages) {
      outDoc.addPage(page);
    }

    const needsSheetPad = sides === 'DOUBLE' && indices.length % 2 === 1;
    if (needsSheetPad && (copyIndex < copies - 1 || includeTrailingSeparator)) {
      outDoc.addPage(blankSize);
    }
  }

  if (includeTrailingSeparator) {
    for (let i = 0; i < pagesPerSheet; i++) {
      outDoc.addPage(blankSize);
    }
  }

  const preparedBytes = await outDoc.save();
  const tempPath = path.join(os.tmpdir(), `smartprint-job-${jobId}-${Date.now()}.pdf`);
  await fs.writeFile(tempPath, preparedBytes);
  return tempPath;
}
