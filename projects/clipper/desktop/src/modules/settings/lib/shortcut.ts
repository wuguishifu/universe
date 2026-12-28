/** What's needed of a `KeyboardEvent` to read a shortcut from it. */
export type KeyPress = {
  code: string;
  keyCode: number;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
};

export type ShortcutRead =
  /** Only modifiers are down so far. */
  | { kind: 'incomplete' }
  /** It can't be used; `reason` says why. */
  | { kind: 'invalid'; reason: string }
  /** As src-tauri/src/save_shortcut.rs reads it, like `Control+Alt+KeyS`. */
  | { kind: 'valid'; shortcut: string };

const MODIFIERS = /^(Control|Alt|Shift|Meta)(Left|Right)$/;

/**
 * Windows registers a shortcut by its virtual key, which is `keyCode`, and which key that is depends
 * on the keyboard layout. `code` is where the key is, named as on a US keyboard, so on another
 * layout it'd register a different key from the one pressed. These are the names for the keys that
 * move between layouts.
 */
const PUNCTUATION: Record<number, string> = {
  186: 'Semicolon',
  187: 'Equal',
  188: 'Comma',
  189: 'Minus',
  190: 'Period',
  191: 'Slash',
  192: 'Backquote',
  219: 'BracketLeft',
  220: 'Backslash',
  221: 'BracketRight',
  222: 'Quote',
};

/**
 * Keys that don't type anything, so they can be used without Ctrl or Alt. Other apps don't get the
 * key while Clipper's running.
 */
const ALONE =
  /^(F([1-9]|1\d|2[0-4])|Pause|ScrollLock|Insert|Delete|Home|End|PageUp|PageDown)$/;
const WITH_MODIFIER =
  /^(Space|Tab|Enter|Backspace|Arrow(Up|Down|Left|Right)|Numpad(\d|Add|Subtract|Multiply|Divide|Decimal))$/;
/**
 * With Shift held or Num Lock off, Windows sends these as other keys (End for 1), so a shortcut with
 * the number would never fire. `keyCode` says which was sent.
 */
const NUMPAD_NUMBER = /^Numpad(\d|Decimal)$/;
const isNumber = (keyCode: number) =>
  (keyCode >= 96 && keyCode <= 105) || keyCode === 110;

/** Reads the shortcut being pressed, if it's one that can save a clip from anywhere. */
export function readShortcut(press: KeyPress): ShortcutRead {
  if (MODIFIERS.test(press.code)) return { kind: 'incomplete' };
  if (press.metaKey) return invalid("Shortcuts can't use the Windows key.");
  const key = keyName(press);
  if (!key) return invalid("That key can't be used in a shortcut.");
  if (!press.ctrlKey && !press.altKey && !ALONE.test(key)) {
    return invalid('Add Ctrl or Alt, or use a key like F9 or End.');
  }
  if (press.altKey && !press.ctrlKey && key === 'F4') {
    return invalid('Alt+F4 closes windows.');
  }
  if (NUMPAD_NUMBER.test(key) && !isNumber(press.keyCode)) {
    return invalid('Number pad keys need Num Lock on, and no Shift.');
  }
  const parts = [
    press.ctrlKey && 'Control',
    press.altKey && 'Alt',
    press.shiftKey && 'Shift',
    key,
  ];
  return { kind: 'valid', shortcut: parts.filter(Boolean).join('+') };
}

function keyName({ code, keyCode }: KeyPress): string | undefined {
  const char = String.fromCharCode(keyCode);
  if (keyCode >= 65 && keyCode <= 90) return `Key${char}`;
  if (keyCode >= 48 && keyCode <= 57) return `Digit${char}`;
  if (PUNCTUATION[keyCode]) return PUNCTUATION[keyCode];
  return ALONE.test(code) || WITH_MODIFIER.test(code) ? code : undefined;
}

function invalid(reason: string): ShortcutRead {
  return { kind: 'invalid', reason };
}
