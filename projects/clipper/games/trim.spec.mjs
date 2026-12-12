import assert from 'node:assert/strict';
import { test } from 'node:test';

import { trim, trimIcons } from './trim.mjs';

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

const HASH = 'c1864b38910c209afd5bf6423b672022';

test('keeps the icons of games in the list, apart from it', () => {
  const apps = [
    {
      name: 'VALORANT',
      id: '700136079562375258',
      icon_hash: HASH,
      executables: [exe('valorant.exe')],
    },
    { name: 'No icon', id: '2', executables: [exe('none.exe')] },
    {
      name: 'Odd hash',
      id: '3',
      icon_hash: '../x',
      executables: [exe('odd.exe')],
    },
    {
      name: 'Not a game',
      id: '4',
      icon_hash: HASH,
      executables: [exe('x.app', 'darwin')],
    },
    {
      name: '__proto__',
      id: '5',
      icon_hash: `a_${HASH}`,
      executables: [exe('proto.exe')],
    },
  ];
  const trimmed = trim(apps, 'v');
  // The games list itself is as it was.
  assert.deepEqual(
    trimmed.games.map(([name]) => name),
    ['No icon', 'Odd hash', 'VALORANT', '__proto__'],
  );
  const { version, icons } = trimIcons(apps, trimmed);
  assert.equal(version, 'v');
  assert.deepEqual(Object.entries(icons), [
    ['VALORANT', `700136079562375258/${HASH}`],
    ['__proto__', `5/a_${HASH}`],
  ]);
  assert.equal(
    JSON.stringify(icons),
    `{"VALORANT":"700136079562375258/${HASH}","__proto__":"5/a_${HASH}"}`,
  );
});

test('picks one icon for a name, whatever order Discord lists them in', () => {
  const apps = [
    { name: 'Dup', id: '20', icon_hash: HASH, executables: [exe('b.exe')] },
    { name: 'Dup', id: '10', icon_hash: HASH, executables: [exe('a.exe')] },
  ];
  const once = JSON.stringify(trimIcons(apps, trim(apps, 'v')));
  const reversed = [...apps].reverse();
  assert.equal(once, JSON.stringify(trimIcons(reversed, trim(reversed, 'v'))));
  assert.equal(JSON.parse(once).icons.Dup, `10/${HASH}`);
});
