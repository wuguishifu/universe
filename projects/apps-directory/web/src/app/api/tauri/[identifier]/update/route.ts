import { type NextRequest, NextResponse } from 'next/server';

import {
  loadLatestRelease,
  loadManifest,
} from '../../../../../modules/tauri-updates/load';
import {
  compareVersions,
  formatVersion,
  isIdentifier,
  isPlatformPart,
  parseChannel,
  parseVersion,
  toUpdateResponse,
} from '../../../../../modules/tauri-updates/updates';

/**
 * The update endpoint of every Tauri app released from this repo, and of the ones `releasesRepo`
 * knows are released from their own, for tauri-plugin-updater:
 * `GET /api/tauri/<identifier>/update?target=<target>&arch=<arch>&current_version=<x.y.z>`, plus
 * `&channel=prerelease` to include every merge's release. Answers with the newest release's
 * update for that platform, or 204 when the app is up to date (or the release has no build for
 * the platform). An app's releases are the ones carrying `<identifier>.update.json`, which the
 * release workflow uploads.
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext<'/api/tauri/[identifier]/update'>,
) {
  const { identifier } = await params;
  const search = request.nextUrl.searchParams;
  const target = search.get('target') ?? '';
  const arch = search.get('arch') ?? '';
  const current = parseVersion(search.get('current_version') ?? '');
  const channel = parseChannel(search.get('channel'));

  if (!isIdentifier(identifier)) {
    return badRequest('identifier must be a reverse domain name');
  }
  if (!isPlatformPart(target) || !isPlatformPart(arch)) {
    return badRequest('target and arch are required');
  }
  if (!current) {
    return badRequest('current_version must be x.y.z');
  }
  if (!channel) {
    return badRequest('channel must be stable or prerelease');
  }

  try {
    const latest = await loadLatestRelease(identifier, channel);
    if (!latest || compareVersions(latest.version, current) <= 0) {
      return upToDate();
    }

    const manifest = await loadManifest(latest.manifestUrl);
    if (manifest.version !== formatVersion(latest.version)) {
      throw new Error(
        `${latest.tag}'s manifest is for version ${manifest.version}`,
      );
    }
    const update = toUpdateResponse(manifest, target, arch);
    return update ? NextResponse.json(update) : upToDate();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(
      `Couldn't look up ${identifier}'s updates:`,
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { message: "Couldn't read the app's releases" },
      { status: 502 },
    );
  }
}

/** What tauri-plugin-updater takes as "no update". */
function upToDate() {
  return new Response(null, { status: 204 });
}

function badRequest(message: string) {
  return NextResponse.json({ message }, { status: 400 });
}
