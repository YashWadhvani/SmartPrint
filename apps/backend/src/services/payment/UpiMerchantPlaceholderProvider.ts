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
 * Placeholder adapter for a future production merchant UPI provider
 * (e.g., Razorpay UPI, PhonePe Business, Cashfree, Paytm Business).
 *
 * Deliberately refuses to invent API endpoints, credentials, or webhook formats
 * until real merchant credentials and official API docs are configured.
 */
export class UpiMerchantPlaceholderProvider implements PaymentProvider {
  public readonly name = 'upi_merchant';

  constructor(
    private readonly config: {
      apiBaseUrl?: string;
      apiKey?: string;
      webhookSecret?: string;
    }
  ) {}

  private assertConfigured(): never | void {
    if (!this.config.apiBaseUrl || !this.config.apiKey) {
      throw new AppError(
        'Merchant UPI provider is not configured. Supply UPI_MERCHANT_API_BASE_URL, UPI_MERCHANT_API_KEY, and implement the provider SDK adapter.',
        503,
        'PAYMENT_PROVIDER_UNCONFIGURED'
      );
    }
  }

  async generateDynamicQR(_input: CreatePaymentInput): Promise<{ qrPayload: string; upiUri: string }> {
    this.assertConfigured();
    throw new AppError(
      'Real merchant UPI QR endpoint adapter has not been connected yet.',
      501,
      'PAYMENT_ADAPTER_NOT_IMPLEMENTED'
    );
  }

  async createPayment(_input: CreatePaymentInput): Promise<CreatedPaymentResult> {
    this.assertConfigured();
    throw new AppError(
      'Real merchant UPI payment creation adapter has not been connected yet.',
      501,
      'PAYMENT_ADAPTER_NOT_IMPLEMENTED'
    );
  }

  async verifyPayment(_input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    this.assertConfigured();
    throw new AppError(
      'Real merchant UPI payment verification adapter has not been connected yet.',
      501,
      'PAYMENT_ADAPTER_NOT_IMPLEMENTED'
    );
  }

  async processWebhook(_input: WebhookProcessInput): Promise<WebhookEventResult> {
    this.assertConfigured();
    throw new AppError(
      'Real merchant UPI webhook signature adapter has not been connected yet.',
      501,
      'PAYMENT_ADAPTER_NOT_IMPLEMENTED'
    );
  }
}
