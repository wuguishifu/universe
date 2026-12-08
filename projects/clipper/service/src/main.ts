import 'dotenv/config';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { withLoggerOptions } from '@libs/nest-core';

import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
    withLoggerOptions(),
  );

  // A body Fastify has no parser for gets a 415, and that includes an empty one a proxy forwarded
  // chunked with no Content-Type, as from a client that POSTs nothing (complete, process). Take
  // those as no body; anything with content still gets the 415.
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      '*',
      { parseAs: 'buffer' },
      (request, body: Buffer, done) => {
        if (body.length === 0 && !request.headers['content-type']) {
          done(null, undefined);
          return;
        }
        done(
          Object.assign(new Error('Unsupported Media Type'), {
            statusCode: 415,
          }),
          undefined,
        );
      },
    );

  app.enableShutdownHooks();

  const port = process.env.PORT || 3008;
  await app.listen(port, '0.0.0.0');
  Logger.log(`🎬 clipper-service is running on: ${await app.getUrl()}`);
}

bootstrap();
