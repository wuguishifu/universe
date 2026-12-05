'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@libs/web-ui';
import type { SearchImageHit } from '@projects/janktm-contracts';

import { MessageThread, ResultHeader } from './message-row';

/** A result's thumbnail, which opens the image with the message it was posted in. */
export function ImageTile({ hit }: { hit: SearchImageHit }) {
  const { image, message } = hit;
  const label = `Image from ${message.authorName}`;
  return (
    <Dialog>
      <DialogTrigger
        className="group block aspect-square w-full overflow-hidden rounded-xl bg-muted ring-1 ring-border transition-shadow outline-none hover:ring-2 hover:ring-primary focus-visible:ring-3 focus-visible:ring-primary"
        aria-label={label}
      >
        <img
          src={image.thumbUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-3xl">
        <DialogTitle className="sr-only">{label}</DialogTitle>
        <DialogDescription className="sr-only">
          The image, and the messages around the one it was posted in.
        </DialogDescription>
        <ResultHeader message={message} conversation={hit.conversation} />
        <a
          href={image.url}
          target="_blank"
          rel="noreferrer"
          className="block bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <img
            src={image.url}
            alt={message.text || label}
            width={image.width}
            height={image.height}
            className="mx-auto max-h-[60vh] w-auto object-contain"
          />
        </a>
        <MessageThread
          messages={[...hit.before, message, ...hit.after]}
          hitId={message.id}
        />
      </DialogContent>
    </Dialog>
  );
}
