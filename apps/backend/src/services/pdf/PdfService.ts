import crypto from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { AppError } from '../../middleware/errorHandler.js';

export interface ValidatedPdfResult {
  pageCount: number;
  sizeBytes: number;
  sha256: string;
}

export class PdfService {
  /**
   * Validates that an uploaded buffer is a genuine, non-empty, unencrypted PDF
   * and returns its exact page count and SHA-256 checksum.
   */
  async validateAndInspect(
    buffer: Buffer,
    mimeType: string | undefined,
    maxSizeMb: number
  ): Promise<ValidatedPdfResult> {
    const maxBytes = maxSizeMb * 1024 * 1024;
    if (!buffer || buffer.length === 0) {
      throw new AppError('Uploaded file is empty.', 400, 'EMPTY_FILE');
    }

    if (buffer.length > maxBytes) {
      throw new AppError(
        `PDF exceeds maximum allowed size of ${maxSizeMb} MB.`,
        413,
        'FILE_TOO_LARGE'
      );
    }

    if (mimeType && mimeType !== 'application/pdf' && mimeType !== 'application/x-pdf' && mimeType !== 'application/octet-stream') {
      throw new AppError('Only PDF files are supported.', 400, 'UNSUPPORTED_MEDIA_TYPE');
    }

    // Verify PDF magic header (%PDF-) within the first 1024 bytes per PDF spec
    const headerSlice = buffer.subarray(0, Math.min(1024, buffer.length)).toString('latin1');
    if (!headerSlice.includes('%PDF-')) {
      throw new AppError('File content is not a valid PDF document.', 400, 'INVALID_PDF_SIGNATURE');
    }

    let pdfDoc: PDFDocument;
    try {
      pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('encrypted')) {
        throw new AppError(
          'Password-protected or encrypted PDFs cannot be printed. Please upload an unlocked PDF.',
          400,
          'ENCRYPTED_PDF'
        );
      }
      throw new AppError('PDF appears corrupted or unreadable.', 400, 'INVALID_PDF');
    }

    const pageCount = pdfDoc.getPageCount();
    if (pageCount < 1) {
      throw new AppError('PDF contains zero pages.', 400, 'EMPTY_PDF');
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

    return {
      pageCount,
      sizeBytes: buffer.length,
      sha256,
    };
  }
}
