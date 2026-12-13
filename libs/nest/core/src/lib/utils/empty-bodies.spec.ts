import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';

import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, describe, it } from 'node:test';

import { acceptEmptyBodies } from './empty-bodies.ts';

class AppModule {}
Module({})(AppModule);

/** Sends a POST to `/` with these headers, and `body` if given. */
function post(
  port: number,
  { headers = {}, body }: { headers?: Record<string, string>; body?: string },
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ port, method: 'POST', path: '/', headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

describe('acceptEmptyBodies', () => {
  let app: NestFastifyApplication;
  let port: number;

  before(async () => {
    app = await NestFactory.create<NestFastifyApplication>(
      AppModule,
      new FastifyAdapter(),
      { logger: false },
    );
    acceptEmptyBodies(app);
    app
      .getHttpAdapter()
      .getInstance()
      .post('/', (req, reply) => {
        void reply.send({ body: req.body ?? null });
      });
    await app.listen(0, '127.0.0.1');
    port = Number(new URL(await app.getUrl()).port);
  });

  after(() => app.close());

  it('takes a chunked request with no body and no type as bodiless', async () => {
    const res = await post(port, {
      headers: { 'transfer-encoding': 'chunked' },
    });
    assert.deepEqual(res, { status: 200, text: '{"body":null}' });
  });

  it('still takes a request that says it has no body', async () => {
    const res = await post(port, { headers: { 'content-length': '0' } });
    assert.deepEqual(res, { status: 200, text: '{"body":null}' });
  });

  it('still parses JSON', async () => {
    const res = await post(port, {
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
    });
    assert.deepEqual(res, { status: 200, text: '{"body":{"a":1}}' });
  });

  it('refuses bytes without a type', async () => {
    const res = await post(port, {
      headers: { 'transfer-encoding': 'chunked' },
      body: 'hello',
    });
    assert.equal(res.status, 415);
  });

  it('refuses a type nothing parses, even empty', async () => {
    const res = await post(port, {
      headers: { 'content-type': 'application/xml', 'content-length': '0' },
    });
    assert.equal(res.status, 415);
  });
});
