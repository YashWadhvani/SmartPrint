import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import {
  ConnectionTypeSchema,
  PaperSizeSchema,
  PaymentStatus,
  PrintOrderStatus,
  PrinterDTO,
  PrinterTypeSchema,
  ShopSettingsDTO,
  buildResumePagePlan,
  fromMinorUnits,
  parsePageSelection,
  toMinorUnits,
} from '@smartprint/shared';
import { AppError } from '../../middleware/errorHandler.js';
import { ISmartPrintRepository, OrderRecord, PaymentRecord, PrintJobRecord } from '../../repositories/interfaces.js';
import { toPublicOrderDTO } from '../order/OrderService.js';
import { RealtimeNotifier } from '../realtime/SocketService.js';

const CreatePrinterSchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: PrinterTypeSchema,
  localPrinterName: z.string().trim().min(1).max(200),
  ipAddress: z.string().trim().min(3).max(64),
  connectionType: ConnectionTypeSchema.default('WIFI'),
  capabilities: z.object({
    supportsColour: z.boolean(),
    supportsDuplex: z.boolean(),
    supportedPaperSizes: z.array(PaperSizeSchema).min(1),
    maxDpi: z.number().int().positive().optional(),
  }),
  isActive: z.boolean().default(true),
});

const UpdatePrinterSchema = CreatePrinterSchema.partial().extend({
  status: z.string().max(60).optional(),
});

const UpdateSettingsSchema = z.object({
  shopName: z.string().trim().min(2).max(120).optional(),
  currency: z.string().trim().min(3).max(5).optional(),
  bwSingleSidePrice: z.union([z.string(), z.number()]).transform(String).optional(),
  bwDoubleSidePrice: z.union([z.string(), z.number()]).transform(String).optional(),
  colourSingleSidePrice: z.union([z.string(), z.number()]).transform(String).optional(),
  colourDoubleSidePrice: z.union([z.string(), z.number()]).transform(String).optional(),
  additionalCopyDiscountPercent: z.union([z.string(), z.number()]).transform(String).optional(),
  minimumOrderAmount: z.union([z.string(), z.number()]).transform(String).optional(),
  maximumCopies: z.coerce.number().int().min(1).max(500).optional(),
  maximumFileSize: z.coerce.number().int().min(1).max(200).optional(),
  fileRetentionPeriod: z.coerce.number().int().min(1).max(720).optional(),
});

export class AdminService {
  constructor(
    private readonly repo: ISmartPrintRepository,
    private readonly realtime: RealtimeNotifier,
    private readonly config: {
      adminEmail: string;
      adminPassword: string;
      jwtSecret: string;
    }
  ) {}

  async login(email: string, password: string, shopSlug = 'default'): Promise<{
    token: string;
    admin: { email: string; role: 'ADMIN'; shopId: string; shopName: string };
  }> {
    if (
      email.trim().toLowerCase() !== this.config.adminEmail.toLowerCase() ||
      password !== this.config.adminPassword
    ) {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    const shop = await this.repo.getShopBySlug(shopSlug);
    if (!shop) {
      throw new AppError('Shop not found.', 404, 'SHOP_NOT_FOUND');
    }

    const token = jwt.sign(
      {
        sub: 'admin_default',
        email: this.config.adminEmail,
        role: 'ADMIN',
        shopId: shop.id,
      },
      this.config.jwtSecret,
      { expiresIn: '12h' }
    );

    return {
      token,
      admin: {
        email: this.config.adminEmail,
        role: 'ADMIN',
        shopId: shop.id,
        shopName: shop.name,
      },
    };
  }

  async listOrders(
    shopId: string,
    query: {
      paymentStatus?: PaymentStatus;
      printStatus?: PrintOrderStatus;
      search?: string;
      dateFrom?: string;
      dateTo?: string;
    }
  ) {
    const orders = await this.repo.listOrders({
      shopId,
      paymentStatus: query.paymentStatus,
      printStatus: query.printStatus,
      search: query.search,
      dateFrom: query.dateFrom ? new Date(query.dateFrom) : undefined,
      dateTo: query.dateTo ? new Date(query.dateTo) : undefined,
    });

    const enriched = await Promise.all(
      orders.map(async (order) => {
        const jobs = await this.repo.listJobsForOrder(order.id);
        return {
          ...toPublicOrderDTO(order),
          latestJob: jobs[0] ?? null,
        };
      })
    );

    return enriched;
  }

  async listPrinters(shopId: string): Promise<PrinterDTO[]> {
    return this.repo.listPrinters(shopId);
  }

  async createPrinter(shopId: string, rawInput: unknown): Promise<PrinterDTO> {
    const input = CreatePrinterSchema.parse(rawInput);
    const printer = await this.repo.createPrinter({
      shopId,
      ...input,
    });
    this.realtime.emitDashboardRefresh(shopId);
    return printer;
  }

  async updatePrinter(shopId: string, printerId: string, rawInput: unknown): Promise<PrinterDTO> {
    const existing = await this.repo.getPrinterById(printerId);
    if (!existing || existing.shopId !== shopId) {
      throw new AppError('Printer not found.', 404, 'PRINTER_NOT_FOUND');
    }
    const input = UpdatePrinterSchema.parse(rawInput);
    const updated = await this.repo.updatePrinter(printerId, input);
    if (!updated) {
      throw new AppError('Printer not found.', 404, 'PRINTER_NOT_FOUND');
    }
    this.realtime.emitDashboardRefresh(shopId);
    return updated;
  }

  async getSettings(shopId: string): Promise<ShopSettingsDTO> {
    const settings = await this.repo.getShopSettings(shopId);
    if (!settings) {
      throw new AppError('Shop settings not found.', 404, 'SHOP_SETTINGS_MISSING');
    }
    return settings;
  }

  async updateSettings(shopId: string, rawInput: unknown): Promise<ShopSettingsDTO> {
    const input = UpdateSettingsSchema.parse(rawInput);
    // Validate monetary fields are non-negative valid decimals
    const moneyFields = [
      input.bwSingleSidePrice,
      input.bwDoubleSidePrice,
      input.colourSingleSidePrice,
      input.colourDoubleSidePrice,
      input.minimumOrderAmount,
    ];
    for (const val of moneyFields) {
      if (val !== undefined) {
        toMinorUnits(val);
      }
    }

    const updated = await this.repo.updateShopSettings(shopId, input);
    this.realtime.emitDashboardRefresh(shopId);
    return updated;
  }

  async listPayments(shopId: string): Promise<PaymentRecord[]> {
    return this.repo.listPayments(shopId);
  }

  async listAgents(shopId: string) {
    return this.repo.listAgents(shopId);
  }

  async retryOrderJob(shopId: string, orderId: string): Promise<PrintJobRecord> {
    const order = await this.repo.getOrderById(orderId);
    if (!order || order.shopId !== shopId) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.paymentStatus !== 'VERIFIED') {
      throw new AppError('Cannot retry an unpaid order.', 400, 'UNPAID_ORDER');
    }

    const jobs = await this.repo.listJobsForOrder(order.id);
    const latest = jobs[0];
    if (!latest) {
      throw new AppError('No print job exists for this order.', 404, 'JOB_NOT_FOUND');
    }
    if (latest.jobStatus !== 'FAILED') {
      throw new AppError('Only failed print jobs can be retried.', 400, 'JOB_NOT_FAILED');
    }

    const updatedJob = await this.repo.updateJobStatus(latest.id, {
      jobStatus: 'PENDING',
      errorMessage: null,
    });
    await this.repo.updateOrderStatus(order.id, { printStatus: 'QUEUED' });
    this.realtime.emitOrderUpdated(shopId, order.id, {
      orderId: order.id,
      paymentStatus: order.paymentStatus,
      printStatus: 'QUEUED',
    });
    this.realtime.emitAgentJobAvailable(shopId, { jobId: latest.id, orderId: order.id });
    this.realtime.emitDashboardRefresh(shopId);
    return updatedJob!;
  }

  /**
   * Continues an interrupted mid-job print starting from a specific 1-based page
   * (and optional copy index) without re-printing earlier pages or re-charging the student.
   */
  async resumeOrderJob(
    shopId: string,
    orderId: string,
    rawInput: { resumeFromPage: number; resumeFromCopy?: number }
  ): Promise<PrintJobRecord> {
    const ResumeSchema = z.object({
      resumeFromPage: z.coerce.number().int().min(1),
      resumeFromCopy: z.coerce.number().int().min(1).default(1),
    });
    const input = ResumeSchema.parse(rawInput);

    const order = await this.repo.getOrderById(orderId);
    if (!order || order.shopId !== shopId) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.paymentStatus !== 'VERIFIED') {
      throw new AppError('Cannot resume an unpaid order.', 403, 'UNPAID_ORDER');
    }
    if (order.deletedAt !== null) {
      throw new AppError('Document PDF has expired and been deleted.', 410, 'FILE_PURGED');
    }

    const parsed = parsePageSelection(order.selectedPages, order.totalPages);
    try {
      buildResumePagePlan({
        parsedPageNumbers: parsed.pages,
        totalCopies: order.copies,
        resumeFromPage: input.resumeFromPage,
        resumeFromCopy: input.resumeFromCopy,
      });
    } catch (err) {
      throw new AppError(
        err instanceof Error ? err.message : 'Invalid resume page range.',
        400,
        'INVALID_RESUME_PAGE'
      );
    }

    let printerId = order.printerId;
    if (!printerId) {
      const printers = await this.repo.listPrinters(shopId);
      const match = printers.find((p) => p.isActive && p.type === order.colourMode);
      if (!match) {
        throw new AppError('No active printer found to resume job.', 503, 'NO_PRINTER_AVAILABLE');
      }
      printerId = match.id;
    }

    // Supersede any non-terminal jobs on this order so only the resumed job prints
    const existingJobs = await this.repo.listJobsForOrder(order.id);
    for (const oldJob of existingJobs) {
      if (['PENDING', 'ACKNOWLEDGED', 'DOWNLOADING', 'PREPARING', 'SUBMITTED_TO_SPOOLER', 'PRINTING'].includes(oldJob.jobStatus)) {
        await this.repo.updateJobStatus(oldJob.id, {
          jobStatus: 'CANCELLED',
          errorMessage: `Superseded by resume from page ${input.resumeFromPage}`,
        });
      }
    }

    const job = await this.repo.createPrintJob({
      orderId: order.id,
      printerId,
      idempotencyKey: `resume:${order.id}:${crypto.randomUUID()}`,
      isManualReprint: false,
      resumeFromPage: input.resumeFromPage,
      resumeFromCopy: input.resumeFromCopy,
    });

    await this.repo.updateOrderStatus(order.id, { printStatus: 'QUEUED' });
    this.realtime.emitOrderUpdated(shopId, order.id, {
      orderId: order.id,
      paymentStatus: order.paymentStatus,
      printStatus: 'QUEUED',
    });
    this.realtime.emitAgentJobAvailable(shopId, { jobId: job.id, orderId: order.id });
    this.realtime.emitDashboardRefresh(shopId);

    return job;
  }

  async manualReprint(shopId: string, orderId: string, confirmed: boolean): Promise<PrintJobRecord> {
    if (!confirmed) {
      throw new AppError(
        'Manual reprint requires explicit shopkeeper confirmation.',
        400,
        'REPRINT_CONFIRMATION_REQUIRED'
      );
    }

    const order = await this.repo.getOrderById(orderId);
    if (!order || order.shopId !== shopId) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.paymentStatus !== 'VERIFIED') {
      throw new AppError('Cannot reprint an unpaid order.', 403, 'UNPAID_ORDER');
    }
    if (order.deletedAt !== null) {
      throw new AppError('Document PDF has expired and been deleted.', 410, 'FILE_PURGED');
    }

    let printerId = order.printerId;
    if (!printerId) {
      const printers = await this.repo.listPrinters(shopId);
      const match = printers.find((p) => p.isActive && p.type === order.colourMode);
      if (!match) {
        throw new AppError('No active printer found for reprint.', 503, 'NO_PRINTER_AVAILABLE');
      }
      printerId = match.id;
    }

    const job = await this.repo.createPrintJob({
      orderId: order.id,
      printerId,
      idempotencyKey: `reprint:${order.id}:${crypto.randomUUID()}`,
      isManualReprint: true,
    });

    await this.repo.updateOrderStatus(order.id, { printStatus: 'QUEUED' });
    this.realtime.emitOrderUpdated(shopId, order.id, {
      orderId: order.id,
      paymentStatus: order.paymentStatus,
      printStatus: 'QUEUED',
    });
    this.realtime.emitAgentJobAvailable(shopId, { jobId: job.id, orderId: order.id });
    this.realtime.emitDashboardRefresh(shopId);

    return job;
  }

  async cancelOrder(shopId: string, orderId: string): Promise<OrderRecord> {
    const order = await this.repo.getOrderById(orderId);
    if (!order || order.shopId !== shopId) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.printStatus === 'COMPLETED' || order.printStatus === 'PRINTING') {
      throw new AppError('Cannot cancel an order that is already printing or completed.', 400, 'CANNOT_CANCEL');
    }

    const jobs = await this.repo.listJobsForOrder(order.id);
    for (const job of jobs) {
      if (['PENDING', 'ACKNOWLEDGED', 'FAILED'].includes(job.jobStatus)) {
        await this.repo.updateJobStatus(job.id, { jobStatus: 'CANCELLED' });
        this.realtime.emitAgentJobCancelled(shopId, { jobId: job.id, orderId: order.id });
      }
    }

    const updated = await this.repo.updateOrderStatus(order.id, { printStatus: 'CANCELLED' });
    this.realtime.emitOrderUpdated(shopId, order.id, {
      orderId: order.id,
      paymentStatus: order.paymentStatus,
      printStatus: 'CANCELLED',
    });
    this.realtime.emitDashboardRefresh(shopId);
    return updated!;
  }

  async getDashboardAndReports(shopId: string) {
    const [orders, printers, agents, settings] = await Promise.all([
      this.repo.listOrders({ shopId }),
      this.repo.listPrinters(shopId),
      this.repo.listAgents(shopId),
      this.repo.getShopSettings(shopId),
    ]);

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfWeek = new Date(startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    let todayOrdersCount = 0;
    let todayRevenuePaise = 0;
    let weeklyRevenuePaise = 0;
    let monthlyRevenuePaise = 0;
    let pendingPrintJobs = 0;
    let completedJobs = 0;
    let failedJobs = 0;
    let totalPrintedPages = 0;
    let bwPages = 0;
    let colourPages = 0;

    const dailyBuckets = new Map<string, { date: string; revenuePaise: number; orders: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(startOfToday.getTime() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().slice(0, 10);
      dailyBuckets.set(key, { date: key, revenuePaise: 0, orders: 0 });
    }

    const printerUtilizationMap = new Map<string, { printerId: string; printerName: string; jobs: number; pages: number }>();
    for (const p of printers) {
      printerUtilizationMap.set(p.id, { printerId: p.id, printerName: p.name, jobs: 0, pages: 0 });
    }

    for (const order of orders) {
      const created = new Date(order.createdAt);
      const isPaid = order.paymentStatus === 'VERIFIED';
      const pricePaise = isPaid ? toMinorUnits(order.price) : 0;

      if (created >= startOfToday) {
        todayOrdersCount += 1;
        todayRevenuePaise += pricePaise;
      }
      if (created >= startOfWeek) {
        weeklyRevenuePaise += pricePaise;
        const key = created.toISOString().slice(0, 10);
        const bucket = dailyBuckets.get(key);
        if (bucket) {
          bucket.revenuePaise += pricePaise;
          if (isPaid) bucket.orders += 1;
        }
      }
      if (created >= startOfMonth) {
        monthlyRevenuePaise += pricePaise;
      }

      if (['QUEUED', 'PROCESSING', 'PRINTING'].includes(order.printStatus)) {
        pendingPrintJobs += 1;
      } else if (order.printStatus === 'COMPLETED') {
        completedJobs += 1;
        totalPrintedPages += order.totalPrintablePages;
        if (order.colourMode === 'BW') bwPages += order.totalPrintablePages;
        else colourPages += order.totalPrintablePages;
      } else if (order.printStatus === 'FAILED') {
        failedJobs += 1;
      }

      if (order.printerId && order.printStatus === 'COMPLETED') {
        const entry = printerUtilizationMap.get(order.printerId);
        if (entry) {
          entry.jobs += 1;
          entry.pages += order.totalPrintablePages;
        }
      }
    }

    const onlineAgent = agents.some(
      (a) =>
        a.isActive &&
        a.connectionStatus === 'ONLINE' &&
        a.lastSeen !== null &&
        Date.now() - a.lastSeen.getTime() < 90_000
    );

    return {
      overview: {
        todayOrders: todayOrdersCount,
        todayRevenue: fromMinorUnits(todayRevenuePaise),
        currency: settings?.currency ?? 'INR',
        pendingPrintJobs,
        completedJobs,
        failedJobs,
        connectedPrinters: printers.filter((p) => p.isActive).length,
        totalPrinters: printers.length,
        agentOnline: onlineAgent,
      },
      reports: {
        dailyRevenue: fromMinorUnits(todayRevenuePaise),
        weeklyRevenue: fromMinorUnits(weeklyRevenuePaise),
        monthlyRevenue: fromMinorUnits(monthlyRevenuePaise),
        totalPrintedPages,
        bwPages,
        colourPages,
        dailySeries: Array.from(dailyBuckets.values()).map((b) => ({
          date: b.date,
          revenue: fromMinorUnits(b.revenuePaise),
          orders: b.orders,
        })),
        printerUtilization: Array.from(printerUtilizationMap.values()),
      },
    };
  }
}
