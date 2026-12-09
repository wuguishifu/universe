import { z } from 'zod';

import { c } from '../contract';
import {
  clipperSettingsSchema,
  updateClipperSettingsSchema,
} from '../settings';

const errorSchema = z.object({ message: z.string() });

/** The signed-in user's settings. Needs a user with a `clipper` grant; the API token has none. */
export const settingsRouter = c.router(
  {
    get: {
      method: 'GET',
      path: '',
      description:
        "The signed-in user's settings, with the defaults for any they haven't changed.",
      responses: { 200: clipperSettingsSchema, 403: errorSchema },
    },
    update: {
      method: 'PATCH',
      path: '',
      description:
        "Changes some of the signed-in user's settings, and returns all of them. Each applies from then on: turning AI clips or indexing off leaves what they already made.",
      body: updateClipperSettingsSchema,
      responses: { 200: clipperSettingsSchema, 403: errorSchema },
    },
  },
  { pathPrefix: '/settings' },
);
