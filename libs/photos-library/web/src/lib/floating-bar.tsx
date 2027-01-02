'use client';

import { cn } from 'cn';
import { CheckIcon, CircleCheckIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import type { ItemSelection } from '@libs/photos-library-client';
import { Button } from '@libs/web-ui';

/**
 * Buttons over the bottom right of a grid, there however far it's scrolled. They stay clear of the
 * date bar beside it, and above the upload tray while that's open.
 */
export function FloatingBar({ children }: { children: ReactNode }) {
  return (
    <>
      {/* Room at the end of the page, so they never cover the last row. */}
      <div aria-hidden className="h-10" />
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(max(var(--upload-tray-top,0px),env(safe-area-inset-bottom))+1rem)] z-20">
        {/* As wide as the page, so they stay with the grid on a wide screen. */}
        <div className="mx-auto flex max-w-7xl justify-end gap-2 pr-12 pl-4 *:pointer-events-auto sm:pr-18 sm:pl-6">
          {children}
        </div>
      </div>
    </>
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

/** Starts and stops selecting, from the `FloatingBar`. */
export function FloatingSelectButton({
  selection,
}: {
  selection: ItemSelection;
}) {
  return selection.active ? (
    <FloatingButton onClick={() => selection.end()}>
      <CheckIcon data-icon="inline-start" />
      Done
    </FloatingButton>
  ) : (
    <FloatingButton onClick={() => selection.start()}>
      <CircleCheckIcon data-icon="inline-start" />
      Select
    </FloatingButton>
  );
}
