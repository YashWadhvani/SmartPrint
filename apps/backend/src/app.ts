import cors from 'cors';
import express, { Express } from 'express';
import helmet from 'helmet';
import { AppEnv } from './config/env.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createRateLimiters } from './middleware/rateLimiter.js';
import { ISmartPrintRepository } from './repositories/interfaces.js';
import { createApiRouter, RawBodyRequest } from './routes/createRouter.js';
import { AdminService } from './services/admin/AdminService.js';
import { AgentService } from './services/agent/AgentService.js';
import { OrderService } from './services/order/OrderService.js';
import { MockPaymentProvider } from './services/payment/MockPaymentProvider.js';
import { PaymentProvider } from './services/payment/PaymentProvider.js';
import { PaymentService } from './services/payment/PaymentService.js';
import { UpiMerchantPlaceholderProvider } from './services/payment/UpiMerchantPlaceholderProvider.js';
import { PdfService } from './services/pdf/PdfService.js';
import { PricingService } from './services/pricing/PricingService.js';
import { RealtimeNotifier } from './services/realtime/SocketService.js';
import {
  LocalStorageDriver,
  MongoGridFsStorageDriver,
  SignedDownloadTokenService,
  StorageDriver,
} from './services/storage/StorageService.js';

export interface CreateAppOptions {
  env: AppEnv;
  repo: ISmartPrintRepository;
  realtime: RealtimeNotifier;
  storage?: StorageDriver;
  paymentProvider?: PaymentProvider;
}

export function createApp(options: CreateAppOptions): {
  app: Express;
  services: {
    orderService: OrderService;
    paymentService: PaymentService;
    agentService: AgentService;
    adminService: AdminService;
    paymentProvider: PaymentProvider;
  };
} {
  const { env, repo, realtime } = options;
  const app = express();
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf.toString('utf8');
      },
    })
  );

  const storage =
    options.storage ??
    (env.STORAGE_DRIVER === 'gridfs'
      ? new MongoGridFsStorageDriver()
      : new LocalStorageDriver(env.STORAGE_LOCAL_DIR));
  const pdfService = new PdfService();
  const pricingService = new PricingService();
  const downloadTokens = new SignedDownloadTokenService(env.SIGNED_URL_SECRET);

  const paymentProvider =
    options.paymentProvider ??
    (env.PAYMENT_PROVIDER === 'upi_merchant'
      ? new UpiMerchantPlaceholderProvider({
          apiBaseUrl: env.UPI_MERCHANT_API_BASE_URL,
          apiKey: env.UPI_MERCHANT_API_KEY,
          webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
        })
      : new MockPaymentProvider({
          webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
          merchantVpa: env.MERCHANT_UPI_VPA,
          merchantName: env.MERCHANT_UPI_NAME,
          allowInsecureDevMode: env.NODE_ENV !== 'production',
        }));

  const orderService = new OrderService(repo, pdfService, storage, pricingService, realtime);
  const paymentService = new PaymentService(
    repo,
    paymentProvider,
    realtime,
    env.NODE_ENV !== 'production' && env.PAYMENT_PROVIDER === 'mock'
  );
  const agentService = new AgentService(
    repo,
    storage,
    downloadTokens,
    realtime,
    env.AGENT_BOOTSTRAP_TOKEN,
    env.PUBLIC_BASE_URL
  );
  const adminService = new AdminService(repo, realtime, {
    adminEmail: env.ADMIN_EMAIL,
    adminPassword: env.ADMIN_PASSWORD,
    jwtSecret: env.JWT_ADMIN_SECRET,
  });

  const { requireAdminAuth, requireAgentAuth } = createAuthMiddleware(repo, env);
  const { generalLimiter, uploadLimiter, webhookLimiter } = createRateLimiters(env.NODE_ENV === 'test');

  app.use(generalLimiter);

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'smartprint-backend',
      paymentProvider: paymentProvider.name,
      timestamp: new Date().toISOString(),
    });
  });

  app.use(
    '/api',
    createApiRouter({
      orderService,
      paymentService,
      agentService,
      adminService,
      requireAdminAuth,
      requireAgentAuth,
      uploadLimiter,
      webhookLimiter,
      maxUploadBytes: env.MAX_FILE_SIZE_MB * 1024 * 1024,
    })
  );

  app.use(errorHandler);

  return {
    app,
    services: {
      orderService,
      paymentService,
      agentService,
      adminService,
      paymentProvider,
    },
  };
}
