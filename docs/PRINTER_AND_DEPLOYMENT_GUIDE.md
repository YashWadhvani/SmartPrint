# SmartPrint — Real Printer Testing & MongoDB Atlas Deployment Guide

## 1. Testing with Physical Wi-Fi Printers (Windows)

The SmartPrint Windows Desktop Application uses an isolated `WindowsSpoolerAdapter` (`apps/desktop/electron/printerAdapters/WindowsSpoolerAdapter.ts`) that prints via installed manufacturer printer drivers and Windows Print Spooler.

### Prerequisites on the Shopkeeper Windows PC
1. **Install Both Wi-Fi Printers in Windows:**
   - Ensure Printer 1 (Colour) and Printer 2 (Black & White) are connected to the shop Wi-Fi/LAN with static IP reservations (e.g. `192.168.1.51` for B/W, `192.168.1.52` for Colour).
   - Install the official manufacturer drivers (HP, Epson, Canon, Brother) so Windows lists both queues under **Settings -> Bluetooth & devices -> Printers & scanners**.
2. **Install SumatraPDF for Fastest Silent PDF Driver Printing (Recommended):**
   - Run `winget install SumatraPDF.SumatraPDF` (or place `SumatraPDF.exe` inside `apps/desktop/bin/SumatraPDF.exe`).
   - If `SumatraPDF.exe` is not installed (or when testing `Microsoft Print to PDF` on `PORTPROMPT:`), SmartPrint automatically falls back to its built-in Electron PDF.js printing engine.

### Step-by-Step Real Printer Verification
1. Open the SmartPrint Desktop App -> **Settings** -> switch **Printer Engine Mode** to **Windows Print Spooler + SumatraPDF (Production)**.
2. Go to **Printers**:
   - Select the exact Windows Printer Queue name from the dropdown for your B/W printer and enter its local Wi-Fi IP.
   - Repeat for your Colour printer.
   - Click **Test Connectivity** and **Print Test Page** on both printers.

---

## 2. Cloud Deployment (MongoDB Atlas)

### Database (MongoDB Atlas)
1. Create a free M0 or production cluster on **MongoDB Atlas**.
2. Under **Network Access**, allow your backend server IP (or `0.0.0.0/0` for PaaS platforms like Render/Railway).
3. Under **Database Access**, create a database user with `readWrite` role on `smartprint` and copy your `mongodb+srv://...` URI.

### Cloud Backend (`apps/backend`)
1. Deploy [apps/backend/Dockerfile](../../apps/backend/Dockerfile) with repository root as the Docker build context.
2. Configure environment variables:
   - `PORT=4000`
   - `NODE_ENV=development` (for demo mock payments) or `production` (with real UPI provider)
   - `MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/smartprint?retryWrites=true&w=majority`
   - `AUTO_SEED_DEFAULT_SHOP=true` (automatically seeds default shop, pricing, and printer placeholders on first boot)
   - `CORS_ORIGIN=https://<your-student-web-domain>`
   - `PUBLIC_BASE_URL=https://<your-backend-domain>`
   - Strong random 32+ char strings for `JWT_ADMIN_SECRET`, `SIGNED_URL_SECRET`, `AGENT_BOOTSTRAP_TOKEN`, `PAYMENT_WEBHOOK_SECRET`
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD`

### Student Website (`apps/student-web`)
1. Set `VITE_API_BASE_URL` and `VITE_SOCKET_URL` to your HTTPS Cloud Backend URL.
2. Build static assets (`npm run build:shared && npm run build --workspace=apps/student-web`) and deploy `apps/student-web/dist` to Vercel, Netlify, or Cloudflare Pages.
3. Generate a QR code pointing to `https://your-student-domain.com/?shop=default`.

### Shopkeeper Windows Installer (`.exe`)
```bash
npm run build:shared
npm run package:win --workspace=apps/desktop
```
The NSIS installer is output to `apps/desktop/release/`.
