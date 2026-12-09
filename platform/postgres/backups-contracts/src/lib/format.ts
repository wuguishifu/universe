// No imports, so the spec can run this file on Node's type stripping.

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** 10_234_000_000 → "10.2 GB". Powers of 1000, as storage is billed. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1000)
    return `${Math.max(0, Math.round(bytes || 0))} B`;
  const last = BYTE_UNITS.length - 1;
  let exponent = Math.min(Math.floor(Math.log10(bytes) / 3), last);
  let shown = round(bytes / 1000 ** exponent);
  // 999_999 B is 999.999 KB, which rounds to 1000: show it in the next unit up instead.
  if (Number(shown) >= 1000 && exponent < last) {
    exponent += 1;
    shown = round(bytes / 1000 ** exponent);
  }
  return `${shown} ${BYTE_UNITS[exponent]}`;
}

/** About three significant digits. */
function round(value: number): string {
  return value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2);
}

/** 93_784_000 → "1d 2h", 150_000 → "2m 30s": the largest unit and the one after it. */
export function formatDuration(ms: number): string {
  const units: [string, number][] = [
    ['d', 86_400_000],
    ['h', 3_600_000],
    ['m', 60_000],
    ['s', 1000],
  ];
  const first = units.findIndex(([, size]) => ms >= size);
  if (first < 0) return `${Math.max(0, Math.round(ms))}ms`;
  let rest = Math.round(ms);
  const parts: string[] = [];
  for (const [label, size] of units.slice(first, first + 2)) {
    const count = Math.floor(rest / size);
    rest -= count * size;
    if (count > 0) parts.push(`${count}${label}`);
  }
  return parts.join(' ');
}
