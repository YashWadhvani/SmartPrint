import {
  AgentConnectionStatus,
  ColourMode,
  ConnectionType,
  PaperSize,
  PaymentStatus,
  PrintJobStatus,
  PrintOrderStatus,
  PrintSides,
  PrinterCapabilities,
  PrinterDTO,
  PrinterType,
  ShopSettingsDTO,
} from '@smartprint/shared';
import { Types } from 'mongoose';
import {
  AgentModel,
  PaymentModel,
  PrintJobModel,
  PrintOrderModel,
  PrinterModel,
  ShopModel,
  ShopSettingsModel,
  UploadSessionModel,
  fromDecimal128,
  toDecimal128,
} from '../db/models.js';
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

function isValidObjectId(id: string): boolean {
  return Types.ObjectId.isValid(id);
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mapShop(doc: { _id: unknown; slug: string; name: string; isActive: boolean }): ShopRecord {
  return {
    id: String(doc._id),
    slug: doc.slug,
    name: doc.name,
    isActive: doc.isActive,
  };
}

function mapSettings(doc: Record<string, unknown>): ShopSettingsDTO {
  return {
    id: String(doc._id),
    shopId: String(doc.shopId),
    shopName: String(doc.shopName),
    currency: String(doc.currency),
    bwSingleSidePrice: fromDecimal128(doc.bwSingleSidePrice as Types.Decimal128),
    bwDoubleSidePrice: fromDecimal128(doc.bwDoubleSidePrice as Types.Decimal128),
    colourSingleSidePrice: fromDecimal128(doc.colourSingleSidePrice as Types.Decimal128),
    colourDoubleSidePrice: fromDecimal128(doc.colourDoubleSidePrice as Types.Decimal128),
    additionalCopyDiscountPercent: fromDecimal128(
      doc.additionalCopyDiscountPercent as Types.Decimal128
    ),
    minimumOrderAmount: fromDecimal128(doc.minimumOrderAmount as Types.Decimal128),
    maximumCopies: Number(doc.maximumCopies),
    maximumFileSize: Number(doc.maximumFileSize),
    fileRetentionPeriod: Number(doc.fileRetentionPeriod),
  };
}

function mapPrinter(doc: Record<string, unknown>): PrinterDTO {
  return {
    id: String(doc._id),
    shopId: String(doc.shopId),
    name: String(doc.name),
    type: doc.type as PrinterType,
    localPrinterName: String(doc.localPrinterName),
    ipAddress: String(doc.ipAddress),
    connectionType: doc.connectionType as ConnectionType,
    capabilities: doc.capabilities as PrinterCapabilities,
    isActive: Boolean(doc.isActive),
    status: String(doc.status || 'READY'),
  };
}

function mapUpload(doc: Record<string, unknown>): UploadSessionRecord {
  return {
    id: String(doc._id),
    shopId: String(doc.shopId),
    uploadToken: String(doc.uploadToken),
    originalName: String(doc.originalName),
    storageKey: String(doc.storageKey),
    fileSizeBytes: Number(doc.fileSizeBytes),
    fileSha256: String(doc.fileSha256),
    totalPages: Number(doc.totalPages),
    expiresAt: new Date(doc.expiresAt as Date),
    consumedAt: doc.consumedAt ? new Date(doc.consumedAt as Date) : null,
  };
}

function mapOrder(doc: Record<string, unknown>, printerName: string | null = null): OrderRecord {
  return {
    id: String(doc._id),
    orderNumber: String(doc.orderNumber),
    shopId: String(doc.shopId),
    documentName: String(doc.documentName),
    storageKey: String(doc.storageKey),
    fileSizeBytes: Number(doc.fileSizeBytes),
    fileSha256: String(doc.fileSha256),
    totalPages: Number(doc.totalPages),
    selectedPages: String(doc.selectedPages),
    colourMode: doc.colourMode as ColourMode,
    sides: doc.sides as PrintSides,
    copies: Number(doc.copies),
    paperSize: doc.paperSize as PaperSize,
    printerId: doc.printerId ? String(doc.printerId) : null,
    printerName,
    totalPrintablePages: Number(doc.totalPrintablePages),
    totalSheets: Number(doc.totalSheets),
    price: fromDecimal128(doc.price as Types.Decimal128),
    currency: String(doc.currency),
    paymentStatus: doc.paymentStatus as PaymentStatus,
    printStatus: doc.printStatus as PrintOrderStatus,
    expiresAt: doc.expiresAt ? new Date(doc.expiresAt as Date) : null,
    deletedAt: doc.deletedAt ? new Date(doc.deletedAt as Date) : null,
    createdAt: new Date(doc.createdAt as Date).toISOString(),
    updatedAt: new Date(doc.updatedAt as Date).toISOString(),
  };
}

function mapPayment(doc: Record<string, unknown>): PaymentRecord {
  return {
    id: String(doc._id),
    orderId: String(doc.orderId),
    provider: String(doc.provider),
    transactionReference: String(doc.transactionReference),
    providerTransactionId: doc.providerTransactionId ? String(doc.providerTransactionId) : null,
    amount: fromDecimal128(doc.amount as Types.Decimal128),
    currency: String(doc.currency),
    status: doc.status as PaymentStatus,
    qrPayload: doc.qrPayload ? String(doc.qrPayload) : null,
    upiUri: doc.upiUri ? String(doc.upiUri) : null,
    rawWebhookPayload: doc.rawWebhookPayload ?? null,
    verifiedAt: doc.verifiedAt ? new Date(doc.verifiedAt as Date).toISOString() : null,
    createdAt: new Date(doc.createdAt as Date).toISOString(),
  };
}

function mapJob(doc: Record<string, unknown>): PrintJobRecord {
  return {
    id: String(doc._id),
    orderId: String(doc.orderId),
    printerId: String(doc.printerId),
    agentId: doc.agentId ? String(doc.agentId) : null,
    idempotencyKey: String(doc.idempotencyKey),
    jobStatus: doc.jobStatus as PrintJobStatus,
    attempts: Number(doc.attempts || 0),
    maxAttempts: Number(doc.maxAttempts || 3),
    spoolerJobId: doc.spoolerJobId ? String(doc.spoolerJobId) : null,
    printedPagesCount: Number(doc.printedPagesCount || 0),
    resumeFromPage: doc.resumeFromPage !== undefined && doc.resumeFromPage !== null ? Number(doc.resumeFromPage) : null,
    resumeFromCopy: doc.resumeFromCopy !== undefined && doc.resumeFromCopy !== null ? Number(doc.resumeFromCopy) : null,
    isManualReprint: Boolean(doc.isManualReprint),
    startedAt: doc.startedAt ? new Date(doc.startedAt as Date) : null,
    completedAt: doc.completedAt ? new Date(doc.completedAt as Date) : null,
    errorMessage: doc.errorMessage ? String(doc.errorMessage) : null,
    createdAt: new Date(doc.createdAt as Date),
    updatedAt: new Date(doc.updatedAt as Date),
  };
}

function mapAgent(doc: Record<string, unknown>): AgentRecord {
  return {
    id: String(doc._id),
    shopId: String(doc.shopId),
    name: String(doc.name),
    deviceIdentifier: String(doc.deviceIdentifier),
    apiKeyHash: String(doc.apiKeyHash),
    connectionStatus: doc.connectionStatus as AgentConnectionStatus,
    lastSeen: doc.lastSeen ? new Date(doc.lastSeen as Date) : null,
    isActive: Boolean(doc.isActive),
    metadata: (doc.metadata as Record<string, unknown> | null) ?? null,
  };
}

export class MongoSmartPrintRepository implements ISmartPrintRepository {
  private async resolvePrinterNames(printerIds: Array<string | null>): Promise<Map<string, string>> {
    const validIds = Array.from(new Set(printerIds.filter((id): id is string => Boolean(id && isValidObjectId(id)))));
    if (validIds.length === 0) return new Map();
    const rows = await PrinterModel.find({ _id: { $in: validIds } }).select('name').lean();
    const map = new Map<string, string>();
    for (const r of rows) {
      map.set(String(r._id), String(r.name));
    }
    return map;
  }

  async getShopBySlug(slug: string): Promise<ShopRecord | null> {
    const doc = await ShopModel.findOne({ slug }).lean();
    return doc ? mapShop(doc as unknown as { _id: unknown; slug: string; name: string; isActive: boolean }) : null;
  }

  async getShopById(id: string): Promise<ShopRecord | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await ShopModel.findById(id).lean();
    return doc ? mapShop(doc as unknown as { _id: unknown; slug: string; name: string; isActive: boolean }) : null;
  }

  async getShopSettings(shopId: string): Promise<ShopSettingsDTO | null> {
    const doc = await ShopSettingsModel.findOne({ shopId }).lean();
    return doc ? mapSettings(doc as unknown as Record<string, unknown>) : null;
  }

  async updateShopSettings(
    shopId: string,
    patch: Partial<Omit<ShopSettingsDTO, 'id' | 'shopId'>>
  ): Promise<ShopSettingsDTO> {
    const updateData: Record<string, unknown> = {};
    if (patch.shopName !== undefined) updateData.shopName = patch.shopName;
    if (patch.currency !== undefined) updateData.currency = patch.currency;
    if (patch.bwSingleSidePrice !== undefined)
      updateData.bwSingleSidePrice = toDecimal128(patch.bwSingleSidePrice);
    if (patch.bwDoubleSidePrice !== undefined)
      updateData.bwDoubleSidePrice = toDecimal128(patch.bwDoubleSidePrice);
    if (patch.colourSingleSidePrice !== undefined)
      updateData.colourSingleSidePrice = toDecimal128(patch.colourSingleSidePrice);
    if (patch.colourDoubleSidePrice !== undefined)
      updateData.colourDoubleSidePrice = toDecimal128(patch.colourDoubleSidePrice);
    if (patch.additionalCopyDiscountPercent !== undefined)
      updateData.additionalCopyDiscountPercent = toDecimal128(patch.additionalCopyDiscountPercent);
    if (patch.minimumOrderAmount !== undefined)
      updateData.minimumOrderAmount = toDecimal128(patch.minimumOrderAmount);
    if (patch.maximumCopies !== undefined) updateData.maximumCopies = patch.maximumCopies;
    if (patch.maximumFileSize !== undefined) updateData.maximumFileSize = patch.maximumFileSize;
    if (patch.fileRetentionPeriod !== undefined)
      updateData.fileRetentionPeriod = patch.fileRetentionPeriod;

    const doc = await ShopSettingsModel.findOneAndUpdate(
      { shopId },
      { $set: updateData },
      { new: true }
    ).lean();
    if (!doc) throw new AppError('Shop settings not found.', 404, 'SHOP_SETTINGS_MISSING');
    return mapSettings(doc as unknown as Record<string, unknown>);
  }

  async listPrinters(shopId: string): Promise<PrinterDTO[]> {
    const docs = await PrinterModel.find({ shopId }).sort({ createdAt: 1 }).lean();
    return docs.map((d) => mapPrinter(d as unknown as Record<string, unknown>));
  }

  async getPrinterById(id: string): Promise<PrinterDTO | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await PrinterModel.findById(id).lean();
    return doc ? mapPrinter(doc as unknown as Record<string, unknown>) : null;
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
    const doc = await PrinterModel.create(input);
    return mapPrinter(doc.toObject() as unknown as Record<string, unknown>);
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
    if (!isValidObjectId(id)) return null;
    const doc = await PrinterModel.findByIdAndUpdate(id, { $set: patch }, { new: true }).lean();
    return doc ? mapPrinter(doc as unknown as Record<string, unknown>) : null;
  }

  async createUploadSession(
    input: Omit<UploadSessionRecord, 'id' | 'consumedAt'>
  ): Promise<UploadSessionRecord> {
    const doc = await UploadSessionModel.create(input);
    return mapUpload(doc.toObject() as unknown as Record<string, unknown>);
  }

  async getUploadSessionByToken(uploadToken: string): Promise<UploadSessionRecord | null> {
    const doc = await UploadSessionModel.findOne({ uploadToken }).lean();
    return doc ? mapUpload(doc as unknown as Record<string, unknown>) : null;
  }

  async markUploadSessionConsumed(id: string): Promise<void> {
    if (!isValidObjectId(id)) return;
    await UploadSessionModel.findByIdAndUpdate(id, { $set: { consumedAt: new Date() } });
  }

  async listExpiredUploadSessions(now: Date): Promise<UploadSessionRecord[]> {
    const docs = await UploadSessionModel.find({
      consumedAt: null,
      expiresAt: { $lte: now },
    }).lean();
    return docs.map((d) => mapUpload(d as unknown as Record<string, unknown>));
  }

  async deleteUploadSession(id: string): Promise<void> {
    if (!isValidObjectId(id)) return;
    await UploadSessionModel.findByIdAndDelete(id).catch(() => undefined);
  }

  async createOrder(input: CreateOrderRecordInput): Promise<OrderRecord> {
    const doc = await PrintOrderModel.create({
      ...input,
      price: toDecimal128(input.price),
    });
    const printer = input.printerId ? await this.getPrinterById(input.printerId) : null;
    return mapOrder(doc.toObject() as unknown as Record<string, unknown>, printer?.name ?? null);
  }

  async getOrderById(id: string): Promise<OrderRecord | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await PrintOrderModel.findById(id).lean();
    if (!doc) return null;
    const names = await this.resolvePrinterNames([doc.printerId ? String(doc.printerId) : null]);
    return mapOrder(
      doc as unknown as Record<string, unknown>,
      doc.printerId ? names.get(String(doc.printerId)) ?? null : null
    );
  }

  async listOrders(filters: {
    shopId: string;
    paymentStatus?: PaymentStatus;
    printStatus?: PrintOrderStatus;
    search?: string;
    dateFrom?: Date;
    dateTo?: Date;
  }): Promise<OrderRecord[]> {
    const query: Record<string, unknown> = { shopId: filters.shopId };
    if (filters.paymentStatus) query.paymentStatus = filters.paymentStatus;
    if (filters.printStatus) query.printStatus = filters.printStatus;
    if (filters.dateFrom || filters.dateTo) {
      const createdFilter: Record<string, Date> = {};
      if (filters.dateFrom) createdFilter.$gte = filters.dateFrom;
      if (filters.dateTo) createdFilter.$lte = filters.dateTo;
      query.createdAt = createdFilter;
    }
    if (filters.search) {
      const rx = new RegExp(escapeRegex(filters.search), 'i');
      const orClauses: Array<Record<string, unknown>> = [{ orderNumber: rx }, { documentName: rx }];
      if (isValidObjectId(filters.search)) {
        orClauses.push({ _id: filters.search });
      }
      query.$or = orClauses;
    }

    const docs = await PrintOrderModel.find(query).sort({ createdAt: -1 }).limit(200).lean();
    const names = await this.resolvePrinterNames(
      docs.map((d) => (d.printerId ? String(d.printerId) : null))
    );
    return docs.map((d) =>
      mapOrder(
        d as unknown as Record<string, unknown>,
        d.printerId ? names.get(String(d.printerId)) ?? null : null
      )
    );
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
    if (!isValidObjectId(orderId)) return null;
    const doc = await PrintOrderModel.findByIdAndUpdate(
      orderId,
      { $set: patch },
      { new: true }
    ).lean();
    if (!doc) return null;
    const names = await this.resolvePrinterNames([doc.printerId ? String(doc.printerId) : null]);
    return mapOrder(
      doc as unknown as Record<string, unknown>,
      doc.printerId ? names.get(String(doc.printerId)) ?? null : null
    );
  }

  async listOrdersForFileCleanup(now: Date): Promise<OrderRecord[]> {
    const docs = await PrintOrderModel.find({
      deletedAt: null,
      expiresAt: { $lte: now },
      printStatus: { $in: ['COMPLETED', 'CANCELLED', 'FAILED', 'AWAITING_PAYMENT'] },
    }).lean();
    return docs.map((d) => mapOrder(d as unknown as Record<string, unknown>, null));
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
    const doc = await PaymentModel.create({
      orderId: input.orderId,
      provider: input.provider,
      transactionReference: input.transactionReference,
      ...(input.providerTransactionId ? { providerTransactionId: input.providerTransactionId } : {}),
      amount: toDecimal128(input.amount),
      currency: input.currency,
      status: input.status,
      qrPayload: input.qrPayload,
      upiUri: input.upiUri,
    });
    return mapPayment(doc.toObject() as unknown as Record<string, unknown>);
  }

  async getPaymentByTransactionReference(txRef: string): Promise<PaymentRecord | null> {
    const doc = await PaymentModel.findOne({ transactionReference: txRef }).lean();
    return doc ? mapPayment(doc as unknown as Record<string, unknown>) : null;
  }

  async getLatestPaymentForOrder(orderId: string): Promise<PaymentRecord | null> {
    const doc = await PaymentModel.findOne({ orderId }).sort({ createdAt: -1 }).lean();
    return doc ? mapPayment(doc as unknown as Record<string, unknown>) : null;
  }

  async listPayments(shopId: string): Promise<PaymentRecord[]> {
    const shopOrders = await PrintOrderModel.find({ shopId }).select('_id').lean();
    const orderIds = shopOrders.map((o) => String(o._id));
    if (orderIds.length === 0) return [];
    const docs = await PaymentModel.find({ orderId: { $in: orderIds } })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return docs.map((d) => mapPayment(d as unknown as Record<string, unknown>));
  }

  /**
   * Atomically transitions Payment -> VERIFIED and creates a single PrintJob
   * guarded by unique idempotencyKey. Works on both MongoDB Atlas replica sets and standalone mongod.
   */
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
    if (!isValidObjectId(input.paymentId) || !isValidObjectId(input.orderId)) {
      throw new AppError('Invalid payment or order identifier.', 400, 'INVALID_ID');
    }

    const updateSet: Record<string, unknown> = {
      status: 'VERIFIED',
      rawWebhookPayload: input.rawWebhookPayload,
      verifiedAt: new Date(),
    };
    if (input.providerTransactionId) {
      updateSet.providerTransactionId = input.providerTransactionId;
    }

    const updatedPaymentDoc = await PaymentModel.findOneAndUpdate(
      { _id: input.paymentId, status: { $ne: 'VERIFIED' } },
      { $set: updateSet },
      { new: true }
    ).lean();

    if (!updatedPaymentDoc) {
      const existingPayment = await PaymentModel.findById(input.paymentId).lean();
      if (!existingPayment) {
        throw new AppError('Payment record not found.', 404, 'PAYMENT_NOT_FOUND');
      }
      const existingOrder = await this.getOrderById(input.orderId);
      if (!existingOrder) {
        throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
      }
      const existingJobDoc = await PrintJobModel.findOne({ idempotencyKey: input.idempotencyKey }).lean();
      if (!existingJobDoc) {
        throw new AppError('Print job missing for verified payment.', 500, 'JOB_CONSISTENCY_ERROR');
      }
      return {
        alreadyProcessed: true,
        order: existingOrder,
        job: mapJob(existingJobDoc as unknown as Record<string, unknown>),
        payment: mapPayment(existingPayment as unknown as Record<string, unknown>),
      };
    }

    const updatedOrder = await this.updateOrderStatus(input.orderId, {
      paymentStatus: 'VERIFIED',
      printStatus: 'QUEUED',
    });
    if (!updatedOrder) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }

    let jobDoc = await PrintJobModel.findOne({ idempotencyKey: input.idempotencyKey }).lean();
    let alreadyProcessed = Boolean(jobDoc);

    if (!jobDoc) {
      try {
        const created = await PrintJobModel.findOneAndUpdate(
          { idempotencyKey: input.idempotencyKey },
          {
            $setOnInsert: {
              orderId: input.orderId,
              printerId: input.printerId,
              idempotencyKey: input.idempotencyKey,
              jobStatus: 'PENDING',
              isManualReprint: false,
            },
          },
          { upsert: true, new: true }
        ).lean();
        jobDoc = created;
      } catch {
        jobDoc = await PrintJobModel.findOne({ idempotencyKey: input.idempotencyKey }).lean();
        alreadyProcessed = true;
      }
    }

    return {
      alreadyProcessed,
      order: updatedOrder,
      job: mapJob(jobDoc as unknown as Record<string, unknown>),
      payment: mapPayment(updatedPaymentDoc as unknown as Record<string, unknown>),
    };
  }

  async markPaymentFailed(input: {
    paymentId: string;
    orderId: string;
    rawWebhookPayload: unknown;
  }): Promise<void> {
    if (isValidObjectId(input.paymentId)) {
      await PaymentModel.findByIdAndUpdate(input.paymentId, {
        $set: { status: 'FAILED', rawWebhookPayload: input.rawWebhookPayload },
      });
    }
    if (isValidObjectId(input.orderId)) {
      await PrintOrderModel.findByIdAndUpdate(input.orderId, {
        $set: { paymentStatus: 'FAILED' },
      });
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
    const doc = await PrintJobModel.findOneAndUpdate(
      { idempotencyKey: input.idempotencyKey },
      {
        $setOnInsert: {
          orderId: input.orderId,
          printerId: input.printerId,
          idempotencyKey: input.idempotencyKey,
          isManualReprint: input.isManualReprint,
          resumeFromPage: input.resumeFromPage ?? null,
          resumeFromCopy: input.resumeFromCopy ?? null,
          printedPagesCount: 0,
          jobStatus: 'PENDING',
        },
      },
      { upsert: true, new: true }
    ).lean();
    return mapJob(doc as unknown as Record<string, unknown>);
  }

  async getPrintJobById(jobId: string): Promise<PrintJobRecord | null> {
    if (!isValidObjectId(jobId)) return null;
    const doc = await PrintJobModel.findById(jobId).lean();
    return doc ? mapJob(doc as unknown as Record<string, unknown>) : null;
  }

  async listPendingOrActiveJobsForShop(shopId: string): Promise<PrintJobRecord[]> {
    const shopOrders = await PrintOrderModel.find({ shopId }).select('_id').lean();
    const orderIds = shopOrders.map((o) => String(o._id));
    if (orderIds.length === 0) return [];
    const docs = await PrintJobModel.find({
      orderId: { $in: orderIds },
      jobStatus: {
        $in: ['PENDING', 'ACKNOWLEDGED', 'DOWNLOADING', 'PREPARING', 'SUBMITTED_TO_SPOOLER', 'PRINTING'],
      },
    })
      .sort({ createdAt: 1 })
      .lean();
    return docs.map((d) => mapJob(d as unknown as Record<string, unknown>));
  }

  async listJobsForOrder(orderId: string): Promise<PrintJobRecord[]> {
    const docs = await PrintJobModel.find({ orderId }).sort({ createdAt: -1 }).lean();
    return docs.map((d) => mapJob(d as unknown as Record<string, unknown>));
  }

  async acknowledgeJob(jobId: string, agentId: string): Promise<PrintJobRecord | null> {
    if (!isValidObjectId(jobId)) return null;
    const updated = await PrintJobModel.findOneAndUpdate(
      { _id: jobId, jobStatus: 'PENDING' },
      {
        $set: { agentId, jobStatus: 'ACKNOWLEDGED', startedAt: new Date() },
        $inc: { attempts: 1 },
      },
      { new: true }
    ).lean();

    if (updated) {
      return mapJob(updated as unknown as Record<string, unknown>);
    }

    const existing = await PrintJobModel.findById(jobId).lean();
    return existing ? mapJob(existing as unknown as Record<string, unknown>) : null;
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
    if (!isValidObjectId(jobId)) return null;
    const doc = await PrintJobModel.findByIdAndUpdate(jobId, { $set: patch }, { new: true }).lean();
    return doc ? mapJob(doc as unknown as Record<string, unknown>) : null;
  }

  async upsertAgent(input: {
    shopId: string;
    name: string;
    deviceIdentifier: string;
    apiKeyHash: string;
    metadata?: Record<string, unknown>;
  }): Promise<AgentRecord> {
    const doc = await AgentModel.findOneAndUpdate(
      { deviceIdentifier: input.deviceIdentifier },
      {
        $set: {
          shopId: input.shopId,
          name: input.name,
          apiKeyHash: input.apiKeyHash,
          connectionStatus: 'ONLINE',
          lastSeen: new Date(),
          isActive: true,
          ...(input.metadata ? { metadata: input.metadata } : {}),
        },
        $setOnInsert: {
          deviceIdentifier: input.deviceIdentifier,
        },
      },
      { upsert: true, new: true }
    ).lean();
    return mapAgent(doc as unknown as Record<string, unknown>);
  }

  async getAgentByDeviceIdentifier(deviceIdentifier: string): Promise<AgentRecord | null> {
    const doc = await AgentModel.findOne({ deviceIdentifier }).lean();
    return doc ? mapAgent(doc as unknown as Record<string, unknown>) : null;
  }

  async getAgentById(id: string): Promise<AgentRecord | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await AgentModel.findById(id).lean();
    return doc ? mapAgent(doc as unknown as Record<string, unknown>) : null;
  }

  async listAgents(shopId: string): Promise<AgentRecord[]> {
    const docs = await AgentModel.find({ shopId }).sort({ createdAt: 1 }).lean();
    return docs.map((d) => mapAgent(d as unknown as Record<string, unknown>));
  }

  async updateAgentHeartbeat(
    agentId: string,
    status: AgentConnectionStatus,
    metadata?: Record<string, unknown>
  ): Promise<AgentRecord | null> {
    if (!isValidObjectId(agentId)) return null;
    const doc = await AgentModel.findByIdAndUpdate(
      agentId,
      {
        $set: {
          connectionStatus: status,
          lastSeen: new Date(),
          ...(metadata ? { metadata } : {}),
        },
      },
      { new: true }
    ).lean();
    return doc ? mapAgent(doc as unknown as Record<string, unknown>) : null;
  }
}
