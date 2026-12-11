import assert from 'node:assert/strict';
import { test } from 'node:test';

import { trim } from './trim.mjs';

const exe = (name, os = 'win32', is_launcher = false) => ({
  name,
  os,
  is_launcher,
});

test('keeps only Windows game executables', () => {
  const trimmed = trim(
    [
      {
        name: 'League of Legends',
        id: '1',
        icon_hash: 'x',
        executables: [
          exe('league of legends.exe'),
          exe('leagueclientux.exe', 'win32', true),
          exe('league of legends.app', 'darwin'),
        ],
      },
      { name: 'Team Fortress 2', executables: [exe('>hl2.exe')] },
      { name: 'Mac only', executables: [exe('game.app', 'darwin')] },
    ],
    '2026-12-11',
  );
  assert.deepEqual(trimmed, {
    version: '2026-12-11',
    games: [['League of Legends', ['league of legends.exe']]],
  });
});

test('lowercases, uses forward slashes, and drops duplicates', () => {
  const { games } = trim(
    [
      {
        name: 'World of Warcraft',
        executables: [
          exe('_retail_/wow.exe'),
          exe('_Retail_\\WoW.exe'),
          exe('_ptr_/wow.exe'),
        ],
      },
    ],
    'v',
  );
  assert.deepEqual(games, [
    ['World of Warcraft', ['_ptr_/wow.exe', '_retail_/wow.exe']],
  ]);
});

test('sorts games so the same list trims to the same bytes', () => {
  const apps = [
    { name: 'b', executables: [exe('b.exe')] },
    { name: 'a', executables: [exe('z.exe')] },
    { name: 'a', executables: [exe('y.exe')] },
  ];
  const once = JSON.stringify(trim(apps, 'v'));
  assert.equal(once, JSON.stringify(trim([...apps].reverse(), 'v')));
  assert.deepEqual(
    trim(apps, 'v').games.map(([name, exes]) => [name, exes[0]]),
    [
      ['a', 'y.exe'],
      ['a', 'z.exe'],
      ['b', 'b.exe'],
    ],
  );
});
