import { PaymentStatus } from '@smartprint/shared';

export interface CreatePaymentInput {
  orderId: string;
  orderNumber: string;
  amount: string;
  currency: string;
  transactionReference: string;
  shopName: string;
}

export interface CreatedPaymentResult {
  provider: string;
  transactionReference: string;
  providerTransactionId: string | null;
  qrPayload: string;
  upiUri: string;
  status: PaymentStatus;
}

export interface VerifyPaymentInput {
  transactionReference: string;
  providerTransactionId?: string | null;
  expectedAmount: string;
  currency: string;
}

export interface VerifyPaymentResult {
  verified: boolean;
  status: PaymentStatus;
  providerTransactionId: string | null;
  reason?: string;
}

export interface WebhookProcessInput {
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
  parsedBody: Record<string, unknown>;
}

export interface WebhookEventResult {
  validSignature: boolean;
  transactionReference: string;
  providerTransactionId: string | null;
  amount: string;
  currency: string;
  status: 'VERIFIED' | 'FAILED' | 'PENDING';
  rawPayload: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly name: string;
  createPayment(input: CreatePaymentInput): Promise<CreatedPaymentResult>;
  generateDynamicQR(input: CreatePaymentInput): Promise<{ qrPayload: string; upiUri: string }>;
  verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult>;
  processWebhook(input: WebhookProcessInput): Promise<WebhookEventResult>;
}
