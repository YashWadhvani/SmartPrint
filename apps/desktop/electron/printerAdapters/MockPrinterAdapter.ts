import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {
  ConnectivityTestResult,
  LocalInstalledPrinter,
  PrintExecutionRequest,
  PrinterAdapter,
  SpoolerJobState,
  SpoolerSubmissionResult,
} from './PrinterAdapter';

export class MockPrinterAdapter implements PrinterAdapter {
  public readonly mode = 'mock' as const;
  public readonly submittedJobs: PrintExecutionRequest[] = [];
  private readonly jobPollCounts = new Map<string, number>();
  public simulateFailureForPrinter: string | null = null;

  async listInstalledPrinters(): Promise<LocalInstalledPrinter[]> {
    return [
      {
        name: 'HP LaserJet Pro M404dn',
        driverName: 'HP Universal Printing PCL 6 (Mock)',
        portName: '192.168.1.51',
        status: 'Normal',
        supportsColour: false,
        supportsDuplex: true,
      },
      {
        name: 'Epson L6270 Series',
        driverName: 'EPSON L6270 Series Driver (Mock)',
        portName: '192.168.1.52',
        status: 'Normal',
        supportsColour: true,
        supportsDuplex: true,
      },
      {
        name: 'Microsoft Print to PDF',
        driverName: 'Microsoft Print To PDF',
        portName: 'PORTPROMPT:',
        status: 'Normal',
        supportsColour: true,
        supportsDuplex: false,
      },
    ];
  }

  async testConnectivity(localPrinterName: string, ipAddress: string): Promise<ConnectivityTestResult> {
    const installed = await this.listInstalledPrinters();
    const match = installed.find((p) => p.name === localPrinterName);
    return {
      reachable: ipAddress !== '0.0.0.0',
      queueFound: Boolean(match),
      driverSupportsColour: match?.supportsColour ?? null,
      driverSupportsDuplex: match?.supportsDuplex ?? null,
      details: `Mock connectivity OK for "${localPrinterName}" at ${ipAddress}`,
    };
  }

  async printTestPage(localPrinterName: string): Promise<SpoolerSubmissionResult> {
    return {
      spoolerJobId: `MOCK-TEST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      submittedAt: new Date().toISOString(),
      effectiveSettings: {
        colour: false,
        duplex: 'simplex',
        copies: 1,
        paperSize: 'A4',
      },
    };
  }

  async submitPdfToSpooler(req: PrintExecutionRequest): Promise<SpoolerSubmissionResult> {
    await fs.access(req.pdfPath);

    if (this.simulateFailureForPrinter && req.localPrinterName === this.simulateFailureForPrinter) {
      throw new Error(`Mock printer "${req.localPrinterName}" reported paper-out / offline error.`);
    }

    if (req.colourMode === 'COLOUR' && !req.capabilities.supportsColour) {
      throw new Error(`Printer "${req.localPrinterName}" does not support colour printing.`);
    }

    this.submittedJobs.push(req);
    const spoolerJobId = `MOCK-SP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    this.jobPollCounts.set(spoolerJobId, 0);

    return {
      spoolerJobId,
      submittedAt: new Date().toISOString(),
      effectiveSettings: {
        colour: req.colourMode === 'COLOUR',
        duplex: req.sides === 'DOUBLE' && req.capabilities.supportsDuplex ? 'duplexlong' : 'simplex',
        copies: req.copies,
        paperSize: req.paperSize,
      },
    };
  }

  async getSpoolerJobStatus(_localPrinterName: string, spoolerJobId: string): Promise<SpoolerJobState> {
    const count = (this.jobPollCounts.get(spoolerJobId) ?? 0) + 1;
    this.jobPollCounts.set(spoolerJobId, count);

    if (count === 1) {
      return { spoolerJobId, state: 'PRINTING' };
    }
    return { spoolerJobId, state: 'COMPLETED' };
  }
}
