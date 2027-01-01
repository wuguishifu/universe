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
    withLoggerOptions(),
  );

  app.enableShutdownHooks();
  // Body-less calls (an upload's `complete`, `process`) can arrive chunked rather than as `Content-Length: 0`.
  acceptEmptyBodies(app);

  const port = process.env.PORT || 3008;
  await app.listen(port, '0.0.0.0');
  Logger.log(`🎬 clipper-service is running on: ${await app.getUrl()}`);
}

bootstrap();
