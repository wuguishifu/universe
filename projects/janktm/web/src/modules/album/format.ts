const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const dayAndTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** "Jun 12, 2022", or a range like "Jun 12 – 14, 2022". */
export function formatDateRange(
  startAt: number | null,
  endAt: number | null,
): string | null {
  if (startAt === null) return null;
  return day.formatRange(startAt, endAt ?? startAt);
}

/** "Jun 12, 2022". */
export function formatDay(at: number): string {
  return day.format(at);
}

/** A date input's value ("2022-06-12") for the day `at` is in, in local time. */
export function toDateInput(at: number): string {
  const date = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * `toDateInput`'s other way: noon that day in local time (so it's still that day a few time zones
 * away), or null for an empty or partly typed value.
 */
export function fromDateInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  // The regex has matched, so the defaults never apply.
  const [year = 0, month = 1, date = 1] = match.slice(1).map(Number);
  return new Date(year, month - 1, date, 12).getTime();
}

export function formatTakenAt(takenAt: number): string {
  return dayAndTime.format(takenAt);
}

/** "0:07", "12:34", "1:02:03". */
export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}

export function formatCount(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Album titles start as folder names like "2022-06-12 GRADUATION!", and the date is shown on its
 * own, so a leading ISO date is dropped (unless that's all there is).
 */
export function displayTitle(title: string): string {
  return title.replace(/^\d{4}-\d{2}(-\d{2})?[\s_-]+/, '') || title;
}
