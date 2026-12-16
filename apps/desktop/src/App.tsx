import {
  PaperSize,
  PaymentDTO,
  PrinterDTO,
  ShopSettingsDTO,
} from '@smartprint/shared';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  CreditCard,
  DollarSign,
  FileText,
  Layers,
  LayoutDashboard,
  ListOrdered,
  Loader2,
  LogOut,
  Play,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Terminal,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { AdminApiClient, AdminOrderRow, DashboardResponse } from './api/adminClient';
import { AgentRuntimeState, DesktopConfig, LocalInstalledPrinter, LocalLedgerEntry } from './vite-env';

type NavPage =
  | 'DASHBOARD'
  | 'QUEUE'
  | 'ORDERS'
  | 'PRINTERS'
  | 'PRICING'
  | 'PAYMENTS'
  | 'REPORTS'
  | 'SETTINGS';

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'DASHBOARD', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'QUEUE', label: 'Live Print Queue', icon: Layers },
  { id: 'ORDERS', label: 'Orders', icon: ListOrdered },
  { id: 'PRINTERS', label: 'Printers', icon: Printer },
  { id: 'PRICING', label: 'Pricing', icon: DollarSign },
  { id: 'PAYMENTS', label: 'Payments', icon: CreditCard },
  { id: 'REPORTS', label: 'Reports', icon: BarChart3 },
  { id: 'SETTINGS', label: 'Settings', icon: Settings },
];

function badgeClass(status: string): string {
  switch (status) {
    case 'COMPLETED':
    case 'VERIFIED':
    case 'ONLINE':
    case 'READY':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'FAILED':
    case 'CANCELLED':
    case 'OFFLINE':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'PRINTING':
    case 'PROCESSING':
    case 'QUEUED':
    case 'PENDING':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export default function App() {
  const [page, setPage] = useState<NavPage>('DASHBOARD');
  const [desktopConfig, setDesktopConfig] = useState<DesktopConfig | null>(null);
  const [agentState, setAgentState] = useState<AgentRuntimeState | null>(null);
  const [localLedger, setLocalLedger] = useState<LocalLedgerEntry[]>([]);
  const [installedPrinters, setInstalledPrinters] = useState<LocalInstalledPrinter[]>([]);

  // Auth & Wizard
  const [cloudUrl, setCloudUrl] = useState('http://localhost:4000');
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('sp_admin_token'));
  const [adminInfo, setAdminInfo] = useState<{ email: string; shopId: string; shopName: string } | null>(() => {
    const raw = localStorage.getItem('sp_admin_info');
    return raw ? JSON.parse(raw) : null;
  });
  const [loginEmail, setLoginEmail] = useState('shopkeeper@smartprint.local');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  const [showSetupWizard, setShowSetupWizard] = useState(false);
  const [wizardBootstrapToken, setWizardBootstrapToken] = useState('dev_only_agent_bootstrap_token_replace_in_prod');
  const [wizardDeviceName, setWizardDeviceName] = useState('Shop Counter PC');
  const [wizardDeviceId, setWizardDeviceId] = useState('WIN-COUNTER-01');
  const [wizardMsg, setWizardMsg] = useState<string | null>(null);

  // Cloud data
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [printers, setPrinters] = useState<PrinterDTO[]>([]);
  const [settings, setSettings] = useState<ShopSettingsDTO | null>(null);
  const [payments, setPayments] = useState<PaymentDTO[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Filters
  const [orderSearch, setOrderSearch] = useState('');
  const [filterPayment, setFilterPayment] = useState('');
  const [filterPrint, setFilterPrint] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');

  // Modals / dialogs
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<AdminOrderRow | null>(null);
  const [resumeDialog, setResumeDialog] = useState<{
    order: AdminOrderRow;
    resumeFromPage: number;
    resumeFromCopy: number;
    error: string | null;
    busy: boolean;
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Printer add/edit form
  const [showAddPrinter, setShowAddPrinter] = useState(false);
  const [newPrinterName, setNewPrinterName] = useState('');
  const [newPrinterType, setNewPrinterType] = useState<'BW' | 'COLOUR'>('BW');
  const [newPrinterQueue, setNewPrinterQueue] = useState('');
  const [newPrinterIp, setNewPrinterIp] = useState('192.168.1.51');
  const [newPrinterDuplex, setNewPrinterDuplex] = useState(true);
  const [newPrinterSizes, setNewPrinterSizes] = useState<PaperSize[]>(['A4']);

  const api = useMemo(() => new AdminApiClient(cloudUrl, token), [cloudUrl, token]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  // Load Electron IPC state on boot
  useEffect(() => {
    const ipc = window.smartprintDesktop;
    if (!ipc) return;

    ipc.getConfig().then((cfg) => {
      setDesktopConfig(cfg);
      setCloudUrl(cfg.cloudUrl);
      setWizardDeviceName(cfg.deviceName);
      setWizardDeviceId(cfg.deviceIdentifier);
      if (!cfg.setupCompleted) {
        setShowSetupWizard(true);
      }
    });
    ipc.getAgentState().then(setAgentState);
    ipc.getLocalLedger().then(setLocalLedger);
    ipc.listInstalledPrinters().then((list) => setInstalledPrinters(list || []));

    const unsub = ipc.onAgentStateChanged((state) => {
      setAgentState(state);
      ipc.getLocalLedger().then(setLocalLedger);
    });
    return unsub;
  }, []);

  const refreshCloudData = useCallback(async () => {
    if (!token) return;
    try {
      const [dashRes, ordRes, prnRes, setRes, payRes] = await Promise.all([
        api.getDashboard(),
        api.listOrders({
          search: orderSearch,
          paymentStatus: filterPayment,
          printStatus: filterPrint,
          dateFrom: filterDateFrom,
          dateTo: filterDateTo,
        }),
        api.listPrinters(),
        api.getSettings(),
        api.listPayments(),
      ]);
      setDashboard(dashRes);
      setOrders(ordRes.orders);
      setPrinters(prnRes.printers);
      setSettings(setRes.settings);
      setPayments(payRes.payments);
      setDataError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load shop data';
      setDataError(msg);
      if (msg.toLowerCase().includes('unauthorized') || msg.toLowerCase().includes('token')) {
        setToken(null);
        localStorage.removeItem('sp_admin_token');
      }
    }
  }, [api, token, orderSearch, filterPayment, filterPrint, filterDateFrom, filterDateTo]);

  useEffect(() => {
    refreshCloudData();
  }, [refreshCloudData]);

  // Real-time Socket.IO dashboard subscription
  useEffect(() => {
    if (!token || !adminInfo?.shopId) return;
    const socket: Socket = io(cloudUrl, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      socket.emit('subscribe:shop', adminInfo.shopId);
    });
    socket.on('dashboard:refresh', () => {
      refreshCloudData();
    });
    socket.on('order:status_updated', () => {
      refreshCloudData();
    });
    return () => {
      socket.disconnect();
    };
  }, [token, adminInfo?.shopId, cloudUrl, refreshCloudData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError(null);
    try {
      const client = new AdminApiClient(cloudUrl);
      const res = await client.login(loginEmail, loginPassword, desktopConfig?.shopSlug || 'default');
      setToken(res.token);
      setAdminInfo({ email: res.admin.email, shopId: res.admin.shopId, shopName: res.admin.shopName });
      localStorage.setItem('sp_admin_token', res.token);
      localStorage.setItem('sp_admin_info', JSON.stringify(res.admin));
      if (window.smartprintDesktop) {
        await window.smartprintDesktop.updateConfig({ cloudUrl });
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    setToken(null);
    setAdminInfo(null);
    localStorage.removeItem('sp_admin_token');
    localStorage.removeItem('sp_admin_info');
  };

  const handleRegisterAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setWizardMsg(null);
    if (!window.smartprintDesktop) {
      setWizardMsg('Agent IPC only runs inside the Electron desktop shell.');
      return;
    }
    try {
      const res = await window.smartprintDesktop.registerAgent({
        cloudUrl,
        shopSlug: desktopConfig?.shopSlug || 'default',
        bootstrapToken: wizardBootstrapToken,
        deviceName: wizardDeviceName,
        deviceIdentifier: wizardDeviceId,
      });
      const updatedCfg = await window.smartprintDesktop.getConfig();
      setDesktopConfig(updatedCfg);
      setShowSetupWizard(false);
      showToast(`Agent registered (${res.agentId})`);
    } catch (err) {
      setWizardMsg(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  if (!token) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900">SmartPrint Desktop</h1>
              <p className="text-xs text-slate-500">Shopkeeper Control Panel</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cloud Backend URL</label>
              <input
                type="url"
                value={cloudUrl}
                onChange={(e) => setCloudUrl(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Admin Email</label>
              <input
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
              <input
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                required
                placeholder="Enter shopkeeper password"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            {loginError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {loginLoading ? 'Signing in...' : 'Sign In to Dashboard'}
            </button>
          </form>

          {window.smartprintDesktop && (
            <div className="mt-5 border-t border-slate-100 pt-4 flex items-center justify-between text-xs">
              <span className="text-slate-600">
                Print Agent:{' '}
                <strong className={agentState?.cloudConnected ? 'text-emerald-700' : 'text-amber-700'}>
                  {agentState?.cloudConnected
                    ? 'Online'
                    : agentState?.registered
                      ? 'Connecting...'
                      : 'Not Registered'}
                </strong>
              </span>
              {!agentState?.registered && (
                <span className="text-slate-500">Sign in to complete Setup Wizard</span>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const currency = dashboard?.overview.currency === 'INR' ? '₹' : `${dashboard?.overview.currency || 'INR'} `;
  const liveQueueOrders = orders.filter((o) =>
    ['QUEUED', 'PROCESSING', 'PRINTING', 'FAILED', 'COMPLETED'].includes(o.printStatus)
  );

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 border-r border-slate-200 bg-white flex flex-col">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Printer className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-900">SmartPrint</div>
            <div className="truncate text-xs text-slate-500">{adminInfo?.shopName || 'Shopkeeper'}</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPage(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Agent Connection Footer */}
        <div className="border-t border-slate-200 p-4 space-y-3">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">Local Print Agent</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                  agentState?.cloudConnected
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                {agentState?.cloudConnected ? (
                  <>
                    <Wifi className="h-3 w-3" /> Connected
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3 w-3" /> Offline
                  </>
                )}
              </span>
            </div>
            <div className="text-slate-500 truncate">
              Mode: {desktopConfig?.printerMode === 'windows' ? 'Windows Spooler' : 'Mock Adapter'}
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">
            {NAV_ITEMS.find((i) => i.id === page)?.label}
          </h2>
          <div className="flex items-center gap-2.5">
            {window.smartprintDesktop && (
              <button
                type="button"
                onClick={() => window.smartprintDesktop?.triggerPoll().then(() => showToast('Polled cloud print queue'))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Play className="h-3.5 w-3.5" /> Sync Queue
              </button>
            )}
            <button
              type="button"
              onClick={refreshCloudData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          {window.smartprintDesktop && desktopConfig?.printerMode === 'mock' && (page === 'PRINTERS' || page === 'QUEUE') && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  <strong>Mock Printer Mode is active:</strong> jobs are simulated in memory and not sent to Windows printers (like <em>Microsoft Print to PDF</em> or Wi-Fi printers).
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const updated = await window.smartprintDesktop?.updateConfig({ printerMode: 'windows' });
                  if (updated) setDesktopConfig(updated);
                  const list = await window.smartprintDesktop?.listInstalledPrinters();
                  if (list) setInstalledPrinters(list);
                  showToast('Switched to Windows Print Spooler mode');
                }}
                className="rounded-lg bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800"
              >
                Switch to Windows Spooler
              </button>
            </div>
          )}

          {toast && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">
              {toast}
            </div>
          )}

          {dataError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              {dataError}
            </div>
          )}

          {/* 1. DASHBOARD */}
          {page === 'DASHBOARD' && dashboard && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="Today's Orders" value={String(dashboard.overview.todayOrders)} icon={FileText} />
                <StatCard
                  label="Today's Revenue"
                  value={`${currency}${dashboard.overview.todayRevenue}`}
                  icon={DollarSign}
                />
                <StatCard
                  label="Pending / Active Jobs"
                  value={String(dashboard.overview.pendingPrintJobs)}
                  icon={Activity}
                />
                <StatCard
                  label="Completed Jobs"
                  value={String(dashboard.overview.completedJobs)}
                  icon={CheckCircle2}
                />
                <StatCard label="Failed Jobs" value={String(dashboard.overview.failedJobs)} icon={AlertTriangle} />
                <StatCard
                  label="Connected Printers"
                  value={`${dashboard.overview.connectedPrinters} / ${dashboard.overview.totalPrinters}`}
                  icon={Printer}
                />
                <StatCard
                  label="Cloud Agent Status"
                  value={dashboard.overview.agentOnline ? 'Online' : 'Offline'}
                  icon={dashboard.overview.agentOnline ? Wifi : WifiOff}
                />
                <StatCard
                  label="Total Printed Pages"
                  value={String(dashboard.reports.totalPrintedPages)}
                  icon={Layers}
                />
              </div>

              {/* 7-day Revenue Chart + Recent Activity */}
              <div className="grid lg:grid-cols-12 gap-5">
                <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">7-Day Revenue Trend</h3>
                  <div className="mt-5 flex items-end gap-3 h-44">
                    {dashboard.reports.dailySeries.map((day) => {
                      const maxVal = Math.max(
                        1,
                        ...dashboard.reports.dailySeries.map((d) => Number(d.revenue))
                      );
                      const pct = Math.max(6, Math.round((Number(day.revenue) / maxVal) * 100));
                      return (
                        <div key={day.date} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                          <div className="text-[11px] font-medium text-slate-600">
                            {currency}
                            {day.revenue}
                          </div>
                          <div className="w-full flex items-end justify-center h-28">
                            <div
                              className="w-full max-w-[36px] rounded-t-lg bg-slate-900 transition-all"
                              style={{ height: `${pct}%` }}
                            />
                          </div>
                          <div className="text-[10px] text-slate-500">{day.date.slice(5)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Recent Activity</h3>
                  {orders.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-500">No print orders yet.</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {orders.slice(0, 6).map((o) => (
                        <div key={o.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {o.orderNumber} • {o.documentName}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {o.colourMode} • {o.copies} copy • {currency}
                              {o.price}
                            </div>
                          </div>
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeClass(o.printStatus)}`}>
                            {o.printStatus}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. LIVE PRINT QUEUE */}
          {page === 'QUEUE' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Cloud & Shop Print Queue</h3>
                  <span className="text-xs text-slate-500">{liveQueueOrders.length} jobs</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 font-medium">Order ID</th>
                        <th className="px-4 py-3 font-medium">Document</th>
                        <th className="px-4 py-3 font-medium">Printer</th>
                        <th className="px-4 py-3 font-medium">Config</th>
                        <th className="px-4 py-3 font-medium">Payment</th>
                        <th className="px-4 py-3 font-medium">Print Status</th>
                        <th className="px-4 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {liveQueueOrders.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                            Queue is clear. Paid jobs will appear here automatically.
                          </td>
                        </tr>
                      ) : (
                        liveQueueOrders.map((o) => (
                          <tr key={o.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3 font-mono font-medium text-slate-900">{o.orderNumber}</td>
                            <td className="px-4 py-3 max-w-[180px] truncate text-slate-700">{o.documentName}</td>
                            <td className="px-4 py-3 text-slate-600">{o.printerName || '--'}</td>
                            <td className="px-4 py-3 text-slate-600">
                              {o.colourMode} • {o.sides} • {o.copies}x ({o.selectedPages})
                            </td>
                            <td className="px-4 py-3">
                              <span className={`rounded-full border px-2 py-0.5 font-medium ${badgeClass(o.paymentStatus)}`}>
                                {o.paymentStatus}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span className={`rounded-full border px-2 py-0.5 font-medium ${badgeClass(o.printStatus)}`}>
                                {o.printStatus}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setSelectedOrderDetail(o)}
                                className="rounded-lg border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                              >
                                Details
                              </button>
                              {o.printStatus === 'FAILED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    api.retryOrder(o.id).then(() => {
                                      showToast(`Retrying ${o.orderNumber}`);
                                      refreshCloudData();
                                    })
                                  }
                                  className="rounded-lg bg-indigo-600 px-2.5 py-1 text-white hover:bg-indigo-700"
                                >
                                  Retry
                                </button>
                              )}
                              {o.paymentStatus === 'VERIFIED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const printed = o.latestJob?.printedPagesCount ?? 0;
                                    const suggested = Math.min(o.totalPages, Math.max(1, printed + 1));
                                    setResumeDialog({
                                      order: o,
                                      resumeFromPage: suggested,
                                      resumeFromCopy: 1,
                                      error: null,
                                      busy: false,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-indigo-700 hover:bg-indigo-100"
                                >
                                  <Play className="h-3 w-3" /> Continue
                                </button>
                              )}
                              {o.paymentStatus === 'VERIFIED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDialog({
                                      title: 'Confirm Manual Reprint',
                                      message: `Are you sure you want to reprint "${o.documentName}" (${o.orderNumber})? This will send a fresh job to ${o.printerName || 'the printer'}.`,
                                      confirmLabel: 'Confirm Reprint',
                                      onConfirm: async () => {
                                        await api.reprintOrder(o.id);
                                        showToast(`Reprint queued for ${o.orderNumber}`);
                                        await refreshCloudData();
                                      },
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                                >
                                  <RotateCcw className="h-3 w-3" /> Reprint
                                </button>
                              )}
                              {['QUEUED', 'FAILED', 'AWAITING_PAYMENT'].includes(o.printStatus) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDialog({
                                      title: 'Cancel Order',
                                      message: `Cancel print order ${o.orderNumber}?`,
                                      confirmLabel: 'Cancel Order',
                                      onConfirm: async () => {
                                        await api.cancelOrder(o.id);
                                        showToast(`Cancelled ${o.orderNumber}`);
                                        await refreshCloudData();
                                      },
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-rose-700 hover:bg-rose-50"
                                >
                                  <XCircle className="h-3 w-3" /> Cancel
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Local Ledger (survives offline drops) */}
              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Local Desktop Job Ledger</h3>
                    <p className="text-xs text-slate-500">
                      Persisted locally on this counter PC to prevent duplicate printing and handle cloud outages.
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Order</th>
                        <th className="px-4 py-2.5 font-medium">Local Printer</th>
                        <th className="px-4 py-2.5 font-medium">Spooler ID</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 font-medium">Cloud Synced</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {localLedger.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                            No jobs processed by this desktop agent yet.
                          </td>
                        </tr>
                      ) : (
                        localLedger.map((entry) => (
                          <tr key={entry.jobId}>
                            <td className="px-4 py-2.5 font-medium text-slate-900">
                              {entry.orderNumber} ({entry.documentName})
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">{entry.printerName}</td>
                            <td className="px-4 py-2.5 font-mono text-slate-600">{entry.spoolerJobId || '--'}</td>
                            <td className="px-4 py-2.5">
                              <span className={`rounded-full border px-2 py-0.5 font-medium ${badgeClass(entry.status)}`}>
                                {entry.status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">
                              {entry.syncedToCloud ? 'Synced' : 'Pending Sync'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 3. ORDERS */}
          {page === 'ORDERS' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Search Order ID or document..."
                    className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <select
                  value={filterPayment}
                  onChange={(e) => setFilterPayment(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="">All Payment Statuses</option>
                  <option value="AWAITING_PAYMENT">Awaiting Payment</option>
                  <option value="PENDING">Pending</option>
                  <option value="VERIFIED">Verified</option>
                  <option value="FAILED">Failed</option>
                </select>
                <select
                  value={filterPrint}
                  onChange={(e) => setFilterPrint(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="">All Print Statuses</option>
                  <option value="AWAITING_PAYMENT">Awaiting Payment</option>
                  <option value="QUEUED">Queued</option>
                  <option value="PROCESSING">Processing</option>
                  <option value="PRINTING">Printing</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="FAILED">Failed</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
                <input
                  type="date"
                  value={filterDateFrom}
                  onChange={(e) => setFilterDateFrom(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
                <input
                  type="date"
                  value={filterDateTo}
                  onChange={(e) => setFilterDateTo(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Order ID</th>
                      <th className="px-4 py-3 font-medium">Document</th>
                      <th className="px-4 py-3 font-medium">Pages / Copies</th>
                      <th className="px-4 py-3 font-medium">Price</th>
                      <th className="px-4 py-3 font-medium">Payment</th>
                      <th className="px-4 py-3 font-medium">Print</th>
                      <th className="px-4 py-3 font-medium">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {orders.map((o) => (
                      <tr
                        key={o.id}
                        onClick={() => setSelectedOrderDetail(o)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-4 py-3 font-mono font-medium text-slate-900">{o.orderNumber}</td>
                        <td className="px-4 py-3 text-slate-700">{o.documentName}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {o.selectedPages} ({o.copies}x)
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {currency}
                          {o.price}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`rounded-full border px-2 py-0.5 font-medium ${badgeClass(o.paymentStatus)}`}>
                            {o.paymentStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`rounded-full border px-2 py-0.5 font-medium ${badgeClass(o.printStatus)}`}>
                            {o.printStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {new Date(o.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. PRINTERS */}
          {page === 'PRINTERS' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <p className="text-sm text-slate-600">
                  Configure Wi-Fi printers, map Windows print queues, test connectivity, and send test pages.
                </p>
                <button
                  type="button"
                  onClick={() => setShowAddPrinter((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Plus className="h-4 w-4" /> Add Printer
                </button>
              </div>

              {showAddPrinter && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await api.createPrinter({
                      name: newPrinterName,
                      type: newPrinterType,
                      localPrinterName: newPrinterQueue || newPrinterName,
                      ipAddress: newPrinterIp,
                      connectionType: 'WIFI',
                      capabilities: {
                        supportsColour: newPrinterType === 'COLOUR',
                        supportsDuplex: newPrinterDuplex,
                        supportedPaperSizes: newPrinterSizes,
                      },
                      isActive: true,
                    });
                    setShowAddPrinter(false);
                    setNewPrinterName('');
                    showToast('Added printer');
                    refreshCloudData();
                  }}
                  className="rounded-2xl border border-slate-200 bg-white p-5 grid sm:grid-cols-2 gap-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
                    <input
                      required
                      value={newPrinterName}
                      onChange={(e) => setNewPrinterName(e.target.value)}
                      placeholder="e.g. Canon Colour Wi-Fi"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Printer Type</label>
                    <select
                      value={newPrinterType}
                      onChange={(e) => setNewPrinterType(e.target.value as 'BW' | 'COLOUR')}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    >
                      <option value="BW">Black & White</option>
                      <option value="COLOUR">Colour</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Windows Printer Queue
                    </label>
                    {installedPrinters.length > 0 ? (
                      <select
                        value={newPrinterQueue}
                        onChange={(e) => setNewPrinterQueue(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      >
                        <option value="">Select installed Windows queue...</option>
                        {installedPrinters.map((ip) => (
                          <option key={ip.name} value={ip.name}>
                            {ip.name} ({ip.portName})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        required
                        value={newPrinterQueue}
                        onChange={(e) => setNewPrinterQueue(e.target.value)}
                        placeholder="Exact Windows Printer Name"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Local IP Address</label>
                    <input
                      required
                      value={newPrinterIp}
                      onChange={(e) => setNewPrinterIp(e.target.value)}
                      placeholder="192.168.1.52"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={newPrinterDuplex}
                        onChange={(e) => setNewPrinterDuplex(e.target.checked)}
                      />
                      Supports Duplex
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={newPrinterSizes.includes('A3')}
                        onChange={(e) =>
                          setNewPrinterSizes(e.target.checked ? ['A4', 'A3', 'LETTER'] : ['A4'])
                        }
                      />
                      Supports A3 + Letter
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddPrinter(false)}
                      className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
                    >
                      Save Printer
                    </button>
                  </div>
                </form>
              )}

              <div className="grid md:grid-cols-2 gap-4">
                {printers.map((p) => (
                  <PrinterCard
                    key={p.id}
                    printer={p}
                    installedPrinters={installedPrinters}
                    onUpdate={async (patch) => {
                      await api.updatePrinter(p.id, patch);
                      showToast(`Updated ${p.name}`);
                      refreshCloudData();
                    }}
                    onTestConnectivity={async () => {
                      if (!window.smartprintDesktop) {
                        showToast('Connectivity check requires desktop Electron shell');
                        return;
                      }
                      const res = await window.smartprintDesktop.testPrinterConnectivity(
                        p.localPrinterName,
                        p.ipAddress
                      );
                      showToast(res.details);
                    }}
                    onPrintTestPage={async () => {
                      if (!window.smartprintDesktop) {
                        showToast('Test print requires desktop Electron shell');
                        return;
                      }
                      const res = await window.smartprintDesktop.printTestPage(p.localPrinterName);
                      showToast(`Test page sent (Spool ID: ${res.spoolerJobId})`);
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          {/* 5. PRICING */}
          {page === 'PRICING' && settings && (
            <PricingForm
              settings={settings}
              onSave={async (patch) => {
                await api.updateSettings(patch);
                showToast('Pricing & limits saved');
                refreshCloudData();
              }}
            />
          )}

          {/* 6. PAYMENTS */}
          {page === 'PAYMENTS' && (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Transaction Ref</th>
                    <th className="px-4 py-3 font-medium">Provider Txn ID</th>
                    <th className="px-4 py-3 font-medium">Order ID</th>
                    <th className="px-4 py-3 font-medium">Amount</th>
                    <th className="px-4 py-3 font-medium">Provider</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                        No payment transactions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    payments.map((pay) => (
                      <tr key={pay.id}>
                        <td className="px-4 py-3 font-mono text-slate-900">{pay.transactionReference}</td>
                        <td className="px-4 py-3 font-mono text-slate-600">{pay.providerTransactionId || '--'}</td>
                        <td className="px-4 py-3 font-mono text-slate-600">{pay.orderId}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {currency}
                          {pay.amount}
                        </td>
                        <td className="px-4 py-3 uppercase text-slate-600">{pay.provider}</td>
                        <td className="px-4 py-3">
                          <span className={`rounded-full border px-2 py-0.5 font-medium ${badgeClass(pay.status)}`}>
                            {pay.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500">{new Date(pay.createdAt).toLocaleString()}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* 7. REPORTS */}
          {page === 'REPORTS' && dashboard && (
            <div className="space-y-6">
              <div className="grid sm:grid-cols-4 gap-4">
                <StatCard label="Daily Sales" value={`${currency}${dashboard.reports.dailyRevenue}`} icon={DollarSign} />
                <StatCard label="Weekly Sales" value={`${currency}${dashboard.reports.weeklyRevenue}`} icon={BarChart3} />
                <StatCard label="Monthly Sales" value={`${currency}${dashboard.reports.monthlyRevenue}`} icon={CreditCard} />
                <StatCard label="Total Printed Pages" value={String(dashboard.reports.totalPrintedPages)} icon={Layers} />
              </div>

              <div className="grid md:grid-cols-2 gap-5">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900">B/W vs Colour Distribution</h3>
                  {(() => {
                    const total = Math.max(1, dashboard.reports.bwPages + dashboard.reports.colourPages);
                    const bwPct = Math.round((dashboard.reports.bwPages / total) * 100);
                    const colPct = 100 - bwPct;
                    return (
                      <div className="space-y-3">
                        <div className="h-4 w-full rounded-full overflow-hidden bg-slate-100 flex">
                          <div className="bg-slate-800 h-full" style={{ width: `${bwPct}%` }} />
                          <div className="bg-indigo-500 h-full" style={{ width: `${colPct}%` }} />
                        </div>
                        <div className="flex justify-between text-xs text-slate-600">
                          <span>Black & White: {dashboard.reports.bwPages} pages ({bwPct}%)</span>
                          <span>Colour: {dashboard.reports.colourPages} pages ({colPct}%)</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Printer Utilization</h3>
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="pb-2 font-medium">Printer</th>
                        <th className="pb-2 font-medium">Completed Jobs</th>
                        <th className="pb-2 font-medium">Total Pages</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dashboard.reports.printerUtilization.map((u) => (
                        <tr key={u.printerId}>
                          <td className="py-2.5 font-medium text-slate-900">{u.printerName}</td>
                          <td className="py-2.5 text-slate-600">{u.jobs}</td>
                          <td className="py-2.5 text-slate-600">{u.pages}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 8. SETTINGS & DIAGNOSTICS */}
          {page === 'SETTINGS' && (
            <div className="grid lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-5">
                {settings && (
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                    <h3 className="text-sm font-semibold text-slate-900">Shop & Privacy Retention</h3>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Shop Name</label>
                        <input
                          value={settings.shopName}
                          onChange={(e) => setSettings({ ...settings, shopName: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          PDF File Retention Period (Hours)
                        </label>
                        <input
                          type="number"
                          value={settings.fileRetentionPeriod}
                          onChange={(e) =>
                            setSettings({ ...settings, fileRetentionPeriod: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateSettings({
                            shopName: settings.shopName,
                            fileRetentionPeriod: settings.fileRetentionPeriod,
                          });
                          showToast('Shop settings updated');
                        }}
                        className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
                      >
                        Save Shop Settings
                      </button>
                    </div>
                  </div>
                )}

                <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">Desktop Agent & Printing Engine</h3>
                    <button
                      type="button"
                      onClick={() => setShowSetupWizard(true)}
                      className="text-xs font-medium text-indigo-600 hover:underline"
                    >
                      Run Setup Wizard
                    </button>
                  </div>

                  {desktopConfig && (
                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Printer Engine Mode</label>
                        <select
                          value={desktopConfig.printerMode}
                          onChange={async (e) => {
                            const updated = await window.smartprintDesktop?.updateConfig({
                              printerMode: e.target.value as 'mock' | 'windows',
                            });
                            if (updated) setDesktopConfig(updated);
                            showToast(`Switched printer mode to ${e.target.value}`);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2"
                        >
                          <option value="mock">Mock Printer Adapter (Development/Testing)</option>
                          <option value="windows">Windows Print Spooler + SumatraPDF (Production)</option>
                        </select>
                      </div>

                      <label className="flex items-center gap-2 text-slate-700 pt-1">
                        <input
                          type="checkbox"
                          checked={desktopConfig.printBlankSeparatorPages ?? true}
                          onChange={async (e) => {
                            const updated = await window.smartprintDesktop?.updateConfig({
                              printBlankSeparatorPages: e.target.checked,
                            });
                            if (updated) setDesktopConfig(updated);
                            showToast(
                              e.target.checked
                                ? 'Blank separator sheets enabled'
                                : 'Blank separator sheets disabled'
                            );
                          }}
                        />
                        Print blank white separator page before &amp; after each order
                      </label>

                      <label className="flex items-center gap-2 text-slate-700 pt-1">
                        <input
                          type="checkbox"
                          checked={desktopConfig.autoStart}
                          onChange={async (e) => {
                            const updated = await window.smartprintDesktop?.updateConfig({
                              autoStart: e.target.checked,
                            });
                            if (updated) setDesktopConfig(updated);
                          }}
                        />
                        Launch SmartPrint automatically when Windows starts
                      </label>

                      <div className="rounded-xl bg-slate-50 p-3 text-slate-600 space-y-1">
                        <div>Device ID: <span className="font-mono">{desktopConfig.deviceIdentifier}</span></div>
                        <div>Agent ID: <span className="font-mono">{desktopConfig.agentId || 'Not registered'}</span></div>
                        <div>Last Heartbeat: {agentState?.lastHeartbeatAt ? new Date(agentState.lastHeartbeatAt).toLocaleTimeString() : 'Never'}</div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Diagnostic Logs */}
              <div className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-5 flex flex-col">
                <div className="flex items-center gap-2 mb-3">
                  <Terminal className="h-4 w-4 text-slate-600" />
                  <h3 className="text-sm font-semibold text-slate-900">Diagnostic Logs</h3>
                </div>
                <div className="flex-1 min-h-[260px] max-h-[440px] overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-200 space-y-1">
                  {!agentState || agentState.logs.length === 0 ? (
                    <div className="text-slate-500">No diagnostic log entries yet.</div>
                  ) : (
                    agentState.logs.map((entry, idx) => (
                      <div key={idx} className="leading-relaxed">
                        <span className="text-slate-500">[{entry.ts.slice(11, 19)}]</span>{' '}
                        <span
                          className={
                            entry.level === 'error'
                              ? 'text-rose-400'
                              : entry.level === 'warn'
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                          }
                        >
                          {entry.level.toUpperCase()}
                        </span>{' '}
                        {entry.message}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* First-Time Setup Wizard Modal */}
      {showSetupWizard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-6 w-6 text-slate-900" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">SmartPrint Setup Wizard</h3>
                <p className="text-xs text-slate-500">
                  Link this shopkeeper PC to your SmartPrint Cloud Backend using an outbound connection.
                </p>
              </div>
            </div>

            <form onSubmit={handleRegisterAgent} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Cloud Backend URL</label>
                <input
                  type="url"
                  required
                  value={cloudUrl}
                  onChange={(e) => setCloudUrl(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Device Name</label>
                  <input
                    required
                    value={wizardDeviceName}
                    onChange={(e) => setWizardDeviceName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Device Identifier</label>
                  <input
                    required
                    value={wizardDeviceId}
                    onChange={(e) => setWizardDeviceId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Agent Bootstrap Token</label>
                <input
                  required
                  value={wizardBootstrapToken}
                  onChange={(e) => setWizardBootstrapToken(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>

              {wizardMsg && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700">
                  {wizardMsg}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSetupWizard(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 font-medium text-slate-700"
                >
                  Skip for Now
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white"
                >
                  Register & Connect
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Order Details Modal */}
      {selectedOrderDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{selectedOrderDetail.orderNumber}</h3>
                <p className="text-slate-500">{selectedOrderDetail.documentName}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderDetail(null)}
                className="text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-y-2 text-slate-600">
              <div>Printer: <span className="font-medium text-slate-900">{selectedOrderDetail.printerName}</span></div>
              <div>Mode: <span className="font-medium text-slate-900">{selectedOrderDetail.colourMode} / {selectedOrderDetail.sides}</span></div>
              <div>Pages: <span className="font-medium text-slate-900">{selectedOrderDetail.selectedPages}</span></div>
              <div>Copies: <span className="font-medium text-slate-900">{selectedOrderDetail.copies}</span></div>
              <div>Sheets: <span className="font-medium text-slate-900">{selectedOrderDetail.totalSheets}</span></div>
              <div>Price: <span className="font-medium text-slate-900">{currency}{selectedOrderDetail.price}</span></div>
              <div>Payment: <span className="font-medium text-slate-900">{selectedOrderDetail.paymentStatus}</span></div>
              <div>Print: <span className="font-medium text-slate-900">{selectedOrderDetail.printStatus}</span></div>
            </div>
            {selectedOrderDetail.latestJob?.errorMessage && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-rose-700">
                Error: {selectedOrderDetail.latestJob.errorMessage}
              </div>
            )}
            {selectedOrderDetail.paymentStatus === 'VERIFIED' && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const o = selectedOrderDetail;
                    const printed = o.latestJob?.printedPagesCount ?? 0;
                    const suggested = Math.min(o.totalPages, Math.max(1, printed + 1));
                    setSelectedOrderDetail(null);
                    setResumeDialog({
                      order: o,
                      resumeFromPage: suggested,
                      resumeFromCopy: 1,
                      error: null,
                      busy: false,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
                >
                  <Play className="h-3.5 w-3.5" /> Continue from Specific Page
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Continue / Resume Interrupted Job Modal */}
      {resumeDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setResumeDialog((prev) => (prev ? { ...prev, busy: true, error: null } : null));
              try {
                await api.resumeOrder(
                  resumeDialog.order.id,
                  resumeDialog.resumeFromPage,
                  resumeDialog.resumeFromCopy
                );
                const ordNum = resumeDialog.order.orderNumber;
                const startPg = resumeDialog.resumeFromPage;
                setResumeDialog(null);
                showToast(`Resumed ${ordNum} from page ${startPg}`);
                await refreshCloudData();
              } catch (err) {
                setResumeDialog((prev) =>
                  prev
                    ? {
                        ...prev,
                        busy: false,
                        error: err instanceof Error ? err.message : 'Failed to resume job',
                      }
                    : null
                );
              }
            }}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4 text-xs"
          >
            <div>
              <h3 className="text-base font-semibold text-slate-900">Continue Interrupted Print Job</h3>
              <p className="text-slate-500 mt-0.5">
                {resumeDialog.order.orderNumber} • {resumeDialog.order.documentName}
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1 text-slate-600">
              <div>
                Selected Pages: <strong className="text-slate-900">{resumeDialog.order.selectedPages}</strong> (Document has {resumeDialog.order.totalPages} pages, {resumeDialog.order.copies} {resumeDialog.order.copies === 1 ? 'copy' : 'copies'})
              </div>
              {resumeDialog.order.latestJob && resumeDialog.order.latestJob.printedPagesCount > 0 && (
                <div className="text-indigo-700">
                  Spooler reported ~{resumeDialog.order.latestJob.printedPagesCount} pages dispatched before interruption.
                </div>
              )}
              <div>
                Check the last clean page printed in the output tray and enter the next page number to continue from. Already-printed pages will not be reprinted and the student will not be charged again.
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Continue from Page #</label>
                <input
                  type="number"
                  min={1}
                  max={resumeDialog.order.totalPages}
                  required
                  value={resumeDialog.resumeFromPage}
                  onChange={(e) =>
                    setResumeDialog((prev) =>
                      prev ? { ...prev, resumeFromPage: Number(e.target.value) } : null
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  From Copy # (1–{resumeDialog.order.copies})
                </label>
                <input
                  type="number"
                  min={1}
                  max={resumeDialog.order.copies}
                  disabled={resumeDialog.order.copies <= 1}
                  required
                  value={resumeDialog.resumeFromCopy}
                  onChange={(e) =>
                    setResumeDialog((prev) =>
                      prev ? { ...prev, resumeFromCopy: Number(e.target.value) } : null
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:bg-slate-100"
                />
              </div>
            </div>

            {resumeDialog.error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                {resumeDialog.error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setResumeDialog(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resumeDialog.busy}
                className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {resumeDialog.busy ? 'Queueing...' : `Print from Page ${resumeDialog.resumeFromPage}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900">{confirmDialog.title}</h3>
            <p className="text-sm text-slate-600">{confirmDialog.message}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const fn = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  await fn();
                }}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: typeof LayoutDashboard;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>{label}</span>
        <Icon className="h-4 w-4 text-slate-400" />
      </div>
      <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900">{value}</div>
    </div>
  );
}

function PrinterCard({
  printer,
  installedPrinters,
  onUpdate,
  onTestConnectivity,
  onPrintTestPage,
}: {
  printer: PrinterDTO;
  installedPrinters: LocalInstalledPrinter[];
  onUpdate: (patch: Partial<PrinterDTO>) => Promise<void>;
  onTestConnectivity: () => Promise<void>;
  onPrintTestPage: () => Promise<void>;
}) {
  const [ip, setIp] = useState(printer.ipAddress);
  const [queue, setQueue] = useState(printer.localPrinterName);
  const [busy, setBusy] = useState(false);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">{printer.name}</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
              {printer.type === 'COLOUR' ? 'Colour' : 'B/W'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Duplex: {printer.capabilities.supportsDuplex ? 'Yes' : 'No'} • Sizes:{' '}
            {printer.capabilities.supportedPaperSizes.join(', ')}
          </p>
        </div>

        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={printer.isActive}
            onChange={(e) => onUpdate({ isActive: e.target.checked })}
          />
          Active
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <label className="block text-slate-500 mb-1">Wi-Fi IP Address</label>
          <input
            value={ip}
            onChange={(e) => setIp(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
          />
        </div>
        <div>
          <label className="block text-slate-500 mb-1">Windows Queue Name</label>
          {installedPrinters.length > 0 ? (
            <select
              value={queue}
              onChange={(e) => setQueue(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            >
              <option value={queue}>{queue}</option>
              {installedPrinters
                .filter((p) => p.name !== queue)
                .map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
            </select>
          ) : (
            <input
              value={queue}
              onChange={(e) => setQueue(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          onClick={() => onUpdate({ ipAddress: ip, localPrinterName: queue })}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
        >
          Save Config
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onTestConnectivity();
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin inline" /> : 'Test Connectivity'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onPrintTestPage();
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Print Test Page
        </button>
      </div>
    </div>
  );
}

function PricingForm({
  settings,
  onSave,
}: {
  settings: ShopSettingsDTO;
  onSave: (patch: Partial<ShopSettingsDTO>) => Promise<void>;
}) {
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
          await onSave({
            bwSingleSidePrice: form.bwSingleSidePrice,
            bwDoubleSidePrice: form.bwDoubleSidePrice,
            colourSingleSidePrice: form.colourSingleSidePrice,
            colourDoubleSidePrice: form.colourDoubleSidePrice,
            additionalCopyDiscountPercent: form.additionalCopyDiscountPercent,
            minimumOrderAmount: form.minimumOrderAmount,
            maximumCopies: Number(form.maximumCopies),
            maximumFileSize: Number(form.maximumFileSize),
          });
        } finally {
          setSaving(false);
        }
      }}
      className="max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 space-y-5"
    >
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Per-Page Pricing & Order Limits</h3>
        <p className="text-xs text-slate-500">
          All student quotes and final checkout totals are calculated by the cloud backend using these rates.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4 text-xs">
        <div>
          <label className="block font-medium text-slate-700 mb-1">B/W Single-Sided ({form.currency})</label>
          <input
            value={form.bwSingleSidePrice}
            onChange={(e) => setForm({ ...form, bwSingleSidePrice: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">B/W Double-Sided ({form.currency})</label>
          <input
            value={form.bwDoubleSidePrice}
            onChange={(e) => setForm({ ...form, bwDoubleSidePrice: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">Colour Single-Sided ({form.currency})</label>
          <input
            value={form.colourSingleSidePrice}
            onChange={(e) => setForm({ ...form, colourSingleSidePrice: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">Colour Double-Sided ({form.currency})</label>
          <input
            value={form.colourDoubleSidePrice}
            onChange={(e) => setForm({ ...form, colourDoubleSidePrice: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">Additional Copy Discount (%)</label>
          <input
            value={form.additionalCopyDiscountPercent}
            onChange={(e) => setForm({ ...form, additionalCopyDiscountPercent: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">Minimum Order Amount ({form.currency})</label>
          <input
            value={form.minimumOrderAmount}
            onChange={(e) => setForm({ ...form, minimumOrderAmount: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">Maximum Copies per Order</label>
          <input
            type="number"
            value={form.maximumCopies}
            onChange={(e) => setForm({ ...form, maximumCopies: Number(e.target.value) })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">Maximum File Size (MB)</label>
          <input
            type="number"
            value={form.maximumFileSize}
            onChange={(e) => setForm({ ...form, maximumFileSize: Number(e.target.value) })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save Pricing Rules'}
      </button>
    </form>
  );
}
