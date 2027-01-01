import 'dotenv/config';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { existsSync } from 'node:fs';

import { acceptEmptyBodies, withLoggerOptions } from '@libs/nest-core';

import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
    withLoggerOptions(),
  );

  // The SPA is a single page, so serving index.html at / is enough: no fallback route needed.
  const webRoot = process.env.WEB_ROOT;
  if (webRoot) {
    if (!existsSync(webRoot)) {
      throw new Error(`WEB_ROOT ${webRoot} doesn't exist`);
    }
    app.useStaticAssets({ root: webRoot, prefix: '/' });
  }

  app.enableShutdownHooks();
  // Body-less calls (resuming a device, deleting an automation) can arrive chunked rather than as `Content-Length: 0`.
  acceptEmptyBodies(app);

  const port = process.env.PORT || 3009;
  await app.listen(port, '0.0.0.0');
  Logger.log(
    `🌡️ thermo-automation-service is running on: ${await app.getUrl()}`,
  );
}

bootstrap();
