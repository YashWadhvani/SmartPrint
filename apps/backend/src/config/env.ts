import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

function cleanEnvInput(raw: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v.trim() === '') {
      continue;
    }
    cleaned[k] = v;
  }
  return cleaned;
}

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/smartprint'),
  AUTO_SEED_DEFAULT_SHOP: z.coerce.boolean().default(true),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  PUBLIC_BASE_URL: z.string().default('http://localhost:4000'),

  JWT_ADMIN_SECRET: z.string().min(16).default('dev_only_admin_secret_replace_in_production_32chars'),
  SIGNED_URL_SECRET: z.string().min(16).default('dev_only_signed_url_secret_replace_in_production'),
  AGENT_BOOTSTRAP_TOKEN: z.string().min(8).default('dev_only_agent_bootstrap_token_replace_in_prod'),

  ADMIN_EMAIL: z.string().email().default('shopkeeper@smartprint.local'),
  ADMIN_PASSWORD: z.string().min(6).default('change_me_admin_password'),

  STORAGE_DRIVER: z
    .enum(['local', 'gridfs'])
    .default(process.env.VERCEL ? 'gridfs' : 'local'),
  STORAGE_LOCAL_DIR: z.string().default('./storage/pdfs'),
  MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(25),
  FILE_RETENTION_HOURS: z.coerce.number().int().positive().default(24),

  PAYMENT_PROVIDER: z.enum(['mock', 'upi_merchant']).default('mock'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(12).default('dev_only_webhook_secret_replace_in_prod'),
  MERCHANT_UPI_VPA: z.string().default('smartprint@upi'),
  MERCHANT_UPI_NAME: z.string().default('SmartPrint Stationery'),
  UPI_MERCHANT_API_BASE_URL: z.string().optional(),
  UPI_MERCHANT_API_KEY: z.string().optional(),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(overrides?: Partial<Record<keyof AppEnv, string>>): AppEnv {
  return EnvSchema.parse(
    cleanEnvInput({
      ...process.env,
      ...overrides,
    })
  );
}

export const env = loadEnv();
