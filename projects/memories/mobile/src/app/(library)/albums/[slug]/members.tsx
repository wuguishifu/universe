import { useQuery } from 'convex/react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  displayTitle,
  useAlbum,
  usePhotosLibraryService,
} from '@libs/photos-library-client';
import { api } from '@platform/convex-contracts';
import {
  describeMemberError,
  describeSharing,
  type MemberRow,
  type Person,
  useAddMember,
  useAlbumMembers,
  useRemoveMember,
} from '@projects/memories-client';

import { describeLoadError } from '../../../../modules/library/album-errors';
import { type Colors, useColors } from '../../../../modules/theme';
import { Button, Message } from '../../../../modules/ui/ui';

/**
 * Who an album is shared with, as a sheet over it: its owner adds and removes people (anyone with
 * a `memories` grant), and a member can leave. Fetched again each time it opens.
 */
export default function MembersScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const colors = useColors();
  const router = useRouter();
  const { userId } = usePhotosLibraryService();
  const album = useAlbum(slug);
  const albumId = album.data?.id ?? '';
  const members = useAlbumMembers(albumId, { enabled: Boolean(album.data) });
  // Everyone who can use memories: to name members, and to add from.
  const people = useQuery(api.memories.people.list);
  const add = useAddMember(albumId);
  const remove = useRemoveMember(albumId);
  const busy = add.isPending || remove.isPending;

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      Alert.alert("Couldn't change who's here", describeMemberError(error));
    }
  };

  // A failed refetch keeps the album it had: these are for a first load that failed, or a 404.
  if (!album.isPending && !album.data) {
    const gone = album.data === null;
    return (
      <Message
        title={gone ? 'This album is gone' : "Couldn't load this album"}
        body={
          gone
            ? "It was deleted, or it isn't shared with you anymore."
            : describeLoadError(album.error)
        }
        action={
          !gone && (
            <Button title="Try again" onPress={() => void album.refetch()} />
          )
        }
      />
    );
  }
  if (members.error) {
    return (
      <Message
        title="Couldn't load who's here"
        body={describeMemberError(members.error)}
        action={
          <Button title="Try again" onPress={() => void members.refetch()} />
        }
      />
    );
  }
  // Waits for people too, or every member would show as without access until it loads.
  if (!album.data || !members.data || people === undefined) {
    return <ActivityIndicator style={styles.loading} />;
  }

  const title = displayTitle(album.data.title);
  const { isOwner, rows, addable } = describeSharing(
    members.data,
    people,
    userId,
  );

  const confirmRemove = (row: MemberRow) =>
    Alert.alert(`Remove ${row.name}?`, `They won't see ${title} anymore.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void run(() => remove.mutateAsync(row.member.userId)),
      },
    ]);

  const confirmLeave = () =>
    Alert.alert(
      `Leave ${title}?`,
      "You won't see it anymore unless its owner adds you again.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: () =>
            void run(async () => {
              if (!userId) return;
              await remove.mutateAsync(userId);
              // The album under the sheet is gone too: back to the list.
              router.dismissTo('/albums');
            }),
        },
      ],
    );

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: colors.text }]}>Shared with</Text>
      <Text style={[styles.description, { color: colors.muted }]}>
        Everyone here can see {title}, upload to it and change its date.
        {isOwner && " Only you can change who's here."}
      </Text>

      <View style={styles.list}>
        {rows.map((row) => (
          <PersonRow
            key={row.member.userId}
            name={row.name}
            person={row.person}
            you={row.isViewer}
            colors={colors}
            action={
              row.member.role === 'owner' ? (
                <Text style={[styles.badge, { color: colors.muted }]}>
                  Owner
                </Text>
              ) : row.canRemove ? (
                <TextButton
                  title="Remove"
                  color={colors.danger}
                  disabled={busy}
                  onPress={() => confirmRemove(row)}
                />
              ) : row.canLeave ? (
                <TextButton
                  title="Leave"
                  color={colors.danger}
                  disabled={busy}
                  onPress={confirmLeave}
                />
              ) : null
            }
          />
        ))}
      </View>

      {isOwner && (
        <>
          <Text style={[styles.section, { color: colors.muted }]}>
            ADD PEOPLE
          </Text>
          {addable.length === 0 ? (
            <Text style={[styles.description, { color: colors.muted }]}>
              Everyone who can use Memories is here.
            </Text>
          ) : (
            <View style={styles.list}>
              {addable.map((person) => (
                <PersonRow
                  key={person.userId}
                  name={person.name}
                  person={person}
                  colors={colors}
                  action={
                    <TextButton
                      title="Add"
                      color={colors.text}
                      disabled={busy}
                      onPress={() =>
                        void run(() => add.mutateAsync(person.userId))
                      }
                    />
                  }
                />
              ))}
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

function PersonRow({
  name,
  person,
  you = false,
  colors,
  action,
}: {
  name: string;
  person: Person | undefined;
  you?: boolean;
  colors: Colors;
  action: React.ReactNode;
}) {
  return (
    <View style={[styles.row, { borderColor: colors.border }]}>
      <View style={[styles.avatar, { backgroundColor: colors.surface }]}>
        <Text style={[styles.initial, { color: colors.text }]}>
          {person?.name[0]?.toUpperCase() ?? '?'}
        </Text>
      </View>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>
          {name}
          {you && <Text style={{ color: colors.muted }}> (you)</Text>}
        </Text>
        {person && person.name !== person.email && (
          <Text
            numberOfLines={1}
            style={[styles.email, { color: colors.muted }]}
          >
            {person.email}
          </Text>
        )}
      </View>
      {action}
    </View>
  );
}

function TextButton({
  title,
  color,
  disabled,
  onPress,
}: {
  title: string;
  color: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={8}
      disabled={disabled}
      onPress={onPress}
      style={{ opacity: disabled ? 0.5 : 1 }}
    >
      <Text style={[styles.action, { color }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '700' },
  description: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  section: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.5,
    marginTop: 28,
  },
  list: { marginTop: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { fontSize: 15, fontWeight: '600' },
  rowText: { flex: 1 },
  name: { fontSize: 15 },
  email: { fontSize: 13, marginTop: 1 },
  badge: { fontSize: 13, fontWeight: '500' },
  action: { fontSize: 15, fontWeight: '600' },
});
