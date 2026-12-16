import { useRouter, useSegments } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColors } from '../theme';

import { ProgressBar } from './progress-bar';
import { useUploads } from './uploads';

const TRAY_HEIGHT = 72;
const MARGIN = 12;

// The tray is above every screen, so one that needs the bottom of the screen says so here.
let hidden = false;
const listeners = new Set<() => void>();

function setHidden(next: boolean) {
  if (hidden === next) return;
  hidden = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Keeps the tray out of the way of a screen's own bottom bar while `hide` is true. */
export function useHideUploadTray(hide: boolean) {
  useEffect(() => {
    if (!hide) return;
    setHidden(true);
    return () => setHidden(false);
  }, [hide]);
}

/** Room a list leaves at its end while the tray is up, so it never covers the last row. */
export function useUploadTrayInset(): number {
  const { rows } = useUploads();
  return rows.length > 0 ? TRAY_HEIGHT + MARGIN * 2 : 0;
}

/**
 * The upload queue's progress, floating above the library's screens while there's anything in it.
 * A tap opens the files (`/uploads`). Out of the way over a photo opened full screen, and while a
 * screen hides it (`useHideUploadTray`).
 */
export function UploadTray() {
  const colors = useColors();
  const router = useRouter();
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const { queue, rows, summary } = useUploads();

  const hiddenByScreen = useSyncExternalStore(subscribe, () => hidden);
  const covered = segments.some(
    (segment) => segment === '[itemId]' || segment === 'uploads',
  );
  if (rows.length === 0 || covered || hiddenByScreen) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${summary.title}. Show files`}
      onPress={() => router.push('/uploads')}
      style={[
        styles.tray,
        {
          bottom: insets.bottom + MARGIN,
          backgroundColor: colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.row}>
        <StatusIcon busy={summary.busy} failed={summary.failed > 0} />
        <View style={styles.text}>
          <Text
            numberOfLines={1}
            style={[styles.title, { color: colors.text }]}
          >
            {summary.title}
          </Text>
          {summary.detail && (
            <Text
              numberOfLines={1}
              style={[styles.detail, { color: colors.muted }]}
            >
              {summary.detail}
            </Text>
          )}
        </View>
        {!summary.busy && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            hitSlop={10}
            onPress={() => queue.remove(rows.map((row) => row.entry.key))}
          >
            <SymbolView name="xmark" size={16} tintColor={colors.muted} />
          </Pressable>
        )}
      </View>
      <ProgressBar value={summary.progress} />
    </Pressable>
  );
}

function StatusIcon({ busy, failed }: { busy: boolean; failed: boolean }) {
  const colors = useColors();
  if (busy) return <ActivityIndicator />;
  return (
    <SymbolView
      name={failed ? 'exclamationmark.circle.fill' : 'checkmark.circle.fill'}
      size={22}
      tintColor={failed ? colors.danger : colors.text}
    />
  );
}

const styles = StyleSheet.create({
  tray: {
    position: 'absolute',
    left: MARGIN,
    right: MARGIN,
    height: TRAY_HEIGHT,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    justifyContent: 'center',
    gap: 10,
    shadowColor: '#000000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
  title: { fontSize: 15, fontWeight: '600' },
  detail: { fontSize: 13, marginTop: 1 },
});
