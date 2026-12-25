'use client';

import { CloudOffIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle, Button } from '@libs/web-ui';
import { ClipperServiceError } from '@projects/clipper-client';

import { useClipperUi } from '../providers/clipper-ui-provider';

/**
 * Why what's uploaded isn't listed, where what's on the device is (see ClipperLocalProvider):
 * signed out, without access, offline, or the service couldn't be reached.
 */
export function CloudUnavailable({
  what,
  error,
  onRetry,
}: {
  /** What isn't listed, e.g. "the recordings you uploaded". */
  what: string;
  /** Null while offline. */
  error: Error | null;
  onRetry: () => void;
}) {
  const { Link, signInHref } = useClipperUi();
  const kind =
    error === null
      ? 'unreachable'
      : error instanceof ClipperServiceError
        ? error.kind
        : 'failed';
  const message = error?.message ?? "You're offline.";
  return (
    <Alert>
      <CloudOffIcon />
      <AlertTitle>
        {kind === 'signedOut'
          ? `Sign in to see ${what}`
          : `Couldn't show ${what}`}
      </AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        {kind === 'signedOut'
          ? 'The ones on this device are below.'
          : `${message} The ones on this device are below.`}
        {kind === 'signedOut' ? (
          <Button asChild variant="outline" size="sm">
            <Link href={signInHref}>Sign in</Link>
          </Button>
        ) : (
          kind !== 'noAccess' && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          )
        )}
      </AlertDescription>
    </Alert>
  );
}
