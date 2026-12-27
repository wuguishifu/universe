import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { createUploadsApi, UploadQueue } from '@libs/photos-library-client';

import { findAlbum } from './lib/albums';
import { Connection } from './lib/connection';
import { Journal } from './lib/journal';
import { lock } from './lib/lock';
import { nodeUploads } from './lib/node-uploads';
import { count, gigabytes, Progress } from './lib/progress';
import { ask } from './lib/prompt';
import {
  type Scan,
  scan,
  type SourceFile,
  toUnits,
  type Unit,
  unsentOf,
} from './lib/scan';
import { Sender } from './lib/sender';
import { createService, type Service } from './lib/service';
import { Session } from './lib/session';
import { checkSent, type Summary } from './lib/statuses';

const MAX_CONCURRENCY = 32;

const USAGE = `Uploads folders of photos and videos, picking up where the last run stopped.

  photos-uploader upload <folder or file>... [options]
  photos-uploader status [--album <slug or title>]
  photos-uploader login
  photos-uploader logout

Options:
  --album <name>       an album to put them in, by slug or title (default: only your library)
  --create             make the album if there's none with that title
  --concurrency <n>    files sent at once, 1 to ${MAX_CONCURRENCY} (default 8)
  --dry-run            only say what would be sent
  --service-url <url>  default: PHOTOS_SERVICE_URL
  --convex-url <url>   default: CONVEX_URL

Ctrl-C finishes the files being sent, then stops. Again, it stops at once.
`;

const STATE_DIR = path.join(homedir(), '.photos-uploader');
/** How often progress is printed: on a terminal, over itself; otherwise as a new line. */
const TERMINAL_EVERY_MS = 1000;
const LOG_EVERY_MS = 60_000;
/** Failed files listed at the end; `status` lists the same. */
const MAX_LISTED = 20;
/** Files left out are named up to this many of a kind, and only counted beyond it. */
const MAX_NAMED = 5;

type Options = {
  serviceUrl: string;
  convexUrl: string;
  album: string | undefined;
  create: boolean;
  concurrency: number;
  dryRun: boolean;
};

export async function main(argv: string[]): Promise<void> {
  try {
    process.exitCode = await run(argv);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
  // Connections kept alive for the next file would hold it open.
  process.exit();
}

async function run(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      album: { type: 'string' },
      create: { type: 'boolean', default: false },
      concurrency: { type: 'string', default: '8' },
      'dry-run': { type: 'boolean', default: false },
      'service-url': { type: 'string' },
      'convex-url': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, ...paths] = positionals;
  if (values.help || !command) {
    print(USAGE);
    return values.help ? 0 : 1;
  }
  const concurrency = Number(values.concurrency);
  if (
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > MAX_CONCURRENCY
  ) {
    throw new Error(`--concurrency is a number from 1 to ${MAX_CONCURRENCY}.`);
  }
  const options: Options = {
    serviceUrl: urlOf(
      values['service-url'] ?? process.env.PHOTOS_SERVICE_URL,
      '--service-url or PHOTOS_SERVICE_URL',
    ),
    convexUrl: urlOf(
      values['convex-url'] ?? process.env.CONVEX_URL,
      '--convex-url or CONVEX_URL',
    ),
    album: values.album,
    create: values.create,
    concurrency,
    dryRun: values['dry-run'],
  };
  const session = new Session(
    path.join(STATE_DIR, `session-${hash(options.convexUrl)}.json`),
    options.convexUrl,
  );
  switch (command) {
    case 'upload':
      return await upload(paths, options, session);
    case 'status':
      return await status(options, session);
    case 'login':
      await login(session);
      return 0;
    case 'logout':
      session.signOut();
      print('Signed out.\n');
      return 0;
    default:
      throw new Error(`No command "${command}".\n\n${USAGE}`);
  }
}

// MARK: commands

async function upload(
  paths: string[],
  options: Options,
  session: Session,
): Promise<number> {
  if (paths.length === 0) throw new Error('Which folders? See --help.');
  if (options.create && !options.album) {
    throw new Error('--create needs an --album to make.');
  }
  const found = await scan(paths);
  const { files } = found;
  const { units, unmatched } = toUnits(found);
  reportFound(found, units, unmatched);

  if (!session.exists) await login(session);
  const ui = new Ui();
  const connection = new Connection(options.serviceUrl, (offline) =>
    ui.log(
      offline
        ? "Can't reach the service or storage. Waiting for them to come back."
        : 'Connected again.',
    ),
  );
  const service = createService(options.serviceUrl, session, connection);
  // Before looking for the album, so two runs don't both make it.
  const release = options.dryRun
    ? () => undefined
    : lock(path.join(STATE_DIR, 'uploading'));
  try {
    let album = await albumOf(service, connection, options);
    if (album === undefined) {
      const title = options.album ?? '';
      if (!options.create) {
        throw new Error(`No album "${title}". Use --create to make it.`);
      }
      if (options.dryRun) {
        print(
          `"${title}" would be made: ${count(files.length)} files to send (${gigabytes(sizeOf(files))} GB)\n`,
        );
        return 0;
      }
      // By title, so running the same command again finds this one.
      album = await service.albums.create({ body: { title } });
    }
    const journal = new Journal(journalFile(options, session, album));
    // Anything the service failed since the last run goes again.
    await checkSent(service, connection, journal, { save: !options.dryRun });
    const toSend = units.flatMap(
      (unit) => unsentOf(unit, (file) => journal.has(file)) ?? [],
    );
    const filesToSend = toSend.flatMap((unit) => unit.files);
    const total = { files: filesToSend.length, bytes: sizeOf(filesToSend) };
    print(
      `${album ? `"${album.title}"` : 'Your library'}: ${count(files.length)} files found, ` +
        `${count(files.length - total.files)} already sent, ` +
        `${count(total.files)} to send (${gigabytes(total.bytes)} GB)\n`,
    );
    if (options.dryRun || total.files === 0) return 0;

    keepAwake();
    const progress = new Progress(total);
    const queue = new UploadQueue<SourceFile>(
      createUploadsApi(service),
      nodeUploads(connection, (bytes) => progress.onSent(bytes)),
      options.concurrency,
    );
    const sender = new Sender(queue, album, {
      concurrency: options.concurrency,
      maxFailuresInARow: Math.max(10, 2 * options.concurrency),
      fatal: () =>
        session.signedOut ? 'Signed out. Run it again to sign in.' : undefined,
      onUnusedSidecar: ({ path }) =>
        ui.log(
          `Not used: ${path}, since the photo and video with its name aren't a Live Photo`,
        ),
      onSettled: ({ file, motion, phase, uploadId, error, size }) => {
        if (phase === 'canceled') return;
        for (const { path, size, mtimeMs } of motion
          ? [file, motion.file]
          : [file]) {
          journal.add({
            path,
            size,
            mtimeMs,
            state: phase === 'uploaded' ? 'sent' : 'failed',
            ...(uploadId ? { uploadId } : {}),
            ...(error ? { error } : {}),
          });
        }
        if (phase === 'uploaded') progress.settle(motion ? 2 : 1, size);
        else ui.log(`Failed: ${file.path}: ${error}`);
      },
    });
    ui.start(() =>
      progress.line(sender.active.reduce((sum, { loaded }) => sum + loaded, 0)),
    );
    onInterrupt(sender, ui, release);

    let { failed, stopped } = await sender.send(toSend);
    if (failed.length > 0 && stopped === undefined) {
      ui.log(`Trying ${count(failed.length)} that failed once more.`);
      ({ failed, stopped } = await sender.send(failed));
    }
    ui.stop();
    if (stopped !== undefined) print(`Stopped: ${stopped}\n`);
    if (connection.offline) {
      print('Offline: use `status` later to see what became of the files.\n');
    } else if (!session.signedOut) {
      report(await checkSent(service, connection, journal, { save: true }));
    }
    return failed.length > 0 || stopped !== undefined ? 1 : 0;
  } finally {
    ui.stop();
    release();
  }
}

async function status(options: Options, session: Session): Promise<number> {
  if (!session.exists) await login(session);
  const connection = new Connection(options.serviceUrl, (offline) => {
    if (offline)
      print("Can't reach the service. Waiting for it to come back.\n");
  });
  const service = createService(options.serviceUrl, session, connection);
  const album = await albumOf(service, connection, options);
  if (album === undefined) throw new Error(`No album "${options.album}".`);
  const journal = new Journal(journalFile(options, session, album));
  report(await checkSent(service, connection, journal, { save: false }));
  return 0;
}

async function login(session: Session): Promise<void> {
  const email = await ask('Email: ');
  const password = await ask('Password: ', { hidden: true });
  await session.signIn(email.trim(), password);
  print('Signed in.\n');
}

// MARK: helpers

/** What's in the folders, and what of it won't be sent. */
function reportFound(
  { files, sidecars, skipped, libraries }: Scan,
  units: Unit[],
  unmatched: SourceFile[],
): void {
  const pairs = units.filter((unit) => unit.files.length > 1).length;
  print(
    `Found ${count(files.length)} photos and videos (${gigabytes(sizeOf(files))} GB), ` +
      `including ${count(pairs)} possible Live Photo pairs, and ` +
      `${count(sidecars.length)} sidecars\n`,
  );
  const leftOut = (reason: string, paths: string[]) =>
    print(
      `Left out: ${count(paths.length)} ${reason}` +
        `${paths.length > MAX_NAMED ? '' : ` (${paths.map((file) => path.basename(file)).join(', ')})`}\n`,
    );
  for (const [reason, paths] of skipped) leftOut(reason, paths);
  if (unmatched.length > 0) {
    leftOut(
      'sidecars without a file of their own',
      unmatched.map((sidecar) => sidecar.path),
    );
  }
  for (const library of libraries) {
    print(`Left out ${library}: export its originals to a folder instead.\n`);
  }
}

function report({ counts, failed, stuck }: Summary): void {
  const parts = [
    `${count(counts.ready)} in the album`,
    `${count(counts.sent - stuck.length)} being processed`,
    `${count(counts.duplicate)} duplicates`,
    ...(counts.removed > 0 ? [`${count(counts.removed)} deleted since`] : []),
    ...(stuck.length > 0 ? [`${count(stuck.length)} failed processing`] : []),
    `${count(counts.failed)} failed`,
  ];
  print(`Files: ${parts.join(', ')}\n`);
  list('Not sent. Run it again to retry', failed);
  list('Sent, but processing failed. Reprocess them', stuck);
}

function list(title: string, files: { path: string; error: string }[]): void {
  if (files.length === 0) return;
  print(`${title}:\n`);
  for (const { path, error } of files.slice(0, MAX_LISTED)) {
    print(`  ${path}: ${error}\n`);
  }
  if (files.length > MAX_LISTED) {
    print(`  and ${count(files.length - MAX_LISTED)} more\n`);
  }
}

/** The progress line, and messages that don't get mixed up with it. */
class Ui {
  private timer: NodeJS.Timeout | undefined;
  private readonly terminal = process.stdout.isTTY;

  start(line: () => string): void {
    const show = () =>
      print(this.terminal ? `\r\x1b[K${line()}` : `${line()}\n`);
    this.timer = setInterval(
      show,
      this.terminal ? TERMINAL_EVERY_MS : LOG_EVERY_MS,
    );
  }

  log(message: string): void {
    const clear = this.terminal && this.timer ? '\r\x1b[K' : '';
    print(`${clear}${message}\n`);
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.terminal) print('\r\x1b[K');
  }
}

function onInterrupt(sender: Sender, ui: Ui, release: () => void): void {
  let interrupted = false;
  const onSignal = () => {
    if (sender.idle) {
      // Everything's sent, and only the report is left, which `status` gives too.
      ui.stop();
      release();
      process.exit(130);
    }
    if (interrupted) {
      sender.cancel('canceled');
      return;
    }
    interrupted = true;
    ui.log('Finishing the files being sent. Ctrl-C again to stop now.');
    sender.stop('canceled');
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}

/** A Mac that's left alone sleeps, which would pause the upload. */
function keepAwake(): void {
  if (process.platform !== 'darwin') return;
  spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
    .on('error', () => undefined)
    .unref();
}

/** The album asked for: null for none, only the library, and undefined if it doesn't exist. */
async function albumOf(
  service: Service,
  connection: Connection,
  { album }: Options,
): Promise<{ id: string; title: string } | null | undefined> {
  if (album === undefined) return null;
  return (await findAlbum(service, connection, album)) ?? undefined;
}

/** Each person's library, and each album, has its own. */
function journalFile(
  { serviceUrl }: Options,
  session: Session,
  album: { id: string } | null,
): string {
  const { userId } = session;
  if (userId === null) throw new Error("The session doesn't say who it's for.");
  return path.join(
    STATE_DIR,
    'journals',
    hash(`${serviceUrl} ${userId}`),
    `${album ? `album-${album.id}` : 'library'}.jsonl`,
  );
}

function sizeOf(files: SourceFile[]): number {
  return files.reduce((sum, { size }) => sum + size, 0);
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

function urlOf(value: string | undefined, from: string): string {
  if (!value) throw new Error(`Set ${from}.`);
  if (!URL.canParse(value)) throw new Error(`Not a URL: ${value}`);
  return value.replace(/\/+$/, '');
}

function print(text: string): void {
  process.stdout.write(text);
}
