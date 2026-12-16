# SmartPrint — Self-Service Stationery Printing Automation

SmartPrint automates self-service document printing for stationery shops through three integrated applications:

1. **Student Website (`apps/student-web`)**: Mobile-first React + TypeScript + Tailwind CSS app for QR-based PDF upload, PDF.js preview, page/copy/colour/duplex selection, UPI QR payment, and real-time WebSocket order tracking.
2. **Cloud Backend (`apps/backend`)**: Node.js + Express + TypeScript + MongoDB (Mongoose / MongoDB Atlas) + Socket.IO server handling PDF validation, authoritative minor-unit pricing, payment provider abstraction, order orchestration, signed agent downloads, and 24-hour file retention cleanup.
3. **Shopkeeper Desktop App (`apps/desktop`)**: Windows Electron + React + TypeScript dashboard with an embedded local printing engine (`WindowsSpoolerAdapter` + Electron PDF.js fallback + `MockPrinterAdapter`), persistent `LocalJobLedger`, `pdf-lib` page-subset extraction + blank separator sheets, and outbound HTTPS/WebSocket agent communication.

## Architecture & Guides
- [System Architecture](docs/ARCHITECTURE.md)
- [Real Printer Testing & Deployment Guide](docs/PRINTER_AND_DEPLOYMENT_GUIDE.md)
- [Development Status](DEVELOPMENT_STATUS.md)

## Quick Start (Local Development)

### Prerequisites
- Node.js >= 20 and npm >= 10
- MongoDB Atlas cluster URI (or local MongoDB 7 via `docker-compose.yml`)

### 1. Install Dependencies & Build Shared Package
```bash
npm install
npm run build:shared
```

### 2. Configure Environment
Update `MONGODB_URI` and secrets in:
- `apps/backend/.env`
- `apps/student-web/.env`
- `apps/desktop/.env`

### 3. Seed Default Shop (Optional — auto-seeds on first boot when `AUTO_SEED_DEFAULT_SHOP=true`)
```bash
npm run db:seed
```

### 4. Run All Three Applications
```bash
# Terminal 1: Cloud Backend (http://localhost:4000)
npm run dev:backend

# Terminal 2: Student Website (http://localhost:5173)
npm run dev:student

# Terminal 3: Shopkeeper Desktop App (Electron)
npm run electron:start --workspace=apps/desktop
```

### 5. Build, Typecheck & Test
```bash
npm run build
npm run typecheck
npm test
```

### 6. Build Windows Desktop Installer (.exe)
```bash
npm run build:shared
npm run package:win --workspace=apps/desktop
```
