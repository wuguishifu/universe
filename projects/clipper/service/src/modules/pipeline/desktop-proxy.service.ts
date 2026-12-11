import { Injectable, Logger } from '@nestjs/common';

import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

import { InjectS3, S3ObjectNotFoundError, S3Service } from '@libs/nest-s3';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  type CompletedProxy,
  createDesktopProxyS3Key,
  createProxyUploadS3Key,
  PROXY,
  PROXY_SPEC_VERSION,
  type ProxySpec,
  type SignedProxy,
  type SignProxy,
} from '@projects/clipper-contracts';

import { EnvironmentService, PUBLIC_S3_STORE } from '../../config/environment';
import { ClipsStore } from '../../store/clips.store';
import type { ClipRow } from '../../store/db';
import { ProbeService, UnreadableMediaError } from '../common/probe.service';

import { PRESETS, proxyVideoKbps } from './pipeline-requests';
import { PipelineService } from './pipeline.service';
import { proxyProblem } from './proxy-checks';

const PROXY_URL_TTL_SEC = 15 * 60;

export type Refused = { refused: string };

/** How a check of an uploaded proxy came out. */
type Checked =
  /** It passed and is the clip's proxy now, or the clip got one another way meanwhile. */
  | { kind: 'done' }
  | { kind: 'missing' }
  /** It was uploaded again while it was checked: nothing was decided about either. */
  | { kind: 'replaced' }
  | { kind: 'problem'; problem: string };

/**
 * Proxies recorders make themselves, to the same spec as the pipeline's ffmpeg step, and upload
 * before their originals: each is checked before it's trusted, and starts the clip's analysis
 * while its original uploads. One that's refused is removed, and the pipeline makes its own.
 */
@Injectable()
export class DesktopProxyService {
  private readonly logger = new Logger(DesktopProxyService.name);

  constructor(
    private readonly clips: ClipsStore,
    private readonly s3: S3Service,
    @InjectS3(PUBLIC_S3_STORE) private readonly publicS3: S3Service,
    private readonly probe: ProbeService,
    private readonly pipelineService: PipelineService,
    private readonly trackingService: TrackingService,
    private readonly environmentService: EnvironmentService,
  ) {}

  /** The spec to make the clip's proxy to, or why it can't have one. */
  spec(clip: Pick<ClipRow, 'durationSec'>): ProxySpec | Refused {
    let videoKbps: number;
    try {
      videoKbps = proxyVideoKbps(clip.durationSec);
    } catch (error) {
      return {
        refused: error instanceof Error ? error.message : String(error),
      };
    }
    const { proxy: preset } = PRESETS;
    return {
      version: PROXY_SPEC_VERSION,
      maxWidth: preset.maxWidth,
      maxHeight: preset.maxHeight,
      fps: preset.fps,
      gop: preset.gop,
      videoKbps,
      maxVideoKbps: Math.round(videoKbps * 1.5),
      audioKbps: preset.audioKbps,
      maxBytes: PROXY.maxBytes,
      contentType: PROXY.contentType,
    };
  }

  /** A URL to PUT the proxy to, unless it's for another spec or the pipeline makes its own. */
  async sign(
    clip: ClipRow,
    { sizeBytes, version }: SignProxy,
  ): Promise<SignedProxy | Refused> {
    // One that's been checked and is being analyzed isn't replaced by one that hasn't.
    if (clip.proxySource === 'desktop') {
      return { refused: "This clip's proxy is already uploaded and checked" };
    }
    const refused = this.refusal(clip, version);
    if (refused) return { refused };
    if (!(await this.clips.signProxy(clip.id, version))) {
      return { refused: 'The pipeline already makes this clip its own proxy' };
    }
    return {
      url: await this.publicS3.getSignedPutUrl({
        ...this.upload(clip),
        contentType: PROXY.contentType,
        contentLength: sizeBytes,
        expiresInSec: PROXY_URL_TTL_SEC,
      }),
      headers: { 'Content-Type': PROXY.contentType },
      expiresInSec: PROXY_URL_TTL_SEC,
    };
  }

  /**
   * Checks the uploaded proxy, then trusts it and starts the clip's analysis, if its owner has AI
   * clips on. A proxy that fails is removed. Safe to retry: a trusted one isn't checked again.
   */
  async complete(clip: ClipRow): Promise<CompletedProxy | Refused> {
    if (clip.proxySource !== 'desktop') {
      const refused = this.refusal(clip, clip.proxyVersion);
      if (refused) {
        // It won't be checked, so it isn't kept.
        await this.deleteUpload(clip);
        return { refused };
      }
      const checked = await this.check(clip);
      switch (checked.kind) {
        case 'missing': {
          // Another `complete` may have taken it (and deleted the upload) meanwhile.
          const now = await this.clips.find(clip.id);
          if (now?.proxySource !== 'desktop') {
            return { refused: "The proxy wasn't uploaded" };
          }
          break;
        }
        case 'replaced':
          return {
            refused:
              'The proxy was uploaded again while it was checked; complete it again',
          };
        case 'problem':
          await this.refuse(clip, checked.problem);
          return { refused: `The proxy was refused: ${checked.problem}` };
        case 'done':
          break;
      }
    }
    const fresh = (await this.clips.find(clip.id)) ?? clip;
    if (fresh.proxySource !== 'desktop') {
      return { refused: 'The pipeline makes this clip its own proxy' };
    }
    const processed = await this.pipelineService.analyzeUploadedProxy(fresh);
    return { analyzing: processed !== null };
  }

  /** Why a proxy for this clip and spec version isn't taken, or null if it would be. */
  private refusal(clip: ClipRow, version: number | null): string | null {
    // Clips sent through the pipeline before recorders made proxies have no source.
    if (
      clip.proxySource === 'ffmpeg' ||
      (clip.proxySource === null && clip.pipelineClipJobId !== null)
    ) {
      return 'The pipeline already makes this clip its own proxy';
    }
    if (clip.editClipJobId !== null || clip.rawDeletedAt !== null) {
      return 'This clip has been cut by hand or deleted';
    }
    if (version !== PROXY_SPEC_VERSION) {
      return `Proxies are made to spec version ${PROXY_SPEC_VERSION}, not ${version ?? 'none'}`;
    }
    const spec = this.spec(clip);
    if ('refused' in spec) return spec.refused;
    if (!this.probe.available) return "Proxies can't be checked right now";
    return null;
  }

  /**
   * Checks the upload. If it passes, the bytes checked are copied to the clip's proxy, only if the
   * upload hasn't changed since (its ETag), and trusted unless the clip got a proxy meanwhile (the
   * pipeline's ffmpeg step's, or another check's), which is as good.
   */
  private async check(clip: ClipRow): Promise<Checked> {
    const upload = this.upload(clip);
    const head = await this.s3.headObject(upload);
    if (!head) return { kind: 'missing' };
    const spec = this.spec(clip);
    if ('refused' in spec) return { kind: 'problem', problem: spec.refused };
    if (head.sizeBytes > spec.maxBytes) {
      return {
        kind: 'problem',
        problem: `it's ${head.sizeBytes} bytes, over ${spec.maxBytes}`,
      };
    }
    const workDir = await mkdtemp(path.join(tmpdir(), 'clipper-proxy-'));
    try {
      const file = path.join(workDir, 'proxy.mp4');
      // Gone since `head`: another `complete` took it (or it was refused), and decided for it.
      try {
        await this.s3.downloadToFile(upload.bucket, upload.key, file);
      } catch (error) {
        if (error instanceof S3ObjectNotFoundError) return { kind: 'missing' };
        throw error;
      }
      let probed;
      try {
        probed = await this.probe.probe(file);
      } catch (error) {
        // A timeout or a crash says nothing about the file: the request fails, to try again.
        if (!(error instanceof UnreadableMediaError)) throw error;
        return await this.refusalOf(
          clip,
          head.etag,
          `ffprobe couldn't read it: ${error.message}`,
        );
      }
      const problem = proxyProblem({
        probed,
        spec,
        sizeBytes: head.sizeBytes,
        clipDurationSec: clip.durationSec,
      });
      if (problem !== null)
        return await this.refusalOf(clip, head.etag, problem);
      try {
        await this.s3.copyObject({
          from: upload,
          to: this.object(clip),
          contentType: PROXY.contentType,
          ifMatch: head.etag,
        });
      } catch (error) {
        if (isPreconditionFailed(error)) return { kind: 'replaced' };
        if (isNotFound(error)) return { kind: 'missing' };
        throw error;
      }
      // A download that read a newer upload than `head` was refused by the copy; one that read
      // the same bytes is what was copied. A check that loses to the ffmpeg step or another check
      // leaves its copy, which nothing reads, for the original's deletion to remove: another
      // check's accepted copy may be the same key.
      const accepted = await this.clips.acceptProxy(clip.id, {
        ...this.object(clip),
        durationSec: probed.durationSec,
      });
      await this.deleteUpload(clip);
      if (!accepted) return { kind: 'done' };
      this.logger.log(
        `Clip ${clip.id}: took its recorder's proxy (${head.sizeBytes} bytes, ${probed.durationSec.toFixed(2)}s)`,
      );
      this.trackingService.trackEvent({
        name: 'clipper_proxy-accepted',
        properties: { clipId: clip.id, version: clip.proxyVersion },
        extra: {
          sizeBytes: head.sizeBytes,
          durationSec: probed.durationSec,
          clipDurationSec: clip.durationSec,
        },
      });
      return { kind: 'done' };
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  /**
   * A problem with the upload `etag` names, unless it's gone or been uploaded again since: what
   * was read may be a newer upload than the one headed, so it's only refused if it's the same.
   */
  private async refusalOf(
    clip: ClipRow,
    etag: string,
    problem: string,
  ): Promise<Checked> {
    const now = await this.s3.headObject(this.upload(clip));
    if (!now) return { kind: 'missing' };
    return now.etag === etag
      ? { kind: 'problem', problem }
      : { kind: 'replaced' };
  }

  private async refuse(clip: ClipRow, problem: string): Promise<void> {
    this.logger.warn(
      `Clip ${clip.id}: refused its recorder's proxy: ${problem}`,
    );
    this.trackingService.trackEvent({
      name: 'clipper_proxy-refused',
      properties: { clipId: clip.id, version: clip.proxyVersion },
      extra: { problem },
    });
    // Only the upload: the clip's proxy is only ever bytes that passed, or ffmpeg's.
    await this.deleteUpload(clip);
  }

  /**
   * Deletes the clip's upload, once it's been decided on. Only tidying: whatever was decided
   * stands, so failing is logged, and the upload goes with the original.
   */
  private async deleteUpload(clip: Pick<ClipRow, 'id'>): Promise<void> {
    const { bucket, key } = this.upload(clip);
    try {
      await this.s3.deleteObjects({ bucket, keys: [key] });
    } catch (error) {
      this.logger.warn(
        `Clip ${clip.id}: couldn't delete its proxy upload: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private upload(clip: Pick<ClipRow, 'id'>) {
    return {
      bucket: this.environmentService.environment.clipperS3Bucket,
      key: createProxyUploadS3Key(clip.id),
    };
  }

  /** Where a proxy that passed is copied to, and read from once it's trusted. */
  private object(clip: Pick<ClipRow, 'id'>) {
    return {
      bucket: this.environmentService.environment.clipperS3Bucket,
      key: createDesktopProxyS3Key(clip.id),
    };
  }
}

function httpStatusOf(error: unknown): number | undefined {
  if (
    error instanceof Error &&
    '$metadata' in error &&
    typeof error.$metadata === 'object' &&
    error.$metadata !== null &&
    'httpStatusCode' in error.$metadata &&
    typeof error.$metadata.httpStatusCode === 'number'
  ) {
    return error.$metadata.httpStatusCode;
  }
  return undefined;
}

function isPreconditionFailed(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'PreconditionFailed') ||
    httpStatusOf(error) === 412
  );
}

/** A copy whose source is gone. */
function isNotFound(error: unknown): boolean {
  return (
    (error instanceof Error &&
      (error.name === 'NoSuchKey' || error.name === 'NotFound')) ||
    httpStatusOf(error) === 404
  );
}
