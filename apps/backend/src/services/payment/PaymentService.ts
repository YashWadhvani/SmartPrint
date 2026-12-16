import crypto from 'node:crypto';
import { PaymentDTO, toMinorUnits } from '@smartprint/shared';
import { AppError } from '../../middleware/errorHandler.js';
import { ISmartPrintRepository } from '../../repositories/interfaces.js';
import { toPublicOrderDTO } from '../order/OrderService.js';
import { RealtimeNotifier } from '../realtime/SocketService.js';
import { MockPaymentProvider } from './MockPaymentProvider.js';
import { PaymentProvider } from './PaymentProvider.js';

export class PaymentService {
  constructor(
    private readonly repo: ISmartPrintRepository,
    private readonly provider: PaymentProvider,
    private readonly realtime: RealtimeNotifier,
    private readonly allowMockDevSimulation: boolean
  ) {}

  async createOrGetPaymentForOrder(orderId: string): Promise<PaymentDTO> {
    const order = await this.repo.getOrderById(orderId);
    if (!order) {
      throw new AppError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }

    if (order.paymentStatus === 'VERIFIED') {
      const existingPaid = await this.repo.getLatestPaymentForOrder(order.id);
      if (existingPaid) return existingPaid;
    }

    if (order.printStatus === 'CANCELLED') {
      throw new AppError('Cannot pay for a cancelled order.', 400, 'ORDER_CANCELLED');
    }

    const existing = await this.repo.getLatestPaymentForOrder(order.id);
    if (existing && existing.status === 'PENDING' && existing.provider === this.provider.name) {
      return existing;
    }

    const settings = await this.repo.getShopSettings(order.shopId);
    const txRef = `TXN-${order.orderNumber}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const created = await this.provider.createPayment({
      orderId: order.id,
      orderNumber: order.orderNumber,
      amount: order.price,
      currency: order.currency,
      transactionReference: txRef,
      shopName: settings?.shopName ?? 'SmartPrint Stationery',
    });

    const record = await this.repo.createPayment({
      orderId: order.id,
      provider: created.provider,
      transactionReference: created.transactionReference,
      providerTransactionId: created.providerTransactionId,
      amount: order.price,
      currency: order.currency,
      status: created.status,
      qrPayload: created.qrPayload,
      upiUri: created.upiUri,
    });

    await this.repo.updateOrderStatus(order.id, { paymentStatus: 'PENDING' });
    this.realtime.emitOrderUpdated(order.shopId, order.id, {
      orderId: order.id,
      paymentStatus: 'PENDING',
      printStatus: order.printStatus,
    });

    return record;
  }

  async processWebhook(params: {
    rawBody: string;
    headers: Record<string, string | string[] | undefined>;
    parsedBody: Record<string, unknown>;
  }): Promise<{
    processed: boolean;
    alreadyProcessed: boolean;
    orderId: string;
    paymentStatus: string;
    printJobId?: string;
  }> {
    const event = await this.provider.processWebhook(params);
    if (!event.validSignature) {
      throw new AppError('Webhook signature verification failed.', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    const payment = await this.repo.getPaymentByTransactionReference(event.transactionReference);
    if (!payment) {
      throw new AppError('Payment transaction reference not found.', 404, 'PAYMENT_NOT_FOUND');
    }

    const order = await this.repo.getOrderById(payment.orderId);
    if (!order) {
      throw new AppError('Order associated with payment not found.', 404, 'ORDER_NOT_FOUND');
    }

    if (
      toMinorUnits(event.amount) !== toMinorUnits(payment.amount) ||
      event.currency.toUpperCase() !== payment.currency.toUpperCase()
    ) {
      throw new AppError(
        'Webhook payment amount or currency mismatch.',
        400,
        'PAYMENT_AMOUNT_MISMATCH'
      );
    }

    if (event.status === 'FAILED') {
      if (payment.status !== 'VERIFIED') {
        await this.repo.markPaymentFailed({
          paymentId: payment.id,
          orderId: order.id,
          rawWebhookPayload: event.rawPayload,
        });
        this.realtime.emitOrderUpdated(order.shopId, order.id, {
          orderId: order.id,
          paymentStatus: 'FAILED',
          printStatus: order.printStatus,
        });
        this.realtime.emitDashboardRefresh(order.shopId);
      }
      return {
        processed: true,
        alreadyProcessed: payment.status === 'VERIFIED',
        orderId: order.id,
        paymentStatus: payment.status === 'VERIFIED' ? 'VERIFIED' : 'FAILED',
      };
    }

    if (event.status !== 'VERIFIED') {
      return {
        processed: false,
        alreadyProcessed: false,
        orderId: order.id,
        paymentStatus: payment.status,
      };
    }

    let printerId = order.printerId;
    if (!printerId) {
      const printers = await this.repo.listPrinters(order.shopId);
      const match = printers.find((p) => p.isActive && p.type === order.colourMode);
      if (!match) {
        throw new AppError('No printer available to enqueue paid order.', 503, 'NO_PRINTER_AVAILABLE');
      }
      printerId = match.id;
    }

    const result = await this.repo.verifyPaymentAndEnqueueJob({
      paymentId: payment.id,
      orderId: order.id,
      printerId,
      providerTransactionId: event.providerTransactionId,
      rawWebhookPayload: event.rawPayload,
      idempotencyKey: `payment:${order.id}`,
    });

    if (!result.alreadyProcessed) {
      const dto = toPublicOrderDTO(result.order);
      this.realtime.emitOrderUpdated(order.shopId, order.id, {
        orderId: order.id,
        order: dto,
        paymentStatus: dto.paymentStatus,
        printStatus: dto.printStatus,
      });
      this.realtime.emitAgentJobAvailable(order.shopId, {
        jobId: result.job.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
      });
      this.realtime.emitDashboardRefresh(order.shopId);
    }

    return {
      processed: true,
      alreadyProcessed: result.alreadyProcessed,
      orderId: order.id,
      paymentStatus: 'VERIFIED',
      printJobId: result.job.id,
    };
  }

  async simulateMockPayment(orderId: string, outcome: 'SUCCESS' | 'FAILED'): Promise<{
    processed: boolean;
    alreadyProcessed: boolean;
    orderId: string;
    paymentStatus: string;
    printJobId?: string;
  }> {
    if (!this.allowMockDevSimulation || !(this.provider instanceof MockPaymentProvider)) {
      throw new AppError(
        'Mock payment simulation is disabled when using real payment provider or production mode.',
        403,
        'MOCK_PAYMENT_DISABLED'
      );
    }

    const payment = await this.createOrGetPaymentForOrder(orderId);
    const payload = {
      transactionReference: payment.transactionReference,
      providerTransactionId: `SIM_${crypto.randomUUID().slice(0, 10).toUpperCase()}`,
      amount: payment.amount,
      currency: payment.currency,
      status: outcome,
    };
    const rawBody = JSON.stringify(payload);
    const signature = this.provider.signMockWebhook(payload);

    return this.processWebhook({
      rawBody,
      headers: { 'x-smartprint-signature': signature },
      parsedBody: payload,
    });
  }
}
