import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow } from 'electron';
import { PrintExecutionRequest } from './printerAdapters/PrinterAdapter';

export interface ElectronFallbackPrintInput {
  req: PrintExecutionRequest;
  useColour: boolean;
  duplexSetting: 'simplex' | 'duplexlong';
  spoolCopies: number;
  isPromptPort: boolean;
}

/**
 * Fallback Windows PDF printing using Electron's built-in Chromium + PDF.js
 * when SumatraPDF.exe is not installed.
 * Supports physical Windows printer queues as well as interactive PORTPROMPT: queues
 * such as "Microsoft Print to PDF".
 */
export async function printPdfViaElectronWindow(input: ElectronFallbackPrintInput): Promise<void> {
  const { req, useColour, duplexSetting, spoolCopies, isPromptPort } = input;
  const pdfBase64 = (await fs.readFile(req.pdfPath)).toString('base64');

  // Resolve pdfjs-dist legacy/build ESM files from node_modules
  const pdfjsMainPath = require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfjsWorkerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const pdfjsUrl = `file:///${pdfjsMainPath.replace(/\\/g, '/')}`;
  const pdfjsWorkerUrl = `file:///${pdfjsWorkerPath.replace(/\\/g, '/')}`;

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .page { page-break-after: always; break-after: page; display: flex; justify-content: center; align-items: center; }
  .page:last-child { page-break-after: auto; break-after: auto; }
  canvas { display: block; width: 100%; height: auto; }
</style>
</head>
<body>
<div id="pages"></div>
<script type="module">
  import * as pdfjsLib from ${JSON.stringify(pdfjsUrl)};
  pdfjsLib.GlobalWorkerOptions.workerSrc = ${JSON.stringify(pdfjsWorkerUrl)};

  const b64 = ${JSON.stringify(pdfBase64)};
  const raw = atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);

  const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
  const container = document.getElementById('pages');

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 2.0 });
    const wrap = document.createElement('div');
    wrap.className = 'page';
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    wrap.appendChild(canvas);
    container.appendChild(wrap);
  }
  window.__smartprintReady = true;
</script>
</body>
</html>`;

  const win = new BrowserWindow({
    show: isPromptPort,
    width: 800,
    height: 1000,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      webSecurity: false,
    },
  });

  const tmpHtml = path.join(path.dirname(req.pdfPath), `smartprint-render-${Date.now()}.html`);
  await fs.writeFile(tmpHtml, html, 'utf8');

  try {
    await win.loadFile(tmpHtml);

    // Wait until pdfjs finishes rendering all pages (including blank separator pages)
    for (let i = 0; i < 60; i++) {
      const ready = await win.webContents.executeJavaScript('Boolean(window.__smartprintReady)').catch(() => false);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    await new Promise<void>((resolve, reject) => {
      win.webContents.print(
        {
          silent: !isPromptPort,
          printBackground: true,
          deviceName: req.localPrinterName,
          color: useColour,
          copies: spoolCopies,
          duplexMode: duplexSetting === 'duplexlong' ? 'longEdge' : 'simplex',
          margins: { marginType: 'none' },
          pageSize: req.paperSize === 'LETTER' ? 'Letter' : req.paperSize,
        },
        (success, failureReason) => {
          if (!success) {
            reject(new Error(failureReason || 'Windows print cancelled or failed.'));
          } else {
            resolve();
          }
        }
      );
    });
  } finally {
    if (!win.isDestroyed()) win.close();
    await fs.unlink(tmpHtml).catch(() => undefined);
  }
}
