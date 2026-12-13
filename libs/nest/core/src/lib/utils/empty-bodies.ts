import { UnsupportedMediaTypeException } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

/**
 * Lets a request with no body and no Content-Type through, however its emptiness is framed.
 *
 * Fastify only skips body parsing when a request says it's empty (`Content-Length: 0`, or no
 * length at all). A proxy can forward a body-less POST, PUT or DELETE as chunked instead, and then
 * Fastify looks for a parser for the missing Content-Type, finds none, and answers 415 before the
 * route runs. This catch-all takes such a request as having no body. Bytes without a type, and any
 * type nothing else parses, are still refused.
 */
export function acceptEmptyBodies(app: NestFastifyApplication): void {
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser('*', { parseAs: 'buffer' }, (request, body, done) => {
      if (request.headers['content-type'] === undefined && body.length === 0) {
        done(null, undefined);
        return;
      }
      done(new UnsupportedMediaTypeException(), undefined);
    });
}
