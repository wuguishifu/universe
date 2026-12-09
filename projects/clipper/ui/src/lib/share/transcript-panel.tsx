'use client';

import { cn } from 'cn';
import { ChevronDownIcon } from 'lucide-react';
import { useState } from 'react';

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Skeleton,
} from '@libs/web-ui';
import type { TranscriptSegment } from '@projects/clipper-contracts';

import { formatDuration } from '../../format';
import { INDEX_STATUS_TEXT } from '../library/index-status';

import { useCutTranscript } from './queries';

/**
 * What's said in the owner's cut, line by line. A line seeks the video to it, and the line being
 * played is marked.
 */
export function TranscriptPanel({
  cutId,
  currentTimeSec,
  onSeek,
}: {
  cutId: string;
  currentTimeSec: number;
  onSeek: (timeSec: number) => void;
}) {
  const [open, setOpen] = useState(true);
  const transcript = useCutTranscript(cutId);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="flex flex-col gap-2 rounded-lg border p-3"
    >
      <CollapsibleTrigger className="flex items-center justify-between gap-2 text-sm font-medium">
        Transcript
        <ChevronDownIcon
          className={cn('size-4 transition-transform', open && 'rotate-180')}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {transcript.data === undefined ? (
          transcript.isError ? (
            <Note>Couldn&apos;t load the transcript.</Note>
          ) : (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          )
        ) : transcript.data === null ? (
          <Note>This clip isn&apos;t yours anymore.</Note>
        ) : transcript.data.transcript === null ? (
          <Note>
            {transcript.data.index === 'ready'
              ? 'No transcript yet.'
              : `${INDEX_STATUS_TEXT[transcript.data.index].label} ${
                  transcript.data.index === 'failed'
                    ? "This clip couldn't be transcribed."
                    : 'The transcript shows up here once it’s done.'
                }`}
          </Note>
        ) : transcript.data.transcript.segments.length === 0 ? (
          <Note>Nobody speaks in this clip.</Note>
        ) : (
          <Lines
            segments={transcript.data.transcript.segments}
            currentTimeSec={currentTimeSec}
            onSeek={onSeek}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function Lines({
  segments,
  currentTimeSec,
  onSeek,
}: {
  segments: TranscriptSegment[];
  currentTimeSec: number;
  onSeek: (timeSec: number) => void;
}) {
  const nowMs = currentTimeSec * 1000;
  return (
    <ol className="flex max-h-72 flex-col overflow-y-auto">
      {segments.map((segment) => {
        const playing = nowMs >= segment.startMs && nowMs < segment.endMs;
        return (
          <li key={`${segment.startMs}-${segment.endMs}`}>
            <button
              type="button"
              onClick={() => onSeek(segment.startMs / 1000)}
              aria-current={playing || undefined}
              className={cn(
                'flex w-full gap-3 rounded-md px-2 py-1 text-left text-sm hover:bg-muted',
                playing && 'bg-muted',
              )}
            >
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {formatDuration(segment.startMs / 1000)}
              </span>
              <span>{segment.text.trim()}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}
