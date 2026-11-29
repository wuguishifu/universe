'use client';

import { useEffect, useRef } from 'react';

/**
 * Calls `onVisible` when it comes within a screen or so of the viewport. It reobserves whenever it
 * becomes active again, so a short page that still doesn't fill the screen keeps loading.
 */
export function LoadMoreSentinel({
  active,
  onVisible,
}: {
  active: boolean;
  onVisible: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onVisibleRef = useRef(onVisible);
  useEffect(() => {
    onVisibleRef.current = onVisible;
  });

  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && onVisibleRef.current(),
      { rootMargin: '1200px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  return <div ref={ref} aria-hidden className="h-px" />;
}
