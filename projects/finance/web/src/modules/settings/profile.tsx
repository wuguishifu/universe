'use client';

import { useQuery } from 'convex/react';
import { LogOutIcon } from 'lucide-react';

import {
  Button,
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { useSignOut } from '../layout/use-sign-out';

export function Profile() {
  const viewer = useQuery(api.users.viewer);
  const { signOut, signingOut } = useSignOut();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>
          {viewer === undefined ? (
            <Skeleton className="h-4 w-48" />
          ) : (
            (viewer?.email ?? 'No email')
          )}
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            disabled={signingOut}
            onClick={signOut}
          >
            {signingOut ? <Spinner /> : <LogOutIcon />}
            Sign out
          </Button>
        </CardAction>
      </CardHeader>
    </Card>
  );
}
