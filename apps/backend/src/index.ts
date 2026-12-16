import express from 'express';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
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

const runtimeEnv = loadEnv({
  PUBLIC_BASE_URL: runtimePublicBaseUrl,
  STORAGE_DRIVER: process.env.STORAGE_DRIVER?.trim() || (process.env.VERCEL ? 'gridfs' : 'local'),
});

let readyPromise: Promise<void> | null = null;

function ensureReady(): Promise<void> {
  if (mongoose.connection.readyState === 1 && readyPromise) {
    return readyPromise;
  }
  if (!readyPromise) {
    readyPromise = (async () => {
      await connectMongo(runtimeEnv.MONGODB_URI);
      if (runtimeEnv.AUTO_SEED_DEFAULT_SHOP) {
        await ensureDefaultShopSeeded();
      }
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

const repo = new MongoSmartPrintRepository();
const { app: smartPrintApp } = createApp({
  env: runtimeEnv,
  repo,
  realtime: new NoopRealtimeNotifier(),
});

const entryApp = express();

// Health check reports service + MongoDB connectivity without crashing on DB errors
entryApp.get('/health', async (_req, res) => {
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

entryApp.use(async (_req, _res, next) => {
  try {
    await ensureReady();
    next();
  } catch (err) {
    next(err);
  }
});

entryApp.use(smartPrintApp);
entryApp.use(errorHandler);

export default entryApp;
