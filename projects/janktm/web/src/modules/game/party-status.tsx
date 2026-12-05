import Link from 'next/link';

import {
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Spinner,
} from '@libs/web-ui';

/** What to show while a party is loading, failed to load, or doesn't exist. */
export function PartyStatus({
  code,
  isError,
  isPending,
}: {
  code: string;
  isError: boolean;
  isPending: boolean;
}) {
  if (isError) {
    return <Message title="Couldn't load the party">Try refreshing.</Message>;
  }
  if (isPending) {
    return (
      <div className="flex justify-center pt-24">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  return (
    <Message title={`No party with code ${code}`}>
      Double-check the code with your host.
    </Message>
  );
}

function Message({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Empty className="pt-24">
      <EmptyHeader>
        <EmptyTitle className="font-display text-2xl font-semibold">
          <h1>{title}</h1>
        </EmptyTitle>
        <EmptyDescription className="text-base">{children}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild variant="outline">
          <Link href="/game">Enter a different code</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
