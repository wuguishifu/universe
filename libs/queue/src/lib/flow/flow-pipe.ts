// Only type imports, so the spec can run this file on Node's type stripping.
import type { FlowJobNode } from 'bullmq';

import type { QueueConfigMap } from '../common';

import type { FlowParentJob } from './flow-client';

declare const pipeTypes: unique symbol;

/**
 * One job in a pipe (see `FlowClient.addPipe`), which runs once the job before it has. `In` is what
 * it reads from that job's result (`unknown` if it reads nothing, so it can go first), and `Out`
 * what it returns to the job after it.
 */
export type PipeStep<In, Out> = {
  /** Builds the job with the job before it as its only child; the first job has none. */
  readonly build: (before: FlowJobNode | undefined) => FlowJobNode;
  /** Types only: a function's parameter, so a step that reads less fits where more is passed. */
  readonly [pipeTypes]?: { in: (result: In) => void; out: Out };
};

/** The app's own job that ends a pipe, after every step has run. */
export type PipeEnd<In, C extends QueueConfigMap, K extends keyof C> = {
  readonly parent: FlowParentJob<C, K>;
  readonly [pipeTypes]?: { in: (result: In) => void };
};

// `any` so every step fits; `CheckedPipe` is what checks them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyPipeStep = PipeStep<any, any>;

export type PipeStepOut<S> = S extends PipeStep<never, infer Out> ? Out : never;

/**
 * Each step as it has to be: reading what the step before returns (the first, nothing). A step that
 * reads something else fails to match its own entry, so the error points at that step.
 */
export type CheckedPipe<
  Steps extends readonly unknown[],
  Before = unknown,
> = Steps extends readonly [infer Step, ...infer Rest]
  ? [
      PipeStep<Before, PipeStepOut<Step>>,
      ...CheckedPipe<Rest, PipeStepOut<Step>>,
    ]
  : [];

export type PipeLastOut<Steps extends readonly unknown[]> =
  Steps extends readonly [...unknown[], infer Last] ? PipeStepOut<Last> : never;

/**
 * Nests a pipe's steps: each one's job becomes the next one's only child. Returns the last step's
 * job, which becomes the end's child.
 */
export function nestPipe<End extends { readonly parent: unknown }>(
  steps: readonly (AnyPipeStep | End)[],
): { node: FlowJobNode; end: End } {
  const end = steps[steps.length - 1];
  if (!end || !('parent' in end)) {
    throw new Error("A pipe has to end with the app's own job (`pipeEnd`)");
  }
  let node: FlowJobNode | undefined;
  for (const step of steps.slice(0, -1)) {
    if (!('build' in step)) {
      throw new Error('Only the last job in a pipe can be its end');
    }
    node = step.build(node);
  }
  if (!node) {
    throw new Error(
      'A pipe needs a step before its end; add the job to its queue instead',
    );
  }
  return { node, end };
}
