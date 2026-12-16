import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow } from 'electron';
import { PaperSize } from '@smartprint/shared';
import { PrintExecutionRequest } from './printerAdapters/PrinterAdapter';

function resolvePdfjsPaths(): { pdfjsMainPath: string; pdfjsWorkerPath: string } {
  const packagedDir = path.join(process.resourcesPath || '', 'pdfjs');
  if (fsSync.existsSync(path.join(packagedDir, 'pdf.mjs'))) {
    return {
      pdfjsMainPath: path.join(packagedDir, 'pdf.mjs'),
      pdfjsWorkerPath: path.join(packagedDir, 'pdf.worker.mjs'),
    };
  }
  const localResDir = path.join(__dirname, '..', 'resources', 'pdfjs');
  if (fsSync.existsSync(path.join(localResDir, 'pdf.mjs'))) {
    return {
      pdfjsMainPath: path.join(localResDir, 'pdf.mjs'),
      pdfjsWorkerPath: path.join(localResDir, 'pdf.worker.mjs'),
    };
  }
  return {
    pdfjsMainPath: require.resolve('pdfjs-dist/legacy/build/pdf.mjs'),
    pdfjsWorkerPath: require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'),
  };
}

export interface ElectronFallbackPrintInput {
  req: PrintExecutionRequest;
  useColour: boolean;
  duplexSetting: 'simplex' | 'duplexlong';
  spoolCopies: number;
  isPromptPort: boolean;
}

function paperDimensionsMm(paperSize: PaperSize): { widthMm: number; heightMm: number } {
  switch (paperSize) {
    case 'A3':
      return { widthMm: 297, heightMm: 420 };
    case 'LETTER':
      return { widthMm: 215.9, heightMm: 279.4 };
    case 'A4':
    default:
      return { widthMm: 210, heightMm: 297 };
  }
}

/**
 * Fallback Windows PDF printing using Electron's built-in Chromium + PDF.js
 * when SumatraPDF.exe is not installed.
 * Fits each PDF page cleanly inside a single physical page box so tall pages
 * (e.g., US Letter inside A4) never get cut or spill onto extra pages.
 */
export async function printPdfViaElectronWindow(input: ElectronFallbackPrintInput): Promise<void> {
  const { req, useColour, duplexSetting, spoolCopies, isPromptPort } = input;
  const pdfBase64 = (await fs.readFile(req.pdfPath)).toString('base64');
  const { widthMm, heightMm } = paperDimensionsMm(req.paperSize);

  const { pdfjsMainPath, pdfjsWorkerPath } = resolvePdfjsPaths();
  const pdfjsUrl = `file:///${pdfjsMainPath.replace(/\\/g, '/')}`;
  const pdfjsWorkerUrl = `file:///${pdfjsWorkerPath.replace(/\\/g, '/')}`;

  // 0.5mm sub-pixel safety buffer ensures Chromium never overflows a single page onto a 2nd sheet
  const boxHeightMm = (heightMm - 0.5).toFixed(2);
  const bwFilter = useColour ? '' : 'filter: grayscale(100%);';

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page {
    size: ${widthMm}mm ${heightMm}mm;
    margin: 0;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
  }
  .page {
    width: ${widthMm}mm;
    height: ${boxHeightMm}mm;
    margin: 0;
    padding: 0;
    overflow: hidden;
    display: flex;
    justify-content: center;
    align-items: center;
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  canvas {
    display: block;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    ${bwFilter}
  }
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
    const viewport = page.getViewport({ scale: 2.5 });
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
