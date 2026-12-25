import { useRouter } from 'expo-router';
import { Alert, Share as ShareSheet, Switch } from 'react-native';

import {
  sharePath,
  useDeleteCut,
  useUpdateCut,
} from '@projects/clipper-client';
import { SEGMENT_LIMITS, type Share } from '@projects/clipper-contracts';

import { env } from '../env';
import { ControlRow, Row, RowGroup } from '../ui/rows';

const alertError = (title: string) => (error: Error) =>
  Alert.alert(title, error.message);

/** What a clip's owner can do with it: share its link, choose who can see it, rename or delete it. */
export function OwnerActions({ share }: { share: Share }) {
  const router = useRouter();
  const { cutId, title } = share;
  const update = useUpdateCut(cutId);
  const remove = useDeleteCut(cutId);
  const busy = update.isPending || remove.isPending;
  const isPublic = share.visibility === 'public';

  const openShareSheet = (visibilityVersion: number) =>
    void ShareSheet.share({
      url: `${env.clipperWebUrl}${sharePath(cutId, visibilityVersion)}`,
    }).catch(() =>
      Alert.alert("Couldn't share this clip", 'Try again in a moment.'),
    );

  const shareLink = () => {
    if (isPublic) {
      openShareSheet(share.visibilityVersion);
      return;
    }
    Alert.alert(
      'This clip is private',
      'Its link only works for other people once the clip is public.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Make public and share',
          onPress: () =>
            update.mutate(
              { visibility: 'public' },
              {
                onSuccess: (updated) =>
                  openShareSheet(updated.visibilityVersion),
                onError: alertError("Couldn't make it public"),
              },
            ),
        },
      ],
    );
  };

  const rename = () =>
    Alert.prompt(
      'Rename clip',
      undefined,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save',
          onPress: (value?: string) => {
            const next = (value ?? '')
              .trim()
              .slice(0, SEGMENT_LIMITS.maxTitleLength)
              .trim();
            if (!next || next === title) return;
            update.mutate(
              { title: next },
              { onError: alertError("Couldn't rename it") },
            );
          },
        },
      ],
      'plain-text',
      title,
    );

  const confirmDelete = () =>
    Alert.alert(
      'Delete this clip?',
      `“${title}” and its transcript are deleted for good, and its link stops working.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () =>
            remove.mutate(undefined, {
              onSuccess: () => router.dismissTo('/'),
              onError: alertError("Couldn't delete it"),
            }),
        },
      ],
    );

  return (
    <>
      <RowGroup>
        <Row
          label="Share link"
          icon="square.and.arrow.up"
          disabled={busy}
          onPress={shareLink}
        />
        <ControlRow
          label="Public"
          description={
            isPublic
              ? 'Anyone with the link can see it.'
              : 'Only you can see it.'
          }
        >
          <Switch
            accessibilityLabel="Public"
            value={isPublic}
            disabled={busy}
            onValueChange={(on) =>
              update.mutate(
                { visibility: on ? 'public' : 'private' },
                { onError: alertError("Couldn't change who can see it") },
              )
            }
          />
        </ControlRow>
        <Row label="Rename" icon="pencil" disabled={busy} onPress={rename} />
      </RowGroup>
      <RowGroup>
        <Row
          label="Delete"
          icon="trash"
          destructive
          disabled={busy}
          onPress={confirmDelete}
        />
      </RowGroup>
    </>
  );
}
