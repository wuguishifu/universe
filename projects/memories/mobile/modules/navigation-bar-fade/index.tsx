import { requireNativeView } from 'expo';
import { StyleSheet } from 'react-native';

type NativeProps = { visible: boolean; style?: object };

const NativeNavigationBarFade =
  requireNativeView<NativeProps>('NavigationBarFade');

/**
 * Fades the navigation bar of the screen it's in, instead of hiding it (`headerShown`), which
 * would make the screen below wait for the bar to come back as this one closes. Renders nothing.
 * iOS only.
 */
export function NavigationBarFade({ visible }: { visible: boolean }) {
  return <NativeNavigationBarFade visible={visible} style={styles.none} />;
}

const styles = StyleSheet.create({
  none: { position: 'absolute', width: 0, height: 0 },
});
