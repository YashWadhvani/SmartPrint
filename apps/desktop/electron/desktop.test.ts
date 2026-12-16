import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CloudAgentClient } from './cloudAgentClient';
import { ConfigStore } from './configStore';
import { LocalJobLedger } from './jobLedger';
import { preparePdfForPrinting } from './pdfPreparer';
import { MockPrinterAdapter } from './printerAdapters/MockPrinterAdapter';

async function buildPdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Page ${i + 1}`, { x: 40, y: 780, size: 16 });
  }
  return Buffer.from(await doc.save());
}

describe('Desktop Local Printing Engine & Safety Ledger', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartprint-desktop-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('extracts requested page subset, inserts blank separator pages before/after orders, and verifies SHA-256', async () => {
    const pdfBuf = await buildPdf(6);
    const sha = crypto.createHash('sha256').update(pdfBuf).digest('hex');

    // Without separators
    const rawPath = await preparePdfForPrinting({
      pdfBuffer: pdfBuf,
      expectedSha256: sha,
      pageNumbers: [2, 4, 6],
      jobId: 'job_test_raw',
      includeSeparatorPages: false,
    });
    try {
      const rawDoc = await PDFDocument.load(await fs.readFile(rawPath));
      expect(rawDoc.getPageCount()).toBe(3);
    } finally {
      await fs.unlink(rawPath).catch(() => undefined);
    }

    // Single-sided with blank separator sheet before & after: 1 + 3 + 1 = 5 pages
    const singleSepPath = await preparePdfForPrinting({
      pdfBuffer: pdfBuf,
      expectedSha256: sha,
      pageNumbers: [2, 4, 6],
      jobId: 'job_test_single_sep',
      sides: 'SINGLE',
      copies: 1,
      includeSeparatorPages: true,
    });
    try {
      const singleDoc = await PDFDocument.load(await fs.readFile(singleSepPath));
      expect(singleDoc.getPageCount()).toBe(5);
    } finally {
      await fs.unlink(singleSepPath).catch(() => undefined);
    }

    // Double-sided, 3 odd pages, 2 copies:
    // 2 (leading blank sheet) + 4 (copy 1 + odd pad) + 4 (copy 2 + odd pad) + 2 (trailing blank sheet) = 12 pages
    const doubleSepPath = await preparePdfForPrinting({
      pdfBuffer: pdfBuf,
      expectedSha256: sha,
      pageNumbers: [1, 3, 5],
      jobId: 'job_test_double_sep',
      sides: 'DOUBLE',
      copies: 2,
      includeSeparatorPages: true,
    });
    try {
      const doubleDoc = await PDFDocument.load(await fs.readFile(doubleSepPath));
      expect(doubleDoc.getPageCount()).toBe(12);
    } finally {
      await fs.unlink(doubleSepPath).catch(() => undefined);
    }

    await expect(
      preparePdfForPrinting({
        pdfBuffer: pdfBuf,
        expectedSha256: 'bad_sha256',
        pageNumbers: [1],
        jobId: 'job_test_bad',
      })
    ).rejects.toThrow(/checksum/i);

    // Resumed job: 6 pages total, continuing from page 4 (3 remaining pages) + trailing blank only = 4 pages
    const resumePath = await preparePdfForPrinting({
      pdfBuffer: pdfBuf,
      expectedSha256: sha,
      pageNumbers: [1, 2, 3, 4, 5, 6],
      firstCopyPageNumbers: [4, 5, 6],
      jobId: 'job_test_resume',
      sides: 'SINGLE',
      copies: 1,
      includeLeadingSeparator: false,
      includeTrailingSeparator: true,
    });
    try {
      const resumeDoc = await PDFDocument.load(await fs.readFile(resumePath));
      expect(resumeDoc.getPageCount()).toBe(4);
    } finally {
      await fs.unlink(resumePath).catch(() => undefined);
    }
  });

  it('executes a print job via MockPrinterAdapter and prevents duplicate printing via LocalJobLedger', async () => {
    const pdfBuf = await buildPdf(4);
    const sha = crypto.createHash('sha256').update(pdfBuf).digest('hex');

    const configStore = new ConfigStore(path.join(tempDir, 'config.json'));
    await configStore.update({
      cloudUrl: 'http://127.0.0.1:59999',
      agentId: 'agent_1',
      apiKey: 'secret_key',
      deviceIdentifier: 'WIN-TEST',
    });
    const ledger = new LocalJobLedger(path.join(tempDir, 'ledger.json'));
    const adapter = new MockPrinterAdapter();
    const client = new CloudAgentClient(configStore, ledger, adapter);

    // Mock global fetch to serve the PDF and accept status callbacks
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/download')) {
        return new Response(new Uint8Array(pdfBuf), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    try {
      const jobPayload = {
        jobId: 'job_unique_123',
        orderId: 'ord_1',
        orderNumber: 'SP-20261217-0001',
        documentName: 'thesis.pdf',
        downloadUrl: 'http://127.0.0.1:59999/api/agents/jobs/job_unique_123/download?token=abc',
        fileSha256: sha,
        selectedPages: '1-3',
        parsedPageNumbers: [1, 2, 3],
        colourMode: 'COLOUR' as const,
        sides: 'DOUBLE' as const,
        copies: 2,
        paperSize: 'A4' as const,
        printer: {
          id: 'printer_colour_1',
          name: 'Epson EcoTank Colour',
          type: 'COLOUR' as const,
          localPrinterName: 'Epson L6270 Series',
          ipAddress: '192.168.1.52',
          capabilities: {
            supportsColour: true,
            supportsDuplex: true,
            supportedPaperSizes: ['A4' as const],
          },
        },
        attempts: 0,
      };

      // Execute once -> should submit to spooler and mark COMPLETED
      await client.executeSingleJob(jobPayload);
      expect(adapter.submittedJobs).toHaveLength(1);
      expect(adapter.submittedJobs[0]?.copies).toBe(2);
      expect(adapter.submittedJobs[0]?.sides).toBe('DOUBLE');

      const entries = await ledger.listAll();
      expect(entries[0]?.status).toBe('COMPLETED');

      // Re-delivering the exact same jobId (retry/reconnect) must NOT print again!
      await client.executeSingleJob(jobPayload);
      expect(adapter.submittedJobs).toHaveLength(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('records spooler/driver failure safely in LocalJobLedger', async () => {
    const pdfBuf = await buildPdf(2);
    const sha = crypto.createHash('sha256').update(pdfBuf).digest('hex');

    const configStore = new ConfigStore(path.join(tempDir, 'config.json'));
    await configStore.update({
      cloudUrl: 'http://127.0.0.1:59999',
      agentId: 'agent_1',
      apiKey: 'secret_key',
    });
    const ledger = new LocalJobLedger(path.join(tempDir, 'ledger.json'));
    const adapter = new MockPrinterAdapter();
    adapter.simulateFailureForPrinter = 'HP LaserJet Pro M404dn';
    const client = new CloudAgentClient(configStore, ledger, adapter);

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/download')) return new Response(new Uint8Array(pdfBuf), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    try {
      await client.executeSingleJob({
        jobId: 'job_fail_1',
        orderId: 'ord_2',
        orderNumber: 'SP-20261217-0002',
        documentName: 'fail.pdf',
        downloadUrl: 'http://127.0.0.1:59999/api/agents/jobs/job_fail_1/download?token=abc',
        fileSha256: sha,
        selectedPages: 'ALL',
        parsedPageNumbers: [1, 2],
        colourMode: 'BW',
        sides: 'SINGLE',
        copies: 1,
        paperSize: 'A4',
        printer: {
          id: 'printer_bw_1',
          name: 'HP LaserJet Mono',
          type: 'BW',
          localPrinterName: 'HP LaserJet Pro M404dn',
          ipAddress: '192.168.1.51',
          capabilities: {
            supportsColour: false,
            supportsDuplex: true,
            supportedPaperSizes: ['A4'],
          },
        },
        attempts: 0,
      });

      const entries = await ledger.listAll();
      expect(entries[0]?.status).toBe('FAILED');
      expect(entries[0]?.errorMessage).toContain('paper-out');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
