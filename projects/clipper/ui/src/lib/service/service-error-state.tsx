'use client';

import { LockIcon, LogInIcon } from 'lucide-react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@libs/web-ui';
import { ClipperServiceError } from '@projects/clipper-client';

import { useClipperUi } from '../providers/clipper-ui-provider';

/**
 * What a view shows when clipper-service wouldn't give it what it asked for: a way to sign in when
 * signed out, a dead end without access, and otherwise the error, with a retry.
 */
export function ServiceErrorState({
  error,
  title,
  onRetry,
}: {
  error: Error;
  /** What couldn't be done, e.g. "Couldn't load your clips". */
  title: string;
  onRetry?: () => void;
}) {
  const { Link, signInHref } = useClipperUi();
  const kind = error instanceof ClipperServiceError ? error.kind : 'failed';

  if (kind === 'signedOut') {
    return (
      <Empty className="min-h-[60svh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LogInIcon />
          </EmptyMedia>
          <EmptyTitle>You&apos;re signed out</EmptyTitle>
          <EmptyDescription>Sign in to see your clips.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline">
            <Link href={signInHref}>Sign in</Link>
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  if (kind === 'noAccess') {
    return (
      <Empty className="min-h-[60svh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LockIcon />
          </EmptyMedia>
          <EmptyTitle>No access to Clips</EmptyTitle>
          <EmptyDescription>{error.message}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        {error.message}
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
