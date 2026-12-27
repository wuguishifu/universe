/** When the photo was taken, best first. */
const DATE_PROPERTIES = [
  'exif:DateTimeOriginal',
  'photoshop:DateCreated',
  'xmp:CreateDate',
];

/** Whether a file is an XMP sidecar, by its name. */
export function isSidecar(name: string): boolean {
  return /[^/\\]\.xmp$/i.test(name);
}

/**
 * When an XMP sidecar says its photo or video was taken, in ms. Photo apps export these beside the
 * originals (Apple Photos' "Export IPTC as XMP"), with dates the files themselves may not have. A
 * time without an offset is read in this machine's time zone. Undefined if it has no date and time.
 *
 * XMP writes a property as an element or as an attribute, so this looks for either rather than
 * parsing the XML, which React Native has no parser for.
 */
export function readSidecarDate(xmp: string): number | undefined {
  for (const property of DATE_PROPERTIES) {
    const match = new RegExp(
      `<${property}(?:\\s[^>]*)?>\\s*([^<]+?)\\s*</|\\s${property}\\s*=\\s*["']\\s*([^"']+?)\\s*["']`,
    ).exec(xmp);
    const at = parseXmpDate(match?.[1] ?? match?.[2] ?? '');
    if (at !== undefined) return at;
  }
  return undefined;
}

/** "2021-10-24T03:28:38-07:00", with the seconds, fraction and offset optional. */
function parseXmpDate(value: string): number | undefined {
  // Only with a time: a bare date would be midnight UTC, often the day before.
  const pattern =
    /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
  const [, year, month, day] = pattern.exec(value) ?? [];
  if (!year || !month || !day) return undefined;
  // `Date.parse` rolls the 30th of February over into March.
  const daysInMonth = new Date(Date.UTC(+year, +month, 0)).getUTCDate();
  if (+day > daysInMonth) return undefined;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : at;
}
