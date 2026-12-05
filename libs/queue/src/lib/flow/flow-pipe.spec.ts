// Run with `nx test queue` (Node's built-in test runner; Node strips the types).
import type { FlowJobNode } from 'bullmq';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { nestPipe } from './flow-pipe.ts';

const step = (queueName: string) => ({
  build: (before: FlowJobNode | undefined): FlowJobNode => ({
    name: 'job',
    queueName,
    ...(before && { children: [before] }),
  }),
});
const end = { parent: 'finalize' };

describe('nestPipe', () => {
  it("makes each step's job the next one's only child", () => {
    const { node, end: parent } = nestPipe([
      step('proxy'),
      step('analyze'),
      step('cut'),
      end,
    ]);
    assert.equal(parent, end);
    assert.deepEqual(node, {
      name: 'job',
      queueName: 'cut',
      children: [
        {
          name: 'job',
          queueName: 'analyze',
          children: [{ name: 'job', queueName: 'proxy' }],
        },
      ],
    });
  });

  it('throws without a step before the end', () => {
    assert.throws(() => nestPipe([end]), /needs a step before its end/);
  });

  it("throws if the last job isn't the end", () => {
    assert.throws(() => nestPipe([step('proxy')]), /has to end with/);
  });

  it('throws for an end before the last job', () => {
    assert.throws(
      () => nestPipe([step('proxy'), end, end]),
      /Only the last job/,
    );
  });
});
