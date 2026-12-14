import { useNavigation } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';

// Until the first screen someone lands on is up, so the sign-in screen doesn't flash first.
void SplashScreen.preventAutoHideAsync();

/** The one part of a native stack's navigation object this hook uses. */
type TransitionEvents = {
  addListener(
    type: 'transitionEnd',
    callback: (e: { data: { closing: boolean } }) => void,
  ): () => void;
};

/**
 * Expo Router's Stack is a native stack, which emits `transitionEnd`. This can only confirm
 * `addListener` exists; the event itself is trusted, with the timeout below as the backstop.
 */
function hasTransitionEvents(
  navigation: unknown,
): navigation is TransitionEvents {
  return (
    typeof navigation === 'object' &&
    navigation !== null &&
    'addListener' in navigation &&
    typeof navigation.addListener === 'function'
  );
}

/**
 * Hides the splash screen once the screen calling it has finished transitioning in, so the swap
 * from the route that was showing under the splash is fully done.
 */
export function useHideSplash(when = true) {
  const navigation = useNavigation();

  useEffect(() => {
    if (!when) return;

    let hidden = false;
    const hide = () => {
      if (hidden) return;
      hidden = true;
      void SplashScreen.hideAsync();
    };

    // The initial route doesn't animate in, so it never gets transitionEnd.
    const fallback = setTimeout(hide, 500);

    if (!hasTransitionEvents(navigation)) {
      return () => clearTimeout(fallback);
    }

    const unsubscribe = navigation.addListener('transitionEnd', (e) => {
      if (!e.data.closing) hide();
    });

    return () => {
      unsubscribe();
      clearTimeout(fallback);
    };
  }, [when, navigation]);
}
