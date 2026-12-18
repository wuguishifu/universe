import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { isUploadable, livePhotoCandidates } from '@libs/photos-library-client';

/** A file on disk, as it was when it was found. */
export type SourceFile = {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
};

/** Files that go to the queue together: one, or a still and the MOV that may be its Live Photo's. */
export type Unit = SourceFile[];

export type Scan = {
  files: SourceFile[];
  /** Files left out, by extension: sidecars, formats the album doesn't take, and empty files. */
  skipped: Map<string, number>;
  /** Photos libraries found, which hold more than their originals and aren't looked into. */
  libraries: string[];
};

/** Every photo and video under `roots`, in path order. Hidden files and folders are left out. */
export async function scan(roots: string[]): Promise<Scan> {
  const found = new Map<string, SourceFile>();
  const skipped = new Map<string, number>();
  const libraries: string[] = [];

  const addFile = async (file: string) => {
    const name = path.basename(file);
    const { size, mtimeMs } = await stat(file);
    if (!isUploadable(name) || size === 0) {
      const kind = size === 0 ? 'empty' : path.extname(name).toLowerCase();
      skipped.set(kind, (skipped.get(kind) ?? 0) + 1);
      return;
    }
    found.set(file, { path: file, name, size, mtimeMs });
  };
  const addFolder = async (folder: string) => {
    if (folder.toLowerCase().endsWith('.photoslibrary')) {
      libraries.push(folder);
      return;
    }
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const child = path.join(folder, entry.name);
      if (entry.isDirectory()) await addFolder(child);
      else if (entry.isFile()) await addFile(child);
    }
  };

  for (const root of roots.map((root) => path.resolve(root))) {
    if ((await stat(root)).isDirectory()) await addFolder(root);
    else await addFile(root);
  }
  const files = [...found.values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  return { files, skipped, libraries };
}

/**
 * Pairs each still with the MOV that might be its Live Photo's, within a folder: cameras reuse names
 * in different folders. The queue checks their content identifiers before it sends them as one.
 */
export function toUnits(files: SourceFile[]): Unit[] {
  const folders = new Map<string, SourceFile[]>();
  for (const file of files) {
    const folder = path.dirname(file.path);
    const siblings = folders.get(folder);
    if (siblings) siblings.push(file);
    else folders.set(folder, [file]);
  }
  return [...folders.values()].flatMap((siblings) => {
    const pairs = livePhotoCandidates(siblings);
    const videos = new Set(pairs.values());
    return siblings.flatMap((file, i): Unit[] => {
      if (videos.has(i)) return [];
      const video = siblings[pairs.get(i) ?? -1];
      return [video ? [file, video] : [file]];
    });
  });
}
