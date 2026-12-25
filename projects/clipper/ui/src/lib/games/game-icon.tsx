'use client';

import { cn } from 'cn';
import { useState } from 'react';

/**
 * A game's icon, small and rounded, beside its name. A neutral square stands in for a game without
 * one, or whose icon doesn't load, so names stay lined up.
 */
export function GameIcon({
  src,
  className,
}: {
  src: string | undefined;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | undefined>();
  const classes = cn('size-4 shrink-0 rounded-sm', className);
  if (src === undefined || failed === src) {
    return <span aria-hidden className={cn(classes, 'bg-muted')} />;
  }
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      width={16}
      height={16}
      loading="lazy"
      decoding="async"
      // Discord's CDN serves the icons: tell it nothing about the page they're shown on.
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(src)}
      className={cn(classes, 'bg-muted object-cover')}
    />
  );
}
