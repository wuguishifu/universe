import type { SVGProps } from 'react';

import { cn } from '@libs/web-ui';

/** The logo's little monitor with ^^ eyes. Strokes with `currentColor`. */
export function MonitorMark({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="2 6 56 52"
      fill="none"
      stroke="currentColor"
      strokeWidth={3.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
      {...props}
    >
      <rect x="4" y="8" width="52" height="40" rx="2.5" />
      <path d="M14.5 26 20 20.5l5.5 5.5M34.5 26l5.5-5.5 5.5 5.5" />
      <path d="M22 48v8M38 48v8M14 56h32" />
    </svg>
  );
}

/** "JANK" and the monitor, sized by the font size. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Jank™"
      className={cn(
        'inline-flex items-center gap-[0.28em] font-display leading-none font-bold tracking-tight text-foreground uppercase',
        className,
      )}
    >
      <span aria-hidden>Jank</span>
      <MonitorMark className="h-[0.78em] w-auto text-primary" />
    </span>
  );
}
