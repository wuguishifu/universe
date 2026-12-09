// No imports, so the spec can run this file on Node's type stripping.

const UNITS: [string, number][] = [
  ['d', 86_400_000],
  ['h', 3_600_000],
  ['m', 60_000],
  ['s', 1000],
];

/** "3m ago", "in 12h", or "just now" within a few seconds: the largest whole unit. */
export function relativeTime(iso: string, now: number): string {
  const delta = new Date(iso).getTime() - now;
  const size = Math.abs(delta);
  if (size < 5000) return 'just now';
  const [label, unit] = UNITS.find(([, ms]) => size >= ms) ?? ['s', 1000];
  const amount = `${Math.floor(size / unit)}${label}`;
  return delta < 0 ? `${amount} ago` : `in ${amount}`;
}
