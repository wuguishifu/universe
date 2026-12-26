import {
  type DynamicModule,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ValidationError } from '@orpc/contract';
import { ORPCError, ORPCModule } from '@orpc/nest';

const logger = new Logger('oRPC');

/**
 * What an app with `@Implement` controllers imports once, for all of them. By itself oRPC answers
 * anything thrown that isn't an ORPCError with a 500, and logs nothing. This makes handlers behave
 * like any other Nest route:
 *
 * - An HttpException keeps its status and message, plus its body's `code` if it has one. Any other
 *   fields of the body end up in the error's `data`.
 * - An unexpected error, or a result that doesn't match the contract, is logged. The caller still
 *   only sees a 500.
 * - Input that doesn't match the contract says what's wrong with it. The issues are in `data`.
 *
 * Only handlers are covered: what a guard throws is still sent by Nest, in its own format.
 */
export function createOrpcModule(): DynamicModule {
  return ORPCModule.forRoot({
    interceptors: [
      async ({ next }) => {
        try {
          return await next();
        } catch (error) {
          throw toCallerError(error);
        }
      },
    ],
  });
}

function toCallerError(error: unknown): unknown {
  if (error instanceof HttpException) return fromHttpException(error);

  if (!(error instanceof ORPCError)) {
    logger.error(error instanceof Error ? (error.stack ?? error) : error);
    return error;
  }

  if (error.cause instanceof ValidationError) {
    const [issue] = error.cause.issues;
    if (error.status >= 500) {
      // Not the result itself, which can hold anything.
      logger.error(
        `${error.message}: ${JSON.stringify(
          error.cause.issues.map(({ message, path }) => ({ message, path })),
        )}`,
      );
    } else if (issue) {
      return new ORPCError(error.code, {
        status: error.status,
        message: issue.message,
        data: error.data,
        cause: error.cause,
      });
    }
  }
  return error;
}

function fromHttpException(
  exception: HttpException,
): ORPCError<string, unknown> {
  const status = exception.getStatus();
  const response = exception.getResponse();
  const {
    code,
    message,
    // Nest's own fields, which only repeat the status.
    error: _error,
    statusCode: _statusCode,
    ...data
  }: Record<string, unknown> = typeof response === 'object'
    ? { ...response }
    : { message: response };

  return new ORPCError(
    typeof code === 'string' ? code : (HttpStatus[status] ?? 'UNKNOWN'),
    {
      status,
      message: typeof message === 'string' ? message : exception.message,
      data: Object.keys(data).length > 0 ? data : undefined,
      cause: exception,
    },
  );
}
