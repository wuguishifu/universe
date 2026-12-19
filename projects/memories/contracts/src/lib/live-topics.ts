import { PHOTOS_LIBRARY_LIVE_TOPICS } from '@libs/photos-library-contracts';

/**
 * memories-service's live events, on `GET /api/events`: the library's, as they are. Someone's `uploads`
 * also says when their threads change, which are theirs alone like the rest of what it covers.
 */
export const MEMORIES_LIVE_TOPICS = PHOTOS_LIBRARY_LIVE_TOPICS;
