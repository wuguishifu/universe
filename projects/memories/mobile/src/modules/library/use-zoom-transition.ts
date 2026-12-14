import { useEffect } from 'react';
import { useWindowDimensions } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { Rect } from './viewer-transition';

export type Size = { width: number; height: number };

/** How small a drag down a whole screen's height shrinks the item. */
const DRAG_MIN_SCALE = 0.5;
/** How far down a drag takes away the black behind the item: all of it, from the start. */
const BACKDROP_FADE_DISTANCE = 200;
/** How far down a drag takes away the header and buttons. */
const CHROME_FADE_DISTANCE = 40;
/** A drag let go of this far down closes, unless it's thrown back up. */
const CLOSE_DISTANCE = 100;
/** A drag thrown down this fast closes, however short. */
const CLOSE_VELOCITY = 600;
const OPEN_SPRING = { duration: 450, dampingRatio: 0.85 };
const CLOSE_SPRING = { duration: 400, dampingRatio: 1 };
const CANCEL_SPRING = { duration: 350, dampingRatio: 1 };
const CHROME_FADE_MS = 200;

/**
 * The viewer's opening and closing, like Photos: the item grows out of its square in the grid,
 * dragging it down shrinks it and lets the album show through, and letting go shrinks it back into
 * its square (or settles it back open).
 *
 * All of it runs on the UI thread, by transforms alone: a frame (`frameStyle`, clipping) goes from
 * the square to the screen, and the screen inside it (`contentStyle`) is scaled back so the item
 * covers the square at one end, as the grid shows it, and is shown whole at the other. The item is
 * centred on screen at `fitted`, its size there.
 */
export function useZoomTransition({
  from,
  fitted,
  chrome,
  dragEnabled,
  findTarget,
  onDrag,
  onClosing,
  onClosed,
}: {
  /** Where it opens from: a square in the grid, or nothing to fade in instead. */
  from: Rect | undefined;
  fitted: Size;
  /** Whether the header and buttons are showing. */
  chrome: boolean;
  dragEnabled: boolean;
  /** Where to close into, looked up as a drag starts. Nothing, or off screen, fades out instead. */
  findTarget: () => Promise<Rect | undefined>;
  onDrag: (dragging: boolean) => void;
  onClosing: () => void;
  /** Once it's back in its square: the screen should go, at once. */
  onClosed: () => void;
}) {
  const { width, height } = useWindowDimensions();
  // 0 at the square, 1 open.
  const progress = useSharedValue(0);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const item = useSharedValue(fitted);
  const target = useSharedValue<Rect>(
    from ?? shrunk(fitted, width, height),
  );
  const hasTarget = useSharedValue(Boolean(from));
  const chromeShown = useSharedValue(chrome ? 1 : 0);

  useEffect(() => {
    item.value = fitted;
  }, [item, fitted.width, fitted.height]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    chromeShown.value = withTiming(chrome ? 1 : 0, {
      duration: CHROME_FADE_MS,
    });
  }, [chrome, chromeShown]);

  const aim = async () => {
    const rect = await findTarget();
    const visible =
      rect !== undefined &&
      rect.y + rect.height > 0 &&
      rect.y < height &&
      rect.x + rect.width > 0 &&
      rect.x < width;
    hasTarget.value = visible;
    target.value = visible ? rect : shrunk(item.value, width, height);
  };

  const startDrag = () => {
    onDrag(true);
    void aim();
  };

  const settleClosed = () => {
    'worklet';
    progress.value = withSpring(0, CLOSE_SPRING, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(onClosed);
    });
  };

  const gesture = Gesture.Pan()
    .enabled(dragEnabled)
    // Down only, and given up to a horizontal swipe (the next item) that gets there first.
    .activeOffsetY(10)
    .failOffsetX([-10, 10])
    .onStart(() => {
      scheduleOnRN(startDrag);
    })
    .onUpdate((event) => {
      dragX.value = event.translationX;
      dragY.value = event.translationY;
    })
    .onEnd((event, success) => {
      const close =
        success &&
        (event.velocityY > CLOSE_VELOCITY ||
          (event.translationY > CLOSE_DISTANCE && event.velocityY > -150));
      if (close) {
        scheduleOnRN(onClosing);
        settleClosed();
      } else {
        dragX.value = withSpring(0, CANCEL_SPRING);
        dragY.value = withSpring(0, CANCEL_SPRING);
        scheduleOnRN(onDrag, false);
      }
    });

  const geometry = useDerivedValue(() => {
    const p = progress.value;
    const t = target.value;
    const f = item.value;
    // Open, the whole screen, dragged: scaled about its centre, then moved with the finger.
    const scale = interpolate(
      dragY.value,
      [0, height],
      [1, DRAG_MIN_SCALE],
      Extrapolation.CLAMP,
    );
    const frameWidth = lerp(t.width, width * scale, p);
    const frameHeight = lerp(t.height, height * scale, p);
    // In the square, the item covers it.
    const cover = Math.max(t.width / f.width, t.height / f.height);
    return {
      x: lerp(t.x + t.width / 2, width / 2 + dragX.value, p) - width / 2,
      y: lerp(t.y + t.height / 2, height / 2 + dragY.value, p) - height / 2,
      scaleX: frameWidth / width,
      scaleY: frameHeight / height,
      itemScale: lerp(cover, scale, p),
    };
  });

  const frameStyle = useAnimatedStyle(() => {
    const g = geometry.value;
    return {
      // With no square to go to, it fades instead.
      opacity: hasTarget.value ? 1 : clamp(progress.value),
      transform: [
        { translateX: g.x },
        { translateY: g.y },
        { scaleX: g.scaleX },
        { scaleY: g.scaleY },
      ],
    };
  });

  const contentStyle = useAnimatedStyle(() => {
    const g = geometry.value;
    return {
      transform: [
        { scaleX: g.itemScale / g.scaleX },
        { scaleY: g.itemScale / g.scaleY },
      ],
    };
  });

  const backdropStyle = useAnimatedStyle(() => ({
    opacity:
      clamp(progress.value) *
      interpolate(
        dragY.value,
        [0, BACKDROP_FADE_DISTANCE],
        [1, 0],
        Extrapolation.CLAMP,
      ),
  }));

  const chromeStyle = useAnimatedStyle(() => ({
    opacity:
      chromeShown.value *
      clamp(progress.value) *
      interpolate(
        dragY.value,
        [0, CHROME_FADE_DISTANCE],
        [1, 0],
        Extrapolation.CLAMP,
      ),
  }));

  return {
    gesture,
    frameStyle,
    contentStyle,
    backdropStyle,
    chromeStyle,
    open: () => {
      progress.value = withSpring(1, OPEN_SPRING);
    },
    /** Closes without a drag, as the back button does. */
    close: async () => {
      onClosing();
      await aim();
      settleClosed();
    },
  };
}

/** The item a little smaller than it shows open: where it fades to with no square to go to. */
function shrunk(fitted: Size, width: number, height: number): Rect {
  const scale = 0.85;
  return {
    x: (width - fitted.width * scale) / 2,
    y: (height - fitted.height * scale) / 2,
    width: fitted.width * scale,
    height: fitted.height * scale,
  };
}

/** The item's size shown whole (`contain`) on a screen this size, or the screen's without one. */
export function fitInside(
  itemWidth: number | null | undefined,
  itemHeight: number | null | undefined,
  width: number,
  height: number,
): Size {
  if (!itemWidth || !itemHeight) return { width, height };
  const scale = Math.min(width / itemWidth, height / itemHeight);
  return { width: itemWidth * scale, height: itemHeight * scale };
}

function lerp(from: number, to: number, p: number) {
  'worklet';
  return from + (to - from) * p;
}

function clamp(value: number) {
  'worklet';
  return Math.min(Math.max(value, 0), 1);
}
