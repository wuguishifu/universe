import { cn } from 'cn';
import {
  CornerUpLeftIcon,
  ExternalLinkIcon,
  PaperclipIcon,
} from 'lucide-react';

import { Badge } from '@libs/web-ui';
import type { SearchHit, SearchMessage } from '@projects/janktm-contracts';

import { LocalTime } from './local-time';

/** A result's channel, when its message was sent, and a link to it in Discord. */
export function ResultHeader({
  message,
  conversation,
}: {
  message: SearchMessage;
  conversation: SearchHit['conversation'];
}) {
  return (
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
  );
}

/** A result's messages, oldest first, with the one it's about (`hitId`) highlighted. */
export function MessageThread({
  messages,
  hitId,
}: {
  messages: SearchMessage[];
  hitId: string;
}) {
  return (
    <ol className="py-2">
      {messages.map((each, index) => (
        <MessageRow
          key={each.id}
          message={each}
          isHit={each.id === hitId}
          // Like Discord: a run of messages from one person shows their name once, and a reply
          // always shows it under its quote.
          showAuthor={
            index === 0 ||
            each.replyTo !== null ||
            messages[index - 1]?.authorId !== each.authorId ||
            each.id === hitId ||
            messages[index - 1]?.id === hitId
          }
        />
      ))}
    </ol>
  );
}

/** One message of a result, Discord-style. */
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
            <Badge variant="secondary" className="self-center uppercase">
              Bot
            </Badge>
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

/** `#channel`, or `#forum › thread`. */
function conversationLabel({
  id,
  name,
  parentName,
}: SearchHit['conversation']): string {
  const own = name ?? id;
  return parentName ? `#${parentName} › ${own}` : `#${own}`;
}
