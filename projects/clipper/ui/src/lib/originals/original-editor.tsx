'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  FileQuestionIcon,
  RefreshCwIcon,
  ScissorsIcon,
  Trash2Icon,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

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
  Skeleton,
  Spinner,
} from '@libs/web-ui';
import type { OriginalDetail } from '@projects/clipper-contracts';

import { DownloadButton } from '../download/download-button';
import { useClipperUi } from '../providers/clipper-ui-provider';
import { clipperKeys } from '../service/keys';
import { ServiceErrorState } from '../service/service-error-state';

import { Editor } from './editor';
import { useSaveOriginal } from './original-actions';
import { useEditOriginal, useOriginal, useOriginalUrl } from './queries';

/**
 * An original's editor, or where its cut by hand is: being made (which carries on if the page is
 * left), failed (to try again, or to change), or done, which goes on to the cut. While auto detect
 * looks at it, the editor shows, without cutting. `notFound` (or a plain "not found") when it
 * isn't the user's.
 */
export function OriginalEditor({
  clipId,
  notFound = <OriginalNotFound />,
}: {
  clipId: string;
  notFound?: ReactNode;
}) {
  const original = useOriginal(clipId);
  const [revising, setRevising] = useState(false);
  const data = original.data;
  const failed = data?.edit?.state === 'failed';
  // Changing the cut is for the attempt that failed: once another starts, its outcome shows.
  const status = data?.status;
  useEffect(() => {
    if (status === 'cutting') setRevising(false);
  }, [status]);
  // A detect wins over a failed cut: the cut can't be tried again until it's done.
  const editing =
    data?.status === 'detecting' ||
    (data?.status === 'ready' && (!failed || revising));

  if (data === undefined) {
    return original.isError ? (
      <ServiceErrorState
        error={original.error}
        title="Couldn't load this original"
        onRetry={() => void original.refetch()}
      />
    ) : (
      <EditorSkeleton />
    );
  }
  if (data === null) return <>{notFound}</>;
  if (data.edit?.state === 'done' && data.edit.cutId) {
    return <GoToCut cutId={data.edit.cutId} />;
  }
  if (data.status === 'deleted') return <DeletedOriginal />;
  if (data.status === 'processing') return <StillProcessing />;
  if (data.status === 'cutting') return <Cutting />;
  if (!editing) {
    return <CutFailed original={data} onRevise={() => setRevising(true)} />;
  }
  return <LoadedEditor original={data} />;
}

/** The editor, once there's a URL to play the original from. */
function LoadedEditor({ original }: { original: OriginalDetail }) {
  const url = useOriginalUrl(original.clipId, true);
  const download = useSaveOriginal(original.clipId);
  // A video that fails gets one fresh URL (its URL may have expired); failing again, it says so.
  const retried = useRef(false);
  const [broken, setBroken] = useState(false);

  if (url.data === undefined) {
    return url.isError ? (
      <ServiceErrorState
        error={url.error}
        title="Couldn't load this original"
        onRetry={() => void url.refetch()}
      />
    ) : (
      <EditorSkeleton />
    );
  }
  if (url.data === null) return <DeletedOriginal />;
  return (
    <div className="flex flex-col gap-4">
      {broken && (
        <Alert variant="destructive">
          <AlertTitle>The recording won&apos;t play</AlertTitle>
          <AlertDescription>
            It may be in a format this browser can&apos;t play. You can still
            download it.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end">
        <DownloadButton
          pending={download.isPending}
          error={download.error}
          onClick={download.save}
        />
      </div>
      <Editor
        original={original}
        videoUrl={url.data.url}
        onVideoError={() => {
          if (retried.current) {
            setBroken(true);
            return;
          }
          retried.current = true;
          void url.refetch();
        }}
      />
    </div>
  );
}

/** The cut is up: on to its page. The library loads again, to show it. */
function GoToCut({ cutId }: { cutId: string }) {
  const { routes, useNavigate } = useClipperUi();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: clipperKeys.library.queryKey,
    });
    void queryClient.invalidateQueries({
      queryKey: clipperKeys.originals._ctx.page._def,
    });
    navigate(routes.cut(cutId), { replace: true });
  }, [cutId, navigate, queryClient, routes]);
  return <Working title="Your clip is ready" description="Opening it…" />;
}

function Cutting() {
  const { Link, routes } = useClipperUi();
  return (
    <Working
      title="Cutting your clip…"
      description="You can leave this page: the clip shows up in your library when it's done, and then the original is deleted."
    >
      <Button variant="outline" asChild>
        <Link href={routes.originals}>Back to originals</Link>
      </Button>
    </Working>
  );
}

function StillProcessing() {
  const { Link, routes } = useClipperUi();
  return (
    <Working
      title="Clipper is still going through this recording"
      description="It can be cut by hand once that's done. This page opens the editor then."
    >
      <Button variant="outline" asChild>
        <Link href={routes.originals}>Back to originals</Link>
      </Button>
    </Working>
  );
}

function Working({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Spinner />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  );
}

/** The cut didn't work: the original's still here. Try the same cut again, or change it. */
function CutFailed({
  original,
  onRevise,
}: {
  original: OriginalDetail;
  onRevise: () => void;
}) {
  const retry = useEditOriginal(original.clipId);
  const edit = original.edit;
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ScissorsIcon />
        </EmptyMedia>
        <EmptyTitle>Couldn&apos;t cut this clip</EmptyTitle>
        <EmptyDescription>
          {edit?.error ?? 'Something went wrong while cutting it.'} The original
          is still here.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          {edit && (
            <Button
              disabled={retry.isPending}
              onClick={() =>
                retry.mutate({
                  startSec: edit.startSec,
                  endSec: edit.endSec,
                  title: edit.title,
                  category: edit.category,
                  visibility: edit.visibility,
                })
              }
            >
              {retry.isPending ? <Spinner /> : <RefreshCwIcon />}
              Try again
            </Button>
          )}
          <Button variant="outline" onClick={onRevise}>
            Change the cut
          </Button>
        </div>
        {retry.error && (
          <p className="text-sm text-destructive">{retry.error.message}</p>
        )}
      </EmptyContent>
    </Empty>
  );
}

function OriginalNotFound() {
  const { Link, routes } = useClipperUi();
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestionIcon />
        </EmptyMedia>
        <EmptyTitle>No such original</EmptyTitle>
        <EmptyDescription>
          It isn&apos;t yours, or it doesn&apos;t exist.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={routes.originals}>Originals</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

function DeletedOriginal() {
  const { Link, routes } = useClipperUi();
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Trash2Icon />
        </EmptyMedia>
        <EmptyTitle>This original was deleted</EmptyTitle>
        <EmptyDescription>
          It was deleted without a cut by hand. The clips Clipper cut from it
          are still in your library.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" asChild>
            <Link href={routes.library}>Your clips</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href={routes.originals}>Originals</Link>
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  );
}

export function EditorSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="flex flex-col gap-3">
        <Skeleton className="aspect-video w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-md" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}
