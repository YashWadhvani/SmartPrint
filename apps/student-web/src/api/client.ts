import {
  ColourMode,
  OrderDTO,
  PaperSize,
  PaymentDTO,
  PriceEstimateDTO,
  PrintSides,
  PrinterDTO,
  ShopSettingsDTO,
} from '@smartprint/shared';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL !== undefined
    ? import.meta.env.VITE_API_BASE_URL
    : '';
export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || '';

export interface PublicShopResponse {
  shop: { id: string; slug: string; name: string };
  settings: Pick<
    ShopSettingsDTO,
    | 'shopName'
    | 'currency'
    | 'bwSingleSidePrice'
    | 'bwDoubleSidePrice'
    | 'colourSingleSidePrice'
    | 'colourDoubleSidePrice'
    | 'additionalCopyDiscountPercent'
    | 'minimumOrderAmount'
    | 'maximumCopies'
    | 'maximumFileSize'
  >;
  printers: Array<Pick<PrinterDTO, 'id' | 'name' | 'type' | 'capabilities' | 'isActive' | 'status'>>;
  shopOnline: boolean;
}

export interface UploadPdfResponse {
  uploadToken: string;
  documentName: string;
  totalPages: number;
  fileSizeBytes: number;
  expiresAt: string;
}

export interface OrderStatusResponse {
  order: OrderDTO;
  paymentStatus: string;
  printStatus: string;
  latestJobStatus: string | null;
  latestError: string | null;
  shopOnline: boolean;
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data?.error?.message || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchShopInfo(shopSlug: string): Promise<PublicShopResponse> {
  const res = await fetch(`${API_BASE_URL}/api/shops/${encodeURIComponent(shopSlug)}`);
  return parseJson<PublicShopResponse>(res);
}

export function uploadPdfWithProgress(
  file: File,
  shopSlug: string,
  onProgress: (percent: number) => void
): Promise<UploadPdfResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('file', file);
    formData.append('shopSlug', shopSlug);

    xhr.open('POST', `${API_BASE_URL}/api/orders/upload`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data as UploadPdfResponse);
        } else {
          reject(new Error(data?.error?.message || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error('Unexpected response from upload server.'));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading PDF.'));
    xhr.send(formData);
  });
}

export async function fetchEstimate(params: {
  uploadToken: string;
  colourMode: ColourMode;
  sides: PrintSides;
  pageSelection: string;
  copies: number;
  paperSize: PaperSize;
}): Promise<PriceEstimateDTO> {
  const res = await fetch(`${API_BASE_URL}/api/orders/estimate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJson<PriceEstimateDTO>(res);
}

export async function createOrder(params: {
  uploadToken: string;
  shopSlug: string;
  colourMode: ColourMode;
  sides: PrintSides;
  pageSelection: string;
  copies: number;
  paperSize: PaperSize;
}): Promise<OrderDTO> {
  const res = await fetch(`${API_BASE_URL}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJson<OrderDTO>(res);
}

export async function createPayment(orderId: string): Promise<PaymentDTO> {
  const res = await fetch(`${API_BASE_URL}/api/orders/${encodeURIComponent(orderId)}/payments`, {
    method: 'POST',
  });
  return parseJson<PaymentDTO>(res);
}

export async function simulateMockPayment(
  orderId: string,
  outcome: 'SUCCESS' | 'FAILED'
): Promise<{ processed: boolean; paymentStatus: string }> {
  const res = await fetch(
    `${API_BASE_URL}/api/orders/${encodeURIComponent(orderId)}/payments/mock-confirm`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outcome }),
    }
  );
  return parseJson(res);
}

export async function fetchOrderStatus(orderId: string): Promise<OrderStatusResponse> {
  const res = await fetch(`${API_BASE_URL}/api/orders/${encodeURIComponent(orderId)}/status`);
  return parseJson<OrderStatusResponse>(res);
}
