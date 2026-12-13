import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useAlbumItem } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

const MAX_ZOOM = 4;

/**
 * One item, full screen: a photo to pinch and zoom, or a video with the system's controls. It shows
 * the grid's thumbnail until the item's own media (`items.get`) arrives.
 */
export function ViewerPage({
  summary,
  width,
  height,
  active,
  onTap,
}: {
  summary: AlbumItemSummary;
  width: number;
  height: number;
  /** The page on screen: its video plays by itself, and the others' pause. */
  active: boolean;
  onTap: () => void;
}) {
  const { data: item } = useAlbumItem(summary.id);
  const size = { width, height };
  const thumb = summary.thumb?.url;

  if (summary.kind === 'video' && item?.preview) {
    return (
      <View style={size}>
        <VideoPage
          key={item.preview.url}
          url={item.preview.url}
          active={active}
        />
      </View>
    );
  }

  const display = item?.display?.url ?? thumb;
  return (
    <ScrollView
      style={size}
      contentContainerStyle={size}
      maximumZoomScale={MAX_ZOOM}
      minimumZoomScale={1}
      centerContent
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
    >
      <Pressable onPress={onTap} style={size}>
        {display && (
          <Image
            source={display}
            placeholder={thumb}
            placeholderContentFit="contain"
            style={size}
            contentFit="contain"
            transition={150}
          />
        )}
      </Pressable>
    </ScrollView>
  );
}

function VideoPage({ url, active }: { url: string; active: boolean }) {
  const player = useVideoPlayer(url);
  // Plays once swiped to, like Photos does, and stops when swiped away, so two never play at once.
  useEffect(() => {
    if (active) player.play();
    else player.pause();
  }, [active, player]);
  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="contain"
      nativeControls
    />
  );
}
