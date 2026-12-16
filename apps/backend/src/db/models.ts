import mongoose, { Model, Schema, Types } from 'mongoose';

const Decimal128 = Schema.Types.Decimal128;

export function toDecimal128(val: string | number): Types.Decimal128 {
  const num = typeof val === 'number' ? val.toFixed(2) : val.trim();
  return mongoose.Types.Decimal128.fromString(num);
}

export function fromDecimal128(val: Types.Decimal128 | string | number | undefined | null): string {
  if (val === undefined || val === null) return '0.00';
  const num = Number(val.toString());
  return Number.isFinite(num) ? num.toFixed(2) : '0.00';
}

export interface ShopDoc {
  slug: string;
  name: string;
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface UserDoc {
  name: string;
  email?: string;
  phone?: string;
  role: 'STUDENT' | 'SHOPKEEPER' | 'ADMIN';
  passwordHash?: string;
  createdAt?: Date;
}

export interface PrinterDoc {
  shopId: string;
  name: string;
  type: 'BW' | 'COLOUR';
  localPrinterName: string;
  ipAddress: string;
  connectionType: 'WIFI' | 'LAN' | 'USB' | 'MOCK';
  capabilities: Record<string, unknown>;
  isActive: boolean;
  status: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface UploadSessionDoc {
  shopId: string;
  uploadToken: string;
  originalName: string;
  storageKey: string;
  fileSizeBytes: number;
  fileSha256: string;
  totalPages: number;
  expiresAt: Date;
  consumedAt?: Date | null;
  createdAt?: Date;
}

export interface PrintOrderDoc {
  orderNumber: string;
  shopId: string;
  userId?: string | null;
  documentName: string;
  storageKey: string;
  fileSizeBytes: number;
  fileSha256: string;
  totalPages: number;
  selectedPages: string;
  colourMode: 'BW' | 'COLOUR';
  sides: 'SINGLE' | 'DOUBLE';
  copies: number;
  paperSize: 'A4' | 'A3' | 'LETTER';
  printerId?: string | null;
  totalPrintablePages: number;
  totalSheets: number;
  price: Types.Decimal128;
  currency: string;
  paymentStatus: string;
  printStatus: string;
  expiresAt?: Date | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface PaymentDoc {
  orderId: string;
  provider: string;
  transactionReference: string;
  providerTransactionId?: string;
  amount: Types.Decimal128;
  currency: string;
  status: string;
  qrPayload?: string | null;
  upiUri?: string | null;
  rawWebhookPayload?: unknown;
  verifiedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface PrintJobDoc {
  orderId: string;
  printerId: string;
  agentId?: string | null;
  idempotencyKey: string;
  jobStatus: string;
  attempts: number;
  maxAttempts: number;
  spoolerJobId?: string | null;
  printedPagesCount: number;
  resumeFromPage?: number | null;
  resumeFromCopy?: number | null;
  isManualReprint: boolean;
  startedAt?: Date | null;
  completedAt?: Date | null;
  errorMessage?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface ShopSettingsDoc {
  shopId: string;
  shopName: string;
  currency: string;
  bwSingleSidePrice: Types.Decimal128;
  bwDoubleSidePrice: Types.Decimal128;
  colourSingleSidePrice: Types.Decimal128;
  colourDoubleSidePrice: Types.Decimal128;
  additionalCopyDiscountPercent: Types.Decimal128;
  minimumOrderAmount: Types.Decimal128;
  maximumCopies: number;
  maximumFileSize: number;
  fileRetentionPeriod: number;
  updatedAt?: Date;
}

export interface AgentDoc {
  shopId: string;
  name: string;
  deviceIdentifier: string;
  apiKeyHash: string;
  connectionStatus: 'ONLINE' | 'OFFLINE' | 'DEGRADED';
  lastSeen?: Date | null;
  isActive: boolean;
  metadata?: Record<string, unknown> | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const ShopSchema = new Schema<ShopDoc>(
  {
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const UserSchema = new Schema<UserDoc>(
  {
    name: { type: String, required: true },
    email: { type: String, unique: true, sparse: true },
    phone: { type: String },
    role: { type: String, enum: ['STUDENT', 'SHOPKEEPER', 'ADMIN'], default: 'STUDENT' },
    passwordHash: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const PrinterSchema = new Schema<PrinterDoc>(
  {
    shopId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    type: { type: String, enum: ['BW', 'COLOUR'], required: true },
    localPrinterName: { type: String, required: true },
    ipAddress: { type: String, required: true },
    connectionType: { type: String, enum: ['WIFI', 'LAN', 'USB', 'MOCK'], default: 'WIFI' },
    capabilities: { type: Schema.Types.Mixed, required: true },
    isActive: { type: Boolean, default: true },
    status: { type: String, default: 'READY' },
  },
  { timestamps: true }
);
PrinterSchema.index({ shopId: 1, type: 1, isActive: 1 });

const UploadSessionSchema = new Schema<UploadSessionDoc>(
  {
    shopId: { type: String, required: true, index: true },
    uploadToken: { type: String, required: true, unique: true },
    originalName: { type: String, required: true },
    storageKey: { type: String, required: true },
    fileSizeBytes: { type: Number, required: true },
    fileSha256: { type: String, required: true },
    totalPages: { type: Number, required: true },
    expiresAt: { type: Date, required: true, index: true },
    consumedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const PrintOrderSchema = new Schema<PrintOrderDoc>(
  {
    orderNumber: { type: String, required: true, unique: true },
    shopId: { type: String, required: true, index: true },
    userId: { type: String, default: null },
    documentName: { type: String, required: true },
    storageKey: { type: String, required: true },
    fileSizeBytes: { type: Number, required: true },
    fileSha256: { type: String, required: true },
    totalPages: { type: Number, required: true },
    selectedPages: { type: String, required: true },
    colourMode: { type: String, enum: ['BW', 'COLOUR'], required: true },
    sides: { type: String, enum: ['SINGLE', 'DOUBLE'], required: true },
    copies: { type: Number, required: true },
    paperSize: { type: String, enum: ['A4', 'A3', 'LETTER'], default: 'A4' },
    printerId: { type: String, default: null },
    totalPrintablePages: { type: Number, required: true },
    totalSheets: { type: Number, required: true },
    price: { type: Decimal128, required: true },
    currency: { type: String, default: 'INR' },
    paymentStatus: {
      type: String,
      enum: ['AWAITING_PAYMENT', 'PENDING', 'VERIFIED', 'FAILED', 'EXPIRED', 'REFUNDED'],
      default: 'AWAITING_PAYMENT',
    },
    printStatus: {
      type: String,
      enum: [
        'AWAITING_PAYMENT',
        'PAYMENT_VERIFIED',
        'QUEUED',
        'PROCESSING',
        'PRINTING',
        'COMPLETED',
        'FAILED',
        'CANCELLED',
      ],
      default: 'AWAITING_PAYMENT',
    },
    expiresAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
PrintOrderSchema.index({ shopId: 1, createdAt: -1 });
PrintOrderSchema.index({ paymentStatus: 1, printStatus: 1 });

const PaymentSchema = new Schema<PaymentDoc>(
  {
    orderId: { type: String, required: true, index: true },
    provider: { type: String, required: true },
    transactionReference: { type: String, required: true, unique: true },
    providerTransactionId: { type: String, unique: true, sparse: true, default: undefined },
    amount: { type: Decimal128, required: true },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['AWAITING_PAYMENT', 'PENDING', 'VERIFIED', 'FAILED', 'EXPIRED', 'REFUNDED'],
      default: 'PENDING',
    },
    qrPayload: { type: String, default: null },
    upiUri: { type: String, default: null },
    rawWebhookPayload: { type: Schema.Types.Mixed, default: null },
    verifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
PaymentSchema.index({ orderId: 1, status: 1 });

const PrintJobSchema = new Schema<PrintJobDoc>(
  {
    orderId: { type: String, required: true },
    printerId: { type: String, required: true },
    agentId: { type: String, default: null },
    idempotencyKey: { type: String, required: true, unique: true },
    jobStatus: {
      type: String,
      enum: [
        'PENDING',
        'ACKNOWLEDGED',
        'DOWNLOADING',
        'PREPARING',
        'SUBMITTED_TO_SPOOLER',
        'PRINTING',
        'COMPLETED',
        'FAILED',
        'CANCELLED',
      ],
      default: 'PENDING',
    },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    spoolerJobId: { type: String, default: null },
    printedPagesCount: { type: Number, default: 0 },
    resumeFromPage: { type: Number, default: null },
    resumeFromCopy: { type: Number, default: null },
    isManualReprint: { type: Boolean, default: false },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    errorMessage: { type: String, default: null },
  },
  { timestamps: true }
);
PrintJobSchema.index({ orderId: 1, createdAt: -1 });
PrintJobSchema.index({ jobStatus: 1, createdAt: 1 });
PrintJobSchema.index({ agentId: 1, jobStatus: 1 });

const ShopSettingsSchema = new Schema<ShopSettingsDoc>(
  {
    shopId: { type: String, required: true, unique: true },
    shopName: { type: String, default: 'SmartPrint Stationery' },
    currency: { type: String, default: 'INR' },
    bwSingleSidePrice: { type: Decimal128, default: () => toDecimal128('2.00') },
    bwDoubleSidePrice: { type: Decimal128, default: () => toDecimal128('1.50') },
    colourSingleSidePrice: { type: Decimal128, default: () => toDecimal128('10.00') },
    colourDoubleSidePrice: { type: Decimal128, default: () => toDecimal128('8.00') },
    additionalCopyDiscountPercent: { type: Decimal128, default: () => toDecimal128('0.00') },
    minimumOrderAmount: { type: Decimal128, default: () => toDecimal128('5.00') },
    maximumCopies: { type: Number, default: 50 },
    maximumFileSize: { type: Number, default: 25 },
    fileRetentionPeriod: { type: Number, default: 24 },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

const AgentSchema = new Schema<AgentDoc>(
  {
    shopId: { type: String, required: true },
    name: { type: String, required: true },
    deviceIdentifier: { type: String, required: true, unique: true },
    apiKeyHash: { type: String, required: true },
    connectionStatus: {
      type: String,
      enum: ['ONLINE', 'OFFLINE', 'DEGRADED'],
      default: 'OFFLINE',
    },
    lastSeen: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
    metadata: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);
AgentSchema.index({ shopId: 1, isActive: 1 });

function getOrCreateModel<T>(name: string, schema: Schema<T>): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) || mongoose.model<T>(name, schema);
}

export const ShopModel = getOrCreateModel<ShopDoc>('Shop', ShopSchema);
export const UserModel = getOrCreateModel<UserDoc>('User', UserSchema);
export const PrinterModel = getOrCreateModel<PrinterDoc>('Printer', PrinterSchema);
export const UploadSessionModel = getOrCreateModel<UploadSessionDoc>('UploadSession', UploadSessionSchema);
export const PrintOrderModel = getOrCreateModel<PrintOrderDoc>('PrintOrder', PrintOrderSchema);
export const PaymentModel = getOrCreateModel<PaymentDoc>('Payment', PaymentSchema);
export const PrintJobModel = getOrCreateModel<PrintJobDoc>('PrintJob', PrintJobSchema);
export const ShopSettingsModel = getOrCreateModel<ShopSettingsDoc>('ShopSettings', ShopSettingsSchema);
export const AgentModel = getOrCreateModel<AgentDoc>('Agent', AgentSchema);
