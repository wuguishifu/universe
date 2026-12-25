import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Share } from '@projects/clipper-contracts';

import { useColors } from '../theme';
import { Button, Message } from '../ui/ui';

/** How long a video can be stuck, with nothing more of it arriving, before it counts as failed. */
const STALL_MS = 10_000;

/**
 * A clip's video, playing as it opens, from `startAtSec` if it's given. Its URL is signed, and a
 * screen left open outlives it: when it fails, the clip is loaded again for a fresh one, and the
 * video picks up where it was. If that doesn't bring a new URL, or the new one fails too, it says so
 * and offers to try again.
 */
export function ClipPlayer({
  share,
  startAtSec,
  onExpired,
}: {
  share: Share;
  startAtSec: number | undefined;
  /** Loads the clip again; resolves with what it loaded, or what it had if that failed. */
  onExpired: () => Promise<Share | null | undefined>;
}) {
  const colors = useColors();
  // The URL it opened with, kept so the ones other refetches bring don't restart the video.
  const [source, setSource] = useState({
    url: share.videoUrl,
    startAtSec: startAtSec ?? 0,
    attempt: 0,
    /** Whether this URL came from loading the clip again by itself, which it does only once. */
    reloaded: false,
  });
  const [state, setState] = useState<'playing' | 'failed' | 'retrying'>(
    'playing',
  );

  const play = (url: string, reloaded: boolean) => {
    setSource((last) => ({
      ...last,
      url,
      attempt: last.attempt + 1,
      reloaded,
    }));
    setState('playing');
  };

  const onError = async (atSec: number) => {
    // For the next attempt: this one's player has already started from where it should.
    if (atSec > 0) setSource((last) => ({ ...last, startAtSec: atSec }));
    const fresh = source.reloaded ? undefined : await onExpired();
    // The same URL again means it wasn't the URL that failed, or that the clip didn't load either.
    if (fresh && fresh.videoUrl !== source.url) play(fresh.videoUrl, true);
    else setState('failed');
  };

  const retry = async () => {
    setState('retrying');
    const fresh = await onExpired();
    play(fresh?.videoUrl ?? source.url, false);
  };

  const aspectRatio =
    share.width && share.height ? share.width / share.height : 16 / 9;

  if (state !== 'playing') {
    return (
      <View
        style={[
          styles.failed,
          { aspectRatio, backgroundColor: colors.surface },
        ]}
      >
        <Message
          title="Couldn't play this video"
          action={
            <Button
              variant="plain"
              title="Try again"
              pending={state === 'retrying'}
              onPress={() => void retry()}
            />
          }
        />
      </View>
    );
  }
  return (
    <Player
      // A player that failed can't be relied on to play again, so each attempt gets its own.
      key={source.attempt}
      url={source.url}
      startAtSec={source.startAtSec}
      aspectRatio={aspectRatio}
      onError={(atSec) => void onError(atSec)}
    />
  );
}

function Player({
  url,
  startAtSec,
  aspectRatio,
  onError,
}: {
  url: string;
  startAtSec: number;
  aspectRatio: number;
  /** Called once, with where the video was when it failed: 0 if it never started. */
  onError: (atSec: number) => void;
}) {
  // Set up once, as it's made: where to start changes after that, for the next player.
  const player = useVideoPlayer(url, (created) => {
    if (startAtSec > 0) created.currentTime = startAtSec;
    created.play();
  });

  const { status } = useEvent(player, 'statusChange', {
    status: player.status,
  });
  const started = useRef(false);
  const failed = useRef(false);
  const fail = useEffectEvent(() => {
    if (failed.current) return;
    failed.current = true;
    onError(player.currentTime);
  });

  // It only reports an error for a video that doesn't load. One that fails partway, as when its URL
  // expires, stays `loading` for good, which is told from a slow connection by its buffer.
  useEffect(() => {
    if (status === 'error') fail();
    if (status === 'readyToPlay') started.current = true;
    if (status !== 'loading' || !started.current) return;
    let buffered = player.bufferedPosition;
    const timer = setInterval(() => {
      if (player.bufferedPosition === buffered) fail();
      buffered = player.bufferedPosition;
    }, STALL_MS);
    return () => clearInterval(timer);
  }, [player, status]);

  return (
    <VideoView
      player={player}
      nativeControls
      contentFit="contain"
      style={[styles.video, { aspectRatio }]}
    />
  );
}

const styles = StyleSheet.create({
  video: { width: '100%', backgroundColor: '#000000' },
  // Tall enough for the message and its button, however wide the video is.
  failed: { width: '100%', minHeight: 180 },
});
