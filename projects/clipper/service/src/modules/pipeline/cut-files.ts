import type {
  FfmpegOutputResult,
  FfmpegResult,
} from '@platform/ffmpeg-contracts';

import type { CutFile } from '../../store/pipeline.store';

import {
  cutIndex,
  embedOutputName,
  thumbnailOutputName,
} from './pipeline-requests';

/** The cuts a cut request's ffmpeg job made (see cutRequest), one per segment it cut. */
export function cutFilesOf(outputs: FfmpegResult['outputs']): CutFile[] {
  return Object.entries(outputs).flatMap(([name, output]) => {
    const index = cutIndex(name);
    if (index === undefined) return [];
    const thumbnail = outputs[thumbnailOutputName(index)];
    const embed = outputs[embedOutputName(index)];
    const durationMs = output.probe?.durationMs;
    const video = videoStream(output);
    const embedVideo = embed && videoStream(embed);
    return [
      {
        index,
        bucket: output.bucket,
        key: output.key,
        sizeBytes: output.sizeBytes,
        ...(durationMs !== undefined && { durationSec: durationMs / 1000 }),
        ...(video?.width !== undefined && { width: video.width }),
        ...(video?.height !== undefined && { height: video.height }),
        // A cut requested before cuts had thumbnails has none.
        ...(thumbnail && {
          thumbnail: { bucket: thumbnail.bucket, key: thumbnail.key },
        }),
        // A cut requested before cuts had embeds has none. One whose size probing didn't find
        // isn't saved either, so previews play the cut, at the cut's size.
        ...(embed &&
          embedVideo?.width !== undefined &&
          embedVideo.height !== undefined && {
            embed: {
              bucket: embed.bucket,
              key: embed.key,
              sizeBytes: embed.sizeBytes,
              width: embedVideo.width,
              height: embedVideo.height,
            },
          }),
      },
    ];
  });
}

function videoStream(output: FfmpegOutputResult) {
  return output.probe?.streams.find((stream) => stream.type === 'video');
}
