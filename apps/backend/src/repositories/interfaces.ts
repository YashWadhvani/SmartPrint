import {
  AgentConnectionStatus,
  ColourMode,
  ConnectionType,
  OrderDTO,
  PaperSize,
  PaymentDTO,
  PaymentStatus,
  PrintJobStatus,
  PrintOrderStatus,
  PrintSides,
  PrinterCapabilities,
  PrinterDTO,
  PrinterType,
  ShopSettingsDTO,
} from '@smartprint/shared';

export interface ShopRecord {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
}

export interface UploadSessionRecord {
  id: string;
  shopId: string;
  uploadToken: string;
  originalName: string;
  storageKey: string;
  fileSizeBytes: number;
  fileSha256: string;
  totalPages: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface OrderRecord extends OrderDTO {
  storageKey: string;
  fileSizeBytes: number;
  fileSha256: string;
  expiresAt: Date | null;
  deletedAt: Date | null;
}

export interface PaymentRecord extends PaymentDTO {
  rawWebhookPayload?: unknown;
}

export interface PrintJobRecord {
  id: string;
  orderId: string;
  printerId: string;
  agentId: string | null;
  idempotencyKey: string;
  jobStatus: PrintJobStatus;
  attempts: number;
  maxAttempts: number;
  spoolerJobId: string | null;
  printedPagesCount: number;
  resumeFromPage: number | null;
  resumeFromCopy: number | null;
  isManualReprint: boolean;
  startedAt: Date | null;
  completedAt: Date | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentRecord {
  id: string;
  shopId: string;
  name: string;
  deviceIdentifier: string;
  apiKeyHash: string;
  connectionStatus: AgentConnectionStatus;
  lastSeen: Date | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
}

export interface CreateOrderRecordInput {
  orderNumber: string;
  shopId: string;
  documentName: string;
  storageKey: string;
  fileSizeBytes: number;
  fileSha256: string;
  totalPages: number;
  selectedPages: string;
  colourMode: ColourMode;
  sides: PrintSides;
  copies: number;
  paperSize: PaperSize;
  printerId: string | null;
  totalPrintablePages: number;
  totalSheets: number;
  price: string;
  currency: string;
  expiresAt: Date;
}

export interface ISmartPrintRepository {
  getShopBySlug(slug: string): Promise<ShopRecord | null>;
  getShopById(id: string): Promise<ShopRecord | null>;
  getShopSettings(shopId: string): Promise<ShopSettingsDTO | null>;
  updateShopSettings(
    shopId: string,
    patch: Partial<Omit<ShopSettingsDTO, 'id' | 'shopId'>>
  ): Promise<ShopSettingsDTO>;

  listPrinters(shopId: string): Promise<PrinterDTO[]>;
  getPrinterById(id: string): Promise<PrinterDTO | null>;
  createPrinter(input: {
    shopId: string;
    name: string;
    type: PrinterType;
    localPrinterName: string;
    ipAddress: string;
    connectionType: ConnectionType;
    capabilities: PrinterCapabilities;
    isActive: boolean;
  }): Promise<PrinterDTO>;
  updatePrinter(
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
  ): Promise<PrinterDTO | null>;

  createUploadSession(input: Omit<UploadSessionRecord, 'id' | 'consumedAt'>): Promise<UploadSessionRecord>;
  getUploadSessionByToken(uploadToken: string): Promise<UploadSessionRecord | null>;
  markUploadSessionConsumed(id: string): Promise<void>;
  listExpiredUploadSessions(now: Date): Promise<UploadSessionRecord[]>;
  deleteUploadSession(id: string): Promise<void>;

  createOrder(input: CreateOrderRecordInput): Promise<OrderRecord>;
  getOrderById(id: string): Promise<OrderRecord | null>;
  listOrders(filters: {
    shopId: string;
    paymentStatus?: PaymentStatus;
    printStatus?: PrintOrderStatus;
    search?: string;
    dateFrom?: Date;
    dateTo?: Date;
  }): Promise<OrderRecord[]>;
  updateOrderStatus(
    orderId: string,
    patch: Partial<{
      paymentStatus: PaymentStatus;
      printStatus: PrintOrderStatus;
      printerId: string | null;
      deletedAt: Date | null;
    }>
  ): Promise<OrderRecord | null>;
  listOrdersForFileCleanup(now: Date): Promise<OrderRecord[]>;

  createPayment(input: {
    orderId: string;
    provider: string;
    transactionReference: string;
    providerTransactionId: string | null;
    amount: string;
    currency: string;
    status: PaymentStatus;
    qrPayload: string | null;
    upiUri: string | null;
  }): Promise<PaymentRecord>;
  getPaymentByTransactionReference(txRef: string): Promise<PaymentRecord | null>;
  getLatestPaymentForOrder(orderId: string): Promise<PaymentRecord | null>;
  listPayments(shopId: string): Promise<PaymentRecord[]>;

  /**
   * Atomically marks a payment as VERIFIED (or FAILED), updates the order status,
   * and creates a single PrintJob guarded by idempotencyKey ("payment:<orderId>").
   * Returns { alreadyProcessed: true } if the payment was already VERIFIED.
   */
  verifyPaymentAndEnqueueJob(input: {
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
  }>;

  markPaymentFailed(input: {
    paymentId: string;
    orderId: string;
    rawWebhookPayload: unknown;
  }): Promise<void>;

  createPrintJob(input: {
    orderId: string;
    printerId: string;
    idempotencyKey: string;
    isManualReprint: boolean;
    resumeFromPage?: number | null;
    resumeFromCopy?: number | null;
  }): Promise<PrintJobRecord>;
  getPrintJobById(jobId: string): Promise<PrintJobRecord | null>;
  listPendingOrActiveJobsForShop(shopId: string): Promise<PrintJobRecord[]>;
  listJobsForOrder(orderId: string): Promise<PrintJobRecord[]>;
  acknowledgeJob(jobId: string, agentId: string): Promise<PrintJobRecord | null>;
  updateJobStatus(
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
  ): Promise<PrintJobRecord | null>;

  upsertAgent(input: {
    shopId: string;
    name: string;
    deviceIdentifier: string;
    apiKeyHash: string;
    metadata?: Record<string, unknown>;
  }): Promise<AgentRecord>;
  getAgentByDeviceIdentifier(deviceIdentifier: string): Promise<AgentRecord | null>;
  getAgentById(id: string): Promise<AgentRecord | null>;
  listAgents(shopId: string): Promise<AgentRecord[]>;
  updateAgentHeartbeat(
    agentId: string,
    status: AgentConnectionStatus,
    metadata?: Record<string, unknown>
  ): Promise<AgentRecord | null>;
}
