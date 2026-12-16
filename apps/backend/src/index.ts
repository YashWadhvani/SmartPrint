import express, { Express } from 'express';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { createApp } from './createApp.js';
import { AppEnv, loadEnv } from './config/env.js';
import { connectMongo } from './db/connection.js';
import { ensureDefaultShopSeeded } from './db/seed.js';
import { errorHandler } from './middleware/errorHandler.js';
import { MongoSmartPrintRepository } from './repositories/mongoRepository.js';
import { NoopRealtimeNotifier } from './services/realtime/SocketService.js';

const runtimePublicBaseUrl =
  process.env.PUBLIC_BASE_URL?.trim() ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:4000');

let runtimeEnv: AppEnv | null = null;
let smartPrintApp: Express | null = null;
let startupError: unknown = null;

try {
  runtimeEnv = loadEnv({
    PUBLIC_BASE_URL: runtimePublicBaseUrl,
    STORAGE_DRIVER: process.env.STORAGE_DRIVER?.trim() || (process.env.VERCEL ? 'gridfs' : 'local'),
  });
  const repo = new MongoSmartPrintRepository();
  smartPrintApp = createApp({
    env: runtimeEnv,
    repo,
    realtime: new NoopRealtimeNotifier(),
  }).app;
} catch (err) {
  startupError = err;
}

let readyPromise: Promise<void> | null = null;

function ensureReady(): Promise<void> {
  if (!runtimeEnv) {
    return Promise.reject(startupError || new Error('Backend environment failed to initialize.'));
  }
  if (mongoose.connection.readyState === 1 && readyPromise) {
    return readyPromise;
  }
  if (!readyPromise) {
    const activeEnv = runtimeEnv;
    readyPromise = (async () => {
      await connectMongo(activeEnv.MONGODB_URI);
      if (activeEnv.AUTO_SEED_DEFAULT_SHOP) {
        await ensureDefaultShopSeeded();
      }
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

function formatStartupIssues(err: unknown) {
  if (err instanceof ZodError) {
    return err.issues.map((i) => ({
      field: i.path.join('.'),
      message: i.message,
    }));
  }
  return err instanceof Error ? err.message : 'Unknown startup error';
}

const entryApp = express();

// Health check always responds with exact env + MongoDB diagnostics
entryApp.get('/health', async (_req, res) => {
  if (startupError || !runtimeEnv) {
    res.status(500).json({
      status: 'startup_error',
      service: 'smartprint-backend',
      error: formatStartupIssues(startupError),
    });
    return;
  }

  let dbReady = false;
  let dbError: string | null = null;
  try {
    await ensureReady();
    dbReady = mongoose.connection.readyState === 1;
  } catch (err) {
    dbError = err instanceof Error ? err.message : 'Database connection error';
  }

  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'ok' : 'degraded',
    service: 'smartprint-backend',
    dbReady,
    dbError,
    hasMongoUri: Boolean(process.env.MONGODB_URI),
    storageDriver: runtimeEnv.STORAGE_DRIVER,
    paymentProvider: runtimeEnv.PAYMENT_PROVIDER,
    timestamp: new Date().toISOString(),
  });
});

entryApp.use(async (_req, res, next) => {
  if (startupError || !smartPrintApp) {
    res.status(500).json({
      error: {
        code: 'STARTUP_CONFIG_ERROR',
        message: 'Backend configuration error. Check /health for details.',
        details: formatStartupIssues(startupError),
      },
    });
    return;
  }
  try {
    await ensureReady();
    next();
  } catch (err) {
    next(err);
  }
});

if (smartPrintApp) {
  entryApp.use(smartPrintApp);
}
entryApp.use(errorHandler);

export default entryApp;
