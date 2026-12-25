'use client';

import { BriefcaseIcon, LandmarkIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';

import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Spinner,
} from '@libs/web-ui';
import type { LinkKind } from '@projects/finance-contracts';

import { createLinkToken, exchangePublicToken } from './actions';
import { openPlaidLink } from './plaid-link';

const LINK_OPTIONS: {
  kind: LinkKind;
  label: string;
  icon: typeof LandmarkIcon;
}[] = [
  { kind: 'bank', label: 'Bank or credit card', icon: LandmarkIcon },
  { kind: 'investments', label: 'Brokerage or 401(k)', icon: BriefcaseIcon },
];

type Status =
  | { state: 'idle' }
  | { state: 'linking'; kind: LinkKind }
  | { state: 'linked'; institutionName: string | null }
  | { state: 'error'; message: string };

/**
 * Buttons to link institutions through Plaid Link, above `children`: the linked ones (see
 * ConnectionList). Linking runs in finance-service; this only opens Link and hands its public token
 * over.
 */
export function Connections({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>({ state: 'idle' });

  const link = async (kind: LinkKind) => {
    const fail = (error: unknown) =>
      setStatus({
        state: 'error',
        message: error instanceof Error ? error.message : String(error),
      });

    setStatus({ state: 'linking', kind });
    // Actions reject when the request doesn't get through (e.g. offline): catch those too, so the
    // buttons don't stay disabled.
    try {
      const token = await createLinkToken(kind);
      if (!token.ok) {
        setStatus({ state: 'error', message: token.message });
        return;
      }

      await openPlaidLink(token.linkToken, {
        onSuccess: async (publicToken) => {
          try {
            const result = await exchangePublicToken({ publicToken, kind });
            setStatus(
              result.ok
                ? { state: 'linked', institutionName: result.institutionName }
                : { state: 'error', message: result.message },
            );
          } catch (error) {
            fail(error);
          }
        },
        onExit: (error) =>
          setStatus(
            error
              ? {
                  state: 'error',
                  message: error.display_message ?? error.error_message,
                }
              : { state: 'idle' },
          ),
      });
    } catch (error) {
      fail(error);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connections</CardTitle>
        <CardDescription>
          Institutions linked through Plaid. Link from a desktop browser: banks
          that sign in through their own site don&apos;t work on mobile yet.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {LINK_OPTIONS.map(({ kind, label, icon: Icon }) => (
            <Button
              key={kind}
              variant="outline"
              disabled={status.state === 'linking'}
              onClick={() => link(kind)}
            >
              {status.state === 'linking' && status.kind === kind ? (
                <Spinner />
              ) : (
                <Icon />
              )}
              <PlusIcon className="-ml-1 size-3" />
              {label}
            </Button>
          ))}
        </div>

        {status.state === 'error' && (
          <Alert variant="destructive">
            <AlertDescription>{status.message}</AlertDescription>
          </Alert>
        )}
        {status.state === 'linked' && (
          <p role="status" className="text-sm text-muted-foreground">
            Linked {status.institutionName ?? 'the institution'}.
          </p>
        )}

        {children}
      </CardContent>
    </Card>
  );
}
