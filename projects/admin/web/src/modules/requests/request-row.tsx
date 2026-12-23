'use client';

import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useState } from 'react';

import { Badge, Button, Spinner } from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { errorMessage, formatDate } from '../format';

type AccessRequest = FunctionReturnType<
  typeof api.access.admin.requests
>['requests'][number];

/** Someone asking for an app, with buttons to answer. A declined request can still be approved. */
export function RequestRow({
  request,
  declined,
}: {
  request: AccessRequest;
  declined: boolean;
}) {
  const approve = useMutation(api.access.admin.approveRequest);
  const decline = useMutation(api.access.admin.declineRequest);
  const [pending, setPending] = useState<'approve' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The row goes away once it's done, so only a failure needs clearing up after.
  const run = async (
    action: 'approve' | 'decline',
    mutate: () => Promise<unknown>,
  ) => {
    setPending(action);
    setError(null);
    try {
      await mutate();
    } catch (caught) {
      setError(errorMessage(caught));
      setPending(null);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{request.email}</span>
          <Badge variant="outline">{request.appLabel}</Badge>
        </div>
        {request.note && (
          <p className="break-words whitespace-pre-line">{request.note}</p>
        )}
        <div className="text-xs text-muted-foreground">
          Asked {formatDate(request.requestedAt)}
          {request.hasAccount && ' · has an account'}
        </div>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        {!declined && (
          <Button
            variant="outline"
            size="sm"
            disabled={pending !== null}
            onClick={() =>
              void run('decline', () => decline({ requestId: request.id }))
            }
          >
            {pending === 'decline' && <Spinner />}
            Decline
          </Button>
        )}
        <Button
          size="sm"
          disabled={pending !== null}
          onClick={() =>
            void run('approve', () => approve({ requestId: request.id }))
          }
        >
          {pending === 'approve' && <Spinner />}
          Approve
        </Button>
      </div>
    </li>
  );
}
