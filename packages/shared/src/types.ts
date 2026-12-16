import { z } from 'zod';

export const ColourModeSchema = z.enum(['BW', 'COLOUR']);
export type ColourMode = z.infer<typeof ColourModeSchema>;

export const PrintSidesSchema = z.enum(['SINGLE', 'DOUBLE']);
export type PrintSides = z.infer<typeof PrintSidesSchema>;

export const PaperSizeSchema = z.enum(['A4', 'A3', 'LETTER']);
export type PaperSize = z.infer<typeof PaperSizeSchema>;

export const PaymentStatusSchema = z.enum([
  'AWAITING_PAYMENT',
  'PENDING',
  'VERIFIED',
  'FAILED',
  'EXPIRED',
  'REFUNDED',
]);
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

export const PrintOrderStatusSchema = z.enum([
  'AWAITING_PAYMENT',
  'PAYMENT_VERIFIED',
  'QUEUED',
  'PROCESSING',
  'PRINTING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type PrintOrderStatus = z.infer<typeof PrintOrderStatusSchema>;

export const PrintJobStatusSchema = z.enum([
  'PENDING',
  'ACKNOWLEDGED',
  'DOWNLOADING',
  'PREPARING',
  'SUBMITTED_TO_SPOOLER',
  'PRINTING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type PrintJobStatus = z.infer<typeof PrintJobStatusSchema>;

export const PrinterTypeSchema = z.enum(['BW', 'COLOUR']);
export type PrinterType = z.infer<typeof PrinterTypeSchema>;

export const ConnectionTypeSchema = z.enum(['WIFI', 'LAN', 'USB', 'MOCK']);
export type ConnectionType = z.infer<typeof ConnectionTypeSchema>;

export const AgentConnectionStatusSchema = z.enum(['ONLINE', 'OFFLINE', 'DEGRADED']);
export type AgentConnectionStatus = z.infer<typeof AgentConnectionStatusSchema>;

export interface PrinterCapabilities {
  supportsColour: boolean;
  supportsDuplex: boolean;
  supportedPaperSizes: PaperSize[];
  maxDpi?: number;
}

export interface ShopSettingsDTO {
  id: string;
  shopId: string;
  shopName: string;
  currency: string;
  bwSingleSidePrice: string;
  bwDoubleSidePrice: string;
  colourSingleSidePrice: string;
  colourDoubleSidePrice: string;
  additionalCopyDiscountPercent: string;
  minimumOrderAmount: string;
  maximumCopies: number;
  maximumFileSize: number;
  fileRetentionPeriod: number;
}

export interface PrinterDTO {
  id: string;
  shopId: string;
  name: string;
  type: PrinterType;
  localPrinterName: string;
  ipAddress: string;
  connectionType: ConnectionType;
  capabilities: PrinterCapabilities;
  isActive: boolean;
  status: string;
}

export interface OrderConfigurationInput {
  colourMode: ColourMode;
  sides: PrintSides;
  pageSelection: string;
  copies: number;
  paperSize: PaperSize;
}

export interface PriceEstimateDTO {
  totalPagesInDocument: number;
  selectedPageNumbers: number[];
  selectedPagesCount: number;
  copies: number;
  totalPrintablePages: number;
  totalSheets: number;
  unitPricePerPage: string;
  subtotal: string;
  minimumOrderApplied: boolean;
  finalPrice: string;
  currency: string;
  assignedPrinter: {
    id: string;
    name: string;
    type: PrinterType;
    isActive: boolean;
  } | null;
}

export interface OrderDTO {
  id: string;
  orderNumber: string;
  shopId: string;
  documentName: string;
  totalPages: number;
  selectedPages: string;
  colourMode: ColourMode;
  sides: PrintSides;
  copies: number;
  paperSize: PaperSize;
  printerId: string | null;
  printerName?: string | null;
  totalPrintablePages: number;
  totalSheets: number;
  price: string;
  currency: string;
  paymentStatus: PaymentStatus;
  printStatus: PrintOrderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentDTO {
  id: string;
  orderId: string;
  provider: string;
  transactionReference: string;
  providerTransactionId: string | null;
  amount: string;
  currency: string;
  status: PaymentStatus;
  qrPayload: string | null;
  upiUri: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface AgentPrintJobPayload {
  jobId: string;
  orderId: string;
  orderNumber: string;
  documentName: string;
  downloadUrl: string;
  fileSha256: string;
  selectedPages: string;
  parsedPageNumbers: number[];
  colourMode: ColourMode;
  sides: PrintSides;
  copies: number;
  paperSize: PaperSize;
  isResume?: boolean;
  resumeFromPage?: number | null;
  resumeFromCopy?: number | null;
  firstCopyPageNumbers?: number[];
  printer: {
    id: string;
    name: string;
    type: PrinterType;
    localPrinterName: string;
    ipAddress: string;
    capabilities: PrinterCapabilities;
  };
  attempts: number;
}

export const PageSelectionModeSchema = z.enum(['ALL', 'ODD', 'EVEN', 'CUSTOM']);
export type PageSelectionMode = z.infer<typeof PageSelectionModeSchema>;

export const EstimateRequestSchema = z.object({
  colourMode: ColourModeSchema,
  sides: PrintSidesSchema,
  pageSelection: z.string().trim().min(1).max(200),
  copies: z.number().int().min(1).max(500),
  paperSize: PaperSizeSchema.default('A4'),
});

export const CreateOrderSchema = EstimateRequestSchema.extend({
  uploadToken: z.string().min(10),
  shopSlug: z.string().min(1).default('default'),
  studentName: z.string().trim().max(120).optional(),
  studentPhone: z.string().trim().max(25).optional(),
});

export const SocketEvents = {
  ORDER_STATUS_UPDATED: 'order:status_updated',
  AGENT_JOB_AVAILABLE: 'agent:job_available',
  AGENT_JOB_CANCELLED: 'agent:job_cancelled',
  AGENT_STATUS_UPDATED: 'agent:status_updated',
  DASHBOARD_REFRESH: 'dashboard:refresh',
} as const;
