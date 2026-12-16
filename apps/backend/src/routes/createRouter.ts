import { Request, Response, Router } from 'express';
import multer from 'multer';
import { PaymentStatus, PrintOrderStatus } from '@smartprint/shared';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { AdminService } from '../services/admin/AdminService.js';
import { AgentService } from '../services/agent/AgentService.js';
import { OrderService } from '../services/order/OrderService.js';
import { PaymentService } from '../services/payment/PaymentService.js';

export interface RawBodyRequest extends Request {
  rawBody?: string;
}

export interface RouterDeps {
  orderService: OrderService;
  paymentService: PaymentService;
  agentService: AgentService;
  adminService: AdminService;
  requireAdminAuth: (req: AuthenticatedRequest, res: Response, next: (err?: unknown) => void) => void;
  requireAgentAuth: (req: AuthenticatedRequest, res: Response, next: (err?: unknown) => void) => void;
  uploadLimiter: (req: Request, res: Response, next: () => void) => void;
  webhookLimiter: (req: Request, res: Response, next: () => void) => void;
  maxUploadBytes: number;
}

export function createApiRouter(deps: RouterDeps): Router {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: deps.maxUploadBytes, files: 1 },
  });

  // Public shop discovery (QR code landing)
  router.get('/shops/:slug', async (req, res, next) => {
    try {
      const slug = String(req.params.slug || 'default');
      const info = await deps.orderService.getPublicShopInfo(slug);
      res.json(info);
    } catch (err) {
      next(err);
    }
  });

  // Student Order & Upload endpoints
  router.post(
    '/orders/upload',
    deps.uploadLimiter,
    upload.single('file'),
    async (req, res, next) => {
      try {
        if (!req.file) {
          throw new AppError('Please attach a PDF file using field "file".', 400, 'NO_FILE_UPLOADED');
        }
        const shopSlug = String(req.body?.shopSlug || req.query.shop || 'default');
        const result = await deps.orderService.uploadPdf({
          shopSlug,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          buffer: req.file.buffer,
        });
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post('/orders/estimate', async (req, res, next) => {
    try {
      const { uploadToken, ...config } = req.body ?? {};
      if (!uploadToken || typeof uploadToken !== 'string') {
        throw new AppError('uploadToken is required.', 400, 'MISSING_UPLOAD_TOKEN');
      }
      const estimate = await deps.orderService.estimateByUploadToken({
        uploadToken,
        input: config,
      });
      res.json(estimate);
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders', async (req, res, next) => {
    try {
      const order = await deps.orderService.createOrder(req.body);
      res.status(201).json(order);
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders/:id', async (req, res, next) => {
    try {
      const details = await deps.orderService.getOrderDetails(req.params.id);
      res.json(details);
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/estimate', async (req, res, next) => {
    try {
      const estimate = await deps.orderService.estimateExistingOrder(req.params.id, req.body);
      res.json(estimate);
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/payments', async (req, res, next) => {
    try {
      const payment = await deps.paymentService.createOrGetPaymentForOrder(req.params.id);
      res.status(201).json(payment);
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/payments/mock-confirm', async (req, res, next) => {
    try {
      const outcome = req.body?.outcome === 'FAILED' ? 'FAILED' : 'SUCCESS';
      const result = await deps.paymentService.simulateMockPayment(req.params.id, outcome);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders/:id/status', async (req, res, next) => {
    try {
      const details = await deps.orderService.getOrderDetails(req.params.id);
      res.json(details);
    } catch (err) {
      next(err);
    }
  });

  // Payment Webhook
  router.post('/payments/webhook', deps.webhookLimiter, async (req: RawBodyRequest, res, next) => {
    try {
      const result = await deps.paymentService.processWebhook({
        rawBody: req.rawBody ?? JSON.stringify(req.body ?? {}),
        headers: req.headers,
        parsedBody: (req.body ?? {}) as Record<string, unknown>,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Local Desktop Agent endpoints
  router.post('/agents/register', async (req, res, next) => {
    try {
      const reg = await deps.agentService.registerAgent(req.body);
      res.status(201).json(reg);
    } catch (err) {
      next(err);
    }
  });

  router.get('/agents/jobs', deps.requireAgentAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const jobs = await deps.agentService.getAvailableJobs(req.agent!);
      res.json({ jobs });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/agents/jobs/:id/download',
    deps.requireAgentAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const token = String(req.query.token || '');
        if (!token) {
          throw new AppError('Missing signed download token.', 401, 'MISSING_DOWNLOAD_TOKEN');
        }
        const { buffer, filename } = await deps.agentService.downloadJobPdf(
          req.agent!,
          String(req.params.id),
          token
        );
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(buffer);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/agents/jobs/:id/acknowledge',
    deps.requireAgentAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await deps.agentService.acknowledgeJob(req.agent!, String(req.params.id));
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/agents/jobs/:id/status',
    deps.requireAgentAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await deps.agentService.updateJobStatus(
          req.agent!,
          String(req.params.id),
          req.body
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/agents/heartbeat',
    deps.requireAgentAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await deps.agentService.heartbeat(req.agent!, req.body);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Admin / Shopkeeper endpoints
  router.post('/admin/login', async (req, res, next) => {
    try {
      const { email, password, shopSlug } = req.body ?? {};
      if (!email || !password) {
        throw new AppError('Email and password are required.', 400, 'MISSING_CREDENTIALS');
      }
      const result = await deps.adminService.login(String(email), String(password), shopSlug || 'default');
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/dashboard', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const data = await deps.adminService.getDashboardAndReports(req.admin!.shopId);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/orders', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const orders = await deps.adminService.listOrders(req.admin!.shopId, {
        paymentStatus: req.query.paymentStatus as PaymentStatus | undefined,
        printStatus: req.query.printStatus as PrintOrderStatus | undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
        dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
      });
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/admin/orders/:id/retry',
    deps.requireAdminAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const job = await deps.adminService.retryOrderJob(req.admin!.shopId, String(req.params.id));
        res.json({ job });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/admin/orders/:id/resume',
    deps.requireAdminAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const job = await deps.adminService.resumeOrderJob(req.admin!.shopId, String(req.params.id), {
          resumeFromPage: req.body?.resumeFromPage,
          resumeFromCopy: req.body?.resumeFromCopy,
        });
        res.status(201).json({ job });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/admin/orders/:id/reprint',
    deps.requireAdminAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const confirmed = Boolean(req.body?.confirmed);
        const job = await deps.adminService.manualReprint(
          req.admin!.shopId,
          String(req.params.id),
          confirmed
        );
        res.status(201).json({ job });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/admin/orders/:id/cancel',
    deps.requireAdminAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const order = await deps.adminService.cancelOrder(req.admin!.shopId, String(req.params.id));
        res.json({ order });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/admin/printers', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const printers = await deps.adminService.listPrinters(req.admin!.shopId);
      res.json({ printers });
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/printers', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const printer = await deps.adminService.createPrinter(req.admin!.shopId, req.body);
      res.status(201).json({ printer });
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/admin/printers/:id',
    deps.requireAdminAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const printer = await deps.adminService.updatePrinter(
          req.admin!.shopId,
          String(req.params.id),
          req.body
        );
        res.json({ printer });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/admin/settings', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const settings = await deps.adminService.getSettings(req.admin!.shopId);
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  router.put('/admin/settings', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const settings = await deps.adminService.updateSettings(req.admin!.shopId, req.body);
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/payments', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const payments = await deps.adminService.listPayments(req.admin!.shopId);
      res.json({ payments });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/agents', deps.requireAdminAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const agents = await deps.adminService.listAgents(req.admin!.shopId);
      res.json({
        agents: agents.map((a) => ({
          id: a.id,
          name: a.name,
          deviceIdentifier: a.deviceIdentifier,
          connectionStatus: a.connectionStatus,
          lastSeen: a.lastSeen,
          isActive: a.isActive,
          metadata: a.metadata,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
