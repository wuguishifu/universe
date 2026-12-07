'use client';

import { LockIcon } from 'lucide-react';
import Link from 'next/link';

import { REDIRECT_PARAM } from '@libs/web-auth';
import {
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@libs/web-ui';

/** What anyone but a private cut's owner sees, and what a cut that doesn't exist looks like. */
export function PrivateClip({ cutId }: { cutId: string }) {
  const signIn = `/sign-in?${new URLSearchParams({
    [REDIRECT_PARAM]: `/clips/${cutId}`,
  })}`;
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <LockIcon />
        </EmptyMedia>
        <EmptyTitle>This clip is private</EmptyTitle>
        <EmptyDescription>
          Only the person who recorded it can see it. If it&apos;s yours, sign
          in to watch it or make it public.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild variant="outline">
          <Link href={signIn}>Sign in</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
