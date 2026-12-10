// Run with `nx test clipper-web` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assetLabel,
  clipperVersion,
  formatSize,
  type GithubRelease,
  isListedClipperRelease,
  toClipperReleases,
  wantsPrereleases,
} from './releases.ts';

function release(
  tag: string,
  extra: Partial<GithubRelease> = {},
): GithubRelease {
  return {
    tag_name: tag,
    html_url: `https://github.com/example/repo/releases/tag/${tag}`,
    published_at: '2026-01-01T00:00:00Z',
    draft: false,
    prerelease: false,
    assets: [],
    ...extra,
  };
}

describe('toClipperReleases', () => {
  const mixed = [
    release('clipper-desktop-v0.0.9'),
    release('ffmpeg-worker-v0.0.20'),
    release('clipper-desktop-v0.0.11'),
    release('clipper-desktop-v0.1.0', { draft: true }),
    release('clipper-desktop-v0.0.12-beta', {}),
    release('clipper-desktop-v1.0.1', { prerelease: true }),
    release('clipper-desktop-v0.0.10'),
    release('clipper-desktop-admin-v9.9.9'),
  ];

  it("keeps only clipper-desktop's stable releases, newest version first", () => {
    assert.deepEqual(
      toClipperReleases(mixed, false).map((r) => r.version),
      ['0.0.11', '0.0.10', '0.0.9'],
    );
  });

  it('keeps prereleases too when asked, and marks them', () => {
    assert.deepEqual(
      toClipperReleases(mixed, true).map((r) => [r.version, r.prerelease]),
      [
        ['1.0.1', true],
        ['0.0.11', false],
        ['0.0.10', false],
        ['0.0.9', false],
      ],
    );
  });

  it('labels each download, leaving out the update manifest', () => {
    const [latest] = toClipperReleases(
      [
        release('clipper-desktop-v0.0.12', {
          assets: [
            {
              name: 'Clipper_0.0.12_x64-setup.exe',
              size: 5643944,
              browser_download_url: 'https://example.com/setup.exe',
            },
            {
              name: 'dev.example.clipper.update.json',
              size: 512,
              browser_download_url: 'https://example.com/update.json',
            },
          ],
        }),
      ],
      false,
    );
    assert.deepEqual(latest?.assets, [
      {
        name: 'Clipper_0.0.12_x64-setup.exe',
        label: 'Windows installer',
        size: 5643944,
        url: 'https://example.com/setup.exe',
      },
    ]);
  });
});

describe('isListedClipperRelease', () => {
  it("is true only for clipper-desktop's published releases", () => {
    for (const includePrereleases of [false, true]) {
      assert.equal(
        isListedClipperRelease(
          release('clipper-desktop-v1.0.0'),
          includePrereleases,
        ),
        true,
      );
      assert.equal(
        isListedClipperRelease(
          release('clipper-desktop-v1.0.0', { draft: true }),
          includePrereleases,
        ),
        false,
      );
      assert.equal(
        isListedClipperRelease(
          release('mcp-service-v1.0.0'),
          includePrereleases,
        ),
        false,
      );
    }
  });

  it('lists prereleases only when asked', () => {
    const prerelease = release('clipper-desktop-v1.0.1', { prerelease: true });
    assert.equal(isListedClipperRelease(prerelease, false), false);
    assert.equal(isListedClipperRelease(prerelease, true), true);
  });
});

describe('wantsPrereleases', () => {
  it('is true only for 1', () => {
    assert.equal(wantsPrereleases('1'), true);
    assert.equal(wantsPrereleases(['1', '0']), true);
    assert.equal(wantsPrereleases('0'), false);
    assert.equal(wantsPrereleases(''), false);
    assert.equal(wantsPrereleases(undefined), false);
  });
});

describe('clipperVersion', () => {
  it("reads the version from clipper-desktop's tags only", () => {
    assert.equal(clipperVersion('clipper-desktop-v1.2.3'), '1.2.3');
    assert.equal(clipperVersion('clipper-desktop-admin-v1.2.3'), null);
    assert.equal(clipperVersion('mcp-service-v1.2.3'), null);
  });
});

describe('assetLabel', () => {
  it('names installers by extension, and anything else by its file name', () => {
    assert.equal(
      assetLabel('Clipper_1.0.0_x64_en-US.msi'),
      'Windows installer (MSI)',
    );
    assert.equal(assetLabel('Clipper_1.0.0_aarch64.dmg'), 'macOS');
    assert.equal(
      assetLabel('Clipper_1.0.0_amd64.AppImage'),
      'Linux (AppImage)',
    );
    assert.equal(assetLabel('checksums.txt'), 'checksums.txt');
  });
});

describe('formatSize', () => {
  it('rounds to a readable unit', () => {
    assert.equal(formatSize(512), '512 B');
    assert.equal(formatSize(5643944), '5.4 MB');
    assert.equal(formatSize(150 * 1024 * 1024), '150 MB');
  });

  it('moves up a unit when rounding reaches 1024', () => {
    assert.equal(formatSize(1023 * 1024), '1023 KB');
    assert.equal(formatSize(1023.5 * 1024), '1.0 MB');
    assert.equal(formatSize(Math.round(1023.6 * 1024 * 1024)), '1.0 GB');
  });
});
