import { SearchXIcon } from 'lucide-react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Card,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from '@libs/web-ui';
import type { SearchHit, SearchMode } from '@projects/janktm-contracts';

import { loadSearch } from '../janktm-service/search';

import { MessageThread, ResultHeader } from './message-row';

const RESULT_LIMIT = 20;
/** Messages shown on each side of a message result (a conversation result shows its window). */
const CONTEXT = 3;

export async function SearchResults({
  q,
  channelId,
  mode,
}: {
  q: string;
  channelId: string | undefined;
  mode: SearchMode;
}) {
  const result = await loadSearch({
    q,
    channelId,
    mode,
    limit: RESULT_LIMIT,
    context: CONTEXT,
  });
  if (!result.ok) return <SearchFailed message={result.message} />;
  if (result.hits.length === 0) return <NothingFound />;
  return (
    <ol className="space-y-4">
      {result.hits.map((hit) => (
        <li key={hit.message.id}>
          <HitCard hit={hit} />
        </li>
      ))}
    </ol>
  );
}

export function SearchFailed({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Search failed</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export function NothingFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon />
        </EmptyMedia>
        <EmptyTitle>Nothing found</EmptyTitle>
        <EmptyDescription>
          Try describing it differently, or search every channel.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function SearchResultsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Searching">
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="h-48 rounded-xl" />
      ))}
    </div>
  );
}

function HitCard({ hit }: { hit: SearchHit }) {
  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-none">
      <ResultHeader message={hit.message} conversation={hit.conversation} />
      <MessageThread
        messages={[...hit.before, hit.message, ...hit.after]}
        hitId={hit.message.id}
      />
    </Card>
  );
}
