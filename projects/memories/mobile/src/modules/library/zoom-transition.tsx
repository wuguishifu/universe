import { Image } from 'expo-image';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  makeMutable,
  type SharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { VIEWER_BACKGROUND } from '../theme';

import { type Rect, setShowingItem } from './viewer-transition';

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
/** How quickly a closing item still on its way to its square fades when the album is scrolled. */
const LANDING_FADE_MS = 150;

/** The item the viewer is showing, as the grid has it and once it's loaded. */
type Flight = { thumb?: string; display?: string };

/**
 * Where the viewer's item is, shared by the viewer and the layer over the album that finishes its
 * closing (`ZoomTransitionProvider`).
 */
type Geometry = {
  /** 0 at the square, 1 open. */
  progress: SharedValue<number>;
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  /** The item's size on screen, open and unzoomed: centred, shown whole. */
  item: SharedValue<Size>;
  /** The square it opens from and closes into, or where it fades to without one. */
  target: SharedValue<Rect>;
  hasTarget: SharedValue<boolean>;
  /** 1 once the viewer is gone and the layer over the album is drawing the item. */
  handedOff: SharedValue<number>;
  /** How far the album is scrolled, kept by the album as it scrolls (`useAlbumScroll`). */
  scroll: SharedValue<number>;
  /** How far it was scrolled when the viewer went: the item's square has moved since by the rest. */
  scrollAtHandOff: SharedValue<number>;
};

const ZoomContext = createContext<
  | (Geometry & {
      setFlight: (flight: Flight | undefined) => void;
      landed: () => void;
      finishLanding: () => void;
    })
  | null
>(null);

/**
 * Holds the viewer's opening and closing, and draws the end of its closing over the album, so the
 * viewer can go as soon as a close starts and the album takes touches again at once (as Photos does)
 * instead of after the item lands in its square. Wraps the stack the viewer and the album are in.
 */
export function ZoomTransitionProvider({ children }: { children: ReactNode }) {
  const [geometry] = useState<Geometry>(() => ({
    progress: makeMutable(0),
    dragX: makeMutable(0),
    dragY: makeMutable(0),
    item: makeMutable({ width: 1, height: 1 }),
    target: makeMutable({ x: 0, y: 0, width: 1, height: 1 }),
    hasTarget: makeMutable(false),
    handedOff: makeMutable(0),
    scroll: makeMutable(0),
    scrollAtHandOff: makeMutable(0),
  }));
  const [flight, setFlight] = useState<Flight>();
  const value = useMemo(
    () => ({
      ...geometry,
      setFlight,
      landed: () => {
        // Opened again meanwhile: it's the new viewer's now.
        if (!geometry.handedOff.value) return;
        setShowingItem(undefined);
        // The square is back first, under the item, then the item goes.
        requestAnimationFrame(() => {
          geometry.handedOff.value = 0;
          setFlight(undefined);
        });
      },
      finishLanding: () => {
        if (!geometry.handedOff.value) return;
        // It stops where it is (its spring ends unfinished, so `landed` doesn't run as well) and
        // fades, while its square is back at once wherever the grid takes it.
        cancelAnimation(geometry.progress);
        setShowingItem(undefined);
        geometry.handedOff.value = withTiming(
          0,
          { duration: LANDING_FADE_MS },
          (finished) => {
            'worklet';
            // Not when cut short by the viewer opening again: the item is its own then.
            if (finished) scheduleOnRN(setFlight, undefined);
          },
        );
      },
    }),
    [geometry],
  );
  return (
    <ZoomContext.Provider value={value}>
      {children}
      <Landing geometry={geometry} flight={flight} />
    </ZoomContext.Provider>
  );
}

/**
 * The album's scroll handler: keeps where it's scrolled to on the UI thread, for a closing viewer's
 * item to move with it. For the album's list, made with `Animated.FlatList`.
 */
export function useAlbumScroll() {
  const context = useContext(ZoomContext);
  if (!context)
    throw new Error('useAlbumScroll needs a ZoomTransitionProvider');
  const { scroll } = context;
  return useAnimatedScrollHandler((event) => {
    scroll.value = event.contentOffset.y;
  });
}

/**
 * Fades out a closing viewer's item still on its way to its square, and shows the square: for the
 * album to call when it's scrolled, which moves the square out from under it.
 */
export function useFinishLanding() {
  const context = useContext(ZoomContext);
  if (!context)
    throw new Error('useFinishLanding needs a ZoomTransitionProvider');
  return context.finishLanding;
}

/**
 * The item on its way back into its square once the viewer is gone, over the album and letting
 * touches through. It's there all along, unseen, with the viewer's item loaded, so taking over from
 * the viewer doesn't show.
 */
function Landing({
  geometry,
  flight,
}: {
  geometry: Geometry;
  flight: Flight | undefined;
}) {
  const { frameStyle, contentStyle, backdropStyle } = useZoomStyles(geometry, {
    viewer: false,
  });
  const shownStyle = useAnimatedStyle(() => ({
    opacity: geometry.handedOff.value,
  }));
  // With the album, as it's scrolled under it: its square goes along, so it still lands in it.
  const scrolledStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: geometry.scrollAtHandOff.value - geometry.scroll.value,
      },
    ],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, shownStyle]}
    >
      <Animated.View style={[styles.backdrop, backdropStyle]} />
      <Animated.View style={[styles.fill, scrolledStyle]}>
        <Animated.View style={[styles.frame, frameStyle]}>
          <Animated.View style={[styles.fill, contentStyle]}>
            {flight?.thumb && (
              <Image
                source={flight.thumb}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
              />
            )}
            {flight?.display && (
              <Image
                source={flight.display}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
              />
            )}
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * The viewer's opening and closing, like Photos: the item grows out of its square in the grid,
 * dragging it down shrinks it and lets the album show through, and letting go shrinks it back into
 * its square (or settles it back open). The viewer goes as soon as it starts closing
 * (`onHandOff`): the rest is drawn over the album.
 *
 * All of it runs on the UI thread, by transforms alone: a frame (`frameStyle`, clipping) goes from
 * the square to the screen, and the screen inside it (`contentStyle`) is scaled back so the item
 * covers the square at one end, as the grid shows it, and is shown whole at the other.
 */
export function useZoomTransition({
  from,
  fitted,
  flight,
  chrome,
  dragEnabled,
  findTarget,
  onDrag,
  onClosing,
  onHandOff,
}: {
  /** Where it opens from: a square in the grid, or nothing to fade in instead. */
  from: Rect | undefined;
  /** The item's size on screen: centred, shown whole. */
  fitted: Size;
  /** The item showing, for the album to draw once the viewer is gone. */
  flight: Flight;
  /** Whether the header and buttons are showing. */
  chrome: boolean;
  dragEnabled: boolean;
  /** Where to close into, looked up as a drag starts. Nothing, or off screen, fades out instead. */
  findTarget: () => Promise<Rect | undefined>;
  onDrag: (dragging: boolean) => void;
  onClosing: () => void;
  /** The close has started and is drawn over the album now: the viewer should go, at once. */
  onHandOff: () => void;
}) {
  const context = useContext(ZoomContext);
  if (!context)
    throw new Error('useZoomTransition needs a ZoomTransitionProvider');
  const { width, height } = useWindowDimensions();
  const {
    progress,
    dragX,
    dragY,
    item,
    target,
    hasTarget,
    handedOff,
    setFlight,
    landed,
    scroll,
    scrollAtHandOff,
  } = context;
  const chromeShown = useSharedValue(chrome ? 1 : 0);
  const zoomStyles = useZoomStyles(context, { viewer: true });

  // Before the first frame, so it starts at the square, not where the last one closed.
  useState(() => {
    progress.value = 0;
    dragX.value = 0;
    dragY.value = 0;
    handedOff.value = 0;
    item.value = fitted;
    target.value = from ?? shrunk(fitted, width, height);
    hasTarget.value = Boolean(from);
  });

  useEffect(() => {
    item.value = fitted;
  }, [item, fitted.width, fitted.height]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setFlight(flight);
  }, [setFlight, flight.thumb, flight.display]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // The square being looked up as a drag starts, for a close to wait for.
  const aiming = useRef<Promise<void>>(Promise.resolve());

  const startDrag = () => {
    onDrag(true);
    aiming.current = aim();
  };

  // A flick can end before its square is found: closing toward the last one would jump.
  const closeFromDrag = async () => {
    onClosing();
    await aiming.current;
    scheduleOnUI(settleClosed);
  };

  const settleClosed = () => {
    'worklet';
    scrollAtHandOff.value = scroll.value;
    // Here, on the UI thread, so the album's layer shows on the same frame the viewer's black goes.
    handedOff.value = 1;
    progress.value = withSpring(0, CLOSE_SPRING, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(landed);
    });
    scheduleOnRN(onHandOff);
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
        scheduleOnRN(closeFromDrag);
      } else {
        dragX.value = withSpring(0, CANCEL_SPRING);
        dragY.value = withSpring(0, CANCEL_SPRING);
        scheduleOnRN(onDrag, false);
      }
    });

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
    ...zoomStyles,
    chromeStyle,
    open: () => {
      progress.value = withSpring(1, OPEN_SPRING);
    },
    /** Closes without a drag, as the back button does. */
    close: async () => {
      onClosing();
      await aim();
      scheduleOnUI(settleClosed);
    },
  };
}

function useZoomStyles(
  { progress, dragX, dragY, item, target, hasTarget, handedOff }: Geometry,
  { viewer }: { viewer: boolean },
) {
  const { width, height } = useWindowDimensions();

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
      // The viewer's black goes once the album's layer draws it, until the viewer is gone: the two
      // over each other, part faded, are darker than either.
      (viewer ? 1 - handedOff.value : 1) *
      clamp(progress.value) *
      interpolate(
        dragY.value,
        [0, BACKDROP_FADE_DISTANCE],
        [1, 0],
        Extrapolation.CLAMP,
      ),
  }));

  return { frameStyle, contentStyle, backdropStyle };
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: VIEWER_BACKGROUND,
  },
  frame: { flex: 1, overflow: 'hidden' },
});
