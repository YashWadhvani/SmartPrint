import http from 'node:http';
import { createApp } from './createApp.js';
import { loadEnv } from './config/env.js';
import { logger } from './config/logger.js';
import { connectMongo, disconnectMongo } from './db/connection.js';
import { ensureDefaultShopSeeded } from './db/seed.js';
import { MongoSmartPrintRepository } from './repositories/mongoRepository.js';
import { SocketService } from './services/realtime/SocketService.js';

async function bootstrap() {
  const env = loadEnv();
  await connectMongo(env.MONGODB_URI);
  if (env.AUTO_SEED_DEFAULT_SHOP) {
    await ensureDefaultShopSeeded();
  }

  const httpServer = http.createServer();
  const realtime = new SocketService(httpServer, env.CORS_ORIGIN);
  const repo = new MongoSmartPrintRepository();

  const { app, services } = createApp({
    env,
    repo,
    realtime,
  });

  httpServer.on('request', app);

  // Periodic file retention cleanup every 15 minutes
  const cleanupTimer = setInterval(() => {
    services.orderService
      .runFileRetentionCleanup()
      .then((res) => {
        if (res.deletedOrders > 0 || res.deletedUploads > 0) {
          logger.info(res, 'Executed PDF file retention cleanup');
        }
      })
      .catch((err) => logger.error({ err }, 'File retention cleanup failed'));
  }, 15 * 60 * 1000);
  cleanupTimer.unref();

  httpServer.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'SmartPrint Cloud Backend listening');
  });

  const shutdown = async () => {
    clearInterval(cleanupTimer);
    await realtime.close();
    httpServer.close();
    await disconnectMongo();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Fatal error starting SmartPrint backend');
  process.exit(1);
});
