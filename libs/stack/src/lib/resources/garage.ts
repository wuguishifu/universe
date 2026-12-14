import { PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';

import { randomToken, type Port } from '../values';

import {
  type ComposeService,
  ContainerResource,
  type PrepareContext,
} from './container';

export interface GarageOptions {
  buckets: string[];
}

const KEY_NAME = 'stack';

/**
 * A single-node Garage for S3. Its key and RPC secret are new on every run, and every bucket is
 * readable and writable with that key.
 */
export class Garage extends ContainerResource {
  readonly buckets: string[];
  readonly region = 'garage';
  // Garage key IDs are GK + 24 hex characters and secrets are 64.
  readonly accessKeyId = `GK${randomToken(12)}`;
  readonly secretAccessKey = randomToken(32);
  private readonly rpcSecret = randomToken(32);
  private readonly corsRules: Array<{
    bucket: string;
    origins: () => string[];
  }> = [];

  constructor(
    name: string,
    readonly port: Port,
    { buckets }: GarageOptions,
  ) {
    super(name);
    this.buckets = buckets;
  }

  get endpoint(): string {
    return `http://127.0.0.1:${this.port.value}`;
  }

  /**
   * Lets browsers on these origins upload into `bucket` on presigned URLs (PUT, and multipart
   * uploads' POST and DELETE). `origins` runs once every port is picked.
   */
  cors(bucket: string, origins: () => string[]): this {
    if (!this.buckets.includes(bucket)) {
      throw new Error(`${this.name} has no bucket ${bucket}`);
    }
    this.corsRules.push({ bucket, origins });
    return this;
  }

  /** The keys of the `platform/s3` secrets path. */
  env() {
    return {
      S3_ENDPOINT: this.endpoint,
      // Browsers and simulators on this machine reach it at the same address.
      S3_PUBLIC_ENDPOINT: this.endpoint,
      S3_REGION: this.region,
      S3_FORCE_PATH_STYLE: true,
      S3_ACCESS_KEY_ID: this.accessKeyId,
      S3_SECRET_ACCESS_KEY: this.secretAccessKey,
    };
  }

  compose(): ComposeService {
    return {
      image: 'dxflrs/garage:v2.6.0',
      environment: { RUST_LOG: 'garage=warn' },
      ports: [{ container: 3900, host: this.port }],
      files: [
        {
          name: `${this.name}.toml`,
          mountPath: '/etc/garage.toml',
          contents: [
            'metadata_dir = "/var/lib/garage/meta"',
            'data_dir = "/var/lib/garage/data"',
            'db_engine = "sqlite"',
            'replication_factor = 1',
            'rpc_bind_addr = "[::]:3901"',
            'rpc_public_addr = "127.0.0.1:3901"',
            `rpc_secret = "${this.rpcSecret}"`,
            '',
            '[s3_api]',
            `s3_region = "${this.region}"`,
            'api_bind_addr = "[::]:3900"',
            'root_domain = ".s3.garage.localhost"',
            '',
          ].join('\n'),
        },
      ],
      healthcheck: {
        // the image has no shell, only the garage binary
        test: ['CMD', '/garage', 'status'],
        interval: '1s',
        timeout: '5s',
        retries: 30,
      },
    };
  }

  override async prepare({ exec, log }: PrepareContext): Promise<void> {
    const garage = (...args: string[]) => exec(['/garage', ...args]);

    const nodeId = (await garage('node', 'id', '-q')).split('@')[0];
    if (!nodeId) throw new Error(`${this.name}: couldn't read the node id`);
    await garage('layout', 'assign', '-z', 'local', '-c', '10G', nodeId);
    await garage('layout', 'apply', '--version', '1');

    await garage(
      'key',
      'import',
      '--yes',
      '-n',
      KEY_NAME,
      this.accessKeyId,
      this.secretAccessKey,
    );
    for (const bucket of this.buckets) {
      await garage('bucket', 'create', bucket);
      await garage(
        'bucket',
        'allow',
        '--read',
        '--write',
        '--owner',
        bucket,
        '--key',
        KEY_NAME,
      );
    }
    log(`buckets: ${this.buckets.join(', ')}`);

    if (this.corsRules.length === 0) return;
    // the CLI can't set CORS: only the S3 API can
    const client = new S3Client({
      endpoint: this.endpoint,
      region: this.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: this.accessKeyId,
        secretAccessKey: this.secretAccessKey,
      },
    });
    try {
      for (const { bucket, origins } of this.corsRules) {
        const allowed = origins();
        await client.send(
          new PutBucketCorsCommand({
            Bucket: bucket,
            CORSConfiguration: {
              CORSRules: [
                {
                  AllowedOrigins: allowed,
                  // PUT files and parts; POST creates and completes multipart uploads; DELETE
                  // aborts one
                  AllowedMethods: ['PUT', 'POST', 'DELETE'],
                  AllowedHeaders: ['*'],
                  // multipart uploads need each part's ETag
                  ExposeHeaders: ['ETag'],
                  MaxAgeSeconds: 3600,
                },
              ],
            },
          }),
        );
        log(`${bucket} takes uploads from ${allowed.join(', ')}`);
      }
    } finally {
      client.destroy();
    }
  }

  describe(): string {
    return `${this.endpoint} (region ${this.region})`;
  }
}
