import crypto from 'node:crypto';
import path from 'node:path';
import {
  CreateOrderSchema,
  EstimateRequestSchema,
  OrderDTO,
  PriceEstimateDTO,
  PrinterDTO,
  ShopSettingsDTO,
} from '@smartprint/shared';
import { AppError } from '../../middleware/errorHandler.js';
import { ISmartPrintRepository, OrderRecord } from '../../repositories/interfaces.js';
import { PdfService } from '../pdf/PdfService.js';
import { PricingService } from '../pricing/PricingService.js';
import { RealtimeNotifier } from '../realtime/SocketService.js';
import { StorageDriver } from '../storage/StorageService.js';

export function toPublicOrderDTO(order: OrderRecord): OrderDTO {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    shopId: order.shopId,
    documentName: order.documentName,
    totalPages: order.totalPages,
    selectedPages: order.selectedPages,
    colourMode: order.colourMode,
    sides: order.sides,
    copies: order.copies,
    paperSize: order.paperSize,
    printerId: order.printerId,
    printerName: order.printerName,
    totalPrintablePages: order.totalPrintablePages,
    totalSheets: order.totalSheets,
    price: order.price,
    currency: order.currency,
    paymentStatus: order.paymentStatus,
    printStatus: order.printStatus,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export class OrderService {
  constructor(
    private readonly repo: ISmartPrintRepository,
    private readonly pdfService: PdfService,
    private readonly storage: StorageDriver,
    private readonly pricingService: PricingService,
    private readonly realtime: RealtimeNotifier
  ) {}

  async getPublicShopInfo(shopSlug: string): Promise<{
    shop: { id: string; slug: string; name: string };
    settings: Pick<
      ShopSettingsDTO,
      | 'shopName'
      | 'currency'
      | 'bwSingleSidePrice'
      | 'bwDoubleSidePrice'
      | 'colourSingleSidePrice'
      | 'colourDoubleSidePrice'
      | 'additionalCopyDiscountPercent'
      | 'minimumOrderAmount'
      | 'maximumCopies'
      | 'maximumFileSize'
    >;
    printers: Array<Pick<PrinterDTO, 'id' | 'name' | 'type' | 'capabilities' | 'isActive' | 'status'>>;
    shopOnline: boolean;
  }> {
    const shop = await this.repo.getShopBySlug(shopSlug);
    if (!shop || !shop.isActive) {
      throw new AppError('Shop not found or inactive.', 404, 'SHOP_NOT_FOUND');
    }

    const settings = await this.repo.getShopSettings(shop.id);
    if (!settings) {
      throw new AppError('Shop pricing configuration is missing.', 500, 'SHOP_SETTINGS_MISSING');
    }

    const printers = await this.repo.listPrinters(shop.id);
    const agents = await this.repo.listAgents(shop.id);
    const now = Date.now();
    const shopOnline = agents.some(
      (a) =>
        a.isActive &&
        a.connectionStatus === 'ONLINE' &&
        a.lastSeen !== null &&
        now - a.lastSeen.getTime() < 90_000
    );

    return {
      shop: { id: shop.id, slug: shop.slug, name: shop.name },
      settings: {
        shopName: settings.shopName,
        currency: settings.currency,
        bwSingleSidePrice: settings.bwSingleSidePrice,
        bwDoubleSidePrice: settings.bwDoubleSidePrice,
        colourSingleSidePrice: settings.colourSingleSidePrice,
        colourDoubleSidePrice: settings.colourDoubleSidePrice,
        additionalCopyDiscountPercent: settings.additionalCopyDiscountPercent,
        minimumOrderAmount: settings.minimumOrderAmount,
        maximumCopies: settings.maximumCopies,
        maximumFileSize: settings.maximumFileSize,
      },
      printers: printers
        .filter((p) => p.isActive)
        .map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          capabilities: p.capabilities,
          isActive: p.isActive,
          status: p.status,
        })),
      shopOnline,
    };
  }

  async uploadPdf(params: {
    shopSlug: string;
    originalName: string;
    mimeType?: string;
    buffer: Buffer;
  }): Promise<{
    uploadToken: string;
    documentName: string;
    totalPages: number;
    fileSizeBytes: number;
    expiresAt: string;
  }> {
    const shop = await this.repo.getShopBySlug(params.shopSlug);
    if (!shop || !shop.isActive) {
      throw new AppError('Shop not found.', 404, 'SHOP_NOT_FOUND');
    }

    const settings = await this.repo.getShopSettings(shop.id);
    const maxFileSizeMb = settings?.maximumFileSize ?? 25;

    const inspected = await this.pdfService.validateAndInspect(
      params.buffer,
      params.mimeType,
      maxFileSizeMb
    );

    const sanitizedName = path.basename(params.originalName || 'document.pdf').replace(/[^\w.\- ()]/g, '_');
    const storageKey = await this.storage.savePdf(params.buffer);
    const uploadToken = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2h to complete checkout

    await this.repo.createUploadSession({
      shopId: shop.id,
      uploadToken,
      originalName: sanitizedName,
      storageKey,
      fileSizeBytes: inspected.sizeBytes,
      fileSha256: inspected.sha256,
      totalPages: inspected.pageCount,
      expiresAt,
    });

    return {
      uploadToken,
      documentName: sanitizedName,
      totalPages: inspected.pageCount,
      fileSizeBytes: inspected.sizeBytes,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async estimateByUploadToken(params: {
    uploadToken: string;
    input: unknown;
  }): Promise<PriceEstimateDTO> {
    const session = await this.repo.getUploadSessionByToken(params.uploadToken);
    if (!session || session.consumedAt !== null || session.expiresAt <= new Date()) {
      throw new AppError('Upload session has expired. Please re-upload your PDF.', 400, 'UPLOAD_EXPIRED');
    }

    const parsedInput = EstimateRequestSchema.parse(params.input);
    const settings = await this.repo.getShopSettings(session.shopId);
    if (!settings) {
      throw new AppError('Shop settings not found.', 500, 'SHOP_SETTINGS_MISSING');
    }

    const printers = await this.repo.listPrinters(session.shopId);
    const estimate = this.pricingService.calculateEstimate({
      totalPagesInDocument: session.totalPages,
      pageSelection: parsedInput.pageSelection,
      copies: parsedInput.copies,
      colourMode: parsedInput.colourMode,
      sides: parsedInput.sides,
      paperSize: parsedInput.paperSize,
      settings,
      printers,
    });

    return {
      totalPagesInDocument: estimate.totalPagesInDocument,
      selectedPageNumbers: estimate.selectedPageNumbers,
      selectedPagesCount: estimate.selectedPagesCount,
      copies: estimate.copies,
      totalPrintablePages: estimate.totalPrintablePages,
      totalSheets: estimate.totalSheets,
      unitPricePerPage: estimate.unitPricePerPage,
      subtotal: estimate.subtotal,
      minimumOrderApplied: estimate.minimumOrderApplied,
      finalPrice: estimate.finalPrice,
      currency: estimate.currency,
      assignedPrinter: estimate.assignedPrinter,
    };
  }

  async estimateExistingOrder(orderId: string, input: unknown): Promise<PriceEstimateDTO> {
    const order = await this.repo.getOrderById(orderId);
    if (!order) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }

    const parsedInput = EstimateRequestSchema.parse(input);
    const settings = await this.repo.getShopSettings(order.shopId);
    if (!settings) {
      throw new AppError('Shop settings not found.', 500, 'SHOP_SETTINGS_MISSING');
    }

    const printers = await this.repo.listPrinters(order.shopId);
    const estimate = this.pricingService.calculateEstimate({
      totalPagesInDocument: order.totalPages,
      pageSelection: parsedInput.pageSelection,
      copies: parsedInput.copies,
      colourMode: parsedInput.colourMode,
      sides: parsedInput.sides,
      paperSize: parsedInput.paperSize,
      settings,
      printers,
    });

    return {
      totalPagesInDocument: estimate.totalPagesInDocument,
      selectedPageNumbers: estimate.selectedPageNumbers,
      selectedPagesCount: estimate.selectedPagesCount,
      copies: estimate.copies,
      totalPrintablePages: estimate.totalPrintablePages,
      totalSheets: estimate.totalSheets,
      unitPricePerPage: estimate.unitPricePerPage,
      subtotal: estimate.subtotal,
      minimumOrderApplied: estimate.minimumOrderApplied,
      finalPrice: estimate.finalPrice,
      currency: estimate.currency,
      assignedPrinter: estimate.assignedPrinter,
    };
  }

  async createOrder(rawInput: unknown): Promise<OrderDTO> {
    const input = CreateOrderSchema.parse(rawInput);

    const session = await this.repo.getUploadSessionByToken(input.uploadToken);
    if (!session) {
      throw new AppError('Upload token is invalid.', 400, 'INVALID_UPLOAD_TOKEN');
    }
    if (session.consumedAt !== null) {
      throw new AppError(
        'This document upload has already been submitted as an order.',
        409,
        'DUPLICATE_SUBMISSION'
      );
    }
    if (session.expiresAt <= new Date()) {
      throw new AppError('Upload session expired. Please upload your PDF again.', 400, 'UPLOAD_EXPIRED');
    }

    const settings = await this.repo.getShopSettings(session.shopId);
    if (!settings) {
      throw new AppError('Shop settings not found.', 500, 'SHOP_SETTINGS_MISSING');
    }

    const printers = await this.repo.listPrinters(session.shopId);
    const estimate = this.pricingService.calculateEstimate({
      totalPagesInDocument: session.totalPages,
      pageSelection: input.pageSelection,
      copies: input.copies,
      colourMode: input.colourMode,
      sides: input.sides,
      paperSize: input.paperSize,
      settings,
      printers,
    });

    if (!estimate.assignedPrinter) {
      throw new AppError(
        `No active ${input.colourMode === 'COLOUR' ? 'colour' : 'black & white'} printer is currently available.`,
        503,
        'NO_PRINTER_AVAILABLE'
      );
    }

    const now = new Date();
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const orderNumber = `SP-${dateStamp}-${suffix}`;

    const retentionMs = settings.fileRetentionPeriod * 60 * 60 * 1000;
    const order = await this.repo.createOrder({
      orderNumber,
      shopId: session.shopId,
      documentName: session.originalName,
      storageKey: session.storageKey,
      fileSizeBytes: session.fileSizeBytes,
      fileSha256: session.fileSha256,
      totalPages: session.totalPages,
      selectedPages: estimate.normalizedPageSelection,
      colourMode: input.colourMode,
      sides: input.sides,
      copies: input.copies,
      paperSize: input.paperSize,
      printerId: estimate.assignedPrinter.id,
      totalPrintablePages: estimate.totalPrintablePages,
      totalSheets: estimate.totalSheets,
      price: estimate.finalPrice,
      currency: settings.currency,
      expiresAt: new Date(Date.now() + retentionMs),
    });

    await this.repo.markUploadSessionConsumed(session.id);

    const dto = toPublicOrderDTO(order);
    this.realtime.emitDashboardRefresh(order.shopId);
    return dto;
  }

  async getOrderDetails(orderId: string): Promise<{
    order: OrderDTO;
    paymentStatus: string;
    printStatus: string;
    latestJobStatus: string | null;
    latestError: string | null;
    shopOnline: boolean;
  }> {
    const order = await this.repo.getOrderById(orderId);
    if (!order) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }

    const jobs = await this.repo.listJobsForOrder(order.id);
    const latestJob = jobs[0] ?? null;
    const agents = await this.repo.listAgents(order.shopId);
    const now = Date.now();
    const shopOnline = agents.some(
      (a) =>
        a.isActive &&
        a.connectionStatus === 'ONLINE' &&
        a.lastSeen !== null &&
        now - a.lastSeen.getTime() < 90_000
    );

    return {
      order: toPublicOrderDTO(order),
      paymentStatus: order.paymentStatus,
      printStatus: order.printStatus,
      latestJobStatus: latestJob?.jobStatus ?? null,
      latestError: latestJob?.errorMessage ?? null,
      shopOnline,
    };
  }

  async runFileRetentionCleanup(): Promise<{ deletedUploads: number; deletedOrders: number }> {
    const now = new Date();
    let deletedUploads = 0;
    let deletedOrders = 0;

    const expiredUploads = await this.repo.listExpiredUploadSessions(now);
    for (const upload of expiredUploads) {
      await this.storage.deletePdf(upload.storageKey).catch(() => undefined);
      await this.repo.deleteUploadSession(upload.id);
      deletedUploads += 1;
    }

    const expiredOrders = await this.repo.listOrdersForFileCleanup(now);
    for (const order of expiredOrders) {
      await this.storage.deletePdf(order.storageKey).catch(() => undefined);
      await this.repo.updateOrderStatus(order.id, { deletedAt: now });
      deletedOrders += 1;
    }

    return { deletedUploads, deletedOrders };
  }
}
