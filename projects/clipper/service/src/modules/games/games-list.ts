import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

/**
 * The list of games recorders detect, as built into the image (see projects/clipper/games). It's
 * the same for every request, so it's read, hashed and gzipped once.
 */
export type GamesList = {
  /** The snapshot's date, from the file. */
  version: string;
  etag: string;
  json: Buffer;
  gzipped: Buffer;
};

export const loadGamesList = (path: string): GamesList | undefined => {
  if (!existsSync(path)) return undefined;
  const json = readFileSync(path);
  const parsed: unknown = JSON.parse(json.toString('utf8'));
  const version =
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string'
      ? parsed.version
      : 'unknown';
  const sha256 = createHash('sha256').update(json).digest('hex');
  return {
    version,
    // A hash rather than the version: two snapshots taken on the same day share a version.
    etag: `"${sha256.slice(0, 32)}"`,
    json,
    gzipped: gzipSync(json, { level: 9 }),
  };
};

export type GamesResponse = {
  status: 200 | 304 | 503;
  headers: Record<string, string>;
  body?: Buffer;
};

/** Whether an If-None-Match header names `etag` (weakly, as RFC 9110 says GETs compare). */
const matches = (ifNoneMatch: string | undefined, etag: string) =>
  !!ifNoneMatch &&
  ifNoneMatch
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === '*' || tag === etag);

const acceptsGzip = (acceptEncoding: string | undefined) =>
  !!acceptEncoding &&
  acceptEncoding.split(',').some((coding) => {
    const [name, ...params] = coding.trim().split(';');
    const q = params
      .map((p) => p.trim())
      .find((p) => p.startsWith('q='))
      ?.slice(2);
    return (
      name?.trim().toLowerCase() === 'gzip' &&
      (q === undefined || Number(q) > 0)
    );
  });

export const respond = (
  list: GamesList | undefined,
  request: { ifNoneMatch?: string; acceptEncoding?: string },
): GamesResponse => {
  if (!list) {
    return {
      status: 503,
      headers: { 'cache-control': 'no-store' },
    };
  }
  const headers: Record<string, string> = {
    etag: list.etag,
    // Recorders ask again daily with If-None-Match; the list only changes with a deploy.
    'cache-control': 'public, max-age=86400',
    vary: 'Accept-Encoding',
  };
  if (matches(request.ifNoneMatch, list.etag)) {
    return { status: 304, headers };
  }
  headers['content-type'] = 'application/json; charset=utf-8';
  if (acceptsGzip(request.acceptEncoding)) {
    headers['content-encoding'] = 'gzip';
    return { status: 200, headers, body: list.gzipped };
  }
  return { status: 200, headers, body: list.json };
};
