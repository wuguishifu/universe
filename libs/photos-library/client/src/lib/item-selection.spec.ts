// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import {
  addItems,
  addRange,
  dragTo,
  EMPTY_SELECTION,
  endDrag,
  extendTo,
  removeItems,
  type SelectionState,
  startDrag,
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

describe('addRange', () => {
  it('adds the items, and starts the next range where it is told', () => {
    const state = addRange(toggleItem(EMPTY_SELECTION, a), [b, d], d.id);
    assert.deepEqual(ids(state), ['a', 'b', 'd']);
    assert.equal(state.anchor, 'd');
  });
});

describe('removeItems', () => {
  it('unselects only those', () => {
    const state = addRange(EMPTY_SELECTION, [a, b, d], a.id);
    assert.deepEqual(ids(removeItems(state, ['b', 'gone'])), ['a', 'd']);
  });
});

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

describe('dragging', () => {
  const [, , c, , e] = list;
  assert.ok(c && e);

  it('selects what it crosses, either way from where it started', () => {
    const started = startDrag(EMPTY_SELECTION, c);
    assert.deepEqual(ids(started), ['c']);
    assert.deepEqual(ids(dragTo(started, e, list)), ['c', 'd', 'e']);
    assert.deepEqual(ids(dragTo(started, a, list)), ['a', 'b', 'c']);
  });

  it('puts back what it comes back from', () => {
    const before = toggleItem(EMPTY_SELECTION, e);
    const far = dragTo(startDrag(before, b), e, list);
    assert.deepEqual(ids(far).sort(), ['b', 'c', 'd', 'e']);
    // e was selected before the drag, so it stays; d wasn't.
    assert.deepEqual(ids(dragTo(far, c, list)).sort(), ['b', 'c', 'e']);
  });

  it('unselects when it starts on a selected item', () => {
    const all = addItems(EMPTY_SELECTION, list);
    const dragged = dragTo(startDrag(all, b), d, list);
    assert.deepEqual(ids(dragged), ['a', 'e']);
    assert.deepEqual(ids(dragTo(dragged, b, list)), ['a', 'c', 'd', 'e']);
  });

  it('does nothing once it has ended', () => {
    const ended = endDrag(dragTo(startDrag(EMPTY_SELECTION, a), b, list));
    assert.deepEqual(ids(dragTo(ended, e, list)), ['a', 'b']);
  });
});
