import {
  ColourMode,
  OrderDTO,
  PageSelectionMode,
  PaperSize,
  PaymentDTO,
  PriceEstimateDTO,
  PrintSides,
  parsePageSelection,
} from '@smartprint/shared';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  FileText,
  Layers,
  Loader2,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  WifiOff,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  OrderStatusResponse,
  PublicShopResponse,
  SOCKET_URL,
  UploadPdfResponse,
  createOrder,
  createPayment,
  fetchEstimate,
  fetchOrderStatus,
  fetchShopInfo,
  simulateMockPayment,
  uploadPdfWithProgress,
} from './api/client';
import { PdfPreview } from './components/PdfPreview';

type Step = 'UPLOAD' | 'CONFIGURE' | 'SUMMARY' | 'PAYMENT' | 'TRACKING';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function currencySymbol(currency: string): string {
  return currency === 'INR' ? '₹' : `${currency} `;
}

const PRINT_STATUS_STEPS: Array<{ key: string; label: string; desc: string }> = [
  { key: 'AWAITING_PAYMENT', label: 'Awaiting Payment', desc: 'Complete UPI payment to release job' },
  { key: 'QUEUED', label: 'Payment Verified & Queued', desc: 'Sent securely to the shop print queue' },
  { key: 'PROCESSING', label: 'Processing Document', desc: 'Preparing selected pages & copies' },
  { key: 'PRINTING', label: 'Printing', desc: 'Printing on shop printer now' },
  { key: 'COMPLETED', label: 'Completed', desc: 'Ready for pickup at the counter' },
];

export default function App() {
  const shopSlug = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('shop') || import.meta.env.VITE_DEFAULT_SHOP_SLUG || 'default';
  }, []);

  const [step, setStep] = useState<Step>('UPLOAD');
  const [shopInfo, setShopInfo] = useState<PublicShopResponse | null>(null);
  const [shopLoadError, setShopLoadError] = useState<string | null>(null);

  // Page 1: Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<UploadPdfResponse | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Page 2: Configuration state
  const [colourMode, setColourMode] = useState<ColourMode>('BW');
  const [sides, setSides] = useState<PrintSides>('SINGLE');
  const [pageMode, setPageMode] = useState<PageSelectionMode>('ALL');
  const [customPageRange, setCustomPageRange] = useState<string>('1');
  const [copies, setCopies] = useState<number>(1);
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');

  const [estimate, setEstimate] = useState<PriceEstimateDTO | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);
  const [estimateError, setEstimateError] = useState<string | null>(null);

  // Page 3 & 4: Order & Payment state
  const [isCreatingOrder, setIsCreatingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [order, setOrder] = useState<OrderDTO | null>(null);
  const [payment, setPayment] = useState<PaymentDTO | null>(null);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);

  // Page 5: Tracking state
  const [tracking, setTracking] = useState<OrderStatusResponse | null>(null);

  // Load shop info on mount, refresh periodically, and subscribe to live shop status updates
  useEffect(() => {
    const refreshShop = () => {
      fetchShopInfo(shopSlug)
        .then((info) => {
          setShopInfo(info);
          setShopLoadError(null);
        })
        .catch((err) => {
          setShopLoadError(err instanceof Error ? err.message : 'Unable to reach SmartPrint server.');
        });
    };

    refreshShop();
    const interval = setInterval(refreshShop, 15_000);
    window.addEventListener('focus', refreshShop);

    const params = new URLSearchParams(window.location.search);
    const existingOrderId = params.get('orderId');
    if (existingOrderId) {
      fetchOrderStatus(existingOrderId)
        .then((res) => {
          setOrder(res.order);
          setTracking(res);
          setStep(res.paymentStatus === 'VERIFIED' ? 'TRACKING' : 'PAYMENT');
        })
        .catch(() => undefined);
    }

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', refreshShop);
    };
  }, [shopSlug]);

  // Real-time shop status subscription so "Printers Online" / "Shop Offline" updates immediately
  useEffect(() => {
    if (!shopInfo?.shop.id || !SOCKET_URL) return;
    const socket: Socket = io(SOCKET_URL, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      socket.emit('subscribe:shop', shopInfo.shop.id);
    });
    socket.on('dashboard:refresh', () => {
      fetchShopInfo(shopSlug)
        .then((info) => setShopInfo(info))
        .catch(() => undefined);
    });
    return () => {
      socket.disconnect();
    };
  }, [shopInfo?.shop.id, shopSlug]);

  const effectivePageSelection = useMemo(() => {
    if (pageMode === 'ALL') return 'ALL';
    if (pageMode === 'ODD') return 'ODD';
    if (pageMode === 'EVEN') return 'EVEN';
    return customPageRange;
  }, [pageMode, customPageRange]);

  const localPageValidation = useMemo(() => {
    if (!uploadResult) return { valid: true, pages: [] as number[], error: null as string | null };
    try {
      const parsed = parsePageSelection(effectivePageSelection, uploadResult.totalPages);
      return { valid: true, pages: parsed.pages, error: null };
    } catch (err) {
      return {
        valid: false,
        pages: [] as number[],
        error: err instanceof Error ? err.message : 'Invalid page selection',
      };
    }
  }, [uploadResult, effectivePageSelection]);

  // Fetch authoritative backend estimate whenever config changes
  useEffect(() => {
    if (!uploadResult || step !== 'CONFIGURE') return;
    if (!localPageValidation.valid) {
      setEstimateError(localPageValidation.error);
      setEstimate(null);
      return;
    }

    let cancelled = false;
    setEstimateLoading(true);
    setEstimateError(null);

    const timer = setTimeout(() => {
      fetchEstimate({
        uploadToken: uploadResult.uploadToken,
        colourMode,
        sides,
        pageSelection: effectivePageSelection,
        copies,
        paperSize,
      })
        .then((res) => {
          if (!cancelled) {
            setEstimate(res);
            setEstimateError(null);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setEstimateError(err instanceof Error ? err.message : 'Failed to calculate price');
          }
        })
        .finally(() => {
          if (!cancelled) setEstimateLoading(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    uploadResult,
    step,
    colourMode,
    sides,
    effectivePageSelection,
    copies,
    paperSize,
    localPageValidation.valid,
    localPageValidation.error,
  ]);

  // Real-time Socket.IO subscription (when SOCKET_URL is configured) + polling fallback during Payment & Tracking
  useEffect(() => {
    if (!order || (step !== 'PAYMENT' && step !== 'TRACKING')) return;

    let socket: Socket | null = null;

    const handleUpdate = () => {
      fetchOrderStatus(order.id)
        .then((res) => {
          setTracking(res);
          setOrder(res.order);
          if (res.paymentStatus === 'VERIFIED' && step === 'PAYMENT') {
            setStep('TRACKING');
          }
        })
        .catch(() => undefined);
    };

    if (SOCKET_URL) {
      socket = io(SOCKET_URL, { transports: ['websocket', 'polling'] });
      socket.on('connect', () => {
        socket?.emit('subscribe:order', order.id);
      });
      socket.on('order:status_updated', handleUpdate);
    }

    // Poll every 4 seconds (works seamlessly on serverless deployments and mobile cellular)
    const poll = setInterval(handleUpdate, 4000);
    handleUpdate();

    return () => {
      clearInterval(poll);
      socket?.disconnect();
    };
  }, [order?.id, step]);

  const handleFileUpload = useCallback(
    async (file: File) => {
      if (isUploading) return;
      setUploadError(null);

      const isPdfMime = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      if (!isPdfMime) {
        setUploadError('Only PDF documents (.pdf) are supported.');
        return;
      }

      const maxMb = shopInfo?.settings.maximumFileSize ?? 25;
      if (file.size > maxMb * 1024 * 1024) {
        setUploadError(`File is too large (${formatBytes(file.size)}). Maximum allowed is ${maxMb} MB.`);
        return;
      }

      setSelectedFile(file);
      setIsUploading(true);
      setUploadProgress(5);

      try {
        const res = await uploadPdfWithProgress(file, shopSlug, setUploadProgress);
        setUploadResult(res);
        setCustomPageRange(res.totalPages > 1 ? `1-${res.totalPages}` : '1');
        setPageMode('ALL');
        setCopies(1);
        setStep('CONFIGURE');
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'PDF upload failed.');
        setSelectedFile(null);
      } finally {
        setIsUploading(false);
      }
    },
    [isUploading, shopInfo?.settings.maximumFileSize, shopSlug]
  );

  const handleCreateOrderAndGoToPayment = async () => {
    if (!uploadResult || isCreatingOrder || !estimate) return;
    setIsCreatingOrder(true);
    setOrderError(null);

    try {
      const created = await createOrder({
        uploadToken: uploadResult.uploadToken,
        shopSlug,
        colourMode,
        sides,
        pageSelection: effectivePageSelection,
        copies,
        paperSize,
      });
      setOrder(created);

      // Persist orderId in URL query string so accidental refresh stays on tracking/payment
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('orderId', created.id);
      window.history.replaceState({}, '', nextUrl.toString());

      setPaymentLoading(true);
      const pay = await createPayment(created.id);
      setPayment(pay);
      setStep('PAYMENT');
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Could not create print order.');
    } finally {
      setIsCreatingOrder(false);
      setPaymentLoading(false);
    }
  };

  // Ensure payment record is loaded if user returned via ?orderId=...
  useEffect(() => {
    if (step === 'PAYMENT' && order && !payment && !paymentLoading) {
      setPaymentLoading(true);
      createPayment(order.id)
        .then(setPayment)
        .catch((err) => setPaymentError(err instanceof Error ? err.message : 'Payment init failed'))
        .finally(() => setPaymentLoading(false));
    }
  }, [step, order, payment, paymentLoading]);

  const handleSimulateMockPayment = async (outcome: 'SUCCESS' | 'FAILED') => {
    if (!order) return;
    setPaymentLoading(true);
    setPaymentError(null);
    try {
      const res = await simulateMockPayment(order.id, outcome);
      const latest = await fetchOrderStatus(order.id);
      setTracking(latest);
      setOrder(latest.order);
      if (res.paymentStatus === 'VERIFIED') {
        setStep('TRACKING');
      } else {
        setPaymentError('Payment failed. Please try again.');
      }
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Payment simulation failed.');
    } finally {
      setPaymentLoading(false);
    }
  };

  const resetForNewOrder = () => {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete('orderId');
    window.history.replaceState({}, '', nextUrl.toString());

    setSelectedFile(null);
    setUploadResult(null);
    setUploadProgress(0);
    setUploadError(null);
    setEstimate(null);
    setOrder(null);
    setPayment(null);
    setTracking(null);
    setOrderError(null);
    setPaymentError(null);
    setStep('UPLOAD');
  };

  const currency = shopInfo?.settings.currency || order?.currency || 'INR';
  const currSymbol = currencySymbol(currency);

  const selectedPrinter = useMemo(() => {
    if (estimate?.assignedPrinter) return estimate.assignedPrinter;
    return shopInfo?.printers.find((p) => p.type === colourMode && p.isActive) || null;
  }, [estimate?.assignedPrinter, shopInfo?.printers, colourMode]);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-slate-900">SmartPrint</div>
              <div className="text-xs text-slate-500">
                {shopInfo?.settings.shopName || 'Self-Service Printing'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {shopInfo && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border ${
                  shopInfo.shopOnline
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-200 bg-amber-50 text-amber-700'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    shopInfo.shopOnline ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {shopInfo.shopOnline ? 'Printers Online' : 'Shop Offline'}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 pb-24">
        {shopLoadError && (
          <div className="mb-4 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <div className="font-medium">Connection issue</div>
              <p className="text-rose-700">{shopLoadError}</p>
            </div>
          </div>
        )}

        {shopInfo && !shopInfo.shopOnline && (
          <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              The shop counter PC is currently offline. You can still configure your order, or check with the shopkeeper before paying.
            </div>
          </div>
        )}

        {/* PAGE 1: HOME / UPLOAD */}
        {step === 'UPLOAD' && (
          <div className="space-y-6">
            <div className="space-y-2 pt-2">
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
                Print your documents, without waiting in line.
              </h1>
              <p className="text-sm sm:text-base text-slate-600">
                Upload your PDF, pick colour or black & white, pay via UPI, and collect your prints directly from the counter.
              </p>
            </div>

            {/* Drag-and-drop Upload Card */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) handleFileUpload(dropped);
              }}
              className={`rounded-2xl border-2 border-dashed bg-white p-6 sm:p-10 text-center transition-colors ${
                isDragging
                  ? 'border-slate-900 bg-slate-50'
                  : 'border-slate-300 hover:border-slate-400'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload(f);
                  e.target.value = '';
                }}
              />

              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
                {isUploading ? (
                  <Loader2 className="h-7 w-7 animate-spin text-slate-900" />
                ) : (
                  <UploadCloud className="h-7 w-7" />
                )}
              </div>

              <h2 className="text-base font-semibold text-slate-900">
                {isUploading ? 'Uploading & inspecting PDF...' : 'Tap or drag your PDF here'}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-500">
                PDF format only • Max {shopInfo?.settings.maximumFileSize ?? 25} MB • Auto-deleted after{' '}
                24 hours
              </p>

              {isUploading ? (
                <div className="mx-auto mt-5 max-w-xs">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full bg-slate-900 transition-all duration-200"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                  <div className="mt-1.5 text-xs font-medium text-slate-600">{uploadProgress}%</div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-5 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white shadow-sm hover:bg-slate-800 active:scale-[0.99] transition"
                >
                  <FileText className="h-4 w-4" />
                  Browse PDF File
                </button>
              )}

              {uploadError && (
                <div className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{uploadError}</span>
                </div>
              )}
            </div>

            {/* Pricing Preview & 3-Step Guide */}
            {shopInfo && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-xs text-slate-500">B/W Single</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900">
                    {currSymbol}
                    {shopInfo.settings.bwSingleSidePrice}
                    <span className="text-xs font-normal text-slate-500">/pg</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-xs text-slate-500">B/W Double</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900">
                    {currSymbol}
                    {shopInfo.settings.bwDoubleSidePrice}
                    <span className="text-xs font-normal text-slate-500">/pg</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-xs text-slate-500">Colour Single</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900">
                    {currSymbol}
                    {shopInfo.settings.colourSingleSidePrice}
                    <span className="text-xs font-normal text-slate-500">/pg</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-xs text-slate-500">Colour Double</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900">
                    {currSymbol}
                    {shopInfo.settings.colourDoubleSidePrice}
                    <span className="text-xs font-normal text-slate-500">/pg</span>
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                How SmartPrint works
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
                    1
                  </span>
                  <div className="text-sm text-slate-600">
                    <span className="font-medium text-slate-900">Upload & Preview</span> — Select pages, copies, and B/W or Colour.
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
                    2
                  </span>
                  <div className="text-sm text-slate-600">
                    <span className="font-medium text-slate-900">Pay via UPI</span> — Scan QR or pay directly from your UPI app.
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
                    3
                  </span>
                  <div className="text-sm text-slate-600">
                    <span className="font-medium text-slate-900">Auto Print</span> — Printer starts automatically after payment verification.
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PAGE 2: DOCUMENT PREVIEW & CONFIGURATION */}
        {step === 'CONFIGURE' && uploadResult && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={resetForNewOrder}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-4 w-4" />
                Change PDF
              </button>
              <span className="text-xs font-medium text-slate-500">Step 2 of 4 • Print Settings</span>
            </div>

            {/* File Metadata Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900">
                  {uploadResult.documentName}
                </div>
                <div className="text-xs text-slate-500">
                  {uploadResult.totalPages} {uploadResult.totalPages === 1 ? 'page' : 'pages'} •{' '}
                  {formatBytes(uploadResult.fileSizeBytes)}
                </div>
              </div>
              {selectedPrinter && (
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                  <Printer className="h-3.5 w-3.5" />
                  {selectedPrinter.name}
                </div>
              )}
            </div>

            <div className="grid gap-5 md:grid-cols-12">
              {/* PDF Preview Column */}
              <div className="md:col-span-5">
                {selectedFile && (
                  <PdfPreview
                    file={selectedFile}
                    colourMode={colourMode}
                    selectedPages={localPageValidation.pages}
                  />
                )}
              </div>

              {/* Configuration Controls Column */}
              <div className="space-y-4 md:col-span-7">
                {/* Colour Mode */}
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Colour Mode
                  </label>
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setColourMode('BW')}
                      className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                        colourMode === 'BW'
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <span className="text-sm font-semibold">Black & White</span>
                      <span
                        className={`mt-0.5 text-xs ${
                          colourMode === 'BW' ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        From {currSymbol}
                        {shopInfo?.settings.bwDoubleSidePrice || '1.50'}/pg
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setColourMode('COLOUR')}
                      className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                        colourMode === 'COLOUR'
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                        <Sparkles className="h-3.5 w-3.5" />
                        Colour
                      </span>
                      <span
                        className={`mt-0.5 text-xs ${
                          colourMode === 'COLOUR' ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        From {currSymbol}
                        {shopInfo?.settings.colourDoubleSidePrice || '8.00'}/pg
                      </span>
                    </button>
                  </div>
                </div>

                {/* Printing Sides */}
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Printing Sides
                  </label>
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSides('SINGLE')}
                      className={`rounded-xl border p-3 text-left transition ${
                        sides === 'SINGLE'
                          ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-sm font-semibold text-slate-900">Single-sided</div>
                      <div className="text-xs text-slate-500">One side per sheet</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSides('DOUBLE')}
                      className={`rounded-xl border p-3 text-left transition ${
                        sides === 'DOUBLE'
                          ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-sm font-semibold text-slate-900">Double-sided</div>
                      <div className="text-xs text-slate-500">Front & back (saves paper)</div>
                    </button>
                  </div>
                </div>

                {/* Pages Selection */}
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Pages to Print
                  </label>
                  <div className="mt-2.5 grid grid-cols-4 gap-2">
                    {(['ALL', 'ODD', 'EVEN', 'CUSTOM'] as PageSelectionMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        disabled={mode === 'EVEN' && uploadResult.totalPages < 2}
                        onClick={() => setPageMode(mode)}
                        className={`rounded-lg border py-2 text-xs font-medium transition disabled:opacity-40 ${
                          pageMode === mode
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {mode === 'ALL'
                          ? 'All'
                          : mode === 'ODD'
                            ? 'Odd'
                            : mode === 'EVEN'
                              ? 'Even'
                              : 'Custom'}
                      </button>
                    ))}
                  </div>

                  {pageMode === 'CUSTOM' && (
                    <div className="mt-3">
                      <input
                        type="text"
                        value={customPageRange}
                        onChange={(e) => setCustomPageRange(e.target.value)}
                        placeholder="e.g. 1-5, 8, 10-15"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                      <p className="mt-1 text-xs text-slate-500">
                        Enter pages between 1 and {uploadResult.totalPages} (e.g. 1-3, 5).
                      </p>
                    </div>
                  )}

                  {!localPageValidation.valid && (
                    <p className="mt-2 text-xs font-medium text-rose-600">
                      {localPageValidation.error}
                    </p>
                  )}
                </div>

                {/* Copies & Paper Size */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Copies
                    </label>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.max(1, c - 1))}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-lg font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        -
                      </button>
                      <span className="text-lg font-semibold text-slate-900">{copies}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCopies((c) =>
                            Math.min(shopInfo?.settings.maximumCopies ?? 50, c + 1)
                          )
                        }
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-lg font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Paper Size
                    </label>
                    <select
                      value={paperSize}
                      onChange={(e) => setPaperSize(e.target.value as PaperSize)}
                      className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="A4">A4 (Standard)</option>
                      <option value="LETTER">Letter</option>
                      <option value="A3">A3</option>
                    </select>
                  </div>
                </div>

                {estimateError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
                    {estimateError}
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Bottom Price Bar */}
            <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 backdrop-blur">
              <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3.5">
                <div>
                  <div className="text-xs text-slate-500">
                    {estimate
                      ? `${estimate.totalPrintablePages} pages • ${estimate.totalSheets} sheets`
                      : 'Calculating...'}
                  </div>
                  <div className="text-xl font-bold text-slate-900">
                    {estimateLoading ? (
                      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500">
                        <Loader2 className="h-4 w-4 animate-spin" /> Updating price...
                      </span>
                    ) : estimate ? (
                      `${currSymbol}${estimate.finalPrice}`
                    ) : (
                      '--'
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!estimate || estimateLoading || !localPageValidation.valid}
                  onClick={() => setStep('SUMMARY')}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 disabled:opacity-40"
                >
                  Review Summary
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PAGE 3: ORDER SUMMARY */}
        {step === 'SUMMARY' && uploadResult && estimate && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep('CONFIGURE')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-4 w-4" />
                Edit Print Settings
              </button>
              <span className="text-xs font-medium text-slate-500">Step 3 of 4 • Order Summary</span>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">Confirm your print job</h2>
                  <p className="text-sm text-slate-500">
                    Price is verified by the SmartPrint server before payment.
                  </p>
                </div>
                <Layers className="h-6 w-6 text-slate-400" />
              </div>

              <dl className="divide-y divide-slate-100 text-sm">
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Document</dt>
                  <dd className="font-medium text-slate-900 truncate max-w-[220px]">
                    {uploadResult.documentName}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Selected Pages</dt>
                  <dd className="font-medium text-slate-900">
                    {effectivePageSelection} ({estimate.selectedPagesCount} of{' '}
                    {uploadResult.totalPages} pages)
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Assigned Printer</dt>
                  <dd className="font-medium text-slate-900">
                    {estimate.assignedPrinter?.name || 'Auto-assigned'}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Colour Mode</dt>
                  <dd className="font-medium text-slate-900">
                    {colourMode === 'COLOUR' ? 'Colour' : 'Black & White'}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Sides & Paper</dt>
                  <dd className="font-medium text-slate-900">
                    {sides === 'DOUBLE' ? 'Double-sided' : 'Single-sided'} • {paperSize}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Copies</dt>
                  <dd className="font-medium text-slate-900">{copies}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Total Printable Pages</dt>
                  <dd className="font-medium text-slate-900">{estimate.totalPrintablePages}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-500">Estimated Physical Sheets</dt>
                  <dd className="font-medium text-slate-900">{estimate.totalSheets} sheets</dd>
                </div>
              </dl>

              <div className="rounded-xl bg-slate-50 p-4 flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Total Payable
                  </div>
                  {estimate.minimumOrderApplied && (
                    <div className="text-xs text-slate-500">Minimum order charge applied</div>
                  )}
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {currSymbol}
                  {estimate.finalPrice}
                </div>
              </div>

              {orderError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                  {orderError}
                </div>
              )}

              <button
                type="button"
                disabled={isCreatingOrder}
                onClick={handleCreateOrderAndGoToPayment}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 disabled:opacity-50"
              >
                {isCreatingOrder ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Creating Secure Order...
                  </>
                ) : (
                  <>
                    <CreditCard className="h-4 w-4" /> Proceed to Payment ({currSymbol}
                    {estimate.finalPrice})
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* PAGE 4: PAYMENT */}
        {step === 'PAYMENT' && order && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-slate-900">Order {order.orderNumber}</div>
              <span className="text-xs font-medium text-slate-500">Step 4 of 4 • UPI Payment</span>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-5">
              <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                Verified UPI Checkout
              </div>

              <div>
                <div className="text-xs text-slate-500">Amount to Pay</div>
                <div className="mt-1 text-3xl font-bold text-slate-900">
                  {currSymbol}
                  {order.price}
                </div>
              </div>

              {paymentLoading && !payment ? (
                <div className="py-10 flex flex-col items-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-6 w-6 animate-spin text-slate-900" />
                  Generating dynamic UPI QR code...
                </div>
              ) : payment ? (
                <>
                  <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <QRCodeSVG value={payment.qrPayload || payment.upiUri || order.orderNumber} size={200} />
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs text-slate-500">
                      Ref: <span className="font-mono text-slate-700">{payment.transactionReference}</span>
                    </div>

                    <div className="flex flex-wrap justify-center gap-2.5 pt-1">
                      {payment.upiUri && (
                        <a
                          href={payment.upiUri}
                          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
                        >
                          <QrCode className="h-4 w-4" />
                          Open UPI App
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (payment.upiUri) {
                            navigator.clipboard?.writeText(payment.upiUri);
                            setCopiedUpi(true);
                            setTimeout(() => setCopiedUpi(false), 2000);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Copy className="h-4 w-4" />
                        {copiedUpi ? 'Copied URI' : 'Copy UPI Link'}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
                    <Clock className="h-4 w-4 text-slate-500" />
                    Waiting for server payment webhook confirmation. Printing begins automatically once verified.
                  </div>

                  {/* Development / Mock Provider Test Controls */}
                  {payment.provider === 'mock' && (
                    <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/70 p-4 text-left space-y-2.5">
                      <div className="text-xs font-semibold uppercase tracking-wider text-amber-800">
                        Development Mode — Mock Payment Provider
                      </div>
                      <p className="text-xs text-amber-800">
                        Trigger a cryptographically signed webhook callback on the backend to verify payment and release the print job.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={paymentLoading}
                          onClick={() => handleSimulateMockPayment('SUCCESS')}
                          className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Simulate Payment Success
                        </button>
                        <button
                          type="button"
                          disabled={paymentLoading}
                          onClick={() => handleSimulateMockPayment('FAILED')}
                          className="rounded-lg border border-rose-300 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          Simulate Payment Failure
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : null}

              {paymentError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                  {paymentError}
                </div>
              )}
            </div>
          </div>
        )}

        {/* PAGE 5: ORDER TRACKING */}
        {step === 'TRACKING' && order && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                    Order Tracking
                  </div>
                  <h2 className="mt-1 text-xl font-bold text-slate-900">{order.orderNumber}</h2>
                  <p className="text-sm text-slate-500">{order.documentName}</p>
                </div>

                <div className="flex flex-col items-end gap-1">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      order.printStatus === 'COMPLETED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : order.printStatus === 'FAILED' || order.printStatus === 'CANCELLED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-indigo-100 text-indigo-800'
                    }`}
                  >
                    {order.printStatus.replace(/_/g, ' ')}
                  </span>
                  <span className="text-xs text-slate-500">
                    Payment: {order.paymentStatus}
                  </span>
                </div>
              </div>

              {tracking && !tracking.shopOnline && order.printStatus !== 'COMPLETED' && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    The shop desktop agent appears temporarily offline. Your paid job is safely queued and will print as soon as the counter PC reconnects.
                  </span>
                </div>
              )}

              {tracking?.latestError && order.printStatus === 'FAILED' && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <div className="font-semibold">Printer reported an issue</div>
                    <div className="text-xs mt-0.5">{tracking.latestError}</div>
                  </div>
                </div>
              )}

              {/* Live Stepper */}
              <div className="space-y-3">
                {PRINT_STATUS_STEPS.map((st, idx) => {
                  const statusOrder = ['AWAITING_PAYMENT', 'QUEUED', 'PROCESSING', 'PRINTING', 'COMPLETED'];
                  const currentIdx = statusOrder.indexOf(
                    order.printStatus === 'PAYMENT_VERIFIED' ? 'QUEUED' : order.printStatus
                  );
                  const isDone = currentIdx > idx || order.printStatus === 'COMPLETED';
                  const isActive = currentIdx === idx && order.printStatus !== 'COMPLETED';

                  return (
                    <div key={st.key} className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                          isDone
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : isActive
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-400'
                        }`}
                      >
                        {isDone ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : isActive ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <span className="text-[11px] font-semibold">{idx + 1}</span>
                        )}
                      </div>
                      <div>
                        <div
                          className={`text-sm font-medium ${
                            isDone || isActive ? 'text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          {st.label}
                        </div>
                        <div className="text-xs text-slate-500">{st.desc}</div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Order Configuration Summary */}
              <div className="rounded-xl bg-slate-50 p-4 text-xs text-slate-600 grid grid-cols-2 gap-y-2">
                <div>
                  Printer: <span className="font-medium text-slate-900">{order.printerName || 'Assigned'}</span>
                </div>
                <div>
                  Mode:{' '}
                  <span className="font-medium text-slate-900">
                    {order.colourMode === 'COLOUR' ? 'Colour' : 'B/W'} •{' '}
                    {order.sides === 'DOUBLE' ? 'Double' : 'Single'}
                  </span>
                </div>
                <div>
                  Pages: <span className="font-medium text-slate-900">{order.selectedPages}</span>
                </div>
                <div>
                  Copies: <span className="font-medium text-slate-900">{order.copies}</span> ({order.totalSheets} sheets)
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => fetchOrderStatus(order.id).then((r) => {
                    setTracking(r);
                    setOrder(r.order);
                  })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-4 w-4" />
                  Refresh Status
                </button>
                <button
                  type="button"
                  onClick={resetForNewOrder}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
                >
                  Print Another Document
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
