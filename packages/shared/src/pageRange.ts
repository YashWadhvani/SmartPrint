export interface ParsedPageRangeResult {
  normalized: string;
  pages: number[];
}

/**
 * Parses and validates a page selection string against totalPages.
 * Supports:
 * - "ALL" (case-insensitive)
 * - "ODD" (case-insensitive)
 * - "EVEN" (case-insensitive)
 * - Custom ranges like "1-5, 8, 10-15"
 * Returns sorted unique 1-based page numbers and a canonical normalized string.
 */
export function parsePageSelection(input: string, totalPages: number): ParsedPageRangeResult {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    throw new Error('Document must have at least 1 page.');
  }

  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Page selection cannot be empty.');
  }

  const upper = trimmed.toUpperCase();
  if (upper === 'ALL') {
    return {
      normalized: 'ALL',
      pages: Array.from({ length: totalPages }, (_, i) => i + 1),
    };
  }

  if (upper === 'ODD') {
    const pages = Array.from({ length: totalPages }, (_, i) => i + 1).filter((p) => p % 2 === 1);
    if (pages.length === 0) {
      throw new Error('No odd pages exist in this document.');
    }
    return { normalized: 'ODD', pages };
  }

  if (upper === 'EVEN') {
    const pages = Array.from({ length: totalPages }, (_, i) => i + 1).filter((p) => p % 2 === 0);
    if (pages.length === 0) {
      throw new Error('No even pages exist in this 1-page document.');
    }
    return { normalized: 'EVEN', pages };
  }

  const tokens = trimmed.split(',').map((t) => t.trim());
  if (tokens.some((t) => t.length === 0)) {
    throw new Error('Invalid page range format: empty segment near comma.');
  }

  const pageSet = new Set<number>();

  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const page = Number(token);
      if (page < 1 || page > totalPages) {
        throw new Error(`Page ${page} is out of bounds (1-${totalPages}).`);
      }
      pageSet.add(page);
      continue;
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (!rangeMatch) {
      throw new Error(`Invalid page range token "${token}". Use formats like "1-5, 8, 10-15".`);
    }

    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (start < 1 || end > totalPages) {
      throw new Error(`Page range "${token}" is out of bounds (1-${totalPages}).`);
    }
    if (start > end) {
      throw new Error(`Invalid descending page range "${token}". Start must be <= end.`);
    }

    for (let p = start; p <= end; p++) {
      pageSet.add(p);
    }
  }

  const sorted = Array.from(pageSet).sort((a, b) => a - b);
  return {
    normalized: compressPageNumbers(sorted),
    pages: sorted,
  };
}

export function compressPageNumbers(pages: number[]): string {
  if (pages.length === 0) return '';
  const ranges: string[] = [];
  let start = pages[0]!;
  let prev = pages[0]!;

  for (let i = 1; i < pages.length; i++) {
    const curr = pages[i]!;
    if (curr === prev + 1) {
      prev = curr;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = curr;
      prev = curr;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(', ');
}

export interface ResumeSequencePlan {
  firstCopyPages: number[];
  remainingFullCopies: number;
  totalRemainingPages: number;
}

/**
 * Computes which pages remain to be printed when resuming an interrupted job
 * from a specific 1-based document page and 1-based copy index.
 */
export function buildResumePagePlan(params: {
  parsedPageNumbers: number[];
  totalCopies: number;
  resumeFromPage: number;
  resumeFromCopy?: number;
}): ResumeSequencePlan {
  const { parsedPageNumbers, totalCopies, resumeFromPage, resumeFromCopy = 1 } = params;
  if (parsedPageNumbers.length === 0) {
    throw new Error('Order has no selected pages.');
  }
  if (!Number.isInteger(resumeFromCopy) || resumeFromCopy < 1 || resumeFromCopy > totalCopies) {
    throw new Error(`Resume copy must be between 1 and ${totalCopies}.`);
  }

  const firstCopyPages = parsedPageNumbers.filter((p) => p >= resumeFromPage);
  if (firstCopyPages.length === 0) {
    throw new Error(
      `No selected pages remain from page ${resumeFromPage} onwards (last selected page is ${parsedPageNumbers[parsedPageNumbers.length - 1]}).`
    );
  }

  const remainingFullCopies = totalCopies - resumeFromCopy;
  const totalRemainingPages =
    firstCopyPages.length + remainingFullCopies * parsedPageNumbers.length;

  return {
    firstCopyPages,
    remainingFullCopies,
    totalRemainingPages,
  };
}
