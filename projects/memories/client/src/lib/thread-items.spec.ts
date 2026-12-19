// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  describeInThread,
  describeThreadItems,
  guessThreadRoles,
  moveThreadItem,
  parsePeople,
  switchThreadRole,
  threadTitle,
} from './thread-items';

const photo = (id: string, more = {}) => ({
  id,
  kind: 'photo' as const,
  isLivePhoto: false,
  name: `${id}.jpg`,
  width: 4032,
  height: 3024,
  ...more,
});

describe('threadTitle', () => {
  it('falls back to who is in it', () => {
    assert.equal(threadTitle({ title: 'Towel', people: ['Alice'] }), 'Towel');
    assert.equal(
      threadTitle({ title: null, people: ['Alice', 'Bob'] }),
      'Alice, Bob',
    );
    assert.equal(threadTitle({ title: null, people: [] }), 'Untitled thread');
  });
});

describe('parsePeople', () => {
  it('splits on commas and drops blanks', () => {
    assert.deepEqual(parsePeople(' Alice, Bob Jones,, '), [
      'Alice',
      'Bob Jones',
    ]);
  });
});

describe('describeThreadItems', () => {
  const item = (id: string, takenAt: number, canDelete = true) => ({
    id,
    takenAt,
    canDelete,
  });

  it('takes the oldest first, without what others uploaded', () => {
    const plan = describeThreadItems([
      item('c', 3),
      item('b', 1),
      item('x', 2, false),
      item('a', 1),
    ]);
    assert.deepEqual(
      plan.items.map(({ id }) => id),
      ['a', 'b', 'c'],
    );
    assert.match(plan.body, /The other one was uploaded by someone else/);
  });

  it('says why when none can go', () => {
    const plan = describeThreadItems([item('x', 1, false)]);
    assert.deepEqual(plan.items, []);
    assert.equal(plan.title, "You can't put this in a thread");
  });

  it('refuses more than the service takes at once', () => {
    const many = Array.from({ length: 501 }, (_, i) => item(String(i), i));
    assert.deepEqual(describeThreadItems(many).items, []);
  });
});

describe('describeInThread', () => {
  it('only speaks up about ones there already', () => {
    assert.equal(describeInThread(3, 3), null);
    assert.match(describeInThread(2, 3) ?? '', /^One was there already/);
    assert.match(describeInThread(0, 3) ?? '', /^They were there already/);
  });
});

describe('guessThreadRoles', () => {
  it('tells screenshots by name, type and shape', () => {
    const roles = guessThreadRoles([
      photo('camera'),
      photo('IMG_1', { name: 'IMG_1.PNG' }),
      photo('tall', { width: 1170, height: 2532 }),
      photo('named', { name: 'Screenshot 2020-03-14.jpg' }),
      photo('live', { isLivePhoto: true, width: 1170, height: 2532 }),
      photo('clip', { kind: 'video', width: 1080, height: 2340 }),
    ]);
    assert.deepEqual(Object.fromEntries(roles), {
      camera: 'context',
      IMG_1: 'screenshot',
      tall: 'screenshot',
      named: 'screenshot',
      live: 'context',
      clip: 'context',
    });
  });

  it('takes every still photo when none look like one', () => {
    const roles = guessThreadRoles([
      photo('a'),
      photo('b', { width: null, height: null }),
      photo('clip', { kind: 'video' }),
    ]);
    assert.deepEqual(
      [...roles.values()],
      ['screenshot', 'screenshot', 'context'],
    );
  });
});

describe('arranging', () => {
  const start = { screenshots: ['a', 'b', 'c'], context: ['x'] };

  it('moves within a role, and stops at the ends', () => {
    assert.deepEqual(moveThreadItem(start, 'c', -1).screenshots, [
      'a',
      'c',
      'b',
    ]);
    assert.deepEqual(moveThreadItem(start, 'a', 1).screenshots, [
      'b',
      'a',
      'c',
    ]);
    assert.deepEqual(moveThreadItem(start, 'a', -1), start);
    assert.deepEqual(moveThreadItem(start, 'x', 1), start);
  });

  it('switches role, to the end', () => {
    assert.deepEqual(switchThreadRole(start, 'a'), {
      screenshots: ['b', 'c'],
      context: ['x', 'a'],
    });
    assert.deepEqual(switchThreadRole(start, 'x'), {
      screenshots: ['a', 'b', 'c', 'x'],
      context: [],
    });
    assert.deepEqual(switchThreadRole(start, 'nope'), start);
  });
});
