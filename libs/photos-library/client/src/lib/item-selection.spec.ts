// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import {
  addItems,
  EMPTY_SELECTION,
  extendTo,
  type SelectionState,
  toggleItem,
} from './item-selection';

const item = (id: string): AlbumItemSummary => ({
  id,
  albumId: 'album',
  kind: 'photo',
  isLivePhoto: false,
  name: `${id}.jpg`,
  takenAt: 0,
  width: null,
  height: null,
  durationMs: null,
  thumb: null,
  hover: null,
  canDelete: true,
});

const a = item('a');
const b = item('b');
const d = item('d');
const list = [a, b, item('c'), d, item('e')];
const ids = (state: SelectionState) => [...state.items.keys()];

describe('toggleItem', () => {
  it('selects an item, then unselects it', () => {
    const selected = toggleItem(EMPTY_SELECTION, a);
    assert.deepEqual(ids(selected), ['a']);
    assert.deepEqual(ids(toggleItem(selected, a)), []);
  });
});

describe('addItems', () => {
  it('keeps what was selected, once each', () => {
    const state = addItems(toggleItem(EMPTY_SELECTION, b), [a, b]);
    assert.deepEqual(ids(state).sort(), ['a', 'b']);
  });
});

describe('extendTo', () => {
  it('selects from the last item touched through this one', () => {
    const state = extendTo(toggleItem(EMPTY_SELECTION, b), d, list);
    assert.deepEqual(ids(state), ['b', 'c', 'd']);
  });

  it('goes backward too, and on from where it ended', () => {
    const back = extendTo(toggleItem(EMPTY_SELECTION, d), b, list);
    assert.deepEqual(ids(back).sort(), ['b', 'c', 'd']);
    assert.deepEqual(ids(extendTo(back, a, list)).sort(), ['a', 'b', 'c', 'd']);
  });

  it('only toggles the item when the last one is on another page', () => {
    const state = extendTo(toggleItem(EMPTY_SELECTION, item('z')), b, list);
    assert.deepEqual(ids(state), ['z', 'b']);
  });

  it('only toggles the item when nothing was touched yet', () => {
    assert.deepEqual(ids(extendTo(EMPTY_SELECTION, b, list)), ['b']);
  });
});
