'use client';

import { FilmIcon } from 'lucide-react';
import { useRef, useState } from 'react';

/**
 * A cut's thumbnail. Its URL is signed, so one that fails may just have expired: the page is
 * loaded again (once per URL) for a fresh one. One that fails again, or comes back the same, shows
 * a placeholder.
 */
export function Thumbnail({
  src,
  onExpired,
}: {
  src: string;
  onExpired: () => void;
}) {
  const [failed, setFailed] = useState<string>();
  const retried = useRef(new Set<string>());
  if (failed === src) {
    return (
      <div className="flex size-full items-center justify-center text-muted-foreground">
        <FilmIcon className="size-8" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(src);
        if (retried.current.has(src)) return;
        retried.current.add(src);
        onExpired();
      }}
      className="size-full object-cover transition-transform group-hover:scale-[1.02]"
    />
  );
}
