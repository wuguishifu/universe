import { z } from 'zod';

import { cutVisibilitySchema } from './library';

/** A user's clipper settings (GET /api/settings). */
export const clipperSettingsSchema = z.object({
  /**
   * Whether uploaded originals go through the pipeline, which finds and cuts clips with Gemini.
   * Off, an original is only uploaded, for its owner to cut by hand.
   */
  aiClips: z.boolean(),
  /**
   * Whether new cuts are transcribed and embedded for search. Turning it off keeps what's already
   * indexed.
   */
  indexing: z.boolean(),
  /** What new cuts start as. */
  defaultCutVisibility: cutVisibilitySchema,
});
export type ClipperSettings = z.infer<typeof clipperSettingsSchema>;

/** What a user who's never changed their settings has. */
export const DEFAULT_CLIPPER_SETTINGS: ClipperSettings = {
  aiClips: false,
  indexing: true,
  defaultCutVisibility: 'private',
};

/** PATCH /api/settings: the settings to change; the rest stay as they are. */
export const updateClipperSettingsSchema = clipperSettingsSchema
  .partial()
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Change at least one setting',
  });
export type UpdateClipperSettings = z.infer<typeof updateClipperSettingsSchema>;
