import mongoose from 'mongoose';
import { logger } from '../config/logger.js';

export async function connectMongo(uri: string): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);
  const conn = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10_000,
  });
  logger.info({ dbName: conn.connection.name }, 'Connected to MongoDB');
  return conn;
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
