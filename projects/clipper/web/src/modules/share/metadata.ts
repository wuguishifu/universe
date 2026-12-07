// Imports only types and ./site.ts, so its spec can run it on Node's type stripping.
import type { Metadata } from 'next';

import { SITE_NAME, shareDescription, thumbnailSize } from './site.ts';

/** What a share page's link preview shows, for a cut it can show. */
export type ShareForMetadata = {
  cutId: string;
  title: string;
  game: string | null;
  displayName: string | null;
  recordedAt: string | null;
  width: number | null;
  height: number | null;
  /** The size of the cut's embed copy, which previews play; null when they play the cut. */
  embed: { width: number; height: number } | null;
};

/** For a cut whose size isn't known yet (its file isn't made): previews need one. */
const FALLBACK_SIZE = { width: 1280, height: 720 };

/**
 * A public cut's preview: its title and thumbnail, and the video Discord plays inline. The
 * thumbnail goes through the page's own stable link, which redirects to a freshly signed URL. The
 * video comes from the media embed service at `mediaBaseUrl`, which streams it without a redirect:
 * Discord's video proxy loops on redirects. Without one (e.g. locally) it's the page's
 * `embed.mp4`, which redirects like the thumbnail.
 */
export function shareMetadata(
  cut: ShareForMetadata,
  origin: string,
  mediaBaseUrl: string | null,
): Metadata {
  const id = encodeURIComponent(cut.cutId);
  const page = `${origin}/clips/${id}`;
  const video = mediaBaseUrl
    ? `${mediaBaseUrl.replace(/\/+$/, '')}/embeds/clipper/${id}.mp4`
    : `${page}/embed.mp4`;
  const cutSize =
    cut.width !== null && cut.height !== null
      ? { width: cut.width, height: cut.height }
      : FALLBACK_SIZE;
  const size = cut.embed ?? cutSize;
  const thumbnail = {
    url: `${page}/thumbnail.jpg`,
    ...thumbnailSize(cutSize),
  };
  const description = shareDescription(cut) || undefined;
  return {
    title: cut.title,
    description,
    openGraph: {
      type: 'video.other',
      siteName: SITE_NAME,
      title: cut.title,
      description,
      url: page,
      images: [thumbnail],
      videos: [{ url: video, secureUrl: video, type: 'video/mp4', ...size }],
    },
    twitter: {
      card: 'player',
      title: cut.title,
      description,
      images: [thumbnail.url],
      players: [{ playerUrl: page, streamUrl: video, ...size }],
    },
  };
}

/** The preview of a cut that's private or doesn't exist, which look the same. */
export function privateMetadata(origin: string): Metadata {
  const title = 'This clip is private';
  const description = 'Only the person who recorded it can see it.';
  const image = { url: `${origin}/private-clip.png`, width: 1200, height: 630 };
  return {
    title,
    description,
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title,
      description,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image.url],
    },
  };
}
