import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  isUploadable,
  livePhotoCandidates,
  namesInFull,
  sidecarsOf,
} from '@libs/photos-library-client';
import { MAX_UPLOAD_BYTES } from '@libs/photos-library-contracts';
import { isSidecar } from '@libs/photos-library-media';

/** A file on disk, as it was when it was found. */
export type SourceFile = {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
};

/**
 * Files that go to the queue together: one, or a still and the MOV that may be its Live Photo's,
 * with the XMP sidecars that say when they were taken.
 */
export type Unit = { files: SourceFile[]; sidecars: SourceFile[] };

export type Scan = {
  /** Photos and videos. */
  files: SourceFile[];
  sidecars: SourceFile[];
  /** Files left out, by why: their extension, if the library doesn't take it, or their size. */
  skipped: Map<string, string[]>;
  /** Photos libraries found, which hold more than their originals and aren't looked into. */
  libraries: string[];
};

/** Every photo, video and sidecar under `roots`, in path order. Hidden files and folders are left out. */
export async function scan(roots: string[]): Promise<Scan> {
  const found = new Map<string, SourceFile>();
  const skipped = new Map<string, Set<string>>();
  const libraries = new Set<string>();

  const skip = (reason: string, file: string) =>
    skipped.set(reason, (skipped.get(reason) ?? new Set()).add(file));
  /** For what's in the folders: one that can't be read, or is gone since, doesn't stop the rest. */
  const orSkip = async (file: string, add: (file: string) => Promise<void>) => {
    try {
      await add(file);
    } catch {
      skip('unreadable', file);
    }
  };
  const addFile = async (file: string) => {
    const name = path.basename(file);
    const { size, mtimeMs } = await stat(file);
    const reason = skipReason(name, size);
    if (reason === undefined) {
      found.set(file, { path: file, name, size, mtimeMs });
    } else {
      skip(reason, file);
    }
  };
  const addFolder = async (folder: string) => {
    if (folder.toLowerCase().endsWith('.photoslibrary')) {
      libraries.add(folder);
      return;
    }
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const child = path.join(folder, entry.name);
      if (entry.isDirectory()) await orSkip(child, addFolder);
      else if (entry.isFile()) await orSkip(child, addFile);
    }
  };

  for (const root of roots.map((root) => path.resolve(root))) {
    if ((await stat(root)).isDirectory()) await addFolder(root);
    else await addFile(root);
  }
  const all = [...found.values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  return {
    files: all.filter(({ name }) => !isSidecar(name)),
    sidecars: all.filter(({ name }) => isSidecar(name)),
    skipped: new Map(
      [...skipped].map(([reason, files]) => [reason, [...files].sort()]),
    ),
    libraries: [...libraries],
  };
}

function skipReason(name: string, size: number): string | undefined {
  if (size === 0) return 'empty';
  if (!isUploadable(name) && !isSidecar(name)) {
    return path.extname(name).toLowerCase() || 'without an extension';
  }
  if (size > MAX_UPLOAD_BYTES) {
    return `over ${MAX_UPLOAD_BYTES / 1024 ** 3} GiB`;
  }
  return undefined;
}

/**
 * Puts files together with what goes with them, within a folder, since cameras reuse names in
 * different ones: each still with the MOV that might be its Live Photo's (the queue checks their
 * content identifiers before it sends them as one), and each file with its sidecar. `unmatched`
 * sidecars have no file, or more than one.
 *
 * It takes every file there is, sent or not: with some left out, a name that could be two files'
 * would look like it's one's.
 */
export function toUnits({
  files,
  sidecars,
}: Pick<Scan, 'files' | 'sidecars'>): {
  units: Unit[];
  unmatched: SourceFile[];
} {
  const folders = new Map<string, SourceFile[]>();
  for (const file of [...files, ...sidecars]) {
    const folder = path.dirname(file.path);
    const siblings = folders.get(folder);
    if (siblings) siblings.push(file);
    else folders.set(folder, [file]);
  }
  const units: Unit[] = [];
  const unmatched: SourceFile[] = [];
  for (const siblings of folders.values()) {
    const videoOf = livePhotoCandidates(siblings);
    const videos = new Set(videoOf.values());
    const sidecarOf = sidecarsOf(siblings, isSidecar, videos);
    const matched = new Set(sidecarOf.values());
    siblings.forEach((file, i) => {
      if (isSidecar(file.name)) {
        if (!matched.has(i)) unmatched.push(file);
        return;
      }
      if (videos.has(i)) return;
      const video = videoOf.get(i);
      const members = video === undefined ? [i] : [i, video];
      const at = (index: number | undefined) =>
        index === undefined ? [] : (siblings[index] ?? []);
      units.push({
        files: members.flatMap(at),
        sidecars: members.flatMap((member) => at(sidecarOf.get(member))),
      });
    });
  }
  return { units, unmatched };
}

/**
 * What's left of a unit once the files that `isSent` are taken out, or null for nothing. A still and
 * MOV that were sent separately weren't a Live Photo, so a sidecar with only the name they share
 * doesn't say which it's about, and goes with neither.
 */
export function unsentOf(
  unit: Unit,
  isSent: (file: SourceFile) => boolean,
): Unit | null {
  const files = unit.files.filter((file) => !isSent(file));
  if (files.length === 0) return null;
  if (files.length === unit.files.length) return unit;
  return {
    files,
    sidecars: unit.sidecars.filter((sidecar) =>
      files.some((file) => namesInFull(sidecar.name, file.name)),
    ),
  };
}
