import fs from 'node:fs/promises';
import path from 'node:path';
import { PrintJobStatus } from '@smartprint/shared';

export interface LocalLedgerEntry {
  jobId: string;
  orderId: string;
  orderNumber: string;
  documentName: string;
  printerName: string;
  status: PrintJobStatus;
  spoolerJobId: string | null;
  errorMessage: string | null;
  syncedToCloud: boolean;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Persistent local job ledger stored on disk so restarts, retries, or cloud drops
 * never cause the same jobId to be sent to the physical printer twice.
 */
export class LocalJobLedger {
  private entries = new Map<string, LocalLedgerEntry>();
  private loaded = false;

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const arr = JSON.parse(raw) as LocalLedgerEntry[];
      for (const entry of arr) {
        this.entries.set(entry.jobId, entry);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    const list = Array.from(this.entries.values());
    await fs.writeFile(tmpPath, JSON.stringify(list, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  async hasAlreadySpooledOrCompleted(jobId: string): Promise<boolean> {
    await this.load();
    const existing = this.entries.get(jobId);
    if (!existing) return false;
    return ['SUBMITTED_TO_SPOOLER', 'PRINTING', 'COMPLETED'].includes(existing.status);
  }

  async upsert(entry: Omit<LocalLedgerEntry, 'createdAt' | 'updatedAt'>): Promise<LocalLedgerEntry> {
    await this.load();
    const existing = this.entries.get(entry.jobId);
    const now = new Date().toISOString();
    const next: LocalLedgerEntry = {
      ...entry,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.entries.set(entry.jobId, next);
    await this.persist();
    return next;
  }

  async markStatus(
    jobId: string,
    patch: Partial<Pick<LocalLedgerEntry, 'status' | 'spoolerJobId' | 'errorMessage' | 'syncedToCloud' | 'attempts'>>
  ): Promise<LocalLedgerEntry | null> {
    await this.load();
    const existing = this.entries.get(jobId);
    if (!existing) return null;
    const next: LocalLedgerEntry = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.entries.set(jobId, next);
    await this.persist();
    return next;
  }

  async listAll(): Promise<LocalLedgerEntry[]> {
    await this.load();
    return Array.from(this.entries.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  async listUnsynced(): Promise<LocalLedgerEntry[]> {
    await this.load();
    return Array.from(this.entries.values()).filter((e) => !e.syncedToCloud);
  }
}
