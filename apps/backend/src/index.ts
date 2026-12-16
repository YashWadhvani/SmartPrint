import express from 'express';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { connectMongo } from './db/connection.js';
import { ensureDefaultShopSeeded } from './db/seed.js';
import { MongoSmartPrintRepository } from './repositories/mongoRepository.js';
import { NoopRealtimeNotifier } from './services/realtime/SocketService.js';

const runtimePublicBaseUrl =
  process.env.PUBLIC_BASE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:4000');

const runtimeEnv = loadEnv({
  PUBLIC_BASE_URL: runtimePublicBaseUrl,
  STORAGE_DRIVER: process.env.STORAGE_DRIVER || (process.env.VERCEL ? 'gridfs' : 'local'),
});

let readyPromise: Promise<void> | null = null;

function ensureReady(): Promise<void> {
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
entryApp.use(async (_req, _res, next) => {
  try {
    await ensureReady();
    next();
  } catch (err) {
    next(err);
  }
});
entryApp.use(smartPrintApp);

export default entryApp;
