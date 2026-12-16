import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  AgentConnectionStatusSchema,
  AgentPrintJobPayload,
  PrintJobStatus,
  PrintJobStatusSchema,
  PrintOrderStatus,
  buildResumePagePlan,
  parsePageSelection,
} from '@smartprint/shared';
import { AppError } from '../../middleware/errorHandler.js';
import { AgentRecord, ISmartPrintRepository } from '../../repositories/interfaces.js';
import { toPublicOrderDTO } from '../order/OrderService.js';
import { RealtimeNotifier } from '../realtime/SocketService.js';
import { SignedDownloadTokenService, StorageDriver } from '../storage/StorageService.js';

const RegisterAgentSchema = z.object({
  bootstrapToken: z.string().min(1),
  shopSlug: z.string().default('default'),
  name: z.string().trim().min(2).max(100),
  deviceIdentifier: z.string().trim().min(3).max(120),
  metadata: z.record(z.unknown()).optional(),
});

const HeartbeatSchema = z.object({
  status: AgentConnectionStatusSchema.default('ONLINE'),
  metadata: z.record(z.unknown()).optional(),
  printers: z
    .array(
      z.object({
        id: z.string(),
        status: z.string(),
      })
    )
    .optional(),
});

const UpdateJobStatusSchema = z.object({
  status: PrintJobStatusSchema,
  spoolerJobId: z.string().max(120).optional(),
  printedPagesCount: z.number().int().min(0).optional(),
  errorMessage: z.string().max(500).optional(),
});

function mapJobStatusToOrderStatus(jobStatus: PrintJobStatus): PrintOrderStatus {
  switch (jobStatus) {
    case 'PENDING':
      return 'QUEUED';
    case 'ACKNOWLEDGED':
    case 'DOWNLOADING':
    case 'PREPARING':
      return 'PROCESSING';
    case 'SUBMITTED_TO_SPOOLER':
    case 'PRINTING':
      return 'PRINTING';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'FAILED':
      return 'FAILED';
    case 'CANCELLED':
      return 'CANCELLED';
  }
}

export class AgentService {
  constructor(
    private readonly repo: ISmartPrintRepository,
    private readonly storage: StorageDriver,
    private readonly downloadTokens: SignedDownloadTokenService,
    private readonly realtime: RealtimeNotifier,
    private readonly bootstrapToken: string,
    private readonly publicBaseUrl: string
  ) {}

  async registerAgent(rawInput: unknown): Promise<{
    agentId: string;
    shopId: string;
    deviceIdentifier: string;
    apiKey: string;
  }> {
    const input = RegisterAgentSchema.parse(rawInput);

    if (input.bootstrapToken !== this.bootstrapToken) {
      throw new AppError('Invalid agent bootstrap token.', 401, 'INVALID_BOOTSTRAP_TOKEN');
    }

    const shop = await this.repo.getShopBySlug(input.shopSlug);
    if (!shop) {
      throw new AppError('Shop not found.', 404, 'SHOP_NOT_FOUND');
    }

    const apiKey = `sp_agent_${crypto.randomBytes(24).toString('hex')}`;
    const apiKeyHash = await bcrypt.hash(apiKey, 10);

    const agent = await this.repo.upsertAgent({
      shopId: shop.id,
      name: input.name,
      deviceIdentifier: input.deviceIdentifier,
      apiKeyHash,
      metadata: input.metadata,
    });

    this.realtime.emitDashboardRefresh(shop.id);

    return {
      agentId: agent.id,
      shopId: agent.shopId,
      deviceIdentifier: agent.deviceIdentifier,
      apiKey,
    };
  }

  async heartbeat(
    agent: AgentRecord,
    rawInput: unknown
  ): Promise<{ ok: true; shopId: string; serverTime: string }> {
    const input = HeartbeatSchema.parse(rawInput);
    await this.repo.updateAgentHeartbeat(agent.id, input.status, input.metadata);

    if (input.printers) {
      for (const p of input.printers) {
        const existing = await this.repo.getPrinterById(p.id);
        if (existing && existing.shopId === agent.shopId) {
          await this.repo.updatePrinter(p.id, { status: p.status });
        }
      }
    }

    this.realtime.emitDashboardRefresh(agent.shopId);
    return { ok: true, shopId: agent.shopId, serverTime: new Date().toISOString() };
  }

  async getAvailableJobs(agent: AgentRecord): Promise<AgentPrintJobPayload[]> {
    const jobs = await this.repo.listPendingOrActiveJobsForShop(agent.shopId);
    const pendingJobs = jobs.filter((j) => j.jobStatus === 'PENDING');
    const result: AgentPrintJobPayload[] = [];

    for (const job of pendingJobs) {
      const order = await this.repo.getOrderById(job.orderId);
      // Defense-in-depth: never hand an unpaid order to any printing agent
      if (!order || order.paymentStatus !== 'VERIFIED' || order.deletedAt !== null) {
        continue;
      }

      const printer = await this.repo.getPrinterById(job.printerId);
      if (!printer) continue;

      const parsed = parsePageSelection(order.selectedPages, order.totalPages);
      const isResume = Boolean(job.resumeFromPage && job.resumeFromPage > 0);
      let firstCopyPageNumbers: number[] | undefined;
      let effectiveCopies = order.copies;

      if (isResume && job.resumeFromPage) {
        const plan = buildResumePagePlan({
          parsedPageNumbers: parsed.pages,
          totalCopies: order.copies,
          resumeFromPage: job.resumeFromPage,
          resumeFromCopy: job.resumeFromCopy ?? 1,
        });
        firstCopyPageNumbers = plan.firstCopyPages;
        effectiveCopies = 1 + plan.remainingFullCopies;
      }

      const token = this.downloadTokens.sign(
        {
          orderId: order.id,
          storageKey: order.storageKey,
          agentId: agent.id,
        },
        300
      );

      result.push({
        jobId: job.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        documentName: order.documentName,
        downloadUrl: `${this.publicBaseUrl}/api/agents/jobs/${job.id}/download?token=${encodeURIComponent(token)}`,
        fileSha256: order.fileSha256,
        selectedPages: order.selectedPages,
        parsedPageNumbers: parsed.pages,
        colourMode: order.colourMode,
        sides: order.sides,
        copies: effectiveCopies,
        paperSize: order.paperSize,
        isResume,
        resumeFromPage: job.resumeFromPage,
        resumeFromCopy: job.resumeFromCopy,
        firstCopyPageNumbers,
        printer: {
          id: printer.id,
          name: printer.name,
          type: printer.type,
          localPrinterName: printer.localPrinterName,
          ipAddress: printer.ipAddress,
          capabilities: printer.capabilities,
        },
        attempts: job.attempts,
      });
    }

    return result;
  }

  async acknowledgeJob(agent: AgentRecord, jobId: string): Promise<{ jobId: string; status: PrintJobStatus }> {
    const job = await this.repo.getPrintJobById(jobId);
    if (!job) {
      throw new AppError('Print job not found.', 404, 'JOB_NOT_FOUND');
    }

    const order = await this.repo.getOrderById(job.orderId);
    if (!order || order.shopId !== agent.shopId) {
      throw new AppError('Print job does not belong to this shop.', 403, 'FORBIDDEN');
    }
    if (order.paymentStatus !== 'VERIFIED') {
      throw new AppError('Cannot print an unpaid order.', 403, 'UNPAID_ORDER');
    }

    const updated = await this.repo.acknowledgeJob(job.id, agent.id);
    const updatedOrder = await this.repo.updateOrderStatus(order.id, { printStatus: 'PROCESSING' });
    if (updatedOrder) {
      this.realtime.emitOrderUpdated(order.shopId, order.id, {
        orderId: order.id,
        order: toPublicOrderDTO(updatedOrder),
        paymentStatus: updatedOrder.paymentStatus,
        printStatus: updatedOrder.printStatus,
      });
    }
    this.realtime.emitDashboardRefresh(order.shopId);

    return {
      jobId: job.id,
      status: updated?.jobStatus ?? 'ACKNOWLEDGED',
    };
  }

  async updateJobStatus(
    agent: AgentRecord,
    jobId: string,
    rawInput: unknown
  ): Promise<{ jobId: string; jobStatus: PrintJobStatus; orderStatus: PrintOrderStatus }> {
    const input = UpdateJobStatusSchema.parse(rawInput);
    const job = await this.repo.getPrintJobById(jobId);
    if (!job) {
      throw new AppError('Print job not found.', 404, 'JOB_NOT_FOUND');
    }

    const order = await this.repo.getOrderById(job.orderId);
    if (!order || order.shopId !== agent.shopId) {
      throw new AppError('Print job does not belong to this shop.', 403, 'FORBIDDEN');
    }

    await this.repo.updateJobStatus(job.id, {
      jobStatus: input.status,
      agentId: agent.id,
      spoolerJobId: input.spoolerJobId ?? job.spoolerJobId,
      printedPagesCount: input.printedPagesCount ?? job.printedPagesCount,
      errorMessage: input.errorMessage ?? (input.status === 'COMPLETED' ? null : job.errorMessage),
      completedAt: input.status === 'COMPLETED' ? new Date() : job.completedAt,
    });

    const orderStatus = mapJobStatusToOrderStatus(input.status);
    const updatedOrder = await this.repo.updateOrderStatus(order.id, { printStatus: orderStatus });

    if (updatedOrder) {
      this.realtime.emitOrderUpdated(order.shopId, order.id, {
        orderId: order.id,
        order: toPublicOrderDTO(updatedOrder),
        paymentStatus: updatedOrder.paymentStatus,
        printStatus: updatedOrder.printStatus,
        errorMessage: input.errorMessage,
      });
    }
    this.realtime.emitDashboardRefresh(order.shopId);

    return {
      jobId: job.id,
      jobStatus: input.status,
      orderStatus,
    };
  }

  async downloadJobPdf(agent: AgentRecord, jobId: string, token: string): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const claims = this.downloadTokens.verify(token);
    if (claims.agentId !== agent.id) {
      throw new AppError('Download token is not bound to this agent.', 403, 'FORBIDDEN');
    }

    const job = await this.repo.getPrintJobById(jobId);
    if (!job || job.orderId !== claims.orderId) {
      throw new AppError('Job does not match download token.', 403, 'FORBIDDEN');
    }

    const order = await this.repo.getOrderById(job.orderId);
    if (!order || order.shopId !== agent.shopId) {
      throw new AppError('Order not found for shop.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.paymentStatus !== 'VERIFIED') {
      throw new AppError('Refusing PDF download for unpaid order.', 403, 'UNPAID_ORDER');
    }
    if (order.deletedAt !== null) {
      throw new AppError('Order PDF has already been purged by retention policy.', 410, 'FILE_PURGED');
    }

    const buffer = await this.storage.readPdf(claims.storageKey);
    return { buffer, filename: order.documentName };
  }
}
