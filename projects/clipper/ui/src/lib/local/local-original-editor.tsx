'use client';

import { FileQuestionIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@libs/web-ui';
import type { OriginalDetail } from '@projects/clipper-contracts';

import { DownloadButton } from '../download/download-button';
import { Editor } from '../originals/editor';
import { EditorSkeleton } from '../originals/original-editor';
import type { LocalOriginal } from '../providers/clipper-local-provider';
import { useClipperUi } from '../providers/clipper-ui-provider';

import { useLocalOriginal, useSaveLocalOriginalAs } from './queries';

/**
 * The editor for a recording on this device (see ClipperLocalProvider), played from the device. It
 * works offline and signed out. `notFound` (or a plain "not found") when it isn't there anymore.
 */
export function LocalOriginalEditor({
  id,
  notFound = <LocalOriginalNotFound />,
}: {
  id: string;
  notFound?: ReactNode;
}) {
  const original = useLocalOriginal(id);
  const [broken, setBroken] = useState(false);
  const saveAs = useSaveLocalOriginalAs(id);

  if (original.data === undefined) {
    return original.isError ? (
      <Alert variant="destructive">
        <AlertTitle>Couldn&apos;t load this recording</AlertTitle>
        <AlertDescription>{original.error.message}</AlertDescription>
      </Alert>
    ) : (
      <EditorSkeleton />
    );
  }
  if (original.data === null || original.data.upload !== null) {
    return <>{notFound}</>;
  }
  return (
    <div className="flex flex-col gap-4">
      {broken && (
        <Alert variant="destructive">
          <AlertTitle>The recording won&apos;t play</AlertTitle>
          <AlertDescription>
            Its file may have been moved or deleted.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end">
        <DownloadButton
          pending={saveAs.isPending}
          error={saveAs.error}
          onClick={() => saveAs.mutate()}
        >
          Save as…
        </DownloadButton>
      </div>
      <Editor
        // A new recording starts the editor over.
        key={original.data.id}
        original={asOriginal(original.data)}
        videoUrl={original.data.videoUrl}
        onVideoError={() => setBroken(true)}
        local={{ id: original.data.id }}
      />
    </div>
  );
}

/** A recording on this device, as the editor takes an uploaded one. */
export function asOriginal(local: LocalOriginal): OriginalDetail {
  return {
    clipId: local.id,
    game: local.game,
    recordedAt: local.recordedAt,
    // The video says how long it is once it's loaded.
    durationSec: local.durationSec ?? 0,
    sizeBytes: local.sizeBytes,
    thumbnailUrl: local.thumbnailUrl,
    aiCutCount: 0,
    status: 'ready',
    // Auto detect reads the uploaded original, so a recording on this device has none.
    detectState: null,
    canAutoDetect: false,
    detect: null,
    edit: null,
    defaultVisibility: 'private',
    aiCuts: [],
  };
}

function LocalOriginalNotFound() {
  const { Link, routes } = useClipperUi();
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestionIcon />
        </EmptyMedia>
        <EmptyTitle>This recording isn&apos;t on this device</EmptyTitle>
        <EmptyDescription>It was deleted, moved, or uploaded.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={routes.originals}>Originals</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
