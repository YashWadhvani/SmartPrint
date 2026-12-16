import { OrderDTO, PaymentDTO, PrinterDTO, ShopSettingsDTO } from '@smartprint/shared';

export interface DashboardResponse {
  overview: {
    todayOrders: number;
    todayRevenue: string;
    currency: string;
    pendingPrintJobs: number;
    completedJobs: number;
    failedJobs: number;
    connectedPrinters: number;
    totalPrinters: number;
    agentOnline: boolean;
  };
  reports: {
    dailyRevenue: string;
    weeklyRevenue: string;
    monthlyRevenue: string;
    totalPrintedPages: number;
    bwPages: number;
    colourPages: number;
    dailySeries: Array<{ date: string; revenue: string; orders: number }>;
    printerUtilization: Array<{ printerId: string; printerName: string; jobs: number; pages: number }>;
  };
}

export interface AdminOrderRow extends OrderDTO {
  latestJob: {
    id: string;
    jobStatus: string;
    spoolerJobId: string | null;
    printedPagesCount: number;
    resumeFromPage: number | null;
    resumeFromCopy: number | null;
    errorMessage: string | null;
    attempts: number;
    isManualReprint: boolean;
  } | null;
}

export class AdminApiClient {
  constructor(
    private baseUrl: string,
    private token: string | null = null
  ) {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  }

  setBaseUrl(url: string) {
    this.baseUrl = url.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  }

  setToken(token: string | null) {
    this.token = token;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(init?.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `API error (${res.status})`);
    }
    return data as T;
  }

  login(email: string, password: string, shopSlug = 'default') {
    return this.request<{
      token: string;
      admin: { email: string; role: string; shopId: string; shopName: string };
    }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, shopSlug }),
    });
  }

  getDashboard() {
    return this.request<DashboardResponse>('/api/admin/dashboard');
  }

  listOrders(params?: Record<string, string>) {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v) qs.set(k, v);
      }
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<{ orders: AdminOrderRow[] }>(`/api/admin/orders${suffix}`);
  }

  retryOrder(orderId: string) {
    return this.request(`/api/admin/orders/${orderId}/retry`, { method: 'POST' });
  }

  resumeOrder(orderId: string, resumeFromPage: number, resumeFromCopy = 1) {
    return this.request(`/api/admin/orders/${orderId}/resume`, {
      method: 'POST',
      body: JSON.stringify({ resumeFromPage, resumeFromCopy }),
    });
  }

  reprintOrder(orderId: string) {
    return this.request(`/api/admin/orders/${orderId}/reprint`, {
      method: 'POST',
      body: JSON.stringify({ confirmed: true }),
    });
  }

  cancelOrder(orderId: string) {
    return this.request(`/api/admin/orders/${orderId}/cancel`, { method: 'POST' });
  }

  listPrinters() {
    return this.request<{ printers: PrinterDTO[] }>('/api/admin/printers');
  }

  createPrinter(payload: Omit<PrinterDTO, 'id' | 'shopId' | 'status'>) {
    return this.request<{ printer: PrinterDTO }>('/api/admin/printers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updatePrinter(id: string, payload: Partial<PrinterDTO>) {
    return this.request<{ printer: PrinterDTO }>(`/api/admin/printers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  getSettings() {
    return this.request<{ settings: ShopSettingsDTO }>('/api/admin/settings');
  }

  updateSettings(payload: Partial<ShopSettingsDTO>) {
    return this.request<{ settings: ShopSettingsDTO }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  listPayments() {
    return this.request<{ payments: PaymentDTO[] }>('/api/admin/payments');
  }
}
