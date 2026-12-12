// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { loadGameIcons, lookUpGameIcons } from './game-icons.ts';

const dir = mkdtempSync(join(tmpdir(), 'game-icons-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const HASH = 'c1864b38910c209afd5bf6423b672022';

describe('loadGameIcons', () => {
  it('makes a CDN URL of each icon', () => {
    const file = join(dir, 'icons.json');
    writeFileSync(
      file,
      JSON.stringify({
        version: '2026-12-11',
        icons: {
          VALORANT: `700136079562375258/${HASH}`,
          Animated: `5/a_${HASH}`,
          'Not an icon': '../../somewhere/else',
        },
      }),
    );
    const icons = loadGameIcons(file);
    assert.deepEqual(
      [...icons],
      [
        [
          'VALORANT',
          `https://cdn.discordapp.com/app-icons/700136079562375258/${HASH}.png?size=32`,
        ],
        [
          'Animated',
          `https://cdn.discordapp.com/app-icons/5/a_${HASH}.png?size=32`,
        ],
      ],
    );
  });

  it('has none without the file, or with something else in it', () => {
    assert.equal(loadGameIcons(join(dir, 'missing.json')).size, 0);
    const file = join(dir, 'other.json');
    writeFileSync(file, JSON.stringify({ version: 'v', games: [] }));
    assert.equal(loadGameIcons(file).size, 0);
  });
});

describe('lookUpGameIcons', () => {
  it('answers only the names that have an icon', () => {
    const icons = new Map([
      ['VALORANT', 'https://a'],
      ['Fortnite', 'https://b'],
    ]);
    assert.deepEqual(
      {
        ...lookUpGameIcons(icons, [
          'VALORANT',
          'Unknown',
          'constructor',
          '__proto__',
        ]),
      },
      { VALORANT: 'https://a' },
    );
  });
});
