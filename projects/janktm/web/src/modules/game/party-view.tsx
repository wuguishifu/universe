'use client';

import { CheckIcon, CopyIcon, PencilIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { useQuery } from '../convex/use-query';

import { EventCard } from './event-card';
import { ordinal, pointsLabel } from './format';
import { JoinParty } from './join-party';
import { MyName } from './my-name';
import { PartyStatus } from './party-status';
import { Standings } from './standings';
import type { Party, PartyPlayer } from './types';
import { usePlayerId } from './use-player-id';

export function PartyView({
  code,
  justCreated,
}: {
  code: string;
  justCreated: boolean;
}) {
  const {
    data: party,
    isPending,
    isError,
  } = useQuery(api.game.parties.get, {
    code,
  });
  const [playerId, setPlayerId] = usePlayerId(code);

  if (isError || isPending || playerId === undefined || !party) {
    return (
      <PartyStatus
        code={code}
        isError={isError}
        isPending={isPending || playerId === undefined}
      />
    );
  }

  const me = party.players.find((player) => player._id === playerId);

  return (
    <div className="space-y-5">
      <PartyHeader party={party} />

      {justCreated && !me && (
        <Alert className="border-primary/30 bg-primary/10 p-4">
          <AlertTitle className="font-semibold">
            Your party is ready!
          </AlertTitle>
          <AlertDescription className="mt-1">
            <p>
              Have guests go to this site and enter{' '}
              <span className="font-mono font-bold text-foreground">
                {party.party.code}
              </span>
              . Join below if you&apos;re playing too.
            </p>
          </AlertDescription>
        </Alert>
      )}

      {me ? (
        <YourScore party={party} me={me} onSwitch={() => setPlayerId(null)} />
      ) : (
        <JoinParty
          code={party.party.code}
          players={party.players}
          onJoined={setPlayerId}
        />
      )}

      <Tabs defaultValue="events" className="gap-5">
        <TabsList className="sticky top-2 z-10 w-full rounded-xl border bg-card/90 p-1 shadow-xs backdrop-blur group-data-horizontal/tabs:h-11">
          <TabsTrigger value="events" className="font-semibold">
            Events
          </TabsTrigger>
          <TabsTrigger value="standings" className="font-semibold">
            Standings
          </TabsTrigger>
        </TabsList>
        <TabsContent value="events" className="space-y-3">
          {party.events.map((event) => (
            <EventCard
              key={event._id}
              event={event}
              players={party.players}
              me={me}
            />
          ))}
        </TabsContent>
        <TabsContent value="standings">
          <Standings standings={party.standings} meId={me?._id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function PartyHeader({ party }: { party: Party }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(party.party.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (e.g. plain http on a LAN IP); the code is on screen anyway.
    }
  };

  return (
    <header className="space-y-1">
      <div className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
        <Link href="/game" className="hover:text-foreground">
          ← Game Night
        </Link>
        <Link
          href={`/game/${party.party.code}/edit`}
          className="flex items-center gap-1.5 font-medium hover:text-foreground"
        >
          <PencilIcon className="size-3.5" /> Edit party
        </Link>
      </div>
      <div className="flex items-start justify-between gap-4">
        <h1 className="font-display text-3xl leading-tight text-balance wrap-break-word font-semibold tracking-tight">
          {party.party.name}
        </h1>
        <Button
          variant="outline"
          onClick={() => void copy()}
          className="mt-0.5 h-auto gap-2 px-3 py-2 font-mono text-lg font-bold tracking-widest"
          aria-label={`Party code ${party.party.code}, copy`}
        >
          {party.party.code}
          {copied ? (
            <CheckIcon className="size-4 text-primary" />
          ) : (
            <CopyIcon className="size-4 text-muted-foreground" />
          )}
        </Button>
      </div>
    </header>
  );
}

function YourScore({
  party,
  me,
  onSwitch,
}: {
  party: Party;
  me: PartyPlayer;
  onSwitch: () => void;
}) {
  const standing = party.standings.find((s) => s.playerId === me._id);
  const total = standing?.total ?? 0;
  const tied =
    standing !== undefined &&
    party.standings.filter((s) => s.rank === standing.rank).length > 1;

  return (
    <section className="flex items-end justify-between gap-4 rounded-xl border border-primary/25 bg-primary/5 p-4 shadow-xs">
      <div className="min-w-0 flex-1">
        <MyName me={me} onSwitch={onSwitch} />
        <p className="mt-1 font-display text-3xl font-semibold">
          {pointsLabel(total)}
        </p>
      </div>
      {standing && (
        <div className="text-right">
          <p className="font-display text-3xl font-semibold">
            {tied && <span className="text-lg opacity-80">T-</span>}
            {ordinal(standing.rank)}
          </p>
          <p className="text-sm opacity-80">of {party.standings.length}</p>
        </div>
      )}
    </section>
  );
}
