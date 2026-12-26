import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  HttpException,
  Logger,
  Module,
  NotFoundException,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import {
  createORPCClient,
  isDefinedError,
  ORPCError,
  safe,
} from '@orpc/client';
import { type ContractRouterClient, oc } from '@orpc/contract';
import { Implement, implement } from '@orpc/nest';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { z } from 'zod';

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it, mock } from 'node:test';

import { createOrpcModule } from './orpc-module.ts';

const base = oc.$route({ inputStructure: 'detailed' });
const post = (path: `/${string}`) => base.route({ method: 'POST', path });

const contract = base.prefix('/api').router({
  update: post('/items/{id}')
    .input(
      z.object({
        params: z.object({ id: z.coerce.number().int() }),
        body: z.object({ title: z.string().min(1, 'Give it a title') }),
      }),
    )
    .output(z.object({ id: z.number(), title: z.string() })),
  declared: post('/declared').errors({
    CONFLICT: { data: z.object({ missing: z.number().array() }) },
  }),
  notFound: post('/not-found').errors({ NOT_FOUND: {} }),
  coded: post('/coded').errors({
    album_full: { status: 409, data: z.object({ limit: z.number() }) },
  }),
  crash: post('/crash'),
  guarded: post('/guarded').errors({ SERVICE_UNAVAILABLE: {} }),
  badOutput: post('/bad-output').output(
    z.object({ count: z.number().max(10) }),
  ),
});

class TestGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const { url } = context.switchToHttp().getRequest<{ url: string }>();
    if (url !== '/api/guarded') return true;
    throw new ServiceUnavailableException('Try again shortly');
  }
}

class TestController {
  routes() {
    return {
      update: implement(contract.update).handler(
        ({ input: { params, body } }) => ({ id: params.id, title: body.title }),
      ),
      declared: implement(contract.declared).handler(({ errors }) => {
        throw errors.CONFLICT({ message: 'Parts', data: { missing: [2] } });
      }),
      notFound: implement(contract.notFound).handler(() => {
        throw new NotFoundException('No item 1');
      }),
      coded: implement(contract.coded).handler(() => {
        throw new HttpException(
          { code: 'album_full', message: 'Full', limit: 5 },
          409,
        );
      }),
      crash: implement(contract.crash).handler(() => {
        throw new Error('secret detail');
      }),
      guarded: implement(contract.guarded).handler(() => undefined),
      badOutput: implement(contract.badOutput).handler(() => ({
        count: 4242,
      })),
    };
  }
}
// Node only strips types, so decorators are applied by hand.
const routes = Object.getOwnPropertyDescriptor(
  TestController.prototype,
  'routes',
);
assert(routes);
Implement(contract)(TestController.prototype, 'routes', routes);
Controller()(TestController);
UseGuards(TestGuard)(TestController);

class AppModule {}
Module({ imports: [createOrpcModule()], controllers: [TestController] })(
  AppModule,
);

describe('createOrpcModule', () => {
  let app: NestFastifyApplication;
  let client: ContractRouterClient<typeof contract>;
  const logError = mock.method(Logger.prototype, 'error', () => undefined);

  before(async () => {
    app = await NestFactory.create<NestFastifyApplication>(
      AppModule,
      new FastifyAdapter(),
      { logger: false },
    );
    await app.listen(0, '127.0.0.1');
    client = createORPCClient(
      new OpenAPILink(contract, { url: await app.getUrl() }),
    );
  });
  beforeEach(() => logError.mock.resetCalls());
  after(() => app.close());

  it('takes path params and a body, and returns the result', async () => {
    assert.deepEqual(
      await client.update({ params: { id: 7 }, body: { title: 'New' } }),
      { id: 7, title: 'New' },
    );
  });

  it("says what's wrong with input that doesn't match", async () => {
    const { error } = await safe(
      client.update({ params: { id: 7 }, body: { title: '' } }),
    );
    assert(error instanceof ORPCError);
    assert.partialDeepStrictEqual(error.toJSON(), {
      status: 400,
      code: 'BAD_REQUEST',
      message: 'Give it a title',
      data: { issues: [{ path: ['body', 'title'] }] },
    });
    assert.equal(logError.mock.callCount(), 0);
  });

  it('leaves declared errors as they are', async () => {
    const { error } = await safe(client.declared());
    assert(isDefinedError(error) && error.code === 'CONFLICT');
    assert.equal(error.status, 409);
    assert.deepEqual(error.data, { missing: [2] });
  });

  it("keeps a Nest exception's status and message", async () => {
    const { error } = await safe(client.notFound());
    assert(isDefinedError(error) && error.code === 'NOT_FOUND');
    assert.equal(error.status, 404);
    assert.equal(error.message, 'No item 1');
    assert.equal(logError.mock.callCount(), 0);
  });

  it("keeps an exception body's code, with its other fields as data", async () => {
    const { error } = await safe(client.coded());
    assert(isDefinedError(error) && error.code === 'album_full');
    assert.equal(error.status, 409);
    assert.equal(error.message, 'Full');
    assert.deepEqual(error.data, { limit: 5 });
  });

  it("sends a guard's exception like a handler's", async () => {
    const { error } = await safe(client.guarded());
    assert(isDefinedError(error) === false && error instanceof ORPCError);
    assert.partialDeepStrictEqual(error.toJSON(), {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Try again shortly',
    });
  });

  it('logs an unexpected error and only sends a 500', async () => {
    const { error } = await safe(client.crash());
    assert(error instanceof ORPCError);
    assert.partialDeepStrictEqual(error.toJSON(), { status: 500 });
    assert.doesNotMatch(JSON.stringify(error.toJSON()), /secret/);
    assert.equal(logError.mock.callCount(), 1);
    assert.match(String(logError.mock.calls[0]?.arguments[0]), /secret detail/);
  });

  it("logs a result that doesn't match, without the result", async () => {
    const { error } = await safe(client.badOutput());
    assert(error instanceof ORPCError);
    assert.partialDeepStrictEqual(error.toJSON(), { status: 500 });
    assert.equal(logError.mock.callCount(), 1);
    const logged = String(logError.mock.calls[0]?.arguments[0]);
    assert.match(logged, /"count"/);
    assert.doesNotMatch(logged, /4242/);
  });
});
