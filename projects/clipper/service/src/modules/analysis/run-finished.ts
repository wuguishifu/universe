import type { Logger } from '@nestjs/common';

import type { TrackingService } from '@platform/analytics-client-nest';

import type { RunSummary } from '../../store/shared';

/** Logs and tracks a run that has just finished, whichever job ended its last clip job. */
export function reportRunFinished(
  logger: Logger,
  trackingService: TrackingService,
  { run, counts, found, spendUsd, finishedAt }: RunSummary,
) {
  logger.log(
    `Run ${run.id}${run.label ? ` (${run.label})` : ''} finished: ${found}/${counts.done} found something, ${counts.failed} failed, $${spendUsd.toFixed(2)}`,
  );
  trackingService.trackEvent({
    name: 'clipper_run-finished',
    properties: {
      runId: run.id,
      source: run.source,
      ...optionLabels(run.options),
    },
    extra: {
      label: run.label,
      counts,
      found,
      spendUsd,
      durationMs:
        (finishedAt?.getTime() ?? Date.now()) - run.createdAt.getTime(),
      promptVersion: run.promptVersion,
    },
  });
}

/** A run's model and media, for analytics, from its options as stored (which may no longer parse). */
export function optionLabels(options: Record<string, unknown>): {
  model: string;
  media: string;
} {
  return { model: String(options['model']), media: String(options['media']) };
}
