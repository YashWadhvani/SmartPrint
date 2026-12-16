# SmartPrint Architecture Documentation

## 1. High-Level Topology

SmartPrint decouples public internet traffic (students and cloud orchestration) from private local-network hardware (Wi-Fi printers inside the stationery shop):

```
[Student Phone] --HTTPS/WSS--> [Cloud Backend (Node/Express/MongoDB Atlas)] <--Outbound HTTPS/WSS-- [Shopkeeper Desktop (Electron)]
                                                                                                         |
                                                                                                   Local LAN / Spooler
                                                                                                  /                  \
                                                                                         [Printer 1: Colour]   [Printer 2: B/W]
```

**Critical Boundary:** The Cloud Backend NEVER initiates connections to private printer IP addresses (`192.168.x.x` / `10.x.x.x`). The Electron Desktop Application maintains an authenticated outbound HTTPS + Socket.IO connection to the Cloud Backend and owns all communication with local printers via the Windows Print Spooler.

---

## 2. Monorepo Structure

- `packages/shared`: Shared TypeScript contracts, Zod validation schemas, deterministic page-range parser/compressor, and integer-minor-unit (paise/cents) decimal-safe pricing logic.
- `apps/backend`: Cloud API server, Mongoose/MongoDB Atlas persistence (`Decimal128` monetary fields + unique indexes), PDF validation & page counting (`pdf-lib`), authoritative pricing engine, payment provider abstraction & webhook verification, Socket.IO real-time room broadcaster, signed short-lived PDF download endpoints, and file retention cleanup scheduler.
- `apps/student-web`: Mobile-first React + Vite + Tailwind CSS application with PDF.js document preview, page range selector, printer assignment display, dynamic UPI QR payment view, and live WebSocket order tracking.
- `apps/desktop`: Windows Electron application with:
  - Main process: Local Printing Engine (`MockPrinterAdapter` + `WindowsSpoolerAdapter` with SumatraPDF/PowerShell WMI spooler tracking + built-in Electron PDF.js fallback), persistent local job ledger (prevents duplicate printing across retries/restarts), blank separator page insertion, offline queue buffering, and outbound agent client.
  - Renderer process: Shopkeeper dashboard with Overview, Live Print Queue, Orders, Printers, Pricing, Payments, Reports, Settings, and First-Time Setup Wizard.

---

## 3. Security & Privacy Design

1. **Zero-Trust Pricing & Payment:**
   - Frontend only displays estimates; final prices are computed server-side inside `PricingService` using database `ShopSettings` and integer minor-unit math.
   - `PrintJob` records are created **only** after atomic conditional payment verification, guarded by a unique `idempotencyKey = "payment:<orderId>"` index in MongoDB.
   - Webhooks verify HMAC-SHA256 signatures, validate exact amount and currency match, and safely ignore duplicate deliveries.

2. **Document Confidentiality:**
   - PDF uploads are validated by MIME type, file size, and actual PDF binary header/parse via `pdf-lib`.
   - Stored using cryptographically random UUID storage keys outside any public static directory.
   - Desktop agents download PDFs via short-lived HMAC-signed URLs + agent bearer authentication, verified against the stored SHA-256 hash before printing.
   - Automated retention job purges expired PDFs and marks `deletedAt`.

3. **Local Printing Safety:**
   - Outbound-only agent authentication using device identifier + bcrypt-hashed API secret.
   - Local JSON/atomic job ledger tracks `idempotencyKey`/`jobId`, `spoolerJobId`, and `status` so restarts or cloud reconnects never re-submit an already-spooled job.
   - Manual reprints require explicit shopkeeper confirmation and generate a distinct `reprint:` idempotency key.

---

## 4. Multi-Shop SaaS Readiness

All shop-scoped collections (`printers`, `printorders`, `shopsettings`, `agents`, `uploadsessions`) carry a `shopId` referencing `shops(id, slug)`. QR codes at a shop encode `https://<frontend-host>/?shop=<slug>`, enabling seamless expansion from one shop to multi-tenant SaaS.
