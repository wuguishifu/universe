import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import {
  idempotencyKeySchema,
  notificationSchema,
} from '@platform/notifications-contracts';

import { isAuthorized } from '../../../modules/api-token';
import { notifications } from '../../../modules/notifications/notifications-client';

const bodySchema = notificationSchema.extend({
  idempotencyKey: idempotencyKeySchema.optional(),
});

/**
 * Queues a notification for every sapphire-mobile device that hasn't muted its channel, for callers
 * that can't reach notifications-service directly (e.g. the sapphire-mobile EAS workflow).
 * Takes the same body as notifications-service's POST /api/notifications, minus `source`, with
 * `Authorization: Bearer <API_TOKEN>`.
 */
export async function POST(request: NextRequest) {
  if (!isAuthorized(request.headers.get('authorization'))) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { message: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }
  const { idempotencyKey, ...notification } = parsed.data;

  try {
    const { jobId } = await notifications.send(notification, {
      idempotencyKey,
    });
    return NextResponse.json({ jobId }, { status: 202 });
  } catch (error) {
    // Only the message: an axios error carries the request's headers, tokens included.
    // eslint-disable-next-line no-console
    console.error(
      "Couldn't queue notification:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { message: "Couldn't reach notifications-service" },
      { status: 502 },
    );
  }
}
