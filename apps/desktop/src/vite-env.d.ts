/// <reference types="vite/client" />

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

export interface AgentRuntimeState {
  cloudConnected: boolean;
  registered: boolean;
  lastHeartbeatAt: string | null;
  lastError: string | null;
  activeJobId: string | null;
  logs: Array<{ ts: string; level: 'info' | 'warn' | 'error'; message: string }>;
}

export interface LocalInstalledPrinter {
  name: string;
  driverName: string;
  portName: string;
  status: string;
}

export interface LocalLedgerEntry {
  jobId: string;
  orderId: string;
  orderNumber: string;
  documentName: string;
  printerName: string;
  status: string;
  spoolerJobId: string | null;
  errorMessage: string | null;
  syncedToCloud: boolean;
  attempts: number;
  updatedAt: string;
}

declare global {
  interface Window {
    smartprintDesktop?: {
      getConfig: () => Promise<DesktopConfig>;
      updateConfig: (patch: Partial<DesktopConfig>) => Promise<DesktopConfig>;
      getAgentState: () => Promise<AgentRuntimeState>;
      registerAgent: (payload: {
        cloudUrl: string;
        shopSlug: string;
        bootstrapToken: string;
        deviceName: string;
        deviceIdentifier: string;
      }) => Promise<{ agentId: string; shopId: string }>;
      listInstalledPrinters: () => Promise<LocalInstalledPrinter[]>;
      testPrinterConnectivity: (
        localPrinterName: string,
        ipAddress: string
      ) => Promise<{
        reachable: boolean;
        queueFound: boolean;
        driverSupportsColour: boolean | null;
        driverSupportsDuplex: boolean | null;
        details: string;
      }>;
      printTestPage: (localPrinterName: string) => Promise<{ spoolerJobId: string }>;
      getLocalLedger: () => Promise<LocalLedgerEntry[]>;
      triggerPoll: () => Promise<void>;
      onAgentStateChanged: (cb: (state: AgentRuntimeState) => void) => () => void;
    };
  }
}
