import { requireNativeView } from 'expo';
import { StyleSheet } from 'react-native';

type NativeProps = {
  barVisible: boolean;
  backdropVisible: boolean;
  pointerEvents?: 'none';
  style?: object;
};

const NativeViewerChrome = requireNativeView<NativeProps>('ViewerChrome');

/**
 * The chrome of the screen it's in, done natively: render it first, behind the content, where its
 * black backdrop goes. It doesn't take touches. iOS only.
 *
 * - `barVisible` fades the navigation bar instead of hiding it (`headerShown`), which would make
 *   the screen below wait for the bar to come back as this one closes.
 * - `backdropVisible` fades the screen's black backdrop, which a zoom transition also fades by
 *   itself: in as it opens, out the moment a drag to dismiss begins, back if the drag falls short.
 */
export function ViewerChrome({
  barVisible,
  backdropVisible,
}: {
  barVisible: boolean;
  backdropVisible: boolean;
}) {
  return (
    <NativeViewerChrome
      barVisible={barVisible}
      backdropVisible={backdropVisible}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  );
}
