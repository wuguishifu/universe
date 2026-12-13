/**
 * Reads back the objects `import-convex` printed for the items it left out (Convex's duplicates,
 * and copies of a file their album already had), from its saved output. Pure, so it's tested on
 * its own; delete-import-duplicates.ts does the deleting.
 */

/** The section titles import-convex.ts prints, up to their count in parentheses. */
const SECTION_TITLES = [
  'Duplicates, not imported: delete their objects by hand',
  'Same file as an earlier item of their album, not imported: delete their objects by hand',
];

export type S3Object = { bucket: string; key: string };

export type LeftOutObjects = {
  /** Items listed, over every section. */
  items: number;
  objects: S3Object[];
  /** Backup copies listed with an item: these are left alone. */
  backups: S3Object[];
};

export class ReportParseError extends Error {}

/**
 * The objects listed in the output's left-out sections. Each section reads
 *
 *   <title> (<count>):
 *     <album>/<file name> (<convex id>[, kept <convex id>])
 *       <bucket>/<key>
 *       <bucket>/<key> (backup)
 *
 * Throws if a section's count doesn't match the items under it, or a line doesn't fit.
 */
export function parseLeftOutObjects(output: string): LeftOutObjects {
  const lines = output.replace(/\r/g, '').split('\n');
  const result: LeftOutObjects = { items: 0, objects: [], backups: [] };
  let section: { title: string; expected: number; items: number } | null = null;

  const endSection = () => {
    if (section && section.items !== section.expected) {
      throw new ReportParseError(
        `"${section.title}" says ${section.expected} items but lists ${section.items}`,
      );
    }
    section = null;
  };

  for (const [index, line] of lines.entries()) {
    const title = SECTION_TITLES.find((t) => line.startsWith(`${t} (`));
    if (title) {
      endSection();
      const expected = /\((\d+)\):$/.exec(line)?.[1];
      if (!expected) {
        throw new ReportParseError(`Line ${index + 1}: no count in "${line}"`);
      }
      section = { title, expected: Number(expected), items: 0 };
      continue;
    }
    if (!section) continue;
    if (line.startsWith('    ')) {
      if (section.items === 0) {
        throw new ReportParseError(
          `Line ${index + 1}: an object before any item`,
        );
      }
      const object = line.slice(4);
      const backup = object.endsWith(' (backup)');
      const path = backup ? object.slice(0, -' (backup)'.length) : object;
      const slash = path.indexOf('/');
      if (slash <= 0 || slash === path.length - 1) {
        throw new ReportParseError(
          `Line ${index + 1}: "${object}" isn't bucket/key`,
        );
      }
      const parsed = {
        bucket: path.slice(0, slash),
        key: path.slice(slash + 1),
      };
      (backup ? result.backups : result.objects).push(parsed);
    } else if (line.startsWith('  ')) {
      section.items++;
      result.items++;
    } else {
      // A blank line, or whatever's printed next, ends the section.
      endSection();
    }
  }
  endSection();
  return result;
}
