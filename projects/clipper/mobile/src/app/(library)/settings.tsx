import { Alert, ScrollView, StyleSheet, Switch } from 'react-native';

import {
  useClipperSettings,
  useUpdateClipperSettings,
} from '@projects/clipper-client';
import type { UpdateClipperSettings } from '@projects/clipper-contracts';

import { ControlRow, Row, RowGroup } from '../../modules/ui/rows';
import { Button, Loading, Message } from '../../modules/ui/ui';

/** The user's clipper settings, the same ones as on clipper-web. Each saves as it's changed. */
export default function SettingsScreen() {
  const settings = useClipperSettings();
  const update = useUpdateClipperSettings();
  // The hook shows a change at once, and puts it back if it's refused.
  const save = (change: UpdateClipperSettings) =>
    update.mutate(change, {
      onError: (error) => Alert.alert("Couldn't save that", error.message),
    });

  if (settings.isPending) return <Loading />;
  if (settings.data === undefined) {
    return (
      <Message
        title="Couldn't load your settings"
        body={settings.error.message}
        action={
          <Button title="Try again" onPress={() => void settings.refetch()} />
        }
      />
    );
  }
  const { uploads, aiClips, indexing, defaultCutVisibility } = settings.data;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
    >
      <RowGroup title="Recording">
        <ControlRow
          label="Upload clips"
          description="Clipper on your PC uploads each recording once your game closes, then deletes it from the PC. Off, recordings stay on the PC."
        >
          <Switch
            accessibilityLabel="Upload clips"
            value={uploads}
            onValueChange={(on) => save({ uploads: on })}
          />
        </ControlRow>
        <ControlRow
          label="Find clips with AI"
          description={
            uploads
              ? 'Clipper watches each upload and cuts out the moments worth posting. The original stays as it is.'
              : 'Clipper watches each upload and cuts out the moments worth posting. Turn on Upload clips to use this.'
          }
          disabled={!uploads}
        >
          <Switch
            accessibilityLabel="Find clips with AI"
            // Off while uploads are, whatever's saved: the pipeline skips AI clips without them.
            value={uploads && aiClips}
            disabled={!uploads}
            onValueChange={(on) => save({ aiClips: on })}
          />
        </ControlRow>
        <ControlRow
          label="Index clips for search"
          description="New clips are transcribed, so you can search them by what's said and what happens."
        >
          <Switch
            accessibilityLabel="Index clips for search"
            value={indexing}
            onValueChange={(on) => save({ indexing: on })}
          />
        </ControlRow>
      </RowGroup>
      <RowGroup title="New clips are">
        <Row
          label="Private"
          description="Only you can see them."
          selected={defaultCutVisibility === 'private'}
          onPress={() => save({ defaultCutVisibility: 'private' })}
        />
        <Row
          label="Public"
          description="Anyone with the link can see them."
          selected={defaultCutVisibility === 'public'}
          onPress={() => save({ defaultCutVisibility: 'public' })}
        />
      </RowGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 48, gap: 24 },
});
