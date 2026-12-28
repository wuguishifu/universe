// Run with `nx test-web clipper-desktop` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type KeyPress, readShortcut } from './shortcut.ts';

function press(
  code: string,
  keyCode: number,
  held: Partial<KeyPress> = {},
): KeyPress {
  return {
    code,
    keyCode,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...held,
  };
}

const kind = (p: KeyPress) => readShortcut(p).kind;

describe('readShortcut', () => {
  it('reads a key with its modifiers', () => {
    assert.deepEqual(readShortcut(press('F9', 120, { altKey: true })), {
      kind: 'valid',
      shortcut: 'Alt+F9',
    });
    assert.deepEqual(
      readShortcut(
        press('KeyS', 83, { ctrlKey: true, altKey: true, shiftKey: true }),
      ),
      { kind: 'valid', shortcut: 'Control+Alt+Shift+KeyS' },
    );
  });

  it('waits for a key while only modifiers are down', () => {
    assert.equal(kind(press('AltLeft', 18, { altKey: true })), 'incomplete');
    assert.equal(
      kind(press('ControlRight', 17, { ctrlKey: true })),
      'incomplete',
    );
  });

  it('names the key by what it types, not where it is', () => {
    // The key right of Tab on a French keyboard, which types A.
    assert.deepEqual(readShortcut(press('KeyQ', 65, { ctrlKey: true })), {
      kind: 'valid',
      shortcut: 'Control+KeyA',
    });
  });

  it('only takes keys that type nothing on their own', () => {
    assert.equal(kind(press('F9', 120)), 'valid');
    assert.equal(kind(press('F24', 135)), 'valid');
    assert.equal(kind(press('Pause', 19)), 'valid');
    assert.deepEqual(readShortcut(press('End', 35)), {
      kind: 'valid',
      shortcut: 'End',
    });
    assert.equal(kind(press('KeyS', 83)), 'invalid');
    assert.equal(kind(press('KeyS', 83, { shiftKey: true })), 'invalid');
    assert.equal(kind(press('Space', 32)), 'invalid');
  });

  it("turns down shortcuts that can't work", () => {
    assert.equal(kind(press('F4', 115, { altKey: true })), 'invalid');
    assert.equal(kind(press('KeyS', 83, { metaKey: true })), 'invalid');
    assert.equal(kind(press('NumpadEnter', 13, { altKey: true })), 'invalid');
    assert.equal(
      kind(press('Numpad1', 35, { ctrlKey: true, shiftKey: true })),
      'invalid',
    );
    // Num Lock off.
    assert.equal(kind(press('Numpad1', 35, { ctrlKey: true })), 'invalid');
    assert.equal(kind(press('Numpad1', 97, { ctrlKey: true })), 'valid');
  });
});
