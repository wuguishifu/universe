import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  formatDuration,
  formatRecordedDate,
  useShare,
} from '@projects/clipper-client';

import { ClipPlayer } from '../../../modules/clip/clip-player';
import { OwnerActions } from '../../../modules/clip/owner-actions';
import { categoryLabel } from '../../../modules/library/category-label';
import { useColors } from '../../../modules/theme';
import { Button, Loading, Message } from '../../../modules/ui/ui';

/** A clip: its video, what's known about it, and what its owner can do with it. */
export default function ClipScreen() {
  const { cutId, t } = useLocalSearchParams<{ cutId: string; t?: string }>();
  const colors = useColors();
  const share = useShare(cutId);

  if (share.isPending) return <Loading />;
  // A failed refetch keeps the clip that's showing: this is for a first load that failed.
  if (share.data === undefined) {
    return (
      <Message
        title="Couldn't load this clip"
        body={share.error.message}
        action={
          <Button title="Try again" onPress={() => void share.refetch()} />
        }
      />
    );
  }
  if (share.data === null) {
    return (
      <Message
        title="This clip is gone"
        body="It was deleted, or it isn't shared with you."
      />
    );
  }

  const cut = share.data;
  const startAtSec = Number(t);
  const details = [
    cut.game,
    !cut.isOwner && cut.displayName && `by ${cut.displayName}`,
    cut.recordedAt && formatRecordedDate(cut.recordedAt),
    cut.durationSec !== null && formatDuration(cut.durationSec),
    categoryLabel(cut.category),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic">
      <ClipPlayer
        share={cut}
        startAtSec={startAtSec > 0 ? startAtSec : undefined}
        onExpired={async () =>
          (await share.refetch({ cancelRefetch: false })).data
        }
      />
      <View style={styles.content}>
        <View style={styles.heading}>
          <Text style={[styles.title, { color: colors.text }]}>
            {cut.title}
          </Text>
          <Text style={[styles.details, { color: colors.muted }]}>
            {details}
          </Text>
        </View>
        {cut.isOwner && <OwnerActions share={cut} />}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 48, gap: 20 },
  heading: { gap: 4 },
  title: { fontSize: 22, fontWeight: '700' },
  details: { fontSize: 15, lineHeight: 21 },
});
