import { styleText } from 'node:util';

type Color = Parameters<typeof styleText>[0];

const COLORS: Color[] = ['cyan', 'magenta', 'yellow', 'green', 'blue', 'red'];
const RUNNER = 'stack';

/** Prefixes every line with the name of what wrote it, so interleaved output stays readable. */
export class Output {
  private readonly width: number;
  private readonly colors = new Map<string, Color>();
  private readonly partial = new Map<string, string>();

  constructor(names: string[]) {
    this.width = Math.max(RUNNER.length, ...names.map((name) => name.length));
    names.forEach((name, index) => {
      this.colors.set(name, COLORS[index % COLORS.length] ?? 'white');
    });
  }

  /** Writes a chunk of a process's output, holding a partial last line until it's finished. */
  write(name: string, chunk: string): void {
    const text = (this.partial.get(name) ?? '') + chunk;
    const lines = text.split(/\r?\n/);
    this.partial.set(name, lines.pop() ?? '');
    for (const line of lines) this.line(name, line);
  }

  /** Writes whatever is left of a process's last line. */
  flush(name: string): void {
    const rest = this.partial.get(name);
    if (rest) this.line(name, rest);
    this.partial.delete(name);
  }

  info(message: string): void {
    for (const line of message.split('\n')) this.line(RUNNER, line);
  }

  error(message: string): void {
    for (const line of message.split('\n')) {
      this.line(RUNNER, styleText('red', line));
    }
  }

  private line(name: string, line: string): void {
    const color = this.colors.get(name) ?? 'gray';
    const prefix = styleText(color, `${name.padEnd(this.width)} │`);
    process.stdout.write(`${prefix} ${line}\n`);
  }
}
