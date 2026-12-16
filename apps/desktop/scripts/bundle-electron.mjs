import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');

await build({
  entryPoints: [path.join(root, 'electron/main.ts'), path.join(root, 'electron/preload.ts')],
  outdir: path.join(root, 'dist-electron'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: true,
});

// Copy pdfjs-dist legacy files to resources/pdfjs for packaged electron-builder extraResources
const pdfjsMain = require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
const pdfjsWorker = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
const outPdfjsDir = path.join(root, 'resources/pdfjs');
fs.mkdirSync(outPdfjsDir, { recursive: true });
fs.copyFileSync(pdfjsMain, path.join(outPdfjsDir, 'pdf.mjs'));
fs.copyFileSync(pdfjsWorker, path.join(outPdfjsDir, 'pdf.worker.mjs'));
console.log('Bundled Electron main/preload and copied pdfjs resources.');
