import { z } from 'zod';

import { change } from '../change';
import { oc } from '../contract';
import { isMegaLink } from '../mega-output';

/** Digits only: a tag goes straight into MEGAcmd's arguments, where "-a" would mean every transfer. */
const tagInput = z.object({
  params: z.object({
    tag: z.string().regex(/^\d+$/, 'Not a transfer tag'),
  }),
});

export const transfersRouter = oc.prefix('/transfers').router({
  queue: change
    .route({
      method: 'POST',
      path: '/',
      description: 'Downloads MEGA links into DOWNLOAD_PATH, in order.',
    })
    .input(
      z.object({
        body: z.object({
          urls: z
            .array(z.string().trim().refine(isMegaLink, 'Not a MEGA link'))
            .min(1, 'No MEGA links'),
        }),
      }),
    ),
  pause: change.route({ method: 'POST', path: '/{tag}/pause' }).input(tagInput),
  resume: change
    .route({ method: 'POST', path: '/{tag}/resume' })
    .input(tagInput),
  cancel: change.route({ method: 'DELETE', path: '/{tag}' }).input(tagInput),
  pauseAll: change.route({
    method: 'POST',
    path: '/pause-all',
    description:
      'Pauses the whole queue, which also holds anything queued after it.',
  }),
  resumeAll: change.route({
    method: 'POST',
    path: '/resume-all',
    description:
      'Resumes the queue and every transfer that was paused on its own.',
  }),
  cancelAll: change.route({
    method: 'DELETE',
    path: '/',
    description: 'Cancels every download and upload. Syncs are left alone.',
  }),
});
