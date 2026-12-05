# ffmpeg-client-nest

Queues ffmpeg jobs on the [ffmpeg worker](../worker) from other NestJS apps, as
[BullMQ flows](https://docs.bullmq.io/guide/flows): the job runs as a child on the worker, and a job
in your app's own queue (the parent) runs once it's done.

It's for work worth the round trip through S3, mostly video encoding. Stream copies, cuts and audio
work are usually better done where the files already are.

## Setup

The client reuses your app's `BullRootModule` for its Redis connection, so register that first.
Flows only work when every queue in them is on the same Redis.

```ts
@Module({
  imports: [
    BullRootModule.forRootAsync({ ... }),
    FfmpegClientModule.forRoot(),
  ],
})
export class AppModule {}
```

## Usage

A job is the ffmpeg command, with files as placeholders: the worker downloads `inputs` from S3,
runs `steps` in order in one work dir, and uploads `outputs` once they've all succeeded.

```ts
await this.ffmpeg.addFlow({
  idempotencyKey: clipId,
  request: {
    inputs: { clip: { type: 's3', bucket, key: `proxies/${clipId}.mp4` } },
    outputs: { trimmed: { type: 's3', bucket, key: `clips/${clipId}.mp4` } },
    steps: [
      {
        // prettier-ignore
        args: ['-ss', '12.5', '-to', '41', '-i', '{{ in:clip }}', '-c:v', 'h264_videotoolbox', '-b:v', '6M', '-c:a', 'aac', '-movflags', '+faststart', '{{ out:trimmed }}'],
        expectedDurationMs: 28_500,
      },
    ],
  },
  parent: { queueConfig: MY_QUEUE_CONFIG, queueKey: 'publish', data: { clipId } },
});
```

Read the outputs in the parent's processor:

```ts
override async process(job: MyQueueJob<'publish'>) {
  const { outputs } = await this.ffmpeg.getResult(job);
  outputs.trimmed; // { bucket, key, contentType, sizeBytes, probe: { durationMs, streams, ... } }
}
```

### Placeholders

| Placeholder      | File                                                                        |
| ---------------- | --------------------------------------------------------------------------- |
| `{{ in:name }}`  | `inputs.name`, downloaded as `in/name.<ext>` (the S3 key's extension)       |
| `{{ out:name }}` | `outputs.name`, written to `out/name.<ext>` and uploaded at the end         |
| `{{ tmp:name }}` | A scratch file every step sees, e.g. a two-pass log or an intermediate file |

- `{{in:name}}` works too.
- Placeholders are replaced inside args as well as whole ones, e.g. `-vf subtitles={{ in:subs }}`.
- Names can have letters, digits, `_`, `-` and `.`, but not a `.` first.
- Jobs are checked when they're added. Any other `{{ }}`, an undeclared name, an input no step reads, or an output no step writes is an error.

Every step gets `-hide_banner -nostdin -y` first; the rest of the args are yours. Steps only pass
files to each other: when the args depend on what another job finds, have that job write the
request (see [Requests from another job](#requests-from-another-job)).

### Requests from another job

Sometimes the command can't be known when the flow is added, e.g. cuts at the timestamps a model
picks. In a pipe, `deferredStep` adds an ffmpeg job that runs whatever the step before it (the
producer) returns. The whole pipeline is still one flow, with one idempotency key.

```ts
await this.flows.addPipe({
  idempotencyKey: clipId,
  steps: [
    jobStep(MY_QUEUE_CONFIG, 'analyze', { clipId }),
    this.ffmpeg.deferredStep({ onFailure: 'run-parent' }),
    pipeEnd(MY_QUEUE_CONFIG, 'publish', { clipId }),
  ],
});
```

With `addFlow`, `deferredChild(producerNode, options)` builds the same job around a producer you
give it.

The producer returns an `FfmpegRequestOrSkip` (give its queue
`resultsSchema: ffmpegRequestOrSkipSchema` from `@platform/ffmpeg-contracts`):

```ts
override async process(job: MyQueueJob<'analyze'>): Promise<FfmpegRequestOrSkip> {
  const moments = await this.findMoments(job.data.clipId);
  if (moments.length === 0) return { skip: true, reason: 'nothing found' };
  return {
    inputs: { raw: { type: 's3', bucket, key: `raw/${job.data.clipId}.mkv` } },
    outputs: Object.fromEntries(
      moments.map((_, i) => [`cut${i}`, { type: 's3', bucket, key: `cuts/${job.data.clipId}/${i}.mp4` }]),
    ),
    steps: moments.map((m, i) => ({
      args: ['-ss', String(m.startSec), '-to', String(m.endSec), '-i', '{{ in:raw }}', `{{ out:cut${i} }}`],
    })),
  };
}
```

- The worker checks the request when the job runs, not when the flow is added, and fails the job
  right away if it's invalid. To fail the producer instead, check it with `ffmpegRequestSchema`
  before returning it.
- A skip completes the ffmpeg job without running anything: `getResult` gives no outputs and
  `skipped: { reason }`, and the parent runs as usual.
- If the producer fails, the ffmpeg job fails with the producer's error, and the ffmpeg job's
  `onFailure` decides what happens to its parent. The producer's own failure options are replaced.
- The parent only reads the ffmpeg result. Anything else the producer finds, it saves somewhere
  the parent can read it.

### Progress and logs

Jobs report progress (0-100) and log each step's command and result, both visible in Bull Board.
Progress within a step goes by `expectedDurationMs`, or else the longest input the step reads, which
overshoots for a trim.

### When a job fails

- **Fails right away:** a missing input, ffmpeg exiting with an error (the error has the end of its stderr), or the job's `timeoutMs` running out (10 minutes by default, 2 hours at most).
- **Retried 3 times with exponential backoff:** S3 and network errors, the worker restarting, and VideoToolbox failing to create an encoder session.

What happens to the parent after that is up to `jobOptions.onFailure`:

| `onFailure`             | Parent                                               |
| ----------------------- | ---------------------------------------------------- |
| `fail-parent` (default) | Fails without running.                               |
| `run-parent`            | Runs anyway; `getResult` throws `FfmpegFailedError`. |

### Custom flows

To chain services, add a pipe with `FlowClient` (from `@libs/queue`): build each job with its
client's `step()`, in the order they run, and end with your own job. For example, take the audio out
of a video and transcribe it:

```ts
await this.flows.addPipe({
  idempotencyKey: clipId,
  steps: [
    this.ffmpeg.step(extractAudio), // writes audioKey
    this.transcription.step({ source: { type: 's3', bucket, key: audioKey } }),
    pipeEnd(MY_QUEUE_CONFIG, 'publish', data),
  ],
});
```

A job only reads the result of the one before it, so `publish` gets the transcript but not the
ffmpeg result. For a job that waits on several at once, build them with `child()` and use
`addFlow`.

### Many flows at once

To queue a backlog (e.g. one job per file), add the flows in chunks of a few hundred with
`FlowClient.addFlows`, which adds each chunk in one round trip to Redis:

```ts
await this.flows.addFlows(
  items.map((item) => ({
    idempotencyKey: item.id,
    parent: { queueConfig: MY_QUEUE_CONFIG, queueKey: 'thumbnail', data: { itemId: item.id } },
    children: [this.ffmpeg.child(thumbnailRequest(item), { priority: 1 })],
  })),
);
```

## The worker's ffmpeg

The worker runs the ffmpeg at `FFMPEG_PATH` / `FFPROBE_PATH`. On start it checks for every encoder
in `FFMPEG_REQUIRED_ENCODERS` and filter in `FFMPEG_REQUIRED_FILTERS` (comma-separated), so a build
missing something fails there rather than in every job.
