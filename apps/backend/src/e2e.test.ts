import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './createApp.js';
import { loadEnv } from './config/env.js';
import { InMemorySmartPrintRepository } from './repositories/inMemoryRepository.js';
import { SocketService } from './services/realtime/SocketService.js';
import { LocalStorageDriver } from './services/storage/StorageService.js';

// Import desktop agent components to verify true cross-app HTTP + Socket.IO integration
import { CloudAgentClient } from '../../desktop/electron/cloudAgentClient.js';
import { ConfigStore } from '../../desktop/electron/configStore.js';
import { LocalJobLedger } from '../../desktop/electron/jobLedger.js';
import { MockPrinterAdapter } from '../../desktop/electron/printerAdapters/MockPrinterAdapter.js';

async function createTestPdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`E2E SmartPrint Page ${i + 1}`, { x: 50, y: 760, size: 16 });
  }
  return Buffer.from(await doc.save());
}

describe('End-to-End Student -> Cloud Backend -> Desktop Agent -> Printer Flow', () => {
  let tempDir: string;
  let httpServer: http.Server;
  let realtime: SocketService;
  let baseUrl: string;
  let agentClient: CloudAgentClient;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartprint-e2e-'));
    httpServer = http.createServer();
    realtime = new SocketService(httpServer, '*');

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const env = loadEnv({
      NODE_ENV: 'test',
      PORT: String(addr.port),
      PUBLIC_BASE_URL: baseUrl,
      CORS_ORIGIN: '*',
      JWT_ADMIN_SECRET: 'e2e_admin_secret_at_least_32_characters_long',
      SIGNED_URL_SECRET: 'e2e_signed_url_secret_at_least_32_characters',
      AGENT_BOOTSTRAP_TOKEN: 'e2e_bootstrap_token',
      PAYMENT_PROVIDER: 'mock',
      PAYMENT_WEBHOOK_SECRET: 'e2e_webhook_secret_123',
    });

    const repo = new InMemorySmartPrintRepository();
    const storage = new LocalStorageDriver(path.join(tempDir, 'storage'));
    const { app } = createApp({ env, repo, realtime, storage });
    httpServer.on('request', app);

    const configStore = new ConfigStore(path.join(tempDir, 'desktop-config.json'));
    const ledger = new LocalJobLedger(path.join(tempDir, 'desktop-ledger.json'));
    const adapter = new MockPrinterAdapter();
    agentClient = new CloudAgentClient(configStore, ledger, adapter);
  });

  afterEach(async () => {
    await agentClient.stop();
    await realtime.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('completes full student upload, payment verification, real-time Socket.IO dispatch, and local printing', async () => {
    // 1. Register desktop agent over HTTP and connect Socket.IO
    await agentClient.registerWithCloud({
      cloudUrl: baseUrl,
      shopSlug: 'default',
      bootstrapToken: 'e2e_bootstrap_token',
      deviceName: 'E2E Counter PC',
      deviceIdentifier: 'WIN-E2E-01',
    });

    // 2. Student uploads 4-page PDF
    const pdfBuffer = await createTestPdf(4);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }), 'e2e.pdf');
    form.append('shopSlug', 'default');

    const uploadRes = await fetch(`${baseUrl}/api/orders/upload`, { method: 'POST', body: form });
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as { uploadToken: string; totalPages: number };
    expect(uploaded.totalPages).toBe(4);

    // 3. Student creates Colour Double-Sided order for pages 2-4, 2 copies
    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uploadToken: uploaded.uploadToken,
        shopSlug: 'default',
        colourMode: 'COLOUR',
        sides: 'DOUBLE',
        pageSelection: '2-4',
        copies: 2,
        paperSize: 'A4',
      }),
    });
    expect(orderRes.status).toBe(201);
    const order = (await orderRes.json()) as { id: string; price: string; printerId: string };
    expect(order.price).toBe('48.00'); // 3 pages * 2 copies * 8.00
    expect(order.printerId).toBe('printer_colour_1');

    // 4. Student triggers mock payment (runs signed webhook on backend)
    const payConfirmRes = await fetch(`${baseUrl}/api/orders/${order.id}/payments/mock-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outcome: 'SUCCESS' }),
    });
    expect(payConfirmRes.status).toBe(200);

    // 5. Wait for desktop agent to receive Socket.IO push (or poll), prepare PDF, print, and report COMPLETED
    let finalStatus = 'QUEUED';
    for (let i = 0; i < 30; i++) {
      const stRes = await fetch(`${baseUrl}/api/orders/${order.id}/status`);
      const st = (await stRes.json()) as { printStatus: string; paymentStatus: string };
      finalStatus = st.printStatus;
      if (finalStatus === 'COMPLETED') break;
      await new Promise((r) => setTimeout(r, 200));
    }

    expect(finalStatus).toBe('COMPLETED');
    const adapter = agentClient.getAdapter() as MockPrinterAdapter;
    expect(adapter.submittedJobs).toHaveLength(1);
    expect(adapter.submittedJobs[0]?.localPrinterName).toBe('Epson L6270 Series');
    expect(adapter.submittedJobs[0]?.colourMode).toBe('COLOUR');
    expect(adapter.submittedJobs[0]?.sides).toBe('DOUBLE');
    expect(adapter.submittedJobs[0]?.copies).toBe(2);
  });
});
