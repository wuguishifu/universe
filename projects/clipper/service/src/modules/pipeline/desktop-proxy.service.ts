import { Injectable, Logger } from '@nestjs/common';

import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

import { InjectS3, S3Service } from '@libs/nest-s3';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  type CompletedProxy,
  createProxyS3Key,
  PROXY,
  PROXY_SPEC_VERSION,
  type ProxySpec,
  type SignedProxy,
  type SignProxy,
} from '@projects/clipper-contracts';

import { EnvironmentService, PUBLIC_S3_STORE } from '../../config/environment';
import { ClipsStore } from '../../store/clips.store';
import type { ClipRow } from '../../store/db';
import { ProbeService } from '../common/probe.service';

import { PRESETS, proxyVideoKbps } from './pipeline-requests';
import { PipelineService } from './pipeline.service';
import { proxyProblem } from './proxy-checks';

const PROXY_URL_TTL_SEC = 15 * 60;

export type Refused = { refused: string };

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
        ...this.object(clip),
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
      if (refused) return { refused };
      const problem = await this.check(clip);
      if (problem !== null) {
        await this.refuse(clip, problem);
        return { refused: `The proxy was refused: ${problem}` };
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
   * What's wrong with the uploaded proxy, or null; trusts it if nothing is, unless the pipeline's
   * ffmpeg step took the clip during the check, or another check trusted it first (also null: it
   * wasn't refused, and `complete` says which).
   */
  private async check(clip: ClipRow): Promise<string | null> {
    const object = this.object(clip);
    const head = await this.s3.headObject(object);
    if (!head) return "it wasn't uploaded";
    const spec = this.spec(clip);
    if ('refused' in spec) return spec.refused;
    if (head.sizeBytes > spec.maxBytes) {
      return `it's ${head.sizeBytes} bytes, over ${spec.maxBytes}`;
    }
    const workDir = await mkdtemp(path.join(tmpdir(), 'clipper-proxy-'));
    try {
      const file = path.join(workDir, 'proxy.mp4');
      await this.s3.downloadToFile(object.bucket, object.key, file);
      let probed;
      try {
        probed = await this.probe.probe(file);
      } catch (error) {
        return `ffprobe couldn't read it: ${error instanceof Error ? error.message : String(error)}`;
      }
      const problem = proxyProblem({
        probed,
        spec,
        sizeBytes: head.sizeBytes,
        clipDurationSec: clip.durationSec,
      });
      if (problem !== null) return problem;
      if (
        !(await this.clips.acceptProxy(clip.id, {
          ...object,
          durationSec: probed.durationSec,
        }))
      ) {
        return null;
      }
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
      return null;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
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
    await this.clips.dropProxy(clip.id);
    // Read again: `process` may have given the clip to the pipeline's ffmpeg step during the
    // check, and that step writes its proxy to the same key, so it's left for that to replace.
    // Otherwise it's deleted, so a refused proxy isn't left to be read.
    const fresh = await this.clips.find(clip.id);
    if (fresh?.proxySource !== 'ffmpeg') {
      await this.s3.deleteObjects({
        bucket: this.object(clip).bucket,
        keys: [this.object(clip).key],
      });
    }
  }

  private object(clip: Pick<ClipRow, 'id'>) {
    return {
      bucket: this.environmentService.environment.clipperS3Bucket,
      key: createProxyS3Key(clip.id),
    };
  }
}
