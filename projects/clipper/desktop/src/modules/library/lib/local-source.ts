import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useMemo, useState } from 'react';

import { CLIP_CATEGORIES } from '@projects/clipper-contracts';
import type {
  ClipperLocalSource,
  LocalCut,
  LocalOriginal,
} from '@projects/clipper-ui';

import {
  commands,
  type LocalClip,
  type LocalCut as SavedCut,
  onAccountChanged,
  onClipsChanged,
} from '../../tauri/lib/commands';

/** The route of a recording on this PC's editor. */
export function localOriginalRoute(id: string) {
  return `/originals/local/${encodeURIComponent(id)}`;
}

/** The route of a cut made on this PC's page. */
export function localCutRoute(id: string) {
  return `/library/local/${encodeURIComponent(id)}`;
}

function asLocalCut(cut: SavedCut): LocalCut {
  return {
    id: String(cut.id),
    title: cut.title,
    // Rust only takes clipper-service's categories.
    category: CLIP_CATEGORIES.find((c) => c === cut.category) ?? 'other',
    game: cut.game,
    recordedAt: cut.recordedAt,
    durationSec: cut.durationSec,
    thumbnailUrl: cut.thumbnail && convertFileSrc(cut.thumbnail),
    videoUrl: convertFileSrc(cut.path),
    originalId: cut.sourceClipId === null ? null : String(cut.sourceClipId),
    startSec: cut.startSec,
    endSec: cut.endSec,
  };
}

function asLocalOriginal(clip: LocalClip): LocalOriginal {
  return {
    id: String(clip.id),
    game: clip.game,
    recordedAt: clip.savedAt,
    durationSec: clip.durationSec,
    sizeBytes: clip.sizeBytes,
    // The asset protocol, which Rust lets each file through as it lists it.
    thumbnailUrl: clip.thumbnail && convertFileSrc(clip.thumbnail),
    videoUrl: convertFileSrc(clip.path),
    upload:
      clip.state === 'queued' || clip.state === 'uploading' ? clip.state : null,
    uploadError: clip.state === 'failed' ? clip.error : null,
  };
}

/**
 * The clips on this PC that haven't been uploaded, and the cuts made from them here, for the
 * shared views to list with the uploaded ones. Clips can be uploaded while someone with access to
 * Clipper is signed in.
 */
export function useLocalSource(): ClipperLocalSource {
  const canUpload = useCanUpload();
  return useMemo(
    () => ({
      originals: {
        list: () =>
          commands.listLocalClips().then((clips) => clips.map(asLocalOriginal)),
        delete: (id) => commands.deleteLocalClip(Number(id)),
        saveAs: (id) => commands.saveLocalClipAs(Number(id)),
        upload: canUpload ? (id) => commands.uploadClip(Number(id)) : undefined,
        cut: (id, edit) =>
          commands.cutLocalClip(Number(id), edit).then(asLocalCut),
      },
      cuts: {
        list: () =>
          commands.listLocalCuts().then((cuts) => cuts.map(asLocalCut)),
        delete: (id) => commands.deleteLocalCut(Number(id)),
        saveAs: (id) => commands.saveLocalCutAs(Number(id)),
        reveal: (id) => commands.revealLocalCut(Number(id)),
      },
      routes: { original: localOriginalRoute, cut: localCutRoute },
      subscribe: onClipsChanged,
    }),
    [canUpload],
  );
}

/** Whether a clip can be uploaded now: someone with access is signed in, and there's a server. */
function useCanUpload(): boolean {
  const [canUpload, setCanUpload] = useState(false);
  useEffect(() => {
    // Only the latest check counts: an older one that answers late is ignored.
    let latest = 0;
    const check = () => {
      const run = ++latest;
      const set = (can: boolean) => run === latest && setCanUpload(can);
      return Promise.all([commands.accountStatus(), commands.listClips()]).then(
        ([account, clips]) =>
          set(
            clips.uploadsConfigured &&
              account.state === 'signedIn' &&
              account.hasAccess,
          ),
        () => set(false),
      );
    };
    void check();
    const stop = onAccountChanged(() => void check());
    return () => {
      latest = -1;
      stop();
    };
  }, []);
  return canUpload;
}
