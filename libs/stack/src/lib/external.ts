export interface ExternalOptions {
  /** What it's for, e.g. "clipper's AI clips": the summary says it's off while the key is unset. */
  for: string;
  /**
   * The variable it's read from, when that isn't `STACK_<key>`: e.g. when a stack needs two keys
   * that apps read by the same name.
   */
  from?: string;
  /** Whether the stack refuses to start without it, for one that's useless without it. */
  required?: boolean;
  /**
   * What's passed instead while it's unset, for an app that won't start without a value. Otherwise
   * it's passed empty, so an app's env file can't fill it in.
   */
  placeholder?: string;
}

/**
 * A key for an outside service, such as an API key, which the stack can't make. It comes from this
 * machine's own env as `STACK_<key>`: the root `.env`, or exported in the shell.
 *
 * It's prefixed so the root `.env` doesn't hand it to every nx task under the name apps read, and
 * because nx drops a task's env value when it equals the root `.env`'s, which would let an app's
 * own env file (pointing at a deployed environment) fill it in instead.
 */
export class External<Key extends string = string> {
  readonly name: string;
  readonly value: string | undefined;

  constructor(
    /** The name the app reads it as, e.g. `GEMINI_API_KEY`. */
    readonly key: Key,
    readonly options: ExternalOptions,
    env: NodeJS.ProcessEnv = process.env,
  ) {
    this.name = options.from ?? `STACK_${key}`;
    // blank, or only spaces (as a quoted value can be), is unset
    this.value = env[this.name]?.trim() || undefined;
  }

  get provided(): boolean {
    return this.value !== undefined;
  }

  /** The key as the app reads it: its value, or the placeholder (or empty) while it's unset. */
  env(): Record<Key, string> {
    return entry(this.key, this.value ?? this.options.placeholder ?? '');
  }
}

/** `{ [key]: value }`, typed by the key, which a computed property alone isn't. */
function entry<Key extends string>(
  key: Key,
  value: string,
): Record<Key, string>;
function entry(key: string, value: string): Record<string, string> {
  return { [key]: value };
}
