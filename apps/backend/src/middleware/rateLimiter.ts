import rateLimit from 'express-rate-limit';

export function createRateLimiters(isTest: boolean) {
  if (isTest) {
    const noop = (_req: unknown, _res: unknown, next: () => void) => next();
    return {
      generalLimiter: noop,
      uploadLimiter: noop,
      webhookLimiter: noop,
    };
  }

  const generalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
  });

  const uploadLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many document uploads. Please wait a minute and try again.',
      },
    },
  });

  const webhookLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });

  return { generalLimiter, uploadLimiter, webhookLimiter };
}
