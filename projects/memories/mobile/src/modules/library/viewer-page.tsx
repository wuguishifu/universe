import { useEventListener } from 'expo';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { useAlbumItem } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

const MAX_ZOOM = 4;
/** How long a press is held before a Live Photo plays: shorter is a tap. */
const HOLD_TO_PLAY_MS = 250;
/** How long a Live Photo's motion takes to fade in over its still, and back out. */
const LIVE_FADE_MS = 200;

/**
 * One item, full screen: a photo to pinch and zoom, or a video with the system's controls. It shows
 * the grid's thumbnail until the item's own media (`items.get`) arrives. A Live Photo plays its
 * motion while it's held down, and stops the moment it's let go.
 */
export function ViewerPage({
  summary,
  width,
  height,
  active,
  onTap,
  onZoomedChange,
  onShown,
}: {
  summary: AlbumItemSummary;
  width: number;
  height: number;
  /** The page on screen: its video plays by itself, and the others' pause. */
  active: boolean;
  onTap: () => void;
  /** Whether the page on screen is pinched in, reported by the active page only. */
  onZoomedChange: (zoomed: boolean) => void;
  /** Once something of it is on screen: what the viewer opening on it waits for. */
  onShown?: () => void;
}) {
  const { data: item } = useAlbumItem(summary.id);
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    if (active) onZoomedChange(zoomed);
  }, [active, zoomed, onZoomedChange]);
  // Which hold is playing the motion (when it started), or 0.
  const [hold, setHold] = useState(0);
  const size = { width, height };
  const thumb = summary.thumb?.url;
  // Only the page on screen loads its motion: its full-size `preview`, or the grid's smaller
  // `hover` loop (the whole motion too) until the item's own media arrives, or if it has none yet.
  const motion =
    active && summary.isLivePhoto
      ? (item?.preview?.url ?? summary.hover?.url)
      : undefined;

  if (summary.kind === 'video' && item?.preview) {
    return (
      <View style={size}>
        {thumb && (
          <Image
            source={thumb}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            onDisplay={onShown}
          />
        )}
        <VideoPage
          key={item.preview.url}
          url={item.preview.url}
          active={active}
        />
      </View>
    );
  }

  const display = item?.display?.url ?? thumb;
  return (
    <ScrollView
      style={size}
      contentContainerStyle={size}
      maximumZoomScale={MAX_ZOOM}
      minimumZoomScale={1}
      centerContent
      // Unzoomed, a drag down closes the viewer: the page mustn't move with it.
      alwaysBounceVertical={false}
      alwaysBounceHorizontal={false}
      scrollEventThrottle={16}
      onScroll={(event) => setZoomed(event.nativeEvent.zoomScale > 1.01)}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
    >
      <Pressable
        onPress={onTap}
        onLongPress={
          motion
            ? () => {
                setHold(Date.now());
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              }
            : undefined
        }
        // Also when a swipe takes the touch over.
        onPressOut={() => setHold(0)}
        delayLongPress={HOLD_TO_PLAY_MS}
        style={size}
      >
        {/* The grid's copy first, already loaded, under the item's own until that arrives. */}
        {thumb && (
          <Image
            source={thumb}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            onDisplay={onShown}
          />
        )}
        {display && display !== thumb && (
          <Image
            source={display}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={150}
          />
        )}
        {motion && <LiveMotion url={motion} hold={hold} />}
      </Pressable>
    </ScrollView>
  );
}

/**
 * A Live Photo's motion over its still, faded in once it's playing from the start for each hold,
 * and faded out when let go of, after which it stops and goes back to the start. Run to its end
 * while still held, it stays on the last frame.
 */
function LiveMotion({ url, hold }: { url: string; hold: number }) {
  const player = useVideoPlayer(url, (created) => {
    created.muted = true;
    created.loop = false;
  });
  const [opacity] = useState(() => new Animated.Value(0));
  const holdRef = useRef(hold);
  // In once it's playing, so the still isn't covered by an empty player before the first frame.
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying && holdRef.current) fade(opacity, 1);
  });
  useEffect(() => {
    holdRef.current = hold;
    if (hold) {
      // Held again while still fading out: it's playing, so there's no event to fade back in on.
      const wasPlaying = player.playing;
      player.currentTime = 0;
      player.play();
      if (wasPlaying) fade(opacity, 1);
    } else {
      // Stopped only once it's out of sight, so the fade shows it moving rather than frozen.
      fade(opacity, 0, () => {
        player.pause();
        player.currentTime = 0;
      });
    }
  }, [hold, player, opacity]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { opacity }]}
    >
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls={false}
      />
    </Animated.View>
  );
}

/** Fades to `toValue`, calling `onDone` only if another fade didn't cut it short. */
function fade(value: Animated.Value, toValue: number, onDone?: () => void) {
  Animated.timing(value, {
    toValue,
    duration: LIVE_FADE_MS,
    useNativeDriver: true,
  }).start(({ finished }) => {
    if (finished) onDone?.();
  });
}

function VideoPage({ url, active }: { url: string; active: boolean }) {
  const player = useVideoPlayer(url);
  // Plays once swiped to, like Photos does, and stops when swiped away, so two never play at once.
  useEffect(() => {
    if (active) player.play();
    else player.pause();
  }, [active, player]);
  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="contain"
      nativeControls
    />
  );
}
