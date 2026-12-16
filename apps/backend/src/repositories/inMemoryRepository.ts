import crypto from 'node:crypto';
import {
  AgentConnectionStatus,
  ConnectionType,
  PaymentStatus,
  PrintJobStatus,
  PrintOrderStatus,
  PrinterCapabilities,
  PrinterDTO,
  PrinterType,
  ShopSettingsDTO,
} from '@smartprint/shared';
import { AppError } from '../middleware/errorHandler.js';
import {
  AgentRecord,
  CreateOrderRecordInput,
  ISmartPrintRepository,
  OrderRecord,
  PaymentRecord,
  PrintJobRecord,
  ShopRecord,
  UploadSessionRecord,
} from './interfaces.js';

export class InMemorySmartPrintRepository implements ISmartPrintRepository {
  public shops: ShopRecord[] = [];
  public settings: ShopSettingsDTO[] = [];
  public printers: PrinterDTO[] = [];
  public uploads: UploadSessionRecord[] = [];
  public orders: OrderRecord[] = [];
  public payments: PaymentRecord[] = [];
  public jobs: PrintJobRecord[] = [];
  public agents: AgentRecord[] = [];

  constructor() {
    this.seedDefaults();
  }

  seedDefaults(): void {
    const shopId = 'shop_default';
    this.shops.push({
      id: shopId,
      slug: 'default',
      name: 'SmartPrint Campus Stationery',
      isActive: true,
    });
    this.settings.push({
      id: 'settings_default',
      shopId,
      shopName: 'SmartPrint Campus Stationery',
      currency: 'INR',
      bwSingleSidePrice: '2.00',
      bwDoubleSidePrice: '1.50',
      colourSingleSidePrice: '10.00',
      colourDoubleSidePrice: '8.00',
      additionalCopyDiscountPercent: '0.00',
      minimumOrderAmount: '5.00',
      maximumCopies: 50,
      maximumFileSize: 25,
      fileRetentionPeriod: 24,
    });
    this.printers.push(
      {
        id: 'printer_bw_1',
        shopId,
        name: 'HP LaserJet Mono (B/W)',
        type: 'BW',
        localPrinterName: 'HP LaserJet Pro M404dn',
        ipAddress: '192.168.1.51',
        connectionType: 'WIFI',
        capabilities: {
          supportsColour: false,
          supportsDuplex: true,
          supportedPaperSizes: ['A4', 'LETTER'],
          maxDpi: 1200,
        },
        isActive: true,
        status: 'READY',
      },
      {
        id: 'printer_colour_1',
        shopId,
        name: 'Epson EcoTank Colour',
        type: 'COLOUR',
        localPrinterName: 'Epson L6270 Series',
        ipAddress: '192.168.1.52',
        connectionType: 'WIFI',
        capabilities: {
          supportsColour: true,
          supportsDuplex: true,
          supportedPaperSizes: ['A4', 'A3', 'LETTER'],
          maxDpi: 4800,
        },
        isActive: true,
        status: 'READY',
      }
    );
  }

  async getShopBySlug(slug: string): Promise<ShopRecord | null> {
    return this.shops.find((s) => s.slug === slug) ?? null;
  }

  async getShopById(id: string): Promise<ShopRecord | null> {
    return this.shops.find((s) => s.id === id) ?? null;
  }

  async getShopSettings(shopId: string): Promise<ShopSettingsDTO | null> {
    return this.settings.find((s) => s.shopId === shopId) ?? null;
  }

  async updateShopSettings(
    shopId: string,
    patch: Partial<Omit<ShopSettingsDTO, 'id' | 'shopId'>>
  ): Promise<ShopSettingsDTO> {
    const existing = this.settings.find((s) => s.shopId === shopId);
    if (!existing) throw new AppError('Shop settings not found', 404, 'NOT_FOUND');
    Object.assign(existing, patch);
    return existing;
  }

  async listPrinters(shopId: string): Promise<PrinterDTO[]> {
    return this.printers.filter((p) => p.shopId === shopId);
  }

  async getPrinterById(id: string): Promise<PrinterDTO | null> {
    return this.printers.find((p) => p.id === id) ?? null;
  }

  async createPrinter(input: {
    shopId: string;
    name: string;
    type: PrinterType;
    localPrinterName: string;
    ipAddress: string;
    connectionType: ConnectionType;
    capabilities: PrinterCapabilities;
    isActive: boolean;
  }): Promise<PrinterDTO> {
    const printer: PrinterDTO = {
      id: `printer_${crypto.randomUUID().slice(0, 8)}`,
      ...input,
      status: 'READY',
    };
    this.printers.push(printer);
    return printer;
  }

  async updatePrinter(
    id: string,
    patch: Partial<{
      name: string;
      type: PrinterType;
      localPrinterName: string;
      ipAddress: string;
      connectionType: ConnectionType;
      capabilities: PrinterCapabilities;
      isActive: boolean;
      status: string;
    }>
  ): Promise<PrinterDTO | null> {
    const printer = this.printers.find((p) => p.id === id);
    if (!printer) return null;
    Object.assign(printer, patch);
    return printer;
  }

  async createUploadSession(
    input: Omit<UploadSessionRecord, 'id' | 'consumedAt'>
  ): Promise<UploadSessionRecord> {
    const record: UploadSessionRecord = {
      id: `upl_${crypto.randomUUID().slice(0, 8)}`,
      ...input,
      consumedAt: null,
    };
    this.uploads.push(record);
    return record;
  }

  async getUploadSessionByToken(uploadToken: string): Promise<UploadSessionRecord | null> {
    return this.uploads.find((u) => u.uploadToken === uploadToken) ?? null;
  }

  async markUploadSessionConsumed(id: string): Promise<void> {
    const found = this.uploads.find((u) => u.id === id);
    if (found) found.consumedAt = new Date();
  }

  async listExpiredUploadSessions(now: Date): Promise<UploadSessionRecord[]> {
    return this.uploads.filter((u) => !u.consumedAt && u.expiresAt <= now);
  }

  async deleteUploadSession(id: string): Promise<void> {
    this.uploads = this.uploads.filter((u) => u.id !== id);
  }

  async createOrder(input: CreateOrderRecordInput): Promise<OrderRecord> {
    const printer = input.printerId ? await this.getPrinterById(input.printerId) : null;
    const now = new Date().toISOString();
    const order: OrderRecord = {
      id: `ord_${crypto.randomUUID().slice(0, 12)}`,
      orderNumber: input.orderNumber,
      shopId: input.shopId,
      documentName: input.documentName,
      storageKey: input.storageKey,
      fileSizeBytes: input.fileSizeBytes,
      fileSha256: input.fileSha256,
      totalPages: input.totalPages,
      selectedPages: input.selectedPages,
      colourMode: input.colourMode,
      sides: input.sides,
      copies: input.copies,
      paperSize: input.paperSize,
      printerId: input.printerId,
      printerName: printer?.name ?? null,
      totalPrintablePages: input.totalPrintablePages,
      totalSheets: input.totalSheets,
      price: input.price,
      currency: input.currency,
      paymentStatus: 'AWAITING_PAYMENT',
      printStatus: 'AWAITING_PAYMENT',
      expiresAt: input.expiresAt,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.orders.push(order);
    return order;
  }

  async getOrderById(id: string): Promise<OrderRecord | null> {
    return this.orders.find((o) => o.id === id) ?? null;
  }

  async listOrders(filters: {
    shopId: string;
    paymentStatus?: PaymentStatus;
    printStatus?: PrintOrderStatus;
    search?: string;
    dateFrom?: Date;
    dateTo?: Date;
  }): Promise<OrderRecord[]> {
    return this.orders
      .filter((o) => {
        if (o.shopId !== filters.shopId) return false;
        if (filters.paymentStatus && o.paymentStatus !== filters.paymentStatus) return false;
        if (filters.printStatus && o.printStatus !== filters.printStatus) return false;
        if (filters.dateFrom && new Date(o.createdAt) < filters.dateFrom) return false;
        if (filters.dateTo && new Date(o.createdAt) > filters.dateTo) return false;
        if (filters.search) {
          const q = filters.search.toLowerCase();
          if (
            !o.orderNumber.toLowerCase().includes(q) &&
            !o.documentName.toLowerCase().includes(q) &&
            !o.id.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async updateOrderStatus(
    orderId: string,
    patch: Partial<{
      paymentStatus: PaymentStatus;
      printStatus: PrintOrderStatus;
      printerId: string | null;
      deletedAt: Date | null;
    }>
  ): Promise<OrderRecord | null> {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) return null;
    Object.assign(order, patch, { updatedAt: new Date().toISOString() });
    return order;
  }

  async listOrdersForFileCleanup(now: Date): Promise<OrderRecord[]> {
    return this.orders.filter(
      (o) =>
        o.deletedAt === null &&
        o.expiresAt !== null &&
        o.expiresAt <= now &&
        ['COMPLETED', 'CANCELLED', 'FAILED', 'AWAITING_PAYMENT'].includes(o.printStatus)
    );
  }

  async createPayment(input: {
    orderId: string;
    provider: string;
    transactionReference: string;
    providerTransactionId: string | null;
    amount: string;
    currency: string;
    status: PaymentStatus;
    qrPayload: string | null;
    upiUri: string | null;
  }): Promise<PaymentRecord> {
    const record: PaymentRecord = {
      id: `pay_${crypto.randomUUID().slice(0, 12)}`,
      ...input,
      verifiedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.payments.push(record);
    return record;
  }

  async getPaymentByTransactionReference(txRef: string): Promise<PaymentRecord | null> {
    return this.payments.find((p) => p.transactionReference === txRef) ?? null;
  }

  async getLatestPaymentForOrder(orderId: string): Promise<PaymentRecord | null> {
    const list = this.payments.filter((p) => p.orderId === orderId);
    return list.length > 0 ? list[list.length - 1]! : null;
  }

  async listPayments(shopId: string): Promise<PaymentRecord[]> {
    const shopOrderIds = new Set(this.orders.filter((o) => o.shopId === shopId).map((o) => o.id));
    return this.payments
      .filter((p) => shopOrderIds.has(p.orderId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async verifyPaymentAndEnqueueJob(input: {
    paymentId: string;
    orderId: string;
    printerId: string;
    providerTransactionId: string | null;
    rawWebhookPayload: unknown;
    idempotencyKey: string;
  }): Promise<{
    alreadyProcessed: boolean;
    order: OrderRecord;
    job: PrintJobRecord;
    payment: PaymentRecord;
  }> {
    const payment = this.payments.find((p) => p.id === input.paymentId);
    const order = this.orders.find((o) => o.id === input.orderId);
    if (!payment || !order) throw new AppError('Payment or order not found', 404, 'NOT_FOUND');

    const existingJob = this.jobs.find((j) => j.idempotencyKey === input.idempotencyKey);
    if (payment.status === 'VERIFIED' && existingJob) {
      return { alreadyProcessed: true, order, job: existingJob, payment };
    }

    payment.status = 'VERIFIED';
    payment.providerTransactionId = input.providerTransactionId ?? payment.providerTransactionId;
    payment.rawWebhookPayload = input.rawWebhookPayload;
    payment.verifiedAt = new Date().toISOString();

    order.paymentStatus = 'VERIFIED';
    order.printStatus = 'QUEUED';
    order.updatedAt = new Date().toISOString();

    const job =
      existingJob ??
      (await this.createPrintJob({
        orderId: input.orderId,
        printerId: input.printerId,
        idempotencyKey: input.idempotencyKey,
        isManualReprint: false,
      }));

    return { alreadyProcessed: Boolean(existingJob), order, job, payment };
  }

  async markPaymentFailed(input: {
    paymentId: string;
    orderId: string;
    rawWebhookPayload: unknown;
  }): Promise<void> {
    const payment = this.payments.find((p) => p.id === input.paymentId);
    if (payment) {
      payment.status = 'FAILED';
      payment.rawWebhookPayload = input.rawWebhookPayload;
    }
    const order = this.orders.find((o) => o.id === input.orderId);
    if (order) {
      order.paymentStatus = 'FAILED';
      order.updatedAt = new Date().toISOString();
    }
  }

  async createPrintJob(input: {
    orderId: string;
    printerId: string;
    idempotencyKey: string;
    isManualReprint: boolean;
    resumeFromPage?: number | null;
    resumeFromCopy?: number | null;
  }): Promise<PrintJobRecord> {
    const dup = this.jobs.find((j) => j.idempotencyKey === input.idempotencyKey);
    if (dup) return dup;
    const now = new Date();
    const job: PrintJobRecord = {
      id: `job_${crypto.randomUUID().slice(0, 12)}`,
      orderId: input.orderId,
      printerId: input.printerId,
      agentId: null,
      idempotencyKey: input.idempotencyKey,
      jobStatus: 'PENDING',
      attempts: 0,
      maxAttempts: 3,
      spoolerJobId: null,
      printedPagesCount: 0,
      resumeFromPage: input.resumeFromPage ?? null,
      resumeFromCopy: input.resumeFromCopy ?? null,
      isManualReprint: input.isManualReprint,
      startedAt: null,
      completedAt: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.push(job);
    return job;
  }

  async getPrintJobById(jobId: string): Promise<PrintJobRecord | null> {
    return this.jobs.find((j) => j.id === jobId) ?? null;
  }

  async listPendingOrActiveJobsForShop(shopId: string): Promise<PrintJobRecord[]> {
    const orderIds = new Set(this.orders.filter((o) => o.shopId === shopId).map((o) => o.id));
    return this.jobs.filter(
      (j) =>
        orderIds.has(j.orderId) &&
        ['PENDING', 'ACKNOWLEDGED', 'DOWNLOADING', 'PREPARING', 'SUBMITTED_TO_SPOOLER', 'PRINTING'].includes(
          j.jobStatus
        )
    );
  }

  async listJobsForOrder(orderId: string): Promise<PrintJobRecord[]> {
    return this.jobs.filter((j) => j.orderId === orderId);
  }

  async acknowledgeJob(jobId: string, agentId: string): Promise<PrintJobRecord | null> {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    if (job.jobStatus !== 'PENDING') return job;
    job.agentId = agentId;
    job.jobStatus = 'ACKNOWLEDGED';
    job.attempts += 1;
    job.startedAt = job.startedAt ?? new Date();
    job.updatedAt = new Date();
    return job;
  }

  async updateJobStatus(
    jobId: string,
    patch: Partial<{
      jobStatus: PrintJobStatus;
      agentId: string | null;
      attempts: number;
      spoolerJobId: string | null;
      printedPagesCount: number;
      startedAt: Date | null;
      completedAt: Date | null;
      errorMessage: string | null;
    }>
  ): Promise<PrintJobRecord | null> {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    Object.assign(job, patch, { updatedAt: new Date() });
    return job;
  }

  async upsertAgent(input: {
    shopId: string;
    name: string;
    deviceIdentifier: string;
    apiKeyHash: string;
    metadata?: Record<string, unknown>;
  }): Promise<AgentRecord> {
    const existing = this.agents.find((a) => a.deviceIdentifier === input.deviceIdentifier);
    if (existing) {
      existing.name = input.name;
      existing.apiKeyHash = input.apiKeyHash;
      existing.connectionStatus = 'ONLINE';
      existing.lastSeen = new Date();
      existing.isActive = true;
      existing.metadata = input.metadata ?? existing.metadata;
      return existing;
    }
    const created: AgentRecord = {
      id: `agent_${crypto.randomUUID().slice(0, 8)}`,
      shopId: input.shopId,
      name: input.name,
      deviceIdentifier: input.deviceIdentifier,
      apiKeyHash: input.apiKeyHash,
      connectionStatus: 'ONLINE',
      lastSeen: new Date(),
      isActive: true,
      metadata: input.metadata ?? null,
    };
    this.agents.push(created);
    return created;
  }

  async getAgentByDeviceIdentifier(deviceIdentifier: string): Promise<AgentRecord | null> {
    return this.agents.find((a) => a.deviceIdentifier === deviceIdentifier) ?? null;
  }

  async getAgentById(id: string): Promise<AgentRecord | null> {
    return this.agents.find((a) => a.id === id) ?? null;
  }

  async listAgents(shopId: string): Promise<AgentRecord[]> {
    return this.agents.filter((a) => a.shopId === shopId);
  }

  async updateAgentHeartbeat(
    agentId: string,
    status: AgentConnectionStatus,
    metadata?: Record<string, unknown>
  ): Promise<AgentRecord | null> {
    const agent = this.agents.find((a) => a.id === agentId);
    if (!agent) return null;
    agent.connectionStatus = status;
    agent.lastSeen = new Date();
    if (metadata) agent.metadata = metadata;
    return agent;
  }
}
