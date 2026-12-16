import path from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { CloudAgentClient } from './cloudAgentClient';
import { ConfigStore } from './configStore';
import { printPdfViaElectronWindow } from './electronPrintFallback';
import { LocalJobLedger } from './jobLedger';
import { MockPrinterAdapter } from './printerAdapters/MockPrinterAdapter';
import { WindowsSpoolerAdapter } from './printerAdapters/WindowsSpoolerAdapter';

let mainWindow: BrowserWindow | null = null;
let agentClient: CloudAgentClient | null = null;

function createPrinterAdapter(mode: 'mock' | 'windows') {
  return mode === 'windows'
    ? new WindowsSpoolerAdapter(printPdfViaElectronWindow)
    : new MockPrinterAdapter();
}

async function createWindow(configStore: ConfigStore, ledger: LocalJobLedger) {
  const cfg = await configStore.get();
  const adapter = createPrinterAdapter(cfg.printerMode);

  agentClient = new CloudAgentClient(configStore, ledger, adapter, (state) => {
    mainWindow?.webContents.send('smartprint:agent-state', state);
  });

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: 'SmartPrint — Shopkeeper Control Panel',
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    await mainWindow.loadURL(devServerUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  await agentClient.start();
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  const configStore = new ConfigStore(path.join(userDataDir, 'smartprint-agent-config.json'));
  const ledger = new LocalJobLedger(path.join(userDataDir, 'local-job-ledger.json'));

  ipcMain.handle('smartprint:get-config', () => configStore.get());
  ipcMain.handle('smartprint:update-config', async (_e, patch) => {
    const updated = await configStore.update(patch);
    if (patch.printerMode && agentClient) {
      agentClient.setAdapter(createPrinterAdapter(updated.printerMode));
    }
    if (typeof patch.autoStart === 'boolean') {
      app.setLoginItemSettings({ openAtLogin: patch.autoStart });
    }
    if (patch.cloudUrl && agentClient) {
      await agentClient.restart();
    }
    return updated;
  });

  ipcMain.handle('smartprint:get-agent-state', () => agentClient?.getState());
  ipcMain.handle('smartprint:register-agent', async (_e, payload) => {
    if (!agentClient) throw new Error('Agent not initialized');
    return agentClient.registerWithCloud(payload);
  });
  ipcMain.handle('smartprint:list-installed-printers', () =>
    agentClient?.getAdapter().listInstalledPrinters()
  );
  ipcMain.handle(
    'smartprint:test-printer-connectivity',
    (_e, payload: { localPrinterName: string; ipAddress: string }) =>
      agentClient?.getAdapter().testConnectivity(payload.localPrinterName, payload.ipAddress)
  );
  ipcMain.handle('smartprint:print-test-page', (_e, payload: { localPrinterName: string }) =>
    agentClient?.getAdapter().printTestPage(payload.localPrinterName)
  );
  ipcMain.handle('smartprint:get-local-ledger', () => ledger.listAll());
  ipcMain.handle('smartprint:trigger-poll', () => agentClient?.pollAndProcessJobs());

  await createWindow(configStore, ledger);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(configStore, ledger).catch(console.error);
    }
  });
});

app.on('window-all-closed', async () => {
  await agentClient?.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
