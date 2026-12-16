import crypto from 'node:crypto';
import { AppError } from '../../middleware/errorHandler.js';
import {
  CreatePaymentInput,
  CreatedPaymentResult,
  PaymentProvider,
  VerifyPaymentInput,
  VerifyPaymentResult,
  WebhookEventResult,
  WebhookProcessInput,
} from './PaymentProvider.js';

/**
 * Development & test payment provider.
 * Generates valid UPI deep-link URIs for QR rendering and verifies HMAC-SHA256
 * signed webhook payloads. Never enabled as a real money processor in production.
 */
export class MockPaymentProvider implements PaymentProvider {
  public readonly name = 'mock';

  constructor(
    private readonly config: {
      webhookSecret: string;
      merchantVpa: string;
      merchantName: string;
      allowInsecureDevMode: boolean;
    }
  ) {}

  async generateDynamicQR(input: CreatePaymentInput): Promise<{ qrPayload: string; upiUri: string }> {
    const params = new URLSearchParams({
      pa: this.config.merchantVpa,
      pn: this.config.merchantName,
      tr: input.transactionReference,
      tn: `SmartPrint ${input.orderNumber}`,
      am: input.amount,
      cu: input.currency,
    });
    const upiUri = `upi://pay?${params.toString()}`;
    return {
      qrPayload: upiUri,
      upiUri,
    };
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatedPaymentResult> {
    const { qrPayload, upiUri } = await this.generateDynamicQR(input);
    return {
      provider: this.name,
      transactionReference: input.transactionReference,
      providerTransactionId: `MOCK_TXN_${crypto.randomUUID().slice(0, 12).toUpperCase()}`,
      qrPayload,
      upiUri,
      status: 'PENDING',
    };
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    if (!this.config.allowInsecureDevMode) {
      return {
        verified: false,
        status: 'PENDING',
        providerTransactionId: input.providerTransactionId ?? null,
        reason: 'Mock payment direct verification disabled outside dev/test.',
      };
    }

    // In dev/test, explicit webhook or signed test verification is preferred;
    // direct poll returns PENDING until webhook confirms.
    return {
      verified: false,
      status: 'PENDING',
      providerTransactionId: input.providerTransactionId ?? null,
      reason: 'Awaiting signed mock webhook confirmation.',
    };
  }

  signMockWebhook(payload: Record<string, unknown>): string {
    const serialized = JSON.stringify(payload);
    return crypto
      .createHmac('sha256', this.config.webhookSecret)
      .update(serialized)
      .digest('hex');
  }

  async processWebhook(input: WebhookProcessInput): Promise<WebhookEventResult> {
    const sigHeader = input.headers['x-smartprint-signature'];
    const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;

    if (!signature) {
      throw new AppError('Missing webhook signature header.', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    const bodyForHmac = input.rawBody || JSON.stringify(input.parsedBody);
    const expected = crypto
      .createHmac('sha256', this.config.webhookSecret)
      .update(bodyForHmac)
      .digest('hex');

    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new AppError('Invalid webhook signature.', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    const body = input.parsedBody;
    const transactionReference = String(body.transactionReference || '');
    const providerTransactionId = body.providerTransactionId ? String(body.providerTransactionId) : null;
    const amount = String(body.amount || '');
    const currency = String(body.currency || 'INR');
    const rawStatus = String(body.status || '').toUpperCase();

    if (!transactionReference || !amount) {
      throw new AppError('Webhook payload missing transactionReference or amount.', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const status =
      rawStatus === 'SUCCESS' || rawStatus === 'VERIFIED' || rawStatus === 'PAID'
        ? 'VERIFIED'
        : rawStatus === 'FAILED'
          ? 'FAILED'
          : 'PENDING';

    return {
      validSignature: true,
      transactionReference,
      providerTransactionId,
      amount,
      currency,
      status,
      rawPayload: body,
    };
  }
}
