import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { Stack, type StackDefinition } from '../stack';
import { type Readiness, type Service, Task } from '../units';
import { type EnvRecord, toProcessEnv } from '../values';

import { Compose } from './compose';
import { exec } from './exec';
import { describeLeaks, findLeaks } from './guard';
import { configurationFor, nxBin, type NxProject, showProject } from './nx';
import { Output } from './output';
import { accepts, assignPorts } from './ports';
import { commandOf, groupAlive, processAlive, stopGroups } from './processes';
import { StateFile } from './state';

/** What `@nx/js:node` prints when the process it watches exits with an error. */
const WATCHED_CRASH = /Process exited with code [1-9]\d*, waiting for changes/;

/** How long processes get to stop on their own before they're killed. */
const STOP_GRACE_MS = 10_000;

class Stopped extends Error {
  constructor() {
    super('stopped');
  }
}

interface Launch {
  name: string;
  project: string;
  target: string;
  configuration: string | undefined;
  args: string[];
  env: Record<string, string>;
}

/** Where a stack keeps its compose file and state while it runs. */
export function stackDir(workspaceRoot: string, name: string): string {
  return join(workspaceRoot, 'tmp', 'stack', name);
}

const composeProject = (name: string) => `stack-${name}`;

/**
 * One run of a stack: started by `up`, stopped (with everything it stored deleted) on Ctrl-C or
 * when starting fails.
 */
class Run {
  readonly stack: Stack;
  readonly output: Output;
  readonly compose: Compose;
  readonly state: StateFile;
  /** Leaders of the process groups this run started, so stopping reaches all of them. */
  private readonly groups = new Set<number>();
  private stopping = false;
  private forced = false;
  /** Whether `docker compose up` ran, so teardown knows there's anything to remove. */
  private containersStarted = false;
  private stopRequested!: () => void;
  readonly stopped = new Promise<void>((resolve) => {
    this.stopRequested = resolve;
  });
  /** Rejects with Stopped once a stop is requested; handled here so it's never unhandled. */
  private readonly stoppedError = this.stopped.then(() => {
    throw new Stopped();
  });

  constructor(
    readonly workspaceRoot: string,
    definition: StackDefinition,
  ) {
    this.stoppedError.catch(() => undefined);
    this.stack = new Stack(definition.name, workspaceRoot);
    definition.build(this.stack);
    this.output = new Output([
      ...this.stack.resources.map((r) => r.name),
      ...this.stack.tasks.map((t) => t.name),
      ...this.stack.services.map((s) => s.name),
      ...this.stack.seeds.map((s) => s.name),
    ]);
    const dir = stackDir(workspaceRoot, definition.name);
    this.compose = new Compose(composeProject(definition.name), dir);
    this.state = new StateFile(dir);
  }

  requestStop(): void {
    if (this.stopping) {
      if (!this.forced) {
        this.forced = true;
        this.output.info('Stopping now');
        for (const pgid of this.groups) {
          try {
            process.kill(-pgid, 'SIGKILL');
          } catch {
            // already gone
          }
        }
      }
      return;
    }
    this.stopping = true;
    this.output.info(
      'Stopping: every process, then the containers and their data',
    );
    this.stopRequested();
  }

  /** Waits for a step, unless the stack is asked to stop first. */
  step<T>(promise: Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new Stopped());
    // whatever it does after a stop no longer matters
    promise.catch(() => undefined);
    return Promise.race([promise, this.stoppedError]);
  }

  async start(): Promise<void> {
    const { stack, output } = this;
    this.saveState();

    const missing = stack.externals.filter(
      (external) => external.options.required && !external.provided,
    );
    if (missing.length > 0) {
      throw new Error(
        [
          `${stack.name} needs keys for outside services. Set them in the root .env (or export them):`,
          ...missing.map(
            (external) => `  ${external.name}: ${external.options.for}`,
          ),
        ].join('\n'),
      );
    }

    output.info('Picking ports');
    await assignPorts(stack.ports);
    await this.step(Promise.all(stack.resources.map((r) => r.beforeStart())));

    output.info('Reading the nx projects');
    const launches = await this.step(this.resolveLaunches());

    output.info('Starting containers');
    this.compose.write(stack.resources);
    this.containersStarted = true;
    await this.step(this.compose.up((chunk) => output.write('stack', chunk)));
    for (const resource of stack.resources) {
      await this.step(
        resource.prepare({
          exec: (command) => this.compose.exec(resource.name, command),
          succeeds: (command) => this.compose.succeeds(resource.name, command),
          log: (message) => output.info(`${resource.name}: ${message}`),
        }),
      );
    }

    // One build of everything first, so services starting at once don't race to build the
    // same dependencies.
    const builds = [
      ...new Set(
        stack.services
          .filter((s) => s.options.build !== false)
          .map((s) => s.project),
      ),
    ];
    if (builds.length > 0) {
      output.info(`Building ${builds.join(', ')}`);
      await this.step(
        this.nx('stack', [
          'run-many',
          '--targets=build',
          `--projects=${builds.join(',')}`,
          '--configuration=development',
          '--outputStyle=stream-without-prefixes',
          '--skipSync',
        ]),
      );
    }

    for (const task of stack.tasks) {
      const launch = launches.get(task.name);
      if (!launch) throw new Error(`No launch for ${task.name}`);
      output.info(`Running ${task.name}`);
      await this.step(this.nx(task.name, nxRunArgs(launch), launch.env));
    }

    const started = new Map<Service, Promise<void>>();
    for (const service of stack.services) {
      const launch = launches.get(service.name);
      if (!launch) throw new Error(`No launch for ${service.name}`);
      started.set(service, this.startService(service, launch, started));
    }
    await this.step(Promise.all(started.values()));

    for (const seed of stack.seeds) {
      output.info(`Seeding ${seed.name}`);
      await this.step(
        seed.run({
          log: (message) => output.write(seed.name, `${message}\n`),
          run: (project, target, options) =>
            this.runFromSeed(
              seed.name,
              new Task(project, target, options ?? {}),
            ),
        }),
      );
    }

    output.info(summary(stack));
  }

  async teardown(): Promise<void> {
    await stopGroups([...this.groups], this.forced ? 0 : STOP_GRACE_MS);
    if (!this.containersStarted) {
      this.state.remove();
      return;
    }
    this.output.info('Removing the containers and their data');
    try {
      await this.compose.down((chunk) => this.output.write('stack', chunk));
    } catch (error) {
      this.output.error(`Couldn't remove the containers: ${String(error)}`);
      this.output.error("Run the stack's `down` target to try again.");
      return;
    }
    this.state.remove();
    this.output.info('Stopped');
  }

  /** Resolves every task's and service's nx target and env, and checks the env for leaks. */
  private async resolveLaunches(): Promise<Map<string, Launch>> {
    const units: Array<Task | Service> = [
      ...this.stack.tasks,
      ...this.stack.services,
    ];
    const projects = new Map(
      await Promise.all(
        [...new Set(units.map((unit) => unit.project))].map(
          async (name) =>
            [name, await showProject(this.workspaceRoot, name)] as const,
        ),
      ),
    );

    const launches = new Map<string, Launch>();
    const problems: string[] = [];
    for (const unit of units) {
      const project = projects.get(unit.project);
      if (!project) throw new Error(`No nx project ${unit.project}`);
      const { launch, leaks } = this.resolveLaunch(unit, project);
      if (leaks) problems.push(leaks);
      launches.set(unit.name, launch);
    }
    if (problems.length > 0) throw new Error(problems.join('\n\n'));
    return launches;
  }

  /** One unit's launch, and what its env files would leak into it, if anything. */
  private resolveLaunch(
    unit: Task | Service,
    project: NxProject,
  ): { launch: Launch; leaks: string | undefined } {
    const configuration = configurationFor(
      project,
      unit.target,
      unit.options.configuration,
    );
    const env = toProcessEnv({
      ENVIRONMENT: 'development',
      ...(unit.options.env?.() ?? ({} satisfies EnvRecord)),
    });
    const leaks = findLeaks({
      workspaceRoot: this.workspaceRoot,
      projectRoot: project.root,
      target: unit.target,
      configuration,
      env,
    });
    return {
      launch: {
        name: unit.name,
        project: unit.project,
        target: unit.target,
        configuration,
        args: unit.options.args?.() ?? [],
        env,
      },
      leaks: leaks.length > 0 ? describeLeaks(unit.name, leaks) : undefined,
    };
  }

  /** A seed's nx target, run to completion as a task is, with its output under the seed's name. */
  private async runFromSeed(seed: string, task: Task): Promise<void> {
    const project = await this.step(
      showProject(this.workspaceRoot, task.project),
    );
    const { launch, leaks } = this.resolveLaunch(task, project);
    if (leaks) throw new Error(leaks);
    await this.step(this.nx(seed, nxRunArgs(launch), launch.env));
  }

  private async startService(
    service: Service,
    launch: Launch,
    started: Map<Service, Promise<void>>,
  ): Promise<void> {
    for (const dependency of service.options.after ?? []) {
      const ready = started.get(dependency);
      if (!ready) {
        throw new Error(
          `${service.name} runs after ${dependency.name}, which isn't in the stack`,
        );
      }
      await ready;
    }
    if (this.stopping) throw new Stopped();

    this.output.info(`Starting ${service.name}`);
    let isReady = false;
    let matchLog: ((line: string) => void) | undefined;
    const logReady = new Promise<void>((resolve) => {
      if (typeof service.ready === 'object' && 'log' in service.ready) {
        const pattern = service.ready.log;
        matchLog = (chunk) => {
          if (pattern.test(chunk)) resolve();
        };
      }
    });

    // A watching executor (`@nx/js:node`) keeps nx running after its process crashes, until a file
    // changes, so the crash only shows in its output.
    let crashed: ((error: Error) => void) | undefined;
    const crashedAtStart = new Promise<never>((_, reject) => {
      crashed = reject;
    });
    crashedAtStart.catch(() => undefined);
    const onChunk = (chunk: string) => {
      matchLog?.(chunk);
      if (!isReady && WATCHED_CRASH.test(chunk)) {
        crashed?.(new Error(`${service.name} crashed while starting`));
      }
    };

    const exited = this.nx(
      service.name,
      nxRunArgs(launch),
      launch.env,
      onChunk,
    ).then(
      () => {
        throw new Error(`${service.name} exited`);
      },
      (error: unknown) => {
        throw error;
      },
    );
    // Once it's up, an exit is reported but doesn't stop the stack.
    exited.catch((error: unknown) => {
      if (isReady && !this.stopping) {
        this.output.error(`${service.name} stopped: ${String(error)}`);
      }
    });

    await Promise.race([
      exited,
      crashedAtStart,
      waitUntilReady(service.ready, logReady, () => this.stopping),
    ]);
    isReady = true;
    this.output.info(
      `${service.name} is ready${service.port ? ` at ${service.url}` : ''}`,
    );
  }

  /** Runs nx in its own process group, prefixing its output with `name`. */
  private nx(
    name: string,
    args: string[],
    env: Record<string, string> = {},
    onChunk?: (chunk: string) => void,
  ): Promise<string> {
    return exec(nxBin(this.workspaceRoot), args, {
      cwd: this.workspaceRoot,
      detached: true,
      env: {
        ...process.env,
        ...env,
        FORCE_COLOR: '1',
        NX_TUI: 'false',
        // Only the stack's values: the files are checked for leaks, but nothing reads them.
        NX_LOAD_DOT_ENV_FILES: 'false',
      },
      onOutput: (chunk) => {
        this.output.write(name, chunk);
        onChunk?.(chunk);
      },
      onSpawn: (child: ChildProcess) => {
        if (child.pid === undefined) return;
        const pid = child.pid;
        this.groups.add(pid);
        this.saveState();
        child.once('exit', () => {
          this.output.flush(name);
          // the group may outlive its leader, so it stays on the list until the stack stops
        });
      },
    });
  }

  private saveState(): void {
    this.state.write({
      runnerPid: process.pid,
      composeProject: this.compose.project,
      groups: [...this.groups],
    });
  }
}

function nxRunArgs({ project, target, configuration, args }: Launch): string[] {
  return [
    'run',
    `${project}:${target}${configuration ? `:${configuration}` : ''}`,
    '--outputStyle=stream-without-prefixes',
    '--skipSync',
    ...args,
  ];
}

async function waitUntilReady(
  ready: Readiness,
  logReady: Promise<void>,
  stopping: () => boolean,
): Promise<void> {
  if (ready === 'started') return;
  if ('log' in ready) return logReady;
  while (!stopping()) {
    if ('tcp' in ready) {
      if (await accepts(ready.tcp.value)) return;
    } else {
      try {
        const response = await fetch(ready.http(), {
          signal: AbortSignal.timeout(2000),
        });
        if (response.status < 500) return;
      } catch {
        // not up yet
      }
    }
    await sleep(250);
  }
  throw new Stopped();
}

function summary(stack: Stack): string {
  const rows: Array<[string, string]> = stack.resources.map((r) => [
    r.name,
    r.describe(),
  ]);
  for (const service of stack.services) {
    const info = Object.entries(service.options.info?.() ?? {});
    if (!service.port && info.length === 0) continue;
    // what a browser on this machine opens, which is the origin services allow
    rows.push([service.name, service.port ? service.origin : '']);
    for (const [key, value] of info) rows.push(['', `${key}: ${value}`]);
  }
  const width = Math.max(...rows.map(([name]) => name.length));
  // the same key can be passed to several apps
  const off = [
    ...new Map(
      stack.externals
        .filter((external) => !external.provided)
        .map((external) => [external.name, external]),
    ).values(),
  ];
  return [
    `✔ ${stack.name} is up. Ctrl-C stops it and deletes its data.`,
    '',
    ...rows.map(([name, value]) =>
      `  ${name.padEnd(width)}  ${value}`.trimEnd(),
    ),
    ...(off.length > 0
      ? [
          '',
          '  Off until their keys are set in the root .env:',
          ...off.map(
            (external) => `    ${external.name}: ${external.options.for}`,
          ),
        ]
      : []),
  ].join('\n');
}

/**
 * Stops whatever a previous run left behind, e.g. after its runner was killed: its process
 * groups, then its containers and their data. Refuses if that run is still going.
 */
async function cleanUpPrevious(
  workspaceRoot: string,
  name: string,
  output: Output,
): Promise<void> {
  const state = new StateFile(stackDir(workspaceRoot, name));
  const previous = state.read();
  if (
    previous &&
    previous.runnerPid !== process.pid &&
    processAlive(previous.runnerPid)
  ) {
    const command = commandOf(previous.runnerPid) ?? '';
    if (command.includes('stack')) {
      throw new Error(
        `${name} is already running (pid ${previous.runnerPid}). Stop it first, or run its \`down\` target.`,
      );
    }
  }
  if (previous) {
    const groups = previous.groups.filter((pgid) => {
      if (!groupAlive(pgid)) return false;
      // A group can outlive its leader, and its id isn't reused while any member is left, so a
      // group with no leader is still ours. A live leader could be a recycled pid, so it has to
      // be nx; if its command can't be read, leave it alone.
      if (!processAlive(pgid)) return true;
      return commandOf(pgid)?.includes('nx') ?? false;
    });
    if (groups.length > 0) {
      output.info(
        `Stopping ${groups.length} process groups left by an earlier run`,
      );
      await stopGroups(groups, STOP_GRACE_MS);
    }
  }
  // Always, since a run killed before it saved its state can still leave containers.
  await new Compose(composeProject(name), state.dir).down();
  state.remove();
}

/**
 * Starts a watchdog that cleans up if this runner dies without doing so itself: killed outright,
 * or killed with its whole process tree (as nx does to a task on Ctrl-C). It's started through a
 * shell that exits at once, so it's no longer in this runner's tree.
 */
function startWatchdog(workspaceRoot: string, name: string): void {
  const logDir = join(workspaceRoot, 'tmp', 'stack');
  mkdirSync(logDir, { recursive: true });
  const log = openSync(join(logDir, `${name}.watchdog.log`), 'w');
  const cli = fileURLToPath(new URL('../../cli.ts', import.meta.url));
  const args = [...process.execArgv, cli, 'watch', name, String(process.pid)];
  spawn('/bin/sh', ['-c', '"$0" "$@" &', process.execPath, ...args], {
    cwd: workspaceRoot,
    detached: true,
    stdio: ['ignore', log, log],
  }).unref();
}

/** Waits for a runner to exit, then cleans up after it unless it already did. */
export async function watch(
  workspaceRoot: string,
  name: string,
  runnerPid: number,
): Promise<void> {
  const state = new StateFile(stackDir(workspaceRoot, name));
  while (processAlive(runnerPid)) await sleep(500);
  if (state.read()?.runnerPid !== runnerPid) return;
  const output = new Output([]);
  output.info(
    `The runner (pid ${runnerPid}) exited without stopping ${name}; cleaning up`,
  );
  await cleanUpPrevious(workspaceRoot, name, output);
  output.info(`${name} is down`);
}

/** Starts the stack and keeps it up until Ctrl-C, then stops it and deletes its data. */
export async function up(
  workspaceRoot: string,
  definition: StackDefinition,
): Promise<number> {
  const run = new Run(workspaceRoot, definition);
  const onSignal = () => run.requestStop();
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);
  // Whatever reads this output can go away first (nx exits on Ctrl-C without waiting); keep
  // stopping the stack regardless.
  process.stdout.on('error', () => undefined);
  process.stderr.on('error', () => undefined);

  try {
    await cleanUpPrevious(workspaceRoot, definition.name, run.output);
  } catch (error) {
    run.output.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  startWatchdog(workspaceRoot, definition.name);

  let exitCode = 0;
  try {
    await run.start();
    await run.stopped;
  } catch (error) {
    if (!(error instanceof Stopped)) {
      run.output.error(error instanceof Error ? error.message : String(error));
      exitCode = 1;
      // ends the readiness checks of services that were still starting
      run.requestStop();
    }
  } finally {
    await run.teardown();
  }
  return exitCode;
}

/** Stops a stack, whether its runner is still going or was killed. */
export async function down(workspaceRoot: string, name: string): Promise<void> {
  const output = new Output([]);
  const state = new StateFile(stackDir(workspaceRoot, name)).read();
  if (
    state &&
    processAlive(state.runnerPid) &&
    (commandOf(state.runnerPid) ?? '').includes('stack')
  ) {
    output.info(`Asking the running stack (pid ${state.runnerPid}) to stop`);
    process.kill(state.runnerPid, 'SIGTERM');
    while (processAlive(state.runnerPid)) await sleep(200);
    return;
  }
  await cleanUpPrevious(workspaceRoot, name, output);
  output.info(`${name} is down`);
}
