import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useCallback } from 'react';
import { Alert } from 'react-native';

import { api } from '@platform/convex-contracts';

/** The signed-in user: their email, and what they're shown as. Undefined while it loads. */
export function useViewer() {
  return useQuery(api.users.viewer);
}

type Viewer = NonNullable<ReturnType<typeof useViewer>>;

/** The letter that stands in for a picture: of their display name, or else their email. */
export function initialOf(viewer: Viewer | null | undefined): string {
  const name = viewer?.displayName ?? viewer?.email ?? '';
  return [...name][0]?.toUpperCase() ?? '';
}

/** Asks for a new display name, and saves it. The profile shows it once Convex has it. */
export function useEditDisplayName(current: string | null) {
  const save = useMutation(api.users.setDisplayName);
  return useCallback(() => {
    const ask = (draft: string) =>
      Alert.prompt(
        'Display name',
        'Shown on the clips you share.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Save',
            onPress: (value?: string) => {
              const displayName = value ?? '';
              save({ displayName }).catch((error: unknown) =>
                Alert.alert("Couldn't save that", describe(error), [
                  { text: 'Cancel', style: 'cancel' },
                  // With what they typed, so it isn't lost.
                  { text: 'Edit', onPress: () => ask(displayName) },
                ]),
              );
            },
          },
        ],
        'plain-text',
        draft,
      );
    ask(current ?? '');
  }, [current, save]);
}

function describe(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (
      typeof data === 'object' &&
      data !== null &&
      'code' in data &&
      data.code === 'display_name_too_long'
    ) {
      return 'That name is too long. Try a shorter one.';
    }
  }
  return 'Check your connection and try again.';
}
