import { ConvexError, v } from 'convex/values';

import type { Doc } from '../_generated/dataModel';
import { query, type QueryCtx } from '../_generated/server';
import { getViewer } from '../access/helpers';
import {
  createSigner,
  isAcceptableSigningWindow,
  type Signer,
  signingConfigFromEnv,
} from '../common/signing';

// What the clips site's share pages read. These are public: a public cut is anyone's to see, and a
// private one only its owner's. A private cut is null to anyone else, the same as an ID that was
// never a cut, so a share page never says whether an ID exists.

/**
 * A signer for a query's `signingWindow` argument (see common/signing.ts).
 *
 * @throws ConvexError `bad_signing_window` for a window too far from now.
 */
export function clipperSigner(signingWindow: number): Signer {
  if (!isAcceptableSigningWindow(signingWindow, Date.now())) {
    throw new ConvexError({ code: 'bad_signing_window' as const });
  }
  return createSigner(
    signingConfigFromEnv(process.env, 'CLIPPER'),
    signingWindow,
  );
}

/** A cut's share page: what it shows, and who's looking. */
export const get = query({
  args: { cutId: v.string(), signingWindow: v.number() },
  handler: async (ctx, { cutId, signingWindow }) => {
    const found = await findCut(ctx, cutId);
    if (!found) return null;
    const { cut, isOwner } = found;
    if (cut.visibility !== 'public' && !isOwner) return null;

    const sign = clipperSigner(signingWindow);
    const owner = cut.userId && (await ctx.db.get('users', cut.userId));
    return {
      cutId: cut._id,
      title: cut.title,
      category: cut.category,
      game: cut.game ?? null,
      recordedAt: cut.recordedAt ?? null,
      /** Who made it, as they chose to be shown; never their email. */
      displayName: owner?.displayName ?? null,
      durationSec: cut.durationSec ?? null,
      width: cut.width ?? null,
      height: cut.height ?? null,
      /** The size of what link previews play (`media`'s `embed`), when it isn't the cut itself. */
      embed: cut.embed
        ? { width: cut.embed.width, height: cut.embed.height }
        : null,
      visibility: cut.visibility,
      visibilityVersion: cut.visibilityVersion,
      superseded: cut.supersededAt !== undefined,
      isOwner,
      videoUrl: await sign(cut.video),
      thumbnailUrl: await sign(cut.thumbnail),
    };
  },
});

/**
 * A public cut's video, embed or thumbnail URL, for the share page's stable media links
 * (`embed.mp4`, `thumbnail.jpg`), which redirect to it. `embed` is the cut itself for a cut
 * without one. Null for a private cut, even its owner's: those links are cached publicly.
 */
export const media = query({
  args: {
    cutId: v.string(),
    file: v.union(
      v.literal('video'),
      v.literal('embed'),
      v.literal('thumbnail'),
    ),
    signingWindow: v.number(),
  },
  handler: async (ctx, { cutId, file, signingWindow }) => {
    const found = await findCut(ctx, cutId);
    if (!found || found.cut.visibility !== 'public') return null;
    const { cut } = found;
    const location = file === 'embed' ? (cut.embed ?? cut.video) : cut[file];
    return await clipperSigner(signingWindow)(location);
  },
});

/**
 * Where a public cut's embed is stored, for the media embed service, which streams it to link
 * previews from a URL that doesn't redirect. Discord's video proxy loops on redirects, so
 * `embed.mp4` can't serve it there. The cut itself for a cut without an embed. Null for a private
 * cut, even its owner's, as with `media`.
 */
export const embedObject = query({
  args: { cutId: v.string() },
  handler: async (ctx, { cutId }) => {
    const found = await findCut(ctx, cutId);
    if (!found || found.cut.visibility !== 'public') return null;
    const { bucket, key } = found.cut.embed ?? found.cut.video;
    return { bucket, key };
  },
});

async function findCut(
  ctx: QueryCtx,
  rawCutId: string,
): Promise<{ cut: Doc<'clipperCuts'>; isOwner: boolean } | null> {
  const cutId = ctx.db.normalizeId('clipperCuts', rawCutId);
  const cut = cutId && (await ctx.db.get('clipperCuts', cutId));
  if (!cut) return null;
  const viewer = await getViewer(ctx);
  return {
    cut,
    isOwner: viewer !== null && cut.userId === viewer.userId,
  };
}
