import 'dotenv/config';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { withLoggerOptions } from '@libs/nest-core';

import { AppModule } from './app/app.module';
import { EnvironmentService } from './config/environment';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
    withLoggerOptions(),
  );

  app.enableShutdownHooks();
  // memories-web's browsers call the album's routes and its event stream directly, with the user's
  // token in the Authorization header (no cookies).
  app.enableCors({
    origin: app.get(EnvironmentService).environment.memoriesWebOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'authorization',
      'content-type',
      'accept',
      'last-event-id',
    ],
    maxAge: 600,
  });

  const port = process.env.PORT || 3017;
  await app.listen(port, '0.0.0.0');
  Logger.log(`🖼️ memories-service is running on: ${await app.getUrl()}`);
}

bootstrap();
