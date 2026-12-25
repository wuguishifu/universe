import { SymbolView } from 'expo-symbols';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  canCancel,
  canRetry,
  displayTitle,
  formatBytes,
  UPLOAD_ROW_LABELS,
  type UploadRow,
} from '@libs/photos-library-client';

import { useColors } from '../../modules/theme';
import { Message } from '../../modules/ui/ui';
import type { PickedFile } from '../../modules/upload/native-uploads';
import { ProgressBar } from '../../modules/upload/progress-bar';
import { useUploads } from '../../modules/upload/uploads';

/** The upload queue's files, as a sheet over the library: each one's status, cancel and retry. */
export default function UploadsScreen() {
  const colors = useColors();
  const { queue, rows, summary } = useUploads();

  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => row.entry.key}
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        rows.length > 0 ? (
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>
              {summary.title}
            </Text>
            {summary.detail && (
              <Text style={[styles.detail, { color: colors.muted }]}>
                {summary.detail}
              </Text>
            )}
            <ProgressBar value={summary.progress} />
          </View>
        ) : undefined
      }
      ListEmptyComponent={<Message title="Nothing uploading" />}
      renderItem={({ item }) => (
        <Row
          row={item}
          onCancel={() => queue.cancel(item.entry.key)}
          onRetry={() => queue.retry(item.entry.key)}
        />
      )}
    />
  );
}

function Row({
  row,
  onCancel,
  onRetry,
}: {
  row: UploadRow<PickedFile>;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const colors = useColors();
  const { entry, status, error } = row;
  const percent =
    entry.size > 0 ? Math.floor((entry.loaded / entry.size) * 100) : 0;
  const label =
    status === 'sending' ? `${percent}%` : UPLOAD_ROW_LABELS[status];
  const failed = status === 'failed';

  return (
    <View style={[styles.row, { borderColor: colors.border }]}>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>
          {entry.name}
        </Text>
        <Text
          numberOfLines={2}
          style={[
            styles.meta,
            { color: failed ? colors.danger : colors.muted },
          ]}
        >
          {failed && error ? error : formatBytes(entry.size)} ·{' '}
          {entry.album ? displayTitle(entry.album.title) : 'Library'}
        </Text>
      </View>
      <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
      {canCancel(row) && (
        <IconButton
          name="xmark.circle.fill"
          label={`Cancel ${entry.name}`}
          onPress={onCancel}
        />
      )}
      {canRetry(row) && (
        <IconButton
          name="arrow.clockwise.circle.fill"
          label={`Retry ${entry.name}`}
          onPress={onRetry}
        />
      )}
    </View>
  );
}

function IconButton({
  name,
  label,
  onPress,
}: {
  name: 'xmark.circle.fill' | 'arrow.clockwise.circle.fill';
  label: string;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
    >
      <SymbolView name={name} size={24} tintColor={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 32, flexGrow: 1 },
  header: { padding: 20, gap: 6 },
  title: { fontSize: 20, fontWeight: '700' },
  detail: { fontSize: 14, marginBottom: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowText: { flex: 1 },
  name: { fontSize: 15 },
  meta: { fontSize: 13, marginTop: 2 },
  label: { fontSize: 13, fontVariant: ['tabular-nums'] },
});
