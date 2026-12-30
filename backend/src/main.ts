import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { join } from 'node:path';
import { AppModule, ObserveInstrument } from './app.module.js';
import { getEventUploadsDir } from './events/event-media.util.js';

const DEV_ORIGIN_PATTERN =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

function buildCorsOriginValidator(logger: Logger) {
  const isProd = process.env.NODE_ENV === 'production';
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (isProd && configured.length === 0) {
    logger.warn(
      'CORS_ORIGINS is not configured in production; cross-origin browser requests will be rejected.',
    );
  }

  return (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void,
  ) => {
    // Allow non-browser clients (health checks, webhooks, server-to-server)
    if (!origin) {
      callback(null, true);
      return;
    }

    const normalized = origin.trim().replace(/\/+$/, '');
    if (configured.length > 0) {
      if (configured.includes(normalized)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin ${origin} is not allowed by CORS policy`), false);
      }
      return;
    }

    if (!isProd && DEV_ORIGIN_PATTERN.test(normalized)) {
      callback(null, true);
      return;
    }

    callback(new Error(`Origin ${origin} is not allowed by CORS policy`), false);
  };
}

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });

  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Allow uploaded media images under /uploads to load cleanly from frontend origins
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      // API returns JSON & media; frontend serves its own HTML document
      contentSecurityPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.enableCors({
    origin: buildCorsOriginValidator(logger),
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  });

  // Ensure uploads directory exists and serve uploaded event media statically
  getEventUploadsDir();
  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/uploads/',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
await bootstrap();
