import { Injectable } from '@nestjs/common';

import { LiveEventsService } from '@libs/live-events-nest';
import { JANKTM_LIVE_TOPICS } from '@projects/janktm-contracts';

/**
 * Tells janktm-web what changed (`JANKTM_LIVE_TOPICS`), so it refetches it. Call these after the
 * change is committed.
 */
@Injectable()
export class AlbumEvents {
  constructor(private readonly live: LiveEventsService) {}

  /** An album was made or edited, or its listing changed in a way the album list shows. */
  albumsChanged(albumId: string): void {
    this.live.publish({ topic: JANKTM_LIVE_TOPICS.albums }, { albumId });
  }

  /** An album's items changed. */
  albumChanged(albumId: string): void {
    this.live.publish({ topic: JANKTM_LIVE_TOPICS.album, id: albumId }, {});
  }

  /** A user's uploads moved on. */
  uploadsChanged(uploaderId: string | null, uploadIds: string[] = []): void {
    if (!uploaderId) return;
    this.live.publish(
      { topic: JANKTM_LIVE_TOPICS.uploads, id: uploaderId },
      { uploadIds },
    );
  }
}
