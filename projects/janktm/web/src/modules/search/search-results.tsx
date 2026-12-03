import { cn } from 'cn';
import {
  CornerUpLeftIcon,
  ExternalLinkIcon,
  PaperclipIcon,
  SearchXIcon,
} from 'lucide-react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from '@libs/web-ui';
import type {
  SearchHit,
  SearchMessage,
  SearchMode,
} from '@projects/janktm-contracts';

import { loadSearch } from '../janktm-service/search';

import { LocalTime } from './local-time';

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
  if (!result.ok) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Search failed</AlertTitle>
        <AlertDescription>{result.message}</AlertDescription>
      </Alert>
    );
  }
  if (result.hits.length === 0) {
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
  const { message, conversation } = hit;
  const messages = [...hit.before, message, ...hit.after];
  return (
    <article className="overflow-hidden rounded-xl border border-border/60 bg-card">
      <header className="flex items-center gap-2 border-b border-border/60 px-4 py-2 text-sm text-muted-foreground">
        <span className="truncate font-medium text-foreground">
          {conversationLabel(conversation)}
        </span>
        <span aria-hidden>·</span>
        <LocalTime at={message.createdAt} withDate className="shrink-0" />
        {message.url && (
          <a
            href={message.url}
            target="_blank"
            rel="noreferrer"
            className="ml-auto flex shrink-0 items-center gap-1 rounded-md transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Open in Discord
            <ExternalLinkIcon className="size-3.5" />
          </a>
        )}
      </header>
      <ol className="py-2">
        {messages.map((each, index) => (
          <MessageRow
            key={each.id}
            message={each}
            isHit={each.id === message.id}
            // Like Discord: a run of messages from one person shows their name once, and a reply
            // always shows it under its quote.
            showAuthor={
              index === 0 ||
              each.replyTo !== null ||
              messages[index - 1]?.authorId !== each.authorId ||
              each.id === message.id ||
              messages[index - 1]?.id === message.id
            }
          />
        ))}
      </ol>
    </article>
  );
}

function MessageRow({
  message,
  isHit,
  showAuthor,
}: {
  message: SearchMessage;
  isHit: boolean;
  showAuthor: boolean;
}) {
  return (
    <li
      className={cn(
        'border-l-2 px-4 py-1',
        isHit
          ? 'border-primary bg-primary/10'
          : 'border-transparent text-muted-foreground',
        showAuthor && 'mt-1.5',
      )}
    >
      {message.replyTo && (
        <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <CornerUpLeftIcon
            className="size-3 shrink-0"
            aria-label="Replying to"
          />
          <span className="shrink-0 font-medium">
            {message.replyTo.authorName}
          </span>
          <span className="truncate">{message.replyTo.text}</span>
        </p>
      )}
      {showAuthor && (
        <div className="flex items-baseline gap-2">
          <span
            className={cn(
              'font-semibold',
              isHit ? 'text-foreground' : 'text-foreground/80',
            )}
          >
            {message.authorName}
          </span>
          {message.authorIsBot && (
            <span className="rounded bg-muted px-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
              Bot
            </span>
          )}
          <LocalTime at={message.createdAt} className="text-xs" />
        </div>
      )}
      {message.text && (
        <p className="text-sm break-words whitespace-pre-wrap">
          {message.text}
          {message.editedAt !== null && (
            <span className="ml-1 text-xs text-muted-foreground">(edited)</span>
          )}
        </p>
      )}
      {message.attachments.length > 0 && (
        <ul className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
          {message.attachments.map((attachment) => (
            <li key={attachment.url}>
              <a
                href={attachment.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                <PaperclipIcon className="size-3" />
                {attachment.filename}
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function conversationLabel({
  id,
  name,
  parentName,
}: SearchHit['conversation']): string {
  const own = name ?? id;
  return parentName ? `#${parentName} › ${own}` : `#${own}`;
}
