import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface DesktopConfig {
  cloudUrl: string;
  shopId: string | null;
  shopSlug: string;
  deviceIdentifier: string;
  deviceName: string;
  agentId: string | null;
  apiKey: string | null;
  printerMode: 'mock' | 'windows';
  printBlankSeparatorPages: boolean;
  autoStart: boolean;
  setupCompleted: boolean;
}

export class ConfigStore {
  private cached: DesktopConfig | null = null;

  constructor(private readonly filePath: string) {}

  private defaultConfig(): DesktopConfig {
    return {
      cloudUrl: process.env.SMARTPRINT_CLOUD_URL || 'http://localhost:4000',
      shopId: null,
      shopSlug: process.env.SMARTPRINT_SHOP_SLUG || 'default',
      deviceIdentifier: `WIN-${os.hostname().toUpperCase()}`,
      deviceName: `${os.hostname()} Counter PC`,
      agentId: null,
      apiKey: null,
      printerMode: process.env.SMARTPRINT_PRINTER_MODE === 'windows' ? 'windows' : 'mock',
      printBlankSeparatorPages: true,
      autoStart: false,
      setupCompleted: false,
    };
  }

  async get(): Promise<DesktopConfig> {
    if (this.cached) return this.cached;
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.cached = {
        ...this.defaultConfig(),
        ...(JSON.parse(raw) as Partial<DesktopConfig>),
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        this.cached = this.defaultConfig();
      } else {
        throw err;
      }
    }
    return this.cached;
  }

  async update(patch: Partial<DesktopConfig>): Promise<DesktopConfig> {
    const current = await this.get();
    const next: DesktopConfig = {
      ...current,
      ...patch,
    };
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(next, null, 2), 'utf8');
    this.cached = next;
    return next;
  }
}
