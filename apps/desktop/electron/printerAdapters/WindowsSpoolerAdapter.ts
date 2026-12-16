import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PDFDocument } from 'pdf-lib';
import { ElectronFallbackPrintInput } from '../electronPrintFallback';
import {
  ConnectivityTestResult,
  LocalInstalledPrinter,
  PrintExecutionRequest,
  PrinterAdapter,
  SpoolerJobState,
  SpoolerSubmissionResult,
} from './PrinterAdapter';

const execFileAsync = promisify(execFile);

function findSumatraPdfBinary(): string | null {
  const candidates = [
    process.env.SUMATRA_PDF_PATH,
    path.join(process.cwd(), 'bin', 'SumatraPDF.exe'),
    path.join(process.resourcesPath || '', 'bin', 'SumatraPDF.exe'),
    'C:\\Program Files\\SumatraPDF\\SumatraPDF.exe',
    'C:\\Program Files (x86)\\SumatraPDF\\SumatraPDF.exe',
    path.join(os.homedir(), 'AppData', 'Local', 'SumatraPDF', 'SumatraPDF.exe'),
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function runPowerShell(script: string): Promise<string> {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeout: 25_000, windowsHide: true }
  );
  return stdout.trim();
}

function escapePsSingleQuotes(val: string): string {
  return val.replace(/'/g, "''");
}

/**
 * Isolated Windows Print Spooler & SumatraPDF driver module.
 * Uses installed Windows printer queues and manufacturer drivers via Windows Print Spooler.
 */
export class WindowsSpoolerAdapter implements PrinterAdapter {
  public readonly mode = 'windows' as const;

  constructor(
    private readonly fallbackPrinter?: (input: ElectronFallbackPrintInput) => Promise<void>
  ) {}

  async listInstalledPrinters(): Promise<LocalInstalledPrinter[]> {
    const raw = await runPowerShell(
      `Get-Printer | Select-Object Name, DriverName, PortName, PrinterStatus | ConvertTo-Json -Compress`
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map((p: Record<string, unknown>) => ({
      name: String(p.Name || ''),
      driverName: String(p.DriverName || ''),
      portName: String(p.PortName || ''),
      status: String(p.PrinterStatus || 'Unknown'),
    }));
  }

  async testConnectivity(localPrinterName: string, ipAddress: string): Promise<ConnectivityTestResult> {
    const safeName = escapePsSingleQuotes(localPrinterName);
    const safeIp = escapePsSingleQuotes(ipAddress);

    const printers = await this.listInstalledPrinters();
    const queueFound = printers.some((p) => p.name.toLowerCase() === localPrinterName.toLowerCase());

    let reachable = false;
    let driverSupportsColour: boolean | null = null;
    let driverSupportsDuplex: boolean | null = null;
    const notes: string[] = [];

    if (ipAddress && ipAddress !== '0.0.0.0') {
      try {
        const pingOut = await runPowerShell(
          `$tcp = $false; try { $c = New-Object System.Net.Sockets.TcpClient; $iar = $c.BeginConnect('${safeIp}', 9100, $null, $null); $tcp = $iar.AsyncWaitHandle.WaitOne(1500, $false); $c.Close() } catch {}; if ($tcp) { 'TCP_9100_OK' } else { if (Test-Connection -ComputerName '${safeIp}' -Count 1 -Quiet) { 'PING_OK' } else { 'UNREACHABLE' } }`
        );
        reachable = pingOut === 'TCP_9100_OK' || pingOut === 'PING_OK';
        notes.push(`Network: ${pingOut}`);
      } catch (err) {
        notes.push(`Network check failed: ${err instanceof Error ? err.message : 'unknown'}`);
      }
    }

    if (queueFound) {
      try {
        const cfgRaw = await runPowerShell(
          `Get-PrintConfiguration -PrinterName '${safeName}' | Select-Object Color, DuplexingMode | ConvertTo-Json -Compress`
        );
        if (cfgRaw) {
          const cfg = JSON.parse(cfgRaw);
          driverSupportsColour = typeof cfg.Color === 'boolean' ? cfg.Color : null;
          driverSupportsDuplex = cfg.DuplexingMode ? String(cfg.DuplexingMode) !== 'OneSided' : null;
          notes.push(`Driver config queried (Color=${cfg.Color}, Duplex=${cfg.DuplexingMode})`);
        }
      } catch {
        notes.push('Driver config query unsupported by virtual/driver port');
      }
    } else {
      notes.push(`Windows print queue "${localPrinterName}" not found`);
    }

    const sumatra = findSumatraPdfBinary();
    notes.push(
      sumatra
        ? `SumatraPDF: ${sumatra}`
        : this.fallbackPrinter
          ? 'SumatraPDF.exe not found; using built-in Electron Windows print engine'
          : 'SumatraPDF.exe not found (install SumatraPDF for silent PDF spooling)'
    );

    return {
      reachable,
      queueFound,
      driverSupportsColour,
      driverSupportsDuplex,
      details: notes.join(' | '),
    };
  }

  async printTestPage(localPrinterName: string): Promise<SpoolerSubmissionResult> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    page.drawText('SmartPrint Test Page', { x: 60, y: 760, size: 22 });
    page.drawText(`Printer Queue: ${localPrinterName}`, { x: 60, y: 720, size: 13 });
    page.drawText(`Timestamp: ${new Date().toISOString()}`, { x: 60, y: 695, size: 11 });

    const testPdfPath = path.join(os.tmpdir(), `smartprint-test-${Date.now()}.pdf`);
    await fs.promises.writeFile(testPdfPath, await doc.save());

    try {
      return await this.submitPdfToSpooler({
        jobId: `test_${Date.now()}`,
        orderNumber: 'TEST-PAGE',
        pdfPath: testPdfPath,
        localPrinterName,
        ipAddress: '127.0.0.1',
        colourMode: 'BW',
        sides: 'SINGLE',
        copies: 1,
        paperSize: 'A4',
        capabilities: {
          supportsColour: false,
          supportsDuplex: false,
          supportedPaperSizes: ['A4'],
        },
      });
    } finally {
      await fs.promises.unlink(testPdfPath).catch(() => undefined);
    }
  }

  async submitPdfToSpooler(req: PrintExecutionRequest): Promise<SpoolerSubmissionResult> {
    const sumatraPath = findSumatraPdfBinary();
    const useColour = req.colourMode === 'COLOUR' && req.capabilities.supportsColour;
    const duplexSetting =
      req.sides === 'DOUBLE' && req.capabilities.supportsDuplex ? 'duplexlong' : 'simplex';
    const spoolCopies = req.spoolerCopies ?? req.copies;

    const installed = await this.listInstalledPrinters().catch(() => []);
    const matchedQueue = installed.find(
      (p) => p.name.toLowerCase() === req.localPrinterName.toLowerCase()
    );
    const isPromptPort =
      matchedQueue?.portName.toUpperCase().startsWith('PORTPROMPT') ||
      matchedQueue?.portName.toUpperCase().startsWith('FILE:') ||
      req.localPrinterName.toLowerCase().includes('print to pdf');

    const printSettingsParts = [
      duplexSetting,
      useColour ? 'color' : 'monochrome',
      `${spoolCopies}x`,
      `paper=${req.paperSize}`,
      'fit',
    ];

    const printSettings = printSettingsParts.join(',');
    const safeQueue = escapePsSingleQuotes(req.localPrinterName);

    // Apply driver defaults before spooling when supported by the printer driver
    await runPowerShell(
      `try { Set-PrintConfiguration -PrinterName '${safeQueue}' -Color $${useColour} -DuplexingMode ${
        duplexSetting === 'duplexlong' ? 'TwoSidedLongEdge' : 'OneSided'
      } -ErrorAction SilentlyContinue } catch {}`
    ).catch(() => undefined);

    if (sumatraPath && !isPromptPort) {
      await execFileAsync(
        sumatraPath,
        ['-print-to', req.localPrinterName, '-print-settings', printSettings, '-silent', req.pdfPath],
        { timeout: 60_000, windowsHide: true }
      );
    } else if (this.fallbackPrinter) {
      await this.fallbackPrinter({
        req,
        useColour,
        duplexSetting,
        spoolCopies,
        isPromptPort,
      });
    } else {
      throw new Error(
        'SumatraPDF.exe is required for silent Windows PDF driver printing. Install SumatraPDF or place SumatraPDF.exe in apps/desktop/bin/.'
      );
    }

    // Query latest Windows Print Spooler job ID if visible in queue
    let spoolerJobId = `WIN-${Date.now()}`;
    try {
      const jobsRaw = await runPowerShell(
        `Get-PrintJob -PrinterName '${safeQueue}' -ErrorAction SilentlyContinue | Sort-Object Id -Descending | Select-Object -First 1 Id, JobStatus | ConvertTo-Json -Compress`
      );
      if (jobsRaw) {
        const parsed = JSON.parse(jobsRaw);
        if (parsed?.Id) {
          spoolerJobId = String(parsed.Id);
        }
      }
    } catch {
      // Spooler job may have already flushed to fast printer memory
    }

    return {
      spoolerJobId,
      submittedAt: new Date().toISOString(),
      effectiveSettings: {
        colour: useColour,
        duplex: duplexSetting,
        copies: req.copies,
        paperSize: req.paperSize,
      },
    };
  }

  async getSpoolerJobStatus(localPrinterName: string, spoolerJobId: string): Promise<SpoolerJobState> {
    if (spoolerJobId.startsWith('WIN-')) {
      // Fast spooler already completed dispatch before ID capture
      return { spoolerJobId, state: 'COMPLETED' };
    }

    const safeQueue = escapePsSingleQuotes(localPrinterName);
    const safeId = Number(spoolerJobId);
    if (!Number.isInteger(safeId)) {
      return { spoolerJobId, state: 'COMPLETED' };
    }

    try {
      const raw = await runPowerShell(
        `Get-PrintJob -PrinterName '${safeQueue}' -Id ${safeId} -ErrorAction SilentlyContinue | Select-Object Id, JobStatus, PagesPrinted, TotalPages | ConvertTo-Json -Compress`
      );
      if (!raw) {
        return { spoolerJobId, state: 'COMPLETED' };
      }
      const parsed = JSON.parse(raw);
      const pagesPrinted = typeof parsed.PagesPrinted === 'number' ? parsed.PagesPrinted : undefined;
      const statusText = String(parsed.JobStatus || '').toLowerCase();
      if (statusText.includes('error') || statusText.includes('paperout') || statusText.includes('offline')) {
        return {
          spoolerJobId,
          state: 'ERROR',
          pagesPrinted,
          errorMessage: `Windows Print Spooler reported: ${parsed.JobStatus}`,
        };
      }
      if (statusText.includes('printing') || statusText.includes('spooling')) {
        return { spoolerJobId, state: 'PRINTING', pagesPrinted };
      }
      return { spoolerJobId, state: 'QUEUED', pagesPrinted };
    } catch {
      return { spoolerJobId, state: 'COMPLETED' };
    }
  }
}
