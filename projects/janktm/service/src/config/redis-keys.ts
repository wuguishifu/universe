import { z } from 'zod';

import { defineRedisKeys, redisValue } from '@libs/redis-cache';
import {
  searchHitSchema,
  searchImageHitSchema,
  searchImageSchema,
} from '@projects/janktm-contracts';

/**
 * An image result as cached: its object keys instead of presigned URLs, which are signed on every
 * request so a cached result's URLs last as long as a fresh one's.
 */
export const cachedImageHitSchema = searchImageHitSchema.extend({
  image: searchImageSchema
    .omit({ url: true, thumbUrl: true })
    .extend({ masterKey: z.string(), thumbKey: z.string() }),
});
export type CachedImageHit = z.infer<typeof cachedImageHitSchema>;

/**
 * How long search results are kept. A shared search link opens from the cache within this, at the
 * cost of missing messages indexed since.
 */
export const SEARCH_CACHE_TTL_SECONDS = 60 * 60;

/** Ids are `searchCacheId` hashes. */
export const JANKTM_REDIS = defineRedisKeys('janktm', {
  messageSearch: redisValue('search:messages', z.array(searchHitSchema), {
    perId: true,
  }),
  imageSearch: redisValue('search:images', z.array(cachedImageHitSchema), {
    perId: true,
  }),
});
