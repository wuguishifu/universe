import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import { ORPCError } from '@orpc/server';

import { clipperRootRouter } from '@projects/clipper-contracts';

import {
  type Caller,
  CallerParam,
  TokenOrUserGuard,
} from '../../auth/token-or-user.guard';
import { DesktopProxyService } from '../pipeline/desktop-proxy.service';
import { PipelineService } from '../pipeline/pipeline.service';

import { ClipsService } from './clips.service';

const notFound = (clipId: string) =>
  new ORPCError('NOT_FOUND', { message: `No clip ${clipId}` });

const noUpload = (clipId: string) =>
  new ORPCError('CONFLICT', {
    message: `Clip ${clipId} has no upload going; create the clip again to start one`,
  });

const tokenHasNoClips = () =>
  new ORPCError('FORBIDDEN', {
    message: 'Clips belong to users; the API token has none',
  });

const router = clipperRootRouter.clips;

@UseGuards(TokenOrUserGuard)
@Controller()
export class ClipsController {
  constructor(
    private readonly clipsService: ClipsService,
    private readonly pipelineService: PipelineService,
    private readonly desktopProxy: DesktopProxyService,
  ) {}

  @Implement(router.proxySpec)
  public proxySpec(@CallerParam() caller: Caller) {
    return implement(router.proxySpec).handler(
      async ({
        input: {
          params: { clipId },
        },
        errors,
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        const spec = this.desktopProxy.spec(clip);
        if ('refused' in spec) {
          throw errors.UNPROCESSABLE_CONTENT({ message: spec.refused });
        }
        return spec;
      },
    );
  }

  @Implement(router.signProxy)
  public signProxy(@CallerParam() caller: Caller) {
    return implement(router.signProxy).handler(
      async ({
        input: {
          params: { clipId },
          body,
        },
        errors,
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        const signed = await this.desktopProxy.sign(clip, body);
        if ('refused' in signed) {
          throw errors.UNPROCESSABLE_CONTENT({ message: signed.refused });
        }
        return signed;
      },
    );
  }

  @Implement(router.completeProxy)
  public completeProxy(@CallerParam() caller: Caller) {
    return implement(router.completeProxy).handler(
      async ({
        input: {
          params: { clipId },
        },
        errors,
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        const completed = await this.desktopProxy.complete(clip);
        if ('refused' in completed) {
          throw errors.UNPROCESSABLE_CONTENT({ message: completed.refused });
        }
        return completed;
      },
    );
  }

  @Implement(router.create)
  public create(@CallerParam() caller: Caller) {
    return implement(router.create).handler(async ({ input: { body } }) => {
      if (!caller.userId) throw tokenHasNoClips();
      return await this.clipsService.create(caller.userId, body);
    });
  }

  @Implement(router.recent)
  public recent(@CallerParam() caller: Caller) {
    return implement(router.recent).handler(
      async ({
        input: {
          query: { limit },
        },
      }) => {
        if (!caller.userId) throw tokenHasNoClips();
        return await this.clipsService.recent(caller.userId, limit);
      },
    );
  }

  @Implement(router.parts)
  public parts(@CallerParam() caller: Caller) {
    return implement(router.parts).handler(
      async ({
        input: {
          params: { clipId },
        },
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        const parts = await this.clipsService.parts(clip);
        if (parts === 'no_upload') throw noUpload(clipId);
        return parts;
      },
    );
  }

  @Implement(router.signParts)
  public signParts(@CallerParam() caller: Caller) {
    return implement(router.signParts).handler(
      async ({
        input: {
          params: { clipId },
          body,
        },
        errors,
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        const signed = await this.clipsService.signParts(clip, body);
        if (signed === 'no_upload') throw noUpload(clipId);
        if ('badPart' in signed) {
          throw errors.BAD_REQUEST({
            message: `Clip ${clipId} has no part ${signed.badPart}`,
          });
        }
        return signed;
      },
    );
  }

  @Implement(router.complete)
  public complete(@CallerParam() caller: Caller) {
    return implement(router.complete).handler(
      async ({
        input: {
          params: { clipId },
        },
        errors,
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        const result = await this.clipsService.complete(clip);
        if (result === 'no_upload') throw noUpload(clipId);
        if (result === 'checksum_mismatch') {
          throw errors.UNPROCESSABLE_CONTENT({
            message: `Clip ${clipId}'s parts don't add up to its checksum; the upload is discarded`,
          });
        }
        if ('missingParts' in result) {
          throw errors.CONFLICT({
            message: `Clip ${clipId} is missing ${result.missingParts.length} parts`,
            data: { missingParts: result.missingParts },
          });
        }
        return result;
      },
    );
  }

  @Implement(router.abort)
  public abort(@CallerParam() caller: Caller) {
    return implement(router.abort).handler(
      async ({
        input: {
          params: { clipId },
        },
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        await this.clipsService.abort(clip);
      },
    );
  }

  @Implement(router.signThumbnail)
  public signThumbnail(@CallerParam() caller: Caller) {
    return implement(router.signThumbnail).handler(
      async ({
        input: {
          params: { clipId },
          body,
        },
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        return this.clipsService.signThumbnail(clip, body);
      },
    );
  }

  @Implement(router.process)
  public process(@CallerParam() caller: Caller) {
    return implement(router.process).handler(
      async ({
        input: {
          params: { clipId },
        },
        errors,
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) throw notFound(clipId);
        const result = await this.pipelineService.process(clip);
        switch (result.status) {
          case 'not_uploaded':
            throw errors.CONFLICT({
              message: `Clip ${clipId}'s original isn't uploaded; upload its parts and complete it`,
            });
          case 'edited':
            throw errors.CONFLICT({
              message: `Clip ${clipId} has been cut by hand, so it isn't sent through the pipeline again`,
            });
          case 'not_original':
            throw errors.CONFLICT({
              message: `The object at clip ${clipId}'s original doesn't match its size and checksum; upload it again`,
            });
          case 'too_long':
            throw errors.UNPROCESSABLE_CONTENT({ message: result.message });
          case 'ai_disabled':
            return { status: 200, body: { status: 'ai_disabled' } };
          case 'processing':
            return { status: 202, body: result.processed };
        }
      },
    );
  }

  @Implement(router.get)
  public get(@CallerParam() caller: Caller) {
    return implement(router.get).handler(
      async ({
        input: {
          params: { clipId },
        },
      }) => {
        const clip = await this.clipsService.find(caller, clipId);
        const status = clip && (await this.clipsService.status(clip));
        if (!status) throw notFound(clipId);
        return status;
      },
    );
  }
}
