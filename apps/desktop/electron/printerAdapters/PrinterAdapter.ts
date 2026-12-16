import { ColourMode, PaperSize, PrintSides, PrinterCapabilities } from '@smartprint/shared';

export interface LocalInstalledPrinter {
  name: string;
  driverName: string;
  portName: string;
  status: string;
  supportsColour?: boolean;
  supportsDuplex?: boolean;
}

export interface PrintExecutionRequest {
  jobId: string;
  orderNumber: string;
  pdfPath: string;
  localPrinterName: string;
  ipAddress: string;
  colourMode: ColourMode;
  sides: PrintSides;
  copies: number;
  /** Number of copies passed to the spooler when copies are already materialized in pdfPath. */
  spoolerCopies?: number;
  paperSize: PaperSize;
  capabilities: PrinterCapabilities;
}

export interface SpoolerSubmissionResult {
  spoolerJobId: string;
  submittedAt: string;
  effectiveSettings: {
    colour: boolean;
    duplex: 'simplex' | 'duplexlong';
    copies: number;
    paperSize: PaperSize;
  };
}

export interface SpoolerJobState {
  spoolerJobId: string;
  state: 'QUEUED' | 'PRINTING' | 'COMPLETED' | 'ERROR';
  pagesPrinted?: number;
  errorMessage?: string;
}

export interface ConnectivityTestResult {
  reachable: boolean;
  queueFound: boolean;
  driverSupportsColour: boolean | null;
  driverSupportsDuplex: boolean | null;
  details: string;
}

export interface PrinterAdapter {
  readonly mode: 'mock' | 'windows';
  listInstalledPrinters(): Promise<LocalInstalledPrinter[]>;
  testConnectivity(localPrinterName: string, ipAddress: string): Promise<ConnectivityTestResult>;
  printTestPage(localPrinterName: string): Promise<SpoolerSubmissionResult>;
  submitPdfToSpooler(req: PrintExecutionRequest): Promise<SpoolerSubmissionResult>;
  getSpoolerJobStatus(localPrinterName: string, spoolerJobId: string): Promise<SpoolerJobState>;
}
