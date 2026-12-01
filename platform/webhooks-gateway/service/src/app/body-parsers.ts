import { UnsupportedMediaTypeException } from '@nestjs/common';
import type { FastifyInstance } from 'fastify';

import { WEBHOOKS_PATH_PREFIX } from '@platform/webhooks-gateway-contracts';

const JSON_CONTENT_TYPE = /^application\/json\s*(;|$)/i;

/**
 * Replaces every body parser with one that leaves webhook bodies as the raw bytes, whatever their
 * content type (or if they're malformed), so they can be forwarded exactly as received; providers
 * sign them. Everything else (/register, /deregister) only takes JSON.
 *
 * Nest's own parsers have to be off (`bodyParser: false`): they'd be added at init and take
 * `application/json` back from this one.
 */
export function useBodyParsers(fastify: FastifyInstance): void {
  const parseJson = fastify.getDefaultJsonParser('error', 'error');
  fastify.removeAllContentTypeParsers();
  fastify.addContentTypeParser(
    '*',
    { parseAs: 'buffer' },
    (request, body, done) => {
      if (request.url.startsWith(`${WEBHOOKS_PATH_PREFIX}/`)) {
        done(null, body);
        return;
      }
      if (JSON_CONTENT_TYPE.test(request.headers['content-type'] ?? '')) {
        parseJson(request, body.toString(), done);
        return;
      }
      done(new UnsupportedMediaTypeException(), undefined);
    },
  );
}
