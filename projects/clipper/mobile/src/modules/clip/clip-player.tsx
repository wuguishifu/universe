import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import type { Share } from '@projects/clipper-contracts';

/**
 * A clip's video, playing as it opens, from `startAtSec` if it's given. Its URL is signed, and a
 * screen left open outlives it: when it fails, the clip is loaded again for a fresh one, and the
 * video picks up where it was.
 */
export function ClipPlayer({
  share,
  startAtSec,
  onExpired,
}: {
  share: Share;
  startAtSec: number | undefined;
  /** Loads the clip again; resolves with what it loaded. */
  onExpired: () => Promise<Share | null | undefined>;
}) {
  // The URL it opened with, kept so the ones other refetches bring don't restart the video.
  const [url, setUrl] = useState(share.videoUrl);
  const resumeAt = useRef(startAtSec ?? 0);
  const player = useVideoPlayer(url);

  useEffect(() => {
    if (resumeAt.current > 0) player.currentTime = resumeAt.current;
    player.play();
  }, [player]);

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status !== 'error') return;
    if (player.currentTime > 0) resumeAt.current = player.currentTime;
    // The same URL again means it wasn't the URL that failed: the player is left showing that.
    void onExpired().then((fresh) => {
      if (fresh) setUrl(fresh.videoUrl);
    });
  });

  return (
    <VideoView
      player={player}
      nativeControls
      contentFit="contain"
      style={[
        styles.video,
        {
          aspectRatio:
            share.width && share.height ? share.width / share.height : 16 / 9,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  video: { width: '100%', backgroundColor: '#000000' },
});
