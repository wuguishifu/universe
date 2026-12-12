import { Injectable, Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import {
  EmbeddingRequestError,
  EmbeddingsClient,
  EmbeddingTimeoutError,
} from '@platform/embeddings-client-nest';
import {
  type CutFile,
  type CutTranscript,
  type LibraryCut,
  LIBRARY_PAGE_SIZE,
  LIBRARY_SEARCH_LIMIT,
  type LibraryFilter,
  type LibraryFilters,
  type LibraryPage,
  type LibrarySearchMode,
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
import { IndexStore } from '../../store/index.store';
import { SettingsStore } from '../../store/settings.store';
import { ConvexUsersService } from '../common/convex-users.service';
import {
  MediaSigner,
  secondsLeftInWindow,
} from '../common/media-signer.service';
import { indexStatus } from '../indexing/index-document';
import { IndexingService, messageOf } from '../indexing/indexing.service';

import { canDownloadCut, cutFilename } from './download';
import { SEARCH_INSTRUCTION } from './search';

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
    private readonly indexStore: IndexStore,
    private readonly indexing: IndexingService,
    private readonly settings: SettingsStore,
    private readonly environmentService: EnvironmentService,
    private readonly embeddings: EmbeddingsClient,
    private readonly s3: S3Service,
  ) {}

  /**
   * A page of the scope's library (a user's own, or their public cuts), or with `q`, the cuts that
   * best match it (one page): by words and meaning, or with `mode: 'words'`, only the ones with `q`
   * in their text, as typed.
   */
  async libraryPage(
    scope: LibraryScope,
    {
      page,
      order,
      q,
      mode,
      ...filter
    }: LibraryFilter & {
      page: number;
      order: 'asc' | 'desc';
      q?: string;
      mode: LibrarySearchMode;
    },
  ): Promise<LibraryPage> {
    if (q !== undefined) {
      const { cuts, matches } =
        mode === 'words'
          ? await this.cuts.searchText(scope, {
              filter,
              q,
              limit: LIBRARY_SEARCH_LIMIT,
            })
          : await this.cuts.search(scope, {
              filter,
              q,
              vector: await this.queryVector(q),
              model: this.model,
              limit: LIBRARY_SEARCH_LIMIT,
            });
      return {
        total: cuts.length,
        pageCount: cuts.length > 0 ? 1 : 0,
        cuts: await this.libraryCuts(cuts, matches),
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
      cuts: await this.libraryCuts(cuts, new Map()),
    };
  }

  /** What's said in the user's cut, line by line; null for a cut that isn't theirs. */
  async transcript(
    userId: string,
    cutId: string,
  ): Promise<CutTranscript | null> {
    const found = await this.cuts.find(cutId);
    if (!found || found.clip.userId !== userId) return null;
    const [states, transcript] = await Promise.all([
      this.indexStore.indexStates([cutId], this.model),
      this.indexStore.transcript(cutId),
    ]);
    return {
      index: indexStatus(
        states.get(cutId) ?? { transcript: null, embedded: false },
      ),
      transcript,
    };
  }

  private get model(): string {
    return this.environmentService.environment.clipperEmbeddingModel;
  }

  /**
   * The search's vector, from the model the cuts were embedded with. Without one (the worker is
   * slow or down, or runs another model), the search goes on by its words alone.
   */
  private async queryVector(q: string): Promise<number[] | null> {
    try {
      const { vector, model } = await this.embeddings.embedQuery(q, {
        instruction: SEARCH_INSTRUCTION,
      });
      if (model === this.model) return vector;
      this.logger.warn(
        `The embeddings worker runs ${model}, but cuts are searched with ${this.model}: searching by words only`,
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
    cuts: CutWith[],
    matches: Map<string, SearchMatch>,
  ): Promise<LibraryCut[]> {
    const indexStates = await this.indexStore.indexStates(
      cuts.map(({ cut }) => cut.id),
      this.model,
    );
    const now = Date.now();
    return await Promise.all(
      cuts.map(async ({ cut, clip, segment }) => ({
        cutId: cut.id,
        title: cut.title,
        category: segment.category,
        game: clip.game,
        recordedAt: formatRecordedAt(clip.recordedAt) ?? null,
        durationSec: cut.durationSec,
        visibility: cut.visibility,
        visibilityVersion: cut.visibilityVersion,
        thumbnailUrl: await this.signer.sign(thumbnailOf(cut), now),
        index: indexStatus(
          indexStates.get(cut.id) ?? { transcript: null, embedded: false },
        ),
        match: matches.get(cut.id) ?? null,
      })),
    );
  }

  async filters(
    scope: LibraryScope,
    filter: LibraryFilter,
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
    const [videoUrl, thumbnailUrl, displayName] = await Promise.all([
      this.signer.sign(videoOf(cut), now),
      this.signer.sign(thumbnailOf(cut), now),
      this.displayName(clip.userId),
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
      superseded: cut.supersededAt !== null,
      isOwner,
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
    const { renamed, ...cut } = updated;
    if (renamed && (await this.settings.get(userId)).indexing) {
      await this.reembed(cutId);
    }
    return cut;
  }

  /**
   * Deletes the user's cut and its files; false for a cut that isn't theirs. The files go first:
   * if deleting them fails, the cut is still there to try again, and deleting what's already gone
   * is fine, so a retry after the rows failed finishes it.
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
    return await this.cuts.delete(userId, cutId);
  }

  /**
   * Search embeds the title, so a renamed cut is embedded again, unless its owner has indexing off.
   * A rename never fails on it.
   */
  private async reembed(cutId: string): Promise<void> {
    try {
      await this.indexing.reembed(cutId);
    } catch (error) {
      this.logger.warn(
        `Couldn't queue renamed cut ${cutId}'s embedding: ${messageOf(error)}`,
      );
    }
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
