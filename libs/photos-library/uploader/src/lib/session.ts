import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { z } from 'zod';

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { userIdOf } from '@libs/photos-library-client';

const tokensSchema = z.object({ token: z.string(), refreshToken: z.string() });
type Tokens = z.infer<typeof tokensSchema>;

const sessionSchema = tokensSchema.extend({ convexUrl: z.string() });
const signInResultSchema = z.object({ tokens: tokensSchema.nullish() });

const signIn = makeFunctionReference<'action'>('auth:signIn');

/** Tokens last an hour. One this close to its end is refreshed before it's used. */
const REFRESH_BEFORE_MS = 5 * 60 * 1000;

/** The session is over (or never was): someone has to sign in. */
export class SignedOutError extends Error {
  constructor() {
    super('Signed out. Run it again to sign in.');
  }
}

/**
 * A Convex Auth session kept in a file only its owner can read, so an upload can run for hours, and
 * the next run needn't ask for a password. A refresh token works once: each refresh saves the next
 * one before anything uses the new token.
 */
export class Session {
  private refreshing: Promise<string> | undefined;
  /** Set once the session can't be refreshed, so a run knows to stop. */
  signedOut = false;

  constructor(
    private readonly file: string,
    private readonly convexUrl: string,
  ) {}

  get exists(): boolean {
    return this.read() !== null;
  }

  /** The signed-in user's ID, which stays the same from one sign-in to the next. */
  get userId(): string | null {
    const tokens = this.read();
    return tokens && userIdOf(tokens.token);
  }

  async signIn(email: string, password: string): Promise<void> {
    const tokens = await this.call({
      provider: 'password',
      params: { email, password, flow: 'signIn' },
    });
    if (!tokens) throw new Error("That didn't sign in. Is the email verified?");
    this.write(tokens);
    this.signedOut = false;
  }

  signOut(): void {
    rmSync(this.file, { force: true });
    rmSync(this.refusedFile, { force: true });
  }

  /** A token that's good for a few minutes at least. `rejected` is one the service refused. */
  async token(rejected?: string): Promise<string> {
    // Read each time: another command may have refreshed it.
    const tokens = this.read();
    if (!tokens) {
      this.signedOut = true;
      throw new SignedOutError();
    }
    if (
      tokens.token !== rejected &&
      expiresAt(tokens.token) - Date.now() > REFRESH_BEFORE_MS
    ) {
      return tokens.token;
    }
    this.refreshing ??= this.refresh(tokens.refreshToken).finally(() => {
      this.refreshing = undefined;
    });
    return await this.refreshing;
  }

  private async refresh(refreshToken: string): Promise<string> {
    const tokens = await this.call({ refreshToken });
    if (!tokens) {
      // The session isn't deleted: another command may have used the token first, and be saving the
      // next one. This only says that this one's over.
      this.save(this.refusedFile, refreshToken);
      const saved = this.read();
      if (saved) return saved.token;
      this.signedOut = true;
      throw new SignedOutError();
    }
    this.write(tokens);
    return tokens.token;
  }

  private async call(args: Record<string, unknown>): Promise<Tokens | null> {
    const client = new ConvexHttpClient(this.convexUrl, { logger: false });
    const result: unknown = await client.action(signIn, args);
    return signInResultSchema.parse(result).tokens ?? null;
  }

  private read(): Tokens | null {
    if (!existsSync(this.file)) return null;
    try {
      const session = sessionSchema.parse(
        JSON.parse(readFileSync(this.file, 'utf8')),
      );
      const isOver =
        existsSync(this.refusedFile) &&
        readFileSync(this.refusedFile, 'utf8') === session.refreshToken;
      return session.convexUrl === this.convexUrl && !isOver ? session : null;
    } catch {
      return null;
    }
  }

  private write(tokens: Tokens): void {
    this.save(
      this.file,
      JSON.stringify({ ...tokens, convexUrl: this.convexUrl }),
    );
  }

  /** The last refresh token that was refused. */
  private get refusedFile(): string {
    return `${this.file}.refused`;
  }

  /** Writes a file all at once, so another command never reads half of it. */
  private save(file: string, text: string): void {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const partial = `${file}.${process.pid}`;
    // `mode` only counts for a new file.
    rmSync(partial, { force: true });
    writeFileSync(partial, text, { mode: 0o600 });
    renameSync(partial, file);
  }
}

/** When a JWT expires, in milliseconds, or 0 if it doesn't say. */
function expiresAt(token: string): number {
  try {
    const payload: unknown = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString(),
    );
    return z.object({ exp: z.number() }).parse(payload).exp * 1000;
  } catch {
    return 0;
  }
}
