import { ChevronLeft, ChevronRight, FileText, Loader2 } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState } from 'react';
import { ColourMode } from '@smartprint/shared';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

interface PdfPreviewProps {
  file: File;
  colourMode: ColourMode;
  selectedPages: number[];
  onPagesDetected?: (count: number) => void;
}

export function PdfPreview({ file, colourMode, selectedPages, onPagesDetected }: PdfPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;

    async function loadPdf() {
      setLoading(true);
      setRenderError(null);
      try {
        const buffer = await file.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: buffer });
        loadedDoc = await loadingTask.promise;
        if (cancelled) {
          await loadedDoc.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        setTotalPages(loadedDoc.numPages);
        setCurrentPage(1);
        onPagesDetected?.(loadedDoc.numPages);
      } catch {
        if (!cancelled) {
          setRenderError('Preview unavailable for this PDF layout, but server validation succeeded.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
      loadedDoc?.destroy().catch(() => undefined);
    };
  }, [file]);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function renderPage() {
      if (!pdfDoc || !canvasRef.current) return;
      try {
        const page = await pdfDoc.getPage(currentPage);
        if (cancelled) return;

        const containerWidth = canvasRef.current.parentElement?.clientWidth || 320;
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(2.0, Math.max(0.6, (containerWidth - 16) / baseViewport.width));
        const viewport = page.getViewport({ scale });

        const canvas = canvasRef.current;
        const context = canvas.getContext('2d');
        if (!context) return;

        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({ canvasContext: context, viewport });
        await renderTask.promise;
      } catch {
        // Ignore cancelled renders on rapid page switches
      }
    }

    renderPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, currentPage]);

  const isSelected = selectedPages.includes(currentPage);

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <FileText className="h-4 w-4 text-slate-500" />
          <span>
            Page {currentPage} of {totalPages}
          </span>
          {selectedPages.length > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                isSelected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'
              }`}
            >
              {isSelected ? 'Included' : 'Skipped'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 disabled:opacity-40 hover:bg-slate-100"
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 disabled:opacity-40 hover:bg-slate-100"
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex min-h-[260px] max-h-[420px] items-center justify-center overflow-auto bg-slate-100 p-3">
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <span>Rendering PDF preview...</span>
          </div>
        ) : renderError ? (
          <div className="px-4 text-center text-sm text-slate-500">{renderError}</div>
        ) : (
          <canvas
            ref={canvasRef}
            className={`rounded shadow-sm bg-white transition-all ${
              colourMode === 'BW' ? 'grayscale' : ''
            }`}
          />
        )}
      </div>
    </div>
  );
}
