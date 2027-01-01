import { NativeTabs } from 'expo-router/native-tabs';

import { useBottomBarHidden } from '../../../modules/library/bottom-bar';
import { useColors } from '../../../modules/theme';

/** It opens on the library. */
export const unstable_settings = { anchor: '(photos)' };

/** The system's tab bar, out of the way while a screen has a bar of its own in its place. */
export default function TabsLayout() {
  const colors = useColors();
  const hidden = useBottomBarHidden();
  return (
    <NativeTabs hidden={hidden} tintColor={colors.text}>
      <NativeTabs.Trigger name="(photos)">
        <NativeTabs.Trigger.Icon
          sf={{
            default: 'photo.on.rectangle',
            selected: 'photo.fill.on.rectangle.fill',
          }}
        />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(albums)">
        <NativeTabs.Trigger.Icon
          sf={{
            default: 'rectangle.stack',
            selected: 'rectangle.stack.fill',
          }}
        />
        <NativeTabs.Trigger.Label>Albums</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
