import { ImagesIcon } from 'lucide-react';

/** Memories' mark, for empty states and albums without a cover. Strokes with `currentColor`. */
export function MemoriesMark({ className }: { className?: string }) {
  return <ImagesIcon aria-hidden strokeWidth={1.5} className={className} />;
}
