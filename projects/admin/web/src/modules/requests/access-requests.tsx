'use client';

import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { ChevronDownIcon } from 'lucide-react';
import { useState } from 'react';

import {
  Badge,
  Button,
  Card,
  CardContent,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { errorMessage, formatDate } from '../format';

type AccessRequest = FunctionReturnType<
  typeof api.access.admin.requests
>['pending'][number];

/** People asking for an app. Takes up no room when nobody has. */
export function AccessRequests() {
  const requests = useQuery(api.access.admin.requests);
  if (!requests) return null;
  const { pending, declined } = requests;
  if (pending.length === 0 && declined.length === 0) return null;

  return (
    <section className="space-y-4" aria-labelledby="access-requests">
      <div>
        <h2 id="access-requests" className="text-xl font-semibold">
          Requests
        </h2>
        <p className="text-sm text-muted-foreground">
          Approving gives them the app and emails them. Declining tells them
          nothing, and they can&apos;t ask again.
        </p>
      </div>
      {pending.length === 0 ? (
        <p className="text-sm text-muted-foreground">No one is waiting.</p>
      ) : (
        <RequestCard requests={pending} />
      )}
      {declined.length > 0 && (
        <Collapsible className="space-y-2">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="group">
              Declined ({declined.length})
              <ChevronDownIcon className="transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <RequestCard requests={declined} declined />
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}

function RequestCard({
  requests,
  declined = false,
}: {
  requests: AccessRequest[];
  declined?: boolean;
}) {
  return (
    <Card className="py-0">
      <CardContent className="px-0">
        <ul className="divide-y">
          {requests.map((request) => (
            <RequestRow
              key={request.id}
              request={request}
              declined={declined}
            />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function RequestRow({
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
