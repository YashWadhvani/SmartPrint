import { loadEnv } from '../config/env.js';
import { logger } from '../config/logger.js';
import { connectMongo, disconnectMongo } from './connection.js';
import { PrinterModel, ShopModel, ShopSettingsModel, toDecimal128 } from './models.js';

export async function ensureDefaultShopSeeded(): Promise<void> {
  let shop = await ShopModel.findOne({ slug: 'default' });
  if (!shop) {
    shop = await ShopModel.create({
      slug: 'default',
      name: 'SmartPrint Campus Stationery',
      isActive: true,
    });
  }

  const shopId = String(shop._id);

  await ShopSettingsModel.findOneAndUpdate(
    { shopId },
    {
      $setOnInsert: {
        shopId,
        shopName: 'SmartPrint Campus Stationery',
        currency: 'INR',
        bwSingleSidePrice: toDecimal128('2.00'),
        bwDoubleSidePrice: toDecimal128('1.50'),
        colourSingleSidePrice: toDecimal128('10.00'),
        colourDoubleSidePrice: toDecimal128('8.00'),
        additionalCopyDiscountPercent: toDecimal128('0.00'),
        minimumOrderAmount: toDecimal128('5.00'),
        maximumCopies: 50,
        maximumFileSize: 25,
        fileRetentionPeriod: 24,
      },
    },
    { upsert: true, new: true }
  );

  const existingPrinters = await PrinterModel.countDocuments({ shopId });
  if (existingPrinters === 0) {
    await PrinterModel.insertMany([
      {
        shopId,
        name: 'HP LaserJet Mono (B/W)',
        type: 'BW',
        localPrinterName: 'HP LaserJet Pro M404dn',
        ipAddress: '192.168.1.51',
        connectionType: 'WIFI',
        capabilities: {
          supportsColour: false,
          supportsDuplex: true,
          supportedPaperSizes: ['A4', 'LETTER'],
          maxDpi: 1200,
        },
        isActive: true,
        status: 'READY',
      },
      {
        shopId,
        name: 'Epson EcoTank Colour',
        type: 'COLOUR',
        localPrinterName: 'Epson L6270 Series',
        ipAddress: '192.168.1.52',
        connectionType: 'WIFI',
        capabilities: {
          supportsColour: true,
          supportsDuplex: true,
          supportedPaperSizes: ['A4', 'A3', 'LETTER'],
          maxDpi: 4800,
        },
        isActive: true,
        status: 'READY',
      },
    ]);
  }

  logger.info({ shopId }, 'Verified default SmartPrint shop, settings, and printers in MongoDB');
}

// Run directly via `npm run db:seed --workspace=apps/backend`
const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('src/db/seed.ts');

if (isDirectExecution) {
  const env = loadEnv();
  connectMongo(env.MONGODB_URI)
    .then(() => ensureDefaultShopSeeded())
    .then(() => {
      console.log('Seeded SmartPrint default shop, settings, and printers in MongoDB.');
      return disconnectMongo();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
