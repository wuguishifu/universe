// Run with `nx test apps-directory-web` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  compareVersions,
  type GithubRelease,
  isIdentifier,
  isPlatformPart,
  manifestAssetName,
  parseChannel,
  parseVersion,
  pickLatest,
  releasesRepo,
  toUpdateResponse,
} from './updates.ts';

const APP = 'dev.example.app';

function release(
  tag: string,
  extra: Partial<GithubRelease> & { manifest?: string | false } = {},
): GithubRelease {
  const { manifest = manifestAssetName(APP), ...rest } = extra;
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    assets: [
      { name: 'App_setup.exe', browser_download_url: `https://dl/${tag}/exe` },
      ...(manifest
        ? [{ name: manifest, browser_download_url: `https://dl/${tag}/json` }]
        : []),
    ],
    ...rest,
  };
}

describe('pickLatest', () => {
  const releases = [
    release('app-v1.2.0', { prerelease: true }),
    release('app-v1.1.0'),
    release('other-v9.0.0', { manifest: 'dev.example.other.update.json' }),
    release('app-v1.10.0', { draft: true }),
    release('app-v1.0.9'),
    release('app-v2.0.0', { manifest: false }),
  ];

  it('takes the highest stable version with the app manifest', () => {
    assert.deepEqual(pickLatest(releases, APP, 'stable'), {
      tag: 'app-v1.1.0',
      version: [1, 1, 0],
      manifestUrl: 'https://dl/app-v1.1.0/json',
    });
  });

  it('includes prereleases on the prerelease channel', () => {
    assert.equal(pickLatest(releases, APP, 'prerelease')?.tag, 'app-v1.2.0');
  });

  it('compares versions as numbers, not text', () => {
    const picked = pickLatest(
      [release('app-v1.9.0'), release('app-v1.10.0')],
      APP,
      'stable',
    );
    assert.equal(picked?.tag, 'app-v1.10.0');
  });

  it('finds nothing for an app with no manifests', () => {
    assert.equal(pickLatest(releases, 'dev.example.none', 'prerelease'), null);
  });
});

describe('releasesRepo', () => {
  it('is the monorepo, except for apps with a repo of their own', () => {
    assert.equal(releasesRepo(APP), 'wuguishifu/universe');
    assert.equal(
      releasesRepo('dev.wuguishifu.mic-router'),
      'wuguishifu/windows-mic-router',
    );
  });
});

describe('parseVersion', () => {
  it('reads a bare version or a tag', () => {
    assert.deepEqual(parseVersion('1.2.3'), [1, 2, 3]);
    assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
    assert.deepEqual(parseVersion('clipper-desktop-v0.10.2'), [0, 10, 2]);
  });

  it('refuses suffixes and other shapes', () => {
    assert.equal(parseVersion('1.2.3-beta'), null);
    assert.equal(parseVersion('app-v1.2'), null);
    assert.equal(parseVersion('app1.2.3'), null);
  });
});

describe('compareVersions', () => {
  it('orders by major, then minor, then patch', () => {
    assert.ok(compareVersions([1, 0, 0], [0, 9, 9]) > 0);
    assert.ok(compareVersions([0, 2, 0], [0, 10, 0]) < 0);
    assert.equal(compareVersions([1, 2, 3], [1, 2, 3]), 0);
  });
});

describe('parseChannel', () => {
  it('defaults to stable and refuses unknown channels', () => {
    assert.equal(parseChannel(null), 'stable');
    assert.equal(parseChannel('prerelease'), 'prerelease');
    assert.equal(parseChannel('beta'), null);
  });
});

describe('isIdentifier and isPlatformPart', () => {
  it('accepts reverse domain names only', () => {
    assert.ok(isIdentifier('dev.wuguishifu.clipper'));
    assert.ok(!isIdentifier('clipper'));
    assert.ok(!isIdentifier('dev..clipper'));
    assert.ok(!isIdentifier('dev/clipper'));
  });

  it("accepts Tauri's targets and arches", () => {
    assert.ok(isPlatformPart('windows'));
    assert.ok(isPlatformPart('x86_64'));
    assert.ok(!isPlatformPart('x86-64/..'));
  });
});

describe('toUpdateResponse', () => {
  const manifest = {
    version: '1.2.0',
    notes: 'Fixes',
    pub_date: '2026-01-01T00:00:00Z',
    platforms: {
      'windows-x86_64': { signature: 'sig', url: 'https://dl/setup.exe' },
    },
  };

  it("picks the platform's build", () => {
    assert.deepEqual(toUpdateResponse(manifest, 'windows', 'x86_64'), {
      version: '1.2.0',
      notes: 'Fixes',
      pub_date: '2026-01-01T00:00:00Z',
      url: 'https://dl/setup.exe',
      signature: 'sig',
    });
  });

  it('is null for a platform the release has no build for', () => {
    assert.equal(toUpdateResponse(manifest, 'darwin', 'aarch64'), null);
  });
});
