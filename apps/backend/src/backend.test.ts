import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './createApp.js';
import { loadEnv } from './config/env.js';
import { InMemorySmartPrintRepository } from './repositories/inMemoryRepository.js';
import { MockPaymentProvider } from './services/payment/MockPaymentProvider.js';
import { NoopRealtimeNotifier } from './services/realtime/SocketService.js';
import { LocalStorageDriver } from './services/storage/StorageService.js';

async function createSamplePdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`SmartPrint Test Page ${i + 1}`, { x: 50, y: 780, size: 16 });
  }
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

describe('SmartPrint Cloud Backend Integration Tests', () => {
  let tempDir: string;
  let repo: InMemorySmartPrintRepository;
  let app: ReturnType<typeof createApp>['app'];
  let paymentProvider: MockPaymentProvider;

  const testEnv = loadEnv({
    NODE_ENV: 'test',
    PORT: '4001',
    JWT_ADMIN_SECRET: 'test_admin_secret_at_least_32_characters_long',
    SIGNED_URL_SECRET: 'test_signed_url_secret_at_least_32_characters',
    AGENT_BOOTSTRAP_TOKEN: 'test_bootstrap_token',
    ADMIN_EMAIL: 'shopkeeper@smartprint.local',
    ADMIN_PASSWORD: 'test_admin_password',
    PAYMENT_PROVIDER: 'mock',
    PAYMENT_WEBHOOK_SECRET: 'test_webhook_secret_12345',
    MAX_FILE_SIZE_MB: '5',
  });

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartprint-test-'));
    repo = new InMemorySmartPrintRepository();
    const storage = new LocalStorageDriver(tempDir);
    const created = createApp({
      env: testEnv,
      repo,
      realtime: new NoopRealtimeNotifier(),
      storage,
    });
    app = created.app;
    paymentProvider = created.services.paymentProvider as MockPaymentProvider;
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('validates PDFs, rejects fake PDFs, counts pages, and computes authoritative prices', async () => {
    // Reject non-PDF buffer
    const fakeRes = await request(app)
      .post('/api/orders/upload')
      .attach('file', Buffer.from('not a pdf document'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(fakeRes.status).toBe(400);
    expect(fakeRes.body.error.code).toBe('INVALID_PDF_SIGNATURE');

    // Upload valid 5-page PDF
    const pdfBuf = await createSamplePdf(5);
    const uploadRes = await request(app)
      .post('/api/orders/upload')
      .attach('file', pdfBuf, { filename: 'notes.pdf', contentType: 'application/pdf' });
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.totalPages).toBe(5);
    expect(uploadRes.body.uploadToken).toBeTruthy();

    // Estimate Colour Double-sided pages "1-3, 5" x 2 copies
    // Selected pages = 4, copies = 2 -> 8 printable pages, sheets per copy = ceil(4/2)=2 -> 4 total sheets
    // Rate: 8.00 per page -> 8 * 8.00 = 64.00
    const estRes = await request(app)
      .post('/api/orders/estimate')
      .send({
        uploadToken: uploadRes.body.uploadToken,
        colourMode: 'COLOUR',
        sides: 'DOUBLE',
        pageSelection: '1-3, 5',
        copies: 2,
        paperSize: 'A4',
      });
    expect(estRes.status).toBe(200);
    expect(estRes.body.selectedPagesCount).toBe(4);
    expect(estRes.body.totalPrintablePages).toBe(8);
    expect(estRes.body.totalSheets).toBe(4);
    expect(estRes.body.finalPrice).toBe('64.00');
    expect(estRes.body.assignedPrinter.type).toBe('COLOUR');
  });

  it('prevents duplicate order submission from the same uploadToken', async () => {
    const pdfBuf = await createSamplePdf(2);
    const uploadRes = await request(app)
      .post('/api/orders/upload')
      .attach('file', pdfBuf, { filename: 'lab.pdf', contentType: 'application/pdf' });

    const payload = {
      uploadToken: uploadRes.body.uploadToken,
      colourMode: 'BW',
      sides: 'SINGLE',
      pageSelection: 'ALL',
      copies: 1,
      paperSize: 'A4',
    };

    const first = await request(app).post('/api/orders').send(payload);
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/orders').send(payload);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('DUPLICATE_SUBMISSION');
  });

  it('enforces payment verification before printing, handles duplicate webhooks idempotently, and completes agent workflow', async () => {
    // 1. Register local desktop agent
    const regRes = await request(app).post('/api/agents/register').send({
      bootstrapToken: 'test_bootstrap_token',
      shopSlug: 'default',
      name: 'Shop Counter PC',
      deviceIdentifier: 'WIN-COUNTER-01',
    });
    expect(regRes.status).toBe(201);
    const { apiKey, deviceIdentifier } = regRes.body;

    // 2. Upload 3-page PDF and create B/W double-sided order (2 copies)
    const pdfBuf = await createSamplePdf(3);
    const uploadRes = await request(app)
      .post('/api/orders/upload')
      .attach('file', pdfBuf, { filename: 'assignment.pdf', contentType: 'application/pdf' });

    const orderRes = await request(app).post('/api/orders').send({
      uploadToken: uploadRes.body.uploadToken,
      colourMode: 'BW',
      sides: 'DOUBLE',
      pageSelection: 'ALL',
      copies: 2,
      paperSize: 'A4',
    });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.id;
    expect(orderRes.body.price).toBe('9.00'); // 3 pages * 2 copies * 1.50
    expect(orderRes.body.printerId).toBe('printer_bw_1');

    // 3. Before payment, agent sees ZERO available print jobs
    const unpaidJobsRes = await request(app)
      .get('/api/agents/jobs')
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`);
    expect(unpaidJobsRes.status).toBe(200);
    expect(unpaidJobsRes.body.jobs).toHaveLength(0);

    // 4. Create UPI payment
    const payRes = await request(app).post(`/api/orders/${orderId}/payments`).send();
    expect(payRes.status).toBe(201);
    expect(payRes.body.upiUri).toContain('upi://pay?');
    expect(payRes.body.amount).toBe('9.00');

    // 5. Reject unsigned / tampered webhook
    const badSigRes = await request(app)
      .post('/api/payments/webhook')
      .set('x-smartprint-signature', 'invalid_signature')
      .send({
        transactionReference: payRes.body.transactionReference,
        amount: '9.00',
        currency: 'INR',
        status: 'VERIFIED',
      });
    expect(badSigRes.status).toBe(401);

    // 6. Reject amount mismatch webhook even with valid signature
    const mismatchPayload = {
      transactionReference: payRes.body.transactionReference,
      providerTransactionId: 'UPI_TXN_1',
      amount: '1.00',
      currency: 'INR',
      status: 'VERIFIED',
    };
    const mismatchSig = paymentProvider.signMockWebhook(mismatchPayload);
    const mismatchRes = await request(app)
      .post('/api/payments/webhook')
      .set('x-smartprint-signature', mismatchSig)
      .send(mismatchPayload);
    expect(mismatchRes.status).toBe(400);
    expect(mismatchRes.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH');

    // 7. Send valid signed webhook
    const validPayload = {
      transactionReference: payRes.body.transactionReference,
      providerTransactionId: 'UPI_TXN_999',
      amount: '9.00',
      currency: 'INR',
      status: 'VERIFIED',
    };
    const validSig = paymentProvider.signMockWebhook(validPayload);
    const webhook1 = await request(app)
      .post('/api/payments/webhook')
      .set('x-smartprint-signature', validSig)
      .send(validPayload);
    expect(webhook1.status).toBe(200);
    expect(webhook1.body.alreadyProcessed).toBe(false);
    expect(webhook1.body.printJobId).toBeTruthy();

    // 8. Duplicate webhook delivery must be idempotent and NOT create a second job
    const webhook2 = await request(app)
      .post('/api/payments/webhook')
      .set('x-smartprint-signature', validSig)
      .send(validPayload);
    expect(webhook2.status).toBe(200);
    expect(webhook2.body.alreadyProcessed).toBe(true);
    expect(repo.jobs).toHaveLength(1);

    // 9. Agent fetches job, downloads PDF via signed URL, acknowledges, and reports status
    const jobsRes = await request(app)
      .get('/api/agents/jobs')
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`);
    expect(jobsRes.status).toBe(200);
    expect(jobsRes.body.jobs).toHaveLength(1);
    const job = jobsRes.body.jobs[0];
    expect(job.printer.type).toBe('BW');
    expect(job.parsedPageNumbers).toEqual([1, 2, 3]);

    const parsedUrl = new URL(job.downloadUrl);
    const downloadRes = await request(app)
      .get(`${parsedUrl.pathname}${parsedUrl.search}`)
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`);
    expect(downloadRes.status).toBe(200);
    const downloadedSha = crypto.createHash('sha256').update(downloadRes.body).digest('hex');
    expect(downloadedSha).toBe(job.fileSha256);

    const ackRes = await request(app)
      .post(`/api/agents/jobs/${job.jobId}/acknowledge`)
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`);
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.status).toBe('ACKNOWLEDGED');

    await request(app)
      .post(`/api/agents/jobs/${job.jobId}/status`)
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ status: 'PRINTING', spoolerJobId: 'WIN-SPOOL-42' });

    await request(app)
      .post(`/api/agents/jobs/${job.jobId}/status`)
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ status: 'COMPLETED', spoolerJobId: 'WIN-SPOOL-42' });

    const finalOrderRes = await request(app).get(`/api/orders/${orderId}/status`);
    expect(finalOrderRes.status).toBe(200);
    expect(finalOrderRes.body.printStatus).toBe('COMPLETED');
    expect(finalOrderRes.body.paymentStatus).toBe('VERIFIED');
  });

  it('requires shopkeeper confirmation for manual reprint and supports admin dashboard', async () => {
    const loginRes = await request(app).post('/api/admin/login').send({
      email: 'shopkeeper@smartprint.local',
      password: 'test_admin_password',
    });
    expect(loginRes.status).toBe(200);
    const adminToken = loginRes.body.token;

    const pdfBuf = await createSamplePdf(2);
    const uploadRes = await request(app)
      .post('/api/orders/upload')
      .attach('file', pdfBuf, { filename: 'reprint.pdf', contentType: 'application/pdf' });
    const orderRes = await request(app).post('/api/orders').send({
      uploadToken: uploadRes.body.uploadToken,
      colourMode: 'BW',
      sides: 'SINGLE',
      pageSelection: 'ALL',
      copies: 1,
      paperSize: 'A4',
    });
    const orderId = orderRes.body.id;

    // Simulate mock payment
    await request(app).post(`/api/orders/${orderId}/payments/mock-confirm`).send({ outcome: 'SUCCESS' });

    // Reprint without confirmation rejected
    const unconfirmed = await request(app)
      .post(`/api/admin/orders/${orderId}/reprint`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ confirmed: false });
    expect(unconfirmed.status).toBe(400);

    // Reprint with confirmation creates second distinct job
    const confirmed = await request(app)
      .post(`/api/admin/orders/${orderId}/reprint`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ confirmed: true });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.job.isManualReprint).toBe(true);
    expect(repo.jobs).toHaveLength(2);

    const dashRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.overview.todayOrders).toBe(1);
    expect(dashRes.body.overview.todayRevenue).toBe('5.00'); // Minimum order amount 5.00
  });

  it('allows shopkeeper to resume an interrupted mid-job order from a specific page', async () => {
    const regRes = await request(app).post('/api/agents/register').send({
      bootstrapToken: 'test_bootstrap_token',
      shopSlug: 'default',
      name: 'Counter PC',
      deviceIdentifier: 'WIN-RESUME-01',
    });
    const { apiKey, deviceIdentifier } = regRes.body;

    const loginRes = await request(app).post('/api/admin/login').send({
      email: 'shopkeeper@smartprint.local',
      password: 'test_admin_password',
    });
    const adminToken = loginRes.body.token;

    const pdfBuf = await createSamplePdf(10);
    const uploadRes = await request(app)
      .post('/api/orders/upload')
      .attach('file', pdfBuf, { filename: 'long-book.pdf', contentType: 'application/pdf' });

    const orderRes = await request(app).post('/api/orders').send({
      uploadToken: uploadRes.body.uploadToken,
      colourMode: 'BW',
      sides: 'SINGLE',
      pageSelection: 'ALL',
      copies: 1,
      paperSize: 'A4',
    });
    const orderId = orderRes.body.id;

    // Unpaid order cannot be resumed
    const unpaidResume = await request(app)
      .post(`/api/admin/orders/${orderId}/resume`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resumeFromPage: 6 });
    expect(unpaidResume.status).toBe(403);

    // Pay & simulate mid-job failure after 5 pages
    await request(app).post(`/api/orders/${orderId}/payments/mock-confirm`).send({ outcome: 'SUCCESS' });
    const jobs1 = await request(app)
      .get('/api/agents/jobs')
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`);
    const firstJobId = jobs1.body.jobs[0].jobId;

    await request(app)
      .post(`/api/agents/jobs/${firstJobId}/status`)
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ status: 'FAILED', printedPagesCount: 5, errorMessage: 'Paper jam at page 6' });

    // Shopkeeper continues from page 6
    const resumeRes = await request(app)
      .post(`/api/admin/orders/${orderId}/resume`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resumeFromPage: 6, resumeFromCopy: 1 });
    expect(resumeRes.status).toBe(201);
    expect(resumeRes.body.job.resumeFromPage).toBe(6);

    const jobs2 = await request(app)
      .get('/api/agents/jobs')
      .set('x-agent-device-id', deviceIdentifier)
      .set('Authorization', `Bearer ${apiKey}`);
    expect(jobs2.body.jobs).toHaveLength(1);
    expect(jobs2.body.jobs[0].isResume).toBe(true);
    expect(jobs2.body.jobs[0].firstCopyPageNumbers).toEqual([6, 7, 8, 9, 10]);
  });
});
