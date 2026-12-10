import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useMemo, useState } from 'react';

import type { ClipperLocalSource, LocalOriginal } from '@projects/clipper-ui';

import {
  commands,
  type LocalClip,
  onAccountChanged,
  onClipsChanged,
} from '../../tauri/lib/commands';

/** The route of a recording on this PC's editor. */
export function localOriginalRoute(id: string) {
  return `/originals/local/${encodeURIComponent(id)}`;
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
 * The clips on this PC that haven't been uploaded, for the shared views to list with the uploaded
 * ones. They can be uploaded while someone with access to Clipper is signed in.
 */
export function useLocalSource(): ClipperLocalSource {
  const canUpload = useCanUpload();
  return useMemo(
    () => ({
      originals: {
        list: () =>
          commands.listLocalClips().then((clips) => clips.map(asLocalOriginal)),
        delete: (id) => commands.deleteLocalClip(Number(id)),
        upload: canUpload ? (id) => commands.uploadClip(Number(id)) : undefined,
      },
      routes: { original: localOriginalRoute },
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
