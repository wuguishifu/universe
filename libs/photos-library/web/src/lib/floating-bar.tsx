'use client';

import { cn } from 'cn';
import { CircleCheckIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import type { ItemSelection } from '@libs/photos-library-client';
import { Button } from '@libs/web-ui';

/**
 * Buttons at the top right of a page with a `Timeline`, level with its title, which stay under the
 * app's header (`--album-sticky-top`) as the grid scrolls. It goes right before the title, in the
 * element that holds the grid too, and takes no room. `SelectionBar` goes in the same place, so only
 * one of them should be there at a time.
 */
export function FloatingBar({ children }: { children: ReactNode }) {
  return (
    <div
      className={cn(
        'pointer-events-none sticky top-(--album-sticky-top,0px) z-20 flex h-0 items-start justify-end gap-2 *:pointer-events-auto *:mt-3',
        // Over the grid, clear of the date bar if there is one.
        'pr-2 has-[~*_[data-date-bar]]:pr-6 sm:has-[~*_[data-date-bar]]:pr-12',
        // The grid's notices go under it on a phone, where they'd overlap.
        'max-sm:[&~*]:[--floating-bar-height:3rem]',
      )}
    >
      {children}
    </div>
  );
}

/** A see-through button for the `FloatingBar`, blurring the photos under it. */
export function FloatingButton({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'variant'>) {
  return (
    <Button
      variant="outline"
      size="lg"
      className={cn(
        'h-10 rounded-full border-foreground/15 bg-background/60 px-4 shadow-lg backdrop-blur-xl backdrop-saturate-150',
        'hover:bg-background/80 aria-expanded:bg-background/80',
        'dark:border-foreground/15 dark:bg-background/60 dark:hover:bg-background/80',
        className,
      )}
      {...props}
    />
  );
}

/** Starts selecting, from the `FloatingBar`. `SelectionBar` stops it. */
export function FloatingSelectButton({
  selection,
  disabled,
}: {
  selection: ItemSelection;
  disabled?: boolean;
}) {
  return (
    <FloatingButton disabled={disabled} onClick={() => selection.start()}>
      <CircleCheckIcon data-icon="inline-start" />
      Select
    </FloatingButton>
  );
}
