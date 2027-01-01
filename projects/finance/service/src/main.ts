import 'dotenv/config';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { acceptEmptyBodies, withLoggerOptions } from '@libs/nest-core';

import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
    // Plaid's webhook signature covers the exact body (see PlaidWebhooksController).
    withLoggerOptions({ rawBody: true }),
  );

  app.enableShutdownHooks();
  // Body-less calls (Refresh, removing an item) can arrive chunked rather than as `Content-Length: 0`.
  acceptEmptyBodies(app);

  const port = process.env.PORT || 3013;
  await app.listen(port, '0.0.0.0');
  Logger.log(`💸 finance-service is running on: ${await app.getUrl()}`);
}

bootstrap();
