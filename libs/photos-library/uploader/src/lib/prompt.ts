import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

/** Asks on the terminal. A `hidden` answer isn't shown as it's typed. */
export async function ask(
  question: string,
  { hidden = false }: { hidden?: boolean } = {},
): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error(
      'Not signed in, and there is no terminal to ask on. Run `login` in one first.',
    );
  }
  let muted = false;
  const output = new Writable({
    write: (chunk, _encoding, done) => {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const readline = createInterface({
    input: process.stdin,
    output,
    terminal: true,
  });
  try {
    const answer = readline.question(question);
    muted = hidden;
    return await answer;
  } finally {
    readline.close();
    if (hidden) process.stdout.write('\n');
  }
}
