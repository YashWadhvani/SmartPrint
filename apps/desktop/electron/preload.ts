import { contextBridge, ipcRenderer } from 'electron';

export const desktopApi = {
  getConfig: () => ipcRenderer.invoke('smartprint:get-config'),
  updateConfig: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('smartprint:update-config', patch),
  getAgentState: () => ipcRenderer.invoke('smartprint:get-agent-state'),
  registerAgent: (payload: {
    cloudUrl: string;
    shopSlug: string;
    bootstrapToken: string;
    deviceName: string;
    deviceIdentifier: string;
  }) => ipcRenderer.invoke('smartprint:register-agent', payload),
  listInstalledPrinters: () => ipcRenderer.invoke('smartprint:list-installed-printers'),
  testPrinterConnectivity: (localPrinterName: string, ipAddress: string) =>
    ipcRenderer.invoke('smartprint:test-printer-connectivity', { localPrinterName, ipAddress }),
  printTestPage: (localPrinterName: string) =>
    ipcRenderer.invoke('smartprint:print-test-page', { localPrinterName }),
  getLocalLedger: () => ipcRenderer.invoke('smartprint:get-local-ledger'),
  triggerPoll: () => ipcRenderer.invoke('smartprint:trigger-poll'),
  onAgentStateChanged: (cb: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => cb(state);
    ipcRenderer.on('smartprint:agent-state', listener);
    return () => ipcRenderer.removeListener('smartprint:agent-state', listener);
  },
};

contextBridge.exposeInMainWorld('smartprintDesktop', desktopApi);
