import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';

export interface StorageDriver {
  savePdf(buffer: Buffer): Promise<string>;
  readPdf(storageKey: string): Promise<Buffer>;
  deletePdf(storageKey: string): Promise<void>;
  exists(storageKey: string): Promise<boolean>;
}

export class LocalStorageDriver implements StorageDriver {
  private readonly rootDir: string;

  constructor(baseDir: string) {
    this.rootDir = path.resolve(baseDir);
  }

  private resolveSafePath(storageKey: string): string {
    if (!storageKey || storageKey.includes('\0')) {
      throw new AppError('Invalid storage key.', 400, 'INVALID_STORAGE_KEY');
    }
    const cleanKey = storageKey.replace(/^[/\\]+/, '');
    const resolved = path.resolve(this.rootDir, cleanKey);
    const normalizedRoot = this.rootDir.endsWith(path.sep) ? this.rootDir : this.rootDir + path.sep;
    if (!resolved.startsWith(normalizedRoot)) {
      throw new AppError('Forbidden storage path traversal attempt.', 403, 'PATH_TRAVERSAL_BLOCKED');
    }
    return resolved;
  }

  async savePdf(buffer: Buffer): Promise<string> {
    await fs.mkdir(this.rootDir, { recursive: true });
    const now = new Date();
    const prefix = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const filename = `${crypto.randomUUID()}.pdf`;
    const storageKey = `${prefix}/${filename}`;
    const fullPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buffer);
    return storageKey;
  }

  async readPdf(storageKey: string): Promise<Buffer> {
    const fullPath = this.resolveSafePath(storageKey);
    try {
      return await fs.readFile(fullPath);
    } catch {
      throw new AppError('Document file is no longer available.', 404, 'FILE_NOT_FOUND');
    }
  }

  async deletePdf(storageKey: string): Promise<void> {
    const fullPath = this.resolveSafePath(storageKey);
    try {
      await fs.unlink(fullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    const fullPath = this.resolveSafePath(storageKey);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }
}

export interface SignedDownloadClaims {
  orderId: string;
  storageKey: string;
  agentId: string;
  exp: number;
}

export class SignedDownloadTokenService {
  constructor(private readonly secret: string) {}

  sign(payload: Omit<SignedDownloadClaims, 'exp'>, ttlSeconds = 300): string {
    const claims: SignedDownloadClaims = {
      ...payload,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    };
    const encoded = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verify(token: string): SignedDownloadClaims {
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new AppError('Malformed download token.', 401, 'INVALID_DOWNLOAD_TOKEN');
    }
    const [encoded, providedSig] = parts;
    if (!encoded || !providedSig) {
      throw new AppError('Malformed download token.', 401, 'INVALID_DOWNLOAD_TOKEN');
    }

    const expectedSig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      throw new AppError('Invalid download token signature.', 401, 'INVALID_DOWNLOAD_TOKEN');
    }

    let claims: SignedDownloadClaims;
    try {
      claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedDownloadClaims;
    } catch {
      throw new AppError('Invalid download token payload.', 401, 'INVALID_DOWNLOAD_TOKEN');
    }

    if (!claims.exp || claims.exp < Math.floor(Date.now() / 1000)) {
      throw new AppError('Download token has expired.', 401, 'EXPIRED_DOWNLOAD_TOKEN');
    }

    return claims;
  }
}

/**
 * MongoDB GridFS storage driver for stateless/serverless deployments (e.g. Vercel)
 * where local disk (/tmp) is not shared across requests.
 */
export class MongoGridFsStorageDriver implements StorageDriver {
  private getBucket(): mongoose.mongo.GridFSBucket {
    const db = mongoose.connection.db;
    if (!db) {
      throw new AppError('MongoDB connection is not ready for GridFS storage.', 503, 'STORAGE_NOT_READY');
    }
    return new mongoose.mongo.GridFSBucket(db, { bucketName: 'pdfs' });
  }

  async savePdf(buffer: Buffer): Promise<string> {
    const bucket = this.getBucket();
    const storageKey = `${crypto.randomUUID()}.pdf`;
    await new Promise<void>((resolve, reject) => {
      const uploadStream = bucket.openUploadStream(storageKey, {
        contentType: 'application/pdf',
      });
      Readable.from(buffer)
        .pipe(uploadStream)
        .on('error', reject)
        .on('finish', () => resolve());
    });
    return storageKey;
  }

  async readPdf(storageKey: string): Promise<Buffer> {
    const bucket = this.getBucket();
    const exists = await this.exists(storageKey);
    if (!exists) {
      throw new AppError('Document file is no longer available.', 404, 'FILE_NOT_FOUND');
    }
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      bucket
        .openDownloadStreamByName(storageKey)
        .on('data', (chunk: Buffer) => chunks.push(chunk))
        .on('error', () => reject(new AppError('Document file is no longer available.', 404, 'FILE_NOT_FOUND')))
        .on('end', () => resolve(Buffer.concat(chunks)));
    });
  }

  async deletePdf(storageKey: string): Promise<void> {
    const bucket = this.getBucket();
    const files = await bucket.find({ filename: storageKey }).toArray();
    for (const f of files) {
      await bucket.delete(f._id).catch(() => undefined);
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    const bucket = this.getBucket();
    return bucket.find({ filename: storageKey }).hasNext();
  }
}
