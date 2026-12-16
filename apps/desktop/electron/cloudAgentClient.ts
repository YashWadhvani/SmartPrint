import fs from 'node:fs/promises';
import { io, Socket } from 'socket.io-client';
import { AgentPrintJobPayload, PrintJobStatus } from '@smartprint/shared';
import { ConfigStore } from './configStore';
import { LocalJobLedger } from './jobLedger';
import { preparePdfForPrinting } from './pdfPreparer';
import { PrinterAdapter } from './printerAdapters/PrinterAdapter';

export interface AgentRuntimeState {
  cloudConnected: boolean;
  registered: boolean;
  lastHeartbeatAt: string | null;
  lastError: string | null;
  activeJobId: string | null;
  logs: Array<{ ts: string; level: 'info' | 'warn' | 'error'; message: string }>;
}

export class CloudAgentClient {
  private socket: Socket | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private isProcessing = false;
  private state: AgentRuntimeState = {
    cloudConnected: false,
    registered: false,
    lastHeartbeatAt: null,
    lastError: null,
    activeJobId: null,
    logs: [],
  };

  constructor(
    private readonly configStore: ConfigStore,
    private readonly ledger: LocalJobLedger,
    private adapter: PrinterAdapter,
    private readonly onStateChange?: (state: AgentRuntimeState) => void
  ) {}

  setAdapter(adapter: PrinterAdapter): void {
    this.adapter = adapter;
    this.log('info', `Switched printer adapter to "${adapter.mode}" mode.`);
  }

  getAdapter(): PrinterAdapter {
    return this.adapter;
  }

  getState(): AgentRuntimeState {
    return { ...this.state, logs: [...this.state.logs] };
  }

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    const entry = { ts: new Date().toISOString(), level, message };
    this.state.logs = [entry, ...this.state.logs].slice(0, 150);
    if (level === 'error') {
      this.state.lastError = message;
    }
    this.onStateChange?.(this.getState());
  }

  async registerWithCloud(params: {
    cloudUrl: string;
    shopSlug: string;
    bootstrapToken: string;
    deviceName: string;
    deviceIdentifier: string;
  }): Promise<{ agentId: string; shopId: string }> {
    const baseUrl = params.cloudUrl.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
    const res = await fetch(`${baseUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bootstrapToken: params.bootstrapToken,
        shopSlug: params.shopSlug,
        name: params.deviceName,
        deviceIdentifier: params.deviceIdentifier,
        metadata: {
          platform: process.platform,
          arch: process.arch,
          printerMode: this.adapter.mode,
        },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      agentId?: string;
      shopId?: string;
      deviceIdentifier?: string;
      apiKey?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      throw new Error(data?.error?.message || `Registration failed (${res.status})`);
    }

    await this.configStore.update({
      cloudUrl: baseUrl,
      shopId: data.shopId || null,
      shopSlug: params.shopSlug,
      deviceName: params.deviceName,
      deviceIdentifier: data.deviceIdentifier || params.deviceIdentifier,
      agentId: data.agentId || null,
      apiKey: data.apiKey || null,
      setupCompleted: true,
    });

    this.state.registered = true;
    this.log('info', `Registered agent ${data.deviceIdentifier || params.deviceIdentifier} with cloud backend.`);
    await this.restart();
    return { agentId: data.agentId || '', shopId: data.shopId || '' };
  }

  async start(): Promise<void> {
    const cfg = await this.configStore.get();
    await this.ledger.load();

    if (!cfg.apiKey || !cfg.agentId) {
      this.state.registered = false;
      this.state.cloudConnected = false;
      this.log('warn', 'Agent not registered yet. Complete the setup wizard to connect to cloud.');
      return;
    }

    this.state.registered = true;
    const baseUrl = cfg.cloudUrl.trim().replace(/\/+$/, '').replace(/\/api$/i, '');

    this.socket = io(baseUrl, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 2500,
    });

    this.socket.on('connect', async () => {
      this.state.cloudConnected = true;
      this.state.lastError = null;
      const latestCfg = await this.configStore.get();
      if (latestCfg.shopId) {
        this.socket?.emit('subscribe:agent', latestCfg.shopId);
      }
      this.log('info', `Connected to SmartPrint Cloud (${baseUrl}).`);
      this.syncUnsyncedLedgerEntries().catch(() => undefined);
      this.pollAndProcessJobs().catch(() => undefined);
    });

    this.socket.on('disconnect', () => {
      this.state.cloudConnected = false;
      this.log('warn', 'Cloud connection dropped. Local queue remains active.');
    });

    this.socket.on('agent:job_available', () => {
      this.pollAndProcessJobs().catch(() => undefined);
    });

    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat().catch(() => undefined);
    }, 30_000);

    this.pollTimer = setInterval(() => {
      this.syncUnsyncedLedgerEntries().catch(() => undefined);
      this.pollAndProcessJobs().catch(() => undefined);
    }, 10_000);

    await this.sendHeartbeat().catch(() => undefined);
    await this.pollAndProcessJobs().catch(() => undefined);
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.heartbeatTimer = null;
    this.pollTimer = null;
    const cfg = await this.configStore.get();
    if (cfg.apiKey) {
      await this.agentFetch('/api/agents/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'OFFLINE' }),
      }).catch(() => undefined);
    }
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.state.cloudConnected = false;
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  private async agentFetch(urlPathOrFull: string, init?: RequestInit): Promise<Response> {
    const cfg = await this.configStore.get();
    if (!cfg.apiKey) {
      throw new Error('Agent API key missing.');
    }
    const baseUrl = cfg.cloudUrl.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
    const targetUrl = urlPathOrFull.startsWith('http') ? urlPathOrFull : `${baseUrl}${urlPathOrFull}`;
    return fetch(targetUrl, {
      ...init,
      headers: {
        ...(init?.headers || {}),
        'x-agent-device-id': cfg.deviceIdentifier,
        Authorization: `Bearer ${cfg.apiKey}`,
      },
    });
  }

  async sendHeartbeat(): Promise<void> {
    const cfg = await this.configStore.get();
    if (!cfg.apiKey) return;
    try {
      const res = await this.agentFetch('/api/agents/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'ONLINE',
          metadata: { printerMode: this.adapter.mode },
        }),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { shopId?: string };
        if (body.shopId && body.shopId !== cfg.shopId) {
          await this.configStore.update({ shopId: body.shopId });
          this.socket?.emit('subscribe:agent', body.shopId);
        }
        this.state.cloudConnected = true;
        this.state.lastHeartbeatAt = new Date().toISOString();
        this.onStateChange?.(this.getState());
      }
    } catch (err) {
      this.state.cloudConnected = false;
      this.log('warn', `Heartbeat failed: ${err instanceof Error ? err.message : 'network error'}`);
    }
  }

  private async reportJobStatus(
    jobId: string,
    status: PrintJobStatus,
    extra?: { spoolerJobId?: string; printedPagesCount?: number; errorMessage?: string }
  ): Promise<boolean> {
    try {
      const res = await this.agentFetch(`/api/agents/jobs/${jobId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, ...extra }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async syncUnsyncedLedgerEntries(): Promise<void> {
    const unsynced = await this.ledger.listUnsynced();
    for (const entry of unsynced) {
      const ok = await this.reportJobStatus(entry.jobId, entry.status, {
        spoolerJobId: entry.spoolerJobId ?? undefined,
        errorMessage: entry.errorMessage ?? undefined,
      });
      if (ok) {
        await this.ledger.markStatus(entry.jobId, { syncedToCloud: true });
      }
    }
  }

  async pollAndProcessJobs(): Promise<void> {
    if (this.isProcessing) return;
    const cfg = await this.configStore.get();
    if (!cfg.apiKey) return;

    this.isProcessing = true;
    try {
      const res = await this.agentFetch('/api/agents/jobs');
      if (!res.ok) return;
      const data = (await res.json()) as { jobs: AgentPrintJobPayload[] };

      for (const job of data.jobs || []) {
        await this.executeSingleJob(job);
      }
    } catch (err) {
      this.log('warn', `Job poll error: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Executes a single paid print job safely through the local ledger & PrinterAdapter.
   * Exported as public for deterministic integration testing.
   */
  async executeSingleJob(job: AgentPrintJobPayload): Promise<void> {
    // Safety guard: never print the same jobId twice if already spooled/completed locally
    if (await this.ledger.hasAlreadySpooledOrCompleted(job.jobId)) {
      this.log('warn', `Skipping duplicate print for already-spooled job ${job.jobId}.`);
      const synced = await this.reportJobStatus(job.jobId, 'COMPLETED');
      if (synced) {
        await this.ledger.markStatus(job.jobId, { syncedToCloud: true });
      }
      return;
    }

    this.state.activeJobId = job.jobId;
    this.log('info', `Starting print job ${job.orderNumber} (${job.documentName}) -> ${job.printer.localPrinterName}`);

    await this.ledger.upsert({
      jobId: job.jobId,
      orderId: job.orderId,
      orderNumber: job.orderNumber,
      documentName: job.documentName,
      printerName: job.printer.localPrinterName,
      status: 'ACKNOWLEDGED',
      spoolerJobId: null,
      errorMessage: null,
      syncedToCloud: false,
      attempts: job.attempts + 1,
    });

    await this.agentFetch(`/api/agents/jobs/${job.jobId}/acknowledge`, { method: 'POST' }).catch(() => undefined);

    let preparedPdfPath: string | null = null;
    try {
      await this.ledger.markStatus(job.jobId, { status: 'DOWNLOADING', syncedToCloud: false });
      await this.reportJobStatus(job.jobId, 'DOWNLOADING');

      const pdfRes = await this.agentFetch(job.downloadUrl);
      if (!pdfRes.ok) {
        throw new Error(`PDF download failed (${pdfRes.status})`);
      }
      const pdfBuffer = Buffer.from(await pdfRes.arrayBuffer());

      await this.ledger.markStatus(job.jobId, { status: 'PREPARING', syncedToCloud: false });
      await this.reportJobStatus(job.jobId, 'PREPARING');

      const cfg = await this.configStore.get();
      const includeSeparatorPages = cfg.printBlankSeparatorPages ?? true;

      preparedPdfPath = await preparePdfForPrinting({
        pdfBuffer,
        expectedSha256: job.fileSha256,
        pageNumbers: job.parsedPageNumbers,
        firstCopyPageNumbers: job.firstCopyPageNumbers,
        jobId: job.jobId,
        sides: job.sides,
        copies: job.copies,
        paperSize: job.paperSize,
        includeSeparatorPages,
        includeLeadingSeparator: includeSeparatorPages && !job.isResume,
        includeTrailingSeparator: includeSeparatorPages,
      });

      const spoolRes = await this.adapter.submitPdfToSpooler({
        jobId: job.jobId,
        orderNumber: job.orderNumber,
        pdfPath: preparedPdfPath,
        localPrinterName: job.printer.localPrinterName,
        ipAddress: job.printer.ipAddress,
        colourMode: job.colourMode,
        sides: job.sides,
        copies: job.copies,
        spoolerCopies: 1,
        paperSize: job.paperSize,
        capabilities: job.printer.capabilities,
      });

      await this.ledger.markStatus(job.jobId, {
        status: 'SUBMITTED_TO_SPOOLER',
        spoolerJobId: spoolRes.spoolerJobId,
        syncedToCloud: false,
      });
      await this.reportJobStatus(job.jobId, 'SUBMITTED_TO_SPOOLER', {
        spoolerJobId: spoolRes.spoolerJobId,
      });

      // Track spooler completion cleanly (distinguishes spooled vs physically completed)
      let finalStatus: PrintJobStatus = 'COMPLETED';
      let finalError: string | undefined;
      let lastPrintedPages = 0;

      for (let i = 0; i < 60; i++) {
        const spState = await this.adapter.getSpoolerJobStatus(
          job.printer.localPrinterName,
          spoolRes.spoolerJobId
        );
        if (typeof spState.pagesPrinted === 'number' && spState.pagesPrinted > lastPrintedPages) {
          lastPrintedPages = spState.pagesPrinted;
          await this.reportJobStatus(job.jobId, 'PRINTING', {
            spoolerJobId: spoolRes.spoolerJobId,
            printedPagesCount: lastPrintedPages,
          });
        }
        if (spState.state === 'COMPLETED') {
          finalStatus = 'COMPLETED';
          break;
        }
        if (spState.state === 'ERROR') {
          finalStatus = 'FAILED';
          finalError = spState.errorMessage || 'Printer spooler error';
          break;
        }
        if (i === 0) {
          await this.ledger.markStatus(job.jobId, { status: 'PRINTING', syncedToCloud: false });
          await this.reportJobStatus(job.jobId, 'PRINTING', {
            spoolerJobId: spoolRes.spoolerJobId,
            printedPagesCount: lastPrintedPages,
          });
        }
        await new Promise((r) => setTimeout(r, 500));
      }

      const synced = await this.reportJobStatus(job.jobId, finalStatus, {
        spoolerJobId: spoolRes.spoolerJobId,
        printedPagesCount: lastPrintedPages > 0 ? lastPrintedPages : undefined,
        errorMessage: finalError,
      });
      await this.ledger.markStatus(job.jobId, {
        status: finalStatus,
        errorMessage: finalError ?? null,
        syncedToCloud: synced,
      });

      this.log(
        finalStatus === 'COMPLETED' ? 'info' : 'error',
        finalStatus === 'COMPLETED'
          ? `Completed print job ${job.orderNumber} (Spool ID: ${spoolRes.spoolerJobId})`
          : `Print job ${job.orderNumber} failed: ${finalError}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Local print execution error';
      const synced = await this.reportJobStatus(job.jobId, 'FAILED', { errorMessage: msg });
      await this.ledger.markStatus(job.jobId, {
        status: 'FAILED',
        errorMessage: msg,
        syncedToCloud: synced,
      });
      this.log('error', `Job ${job.orderNumber} failed: ${msg}`);
    } finally {
      this.state.activeJobId = null;
      if (preparedPdfPath) {
        await fs.unlink(preparedPdfPath).catch(() => undefined);
      }
      this.onStateChange?.(this.getState());
    }
  }
}
