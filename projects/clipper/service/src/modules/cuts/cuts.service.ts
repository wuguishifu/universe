import { Injectable, Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import {
  EmbeddingRequestError,
  EmbeddingsClient,
  EmbeddingTimeoutError,
} from '@platform/embeddings-client-nest';
import {
  AUTO_KEEP_DAYS,
  type CutFile,
  type LibraryCut,
  LIBRARY_PAGE_SIZE,
  LIBRARY_SEARCH_LIMIT,
  type LibraryFilter,
  type LibraryFilters,
  type LibraryPage,
  type SearchMatch,
  type Share,
  type UpdateCut,
  type UserProfile,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import {
  type CutWith,
  CutsStore,
  type LibraryScope,
} from '../../store/cuts.store';
import { formatRecordedAt } from '../../store/db';
import { DescriptionsStore } from '../../store/descriptions.store';
import { OriginalsStore } from '../../store/originals.store';
import { ConvexUsersService } from '../common/convex-users.service';
import {
  MediaSigner,
  secondsLeftInWindow,
} from '../common/media-signer.service';
import { messageOf } from '../common/message-of';
import { DescriptionsService } from '../descriptions/descriptions.service';
import { autoKeepAt } from '../keep/keep-rules';
import { KeepService } from '../keep/keep.service';
import { shareOriginal } from '../originals/originals';

import { canDownloadCut, cutFilename } from './download';
import { hasWords, SEARCH_INSTRUCTION } from './search';

/**
 * Cuts as people see them: the owner's library, other users' public cuts, and share pages. A public cut is anyone's to see
 * and a private one only its owner's; to anyone else it doesn't exist, so a share page never says
 * whether an ID is a cut.
 */
@Injectable()
export class CutsService {
  private readonly logger = new Logger(CutsService.name);

  constructor(
    private readonly cuts: CutsStore,
    private readonly signer: MediaSigner,
    private readonly users: ConvexUsersService,
    private readonly s3: S3Service,
    private readonly embeddings: EmbeddingsClient,
    private readonly descriptions: DescriptionsService,
    private readonly descriptionsStore: DescriptionsStore,
    private readonly originalsStore: OriginalsStore,
    private readonly keepService: KeepService,
    private readonly environmentService: EnvironmentService,
  ) {}

  /**
   * A page of the scope's library (a user's own, or their public cuts), or with `q`, the cuts that
   * best match it (one page), by their titles, and in their own library by descriptions too.
   */
  async libraryPage(
    scope: LibraryScope,
    {
      page,
      order,
      q,
      ...filter
    }: LibraryFilter & {
      isNew?: boolean;
      page: number;
      order: 'asc' | 'desc';
      q?: string;
    },
  ): Promise<LibraryPage> {
    if (q !== undefined) {
      const cuts = await this.cuts.search(scope, {
        filter,
        q,
        // Public cuts are searched by title alone (see CutsStore.search).
        vector: scope.publicOnly ? null : await this.queryVector(q),
        model: this.environmentService.environment.clipperEmbeddingModel,
        limit: LIBRARY_SEARCH_LIMIT,
      });
      return {
        total: cuts.length,
        pageCount: cuts.length > 0 ? 1 : 0,
        cuts: await this.libraryCuts(scope, cuts),
      };
    }
    const { total, cuts } = await this.cuts.libraryPage(scope, {
      filter,
      order,
      page,
      pageSize: LIBRARY_PAGE_SIZE,
    });
    return {
      total,
      pageCount: Math.ceil(total / LIBRARY_PAGE_SIZE),
      cuts: await this.libraryCuts(scope, cuts),
    };
  }

  /**
   * The search's vector, from the model the cuts were embedded with. Without one (the worker is
   * slow or down, or runs another model), the search goes on by its words alone.
   */
  private async queryVector(q: string): Promise<number[] | null> {
    if (!hasWords(q)) return null;
    const expected = this.environmentService.environment.clipperEmbeddingModel;
    try {
      const { vector, model } = await this.embeddings.embedQuery(q, {
        instruction: SEARCH_INSTRUCTION,
      });
      if (model === expected) return vector;
      this.logger.warn(
        `The embeddings worker runs ${model}, but cuts are searched with ${expected}: searching by words only`,
      );
    } catch (error) {
      if (
        !(error instanceof EmbeddingTimeoutError) &&
        !(error instanceof EmbeddingRequestError)
      ) {
        throw error;
      }
      this.logger.warn(
        `Couldn't embed a search (${messageOf(error)}): searching by words only`,
      );
    }
    return null;
  }

  private async libraryCuts(
    scope: LibraryScope,
    cuts: (CutWith & { match?: SearchMatch })[],
  ): Promise<LibraryCut[]> {
    const now = Date.now();
    return await Promise.all(
      cuts.map(async ({ cut, clip, segment, match }) => ({
        cutId: cut.id,
        title: cut.title,
        category: segment.category,
        game: clip.game,
        recordedAt: formatRecordedAt(clip.recordedAt) ?? null,
        durationSec: cut.durationSec,
        visibility: cut.visibility,
        visibilityVersion: cut.visibilityVersion,
        // Whether someone has decided on a cut is only its owner's to know.
        isNew: !scope.publicOnly && cut.keptAt === null,
        thumbnailUrl: await this.signer.sign(thumbnailOf(cut), now),
        match: match ?? null,
        index: 'ready' as const,
      })),
    );
  }

  async filters(
    scope: LibraryScope,
    filter: LibraryFilter & { isNew?: boolean },
  ): Promise<LibraryFilters> {
    return await this.cuts.filters(scope, filter);
  }

  /** A user as others see them. One that isn't anyone has no name, the same as one without. */
  async profile(userId: string): Promise<UserProfile> {
    return { userId, displayName: await this.displayName(userId) };
  }

  /** A cut's share page as `viewerId` (null when signed out) sees it, or null if they can't. */
  async share(cutId: string, viewerId: string | null): Promise<Share | null> {
    const found = await this.cuts.find(cutId);
    if (!found) return null;
    const { cut, clip, segment } = found;
    const isOwner = viewerId !== null && clip.userId === viewerId;
    if (cut.visibility !== 'public' && !isOwner) return null;

    const now = Date.now();
    const [videoUrl, thumbnailUrl, displayName, texts, original] =
      await Promise.all([
        this.signer.sign(videoOf(cut), now),
        this.signer.sign(thumbnailOf(cut), now),
        this.displayName(clip.userId),
        // Only its owner's to read: it can quote voice chat.
        isOwner ? this.descriptionsStore.texts([cut.id]) : null,
        isOwner ? this.originalsStore.find(clip.userId, clip.id) : null,
      ]);
    return {
      cutId: cut.id,
      title: cut.title,
      category: segment.category,
      game: clip.game,
      recordedAt: formatRecordedAt(clip.recordedAt) ?? null,
      displayName,
      durationSec: cut.durationSec,
      width: cut.width,
      height: cut.height,
      embed:
        cut.embedWidth !== null && cut.embedHeight !== null
          ? { width: cut.embedWidth, height: cut.embedHeight }
          : null,
      visibility: cut.visibility,
      visibilityVersion: cut.visibilityVersion,
      isOwner,
      autoKeepAt: isOwner
        ? (autoKeepAt(cut, AUTO_KEEP_DAYS)?.toISOString() ?? null)
        : null,
      description: texts?.get(cut.id) ?? null,
      original: shareOriginal(original, cut.id, viewerId),
      videoUrl,
      thumbnailUrl,
    };
  }

  /**
   * A URL that saves the cut's video under its title, or null when `viewerId` (null when signed
   * out) can't download it: only the owner can download a private cut (see canDownloadCut).
   */
  async download(
    cutId: string,
    viewerId: string | null,
  ): Promise<{ url: string } | null> {
    const found = await this.cuts.find(cutId);
    if (!found) return null;
    const { cut, clip } = found;
    if (
      !canDownloadCut(
        { visibility: cut.visibility, ownerId: clip.userId },
        viewerId,
      )
    ) {
      return null;
    }
    return {
      url: await this.signer.signDownload(videoOf(cut), cutFilename(cut.title)),
    };
  }

  /**
   * A public cut's file, signed for the current window, and how long a response holding it can be
   * cached. Null for a private cut, even its owner's: the links that redirect to it are cached
   * publicly.
   */
  async media(
    cutId: string,
    file: CutFile,
  ): Promise<{ url: string; maxAgeSec: number } | null> {
    const object = await this.publicObject(cutId, file);
    if (!object) return null;
    const now = Date.now();
    return {
      url: await this.signer.sign(object, now),
      maxAgeSec: secondsLeftInWindow(now),
    };
  }

  /** Where a public cut's embed is stored (the cut itself without one), for the embed service. */
  async embedObject(
    cutId: string,
  ): Promise<{ bucket: string; key: string } | null> {
    return await this.publicObject(cutId, 'embed');
  }

  async update(userId: string, cutId: string, change: UpdateCut) {
    const updated = await this.cuts.update(userId, cutId, change);
    if (!updated) return null;
    const { needsEmbedding, kept, ...cut } = updated;
    if (needsEmbedding) await this.reembed(cutId);
    if (kept) await this.keepService.kept([cutId]);
    return cut;
  }

  /** Keeps the user's cut; false for a cut that isn't theirs. */
  async keep(userId: string, cutId: string): Promise<boolean> {
    const found = await this.cuts.keep(userId, cutId);
    if (!found) return false;
    if (found.kept) await this.keepService.kept([cutId]);
    return true;
  }

  /** Embeds a cut again once its title or description changes. The change never fails on it. */
  private async reembed(cutId: string): Promise<void> {
    try {
      await this.descriptions.reembed(cutId);
    } catch (error) {
      this.logger.warn(
        `Couldn't queue changed cut ${cutId}'s embedding: ${messageOf(error)}`,
      );
    }
  }

  /**
   * Deletes the user's cut, its files and its backup; false for a cut that isn't theirs. The files
   * go first: if deleting them fails, the cut is still there to try again, and deleting what's
   * already gone is fine, so a retry after the rows failed finishes it. It also means a backup that
   * hasn't started by then has nothing left to copy.
   */
  async delete(userId: string, cutId: string): Promise<boolean> {
    const found = await this.cuts.find(cutId);
    if (!found || found.clip.userId !== userId) return false;
    const keysByBucket = new Map<string, string[]>();
    for (const { bucket, key } of filesOf(found.cut)) {
      keysByBucket.set(bucket, [...(keysByBucket.get(bucket) ?? []), key]);
    }
    for (const [bucket, keys] of keysByBucket) {
      await this.s3.deleteObjects({ bucket, keys });
    }
    const facts = await this.cuts.facts([cutId]);
    const deleted = await this.cuts.delete(userId, cutId);
    if (!deleted) return false;
    await this.keepService.deleted(cutId, facts, deleted);
    return true;
  }

  private async publicObject(
    cutId: string,
    file: CutFile,
  ): Promise<{ bucket: string; key: string } | null> {
    const found = await this.cuts.find(cutId);
    if (!found || found.cut.visibility !== 'public') return null;
    const { cut } = found;
    switch (file) {
      case 'video':
        return videoOf(cut);
      case 'thumbnail':
        return thumbnailOf(cut);
      case 'embed':
        return cut.embedBucket !== null && cut.embedKey !== null
          ? { bucket: cut.embedBucket, key: cut.embedKey }
          : videoOf(cut);
    }
  }

  /** Shown with the cut; a share page still works without it. */
  private async displayName(userId: string): Promise<string | null> {
    try {
      return await this.users.displayName(userId);
    } catch (error) {
      this.logger.warn(
        `Couldn't get user ${userId}'s display name: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}

function videoOf(cut: CutWith['cut']) {
  return { bucket: cut.videoBucket, key: cut.videoKey };
}

function thumbnailOf(cut: CutWith['cut']) {
  return { bucket: cut.thumbnailBucket, key: cut.thumbnailKey };
}

/** Every file a cut has in S3. No other cut shares them: their keys are the cut's own. */
function filesOf(cut: CutWith['cut']): { bucket: string; key: string }[] {
  return [
    videoOf(cut),
    thumbnailOf(cut),
    ...(cut.embedBucket !== null && cut.embedKey !== null
      ? [{ bucket: cut.embedBucket, key: cut.embedKey }]
      : []),
  ];
}
