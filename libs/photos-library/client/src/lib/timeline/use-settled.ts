import { useEffect, useRef, useState } from 'react';

/** How long something stays on screen before it loads: scrolling past doesn't take this long. */
const SETTLE_MS = 150;

/** Which of these keys have been there for a while, rather than on their way past. */
export function useSettled(keys: readonly string[]): ReadonlySet<string> {
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const since = useRef(new Map<string, number>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const joined = keys.join();
  useEffect(() => {
    const now = performance.now();
    const before = since.current;
    since.current = new Map(
      joined.split(',').map((key) => [key, before.get(key) ?? now]),
    );
    // Each change has its own timer, so scrolling on doesn't put off what's still there.
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setSettled(
        new Set(
          [...since.current].filter(([, at]) => at <= now).map(([key]) => key),
        ),
      );
    }, SETTLE_MS);
    timers.current.add(timer);
  }, [joined]);

  useEffect(() => {
    const running = timers.current;
    return () => running.forEach(clearTimeout);
  }, []);
  return settled;
}
