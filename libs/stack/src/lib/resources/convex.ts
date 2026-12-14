import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';

import { exec } from '../runner/exec';
import { type Port, randomToken } from '../values';

import {
  type ComposeService,
  ContainerResource,
  type PrepareContext,
} from './container';

export interface ConvexOptions {
  /**
   * The deployment's environment variables, on top of Convex Auth's signing keys
   * (`JWT_PRIVATE_KEY`, `JWKS`). Runs once every port is picked.
   */
  env?: () => Record<string, string>;
}

const IMAGE =
  'ghcr.io/convex/convex-backend:3d585751a2de8c9066dc3fc5ac18340c1ef48810';
const INSTANCE_NAME = 'stack';

/**
 * A self-hosted Convex backend, with its data inside the container. Its instance secret, admin key
 * and Convex Auth signing keys are new on every run.
 *
 * It listens on its host ports inside the container too: Convex Auth fetches the deployment's own
 * JWKS from its site URL, from inside the container, so that URL has to work there as well.
 */
export class Convex extends ContainerResource {
  private readonly instanceSecret = randomToken(32);
  #adminKey: string | undefined;

  constructor(
    name: string,
    readonly port: Port,
    readonly sitePort: Port,
    private readonly options: ConvexOptions = {},
  ) {
    super(name);
  }

  /** Where clients reach its functions (`CONVEX_URL`). */
  get url(): string {
    return `http://127.0.0.1:${this.port.value}`;
  }

  /** Where its HTTP actions are, and the issuer of its JWTs (`CONVEX_SITE_URL`). */
  get siteUrl(): string {
    return `http://127.0.0.1:${this.sitePort.value}`;
  }

  /** Lets the CLI push functions and set env vars, and lets `run` call internal functions. */
  get adminKey(): string {
    if (this.#adminKey === undefined) {
      throw new Error(
        "Convex's admin key isn't made until the stack starts: read it inside `env` functions",
      );
    }
    return this.#adminKey;
  }

  /** The env the Convex CLI needs to act on this deployment, e.g. `convex dev`. */
  cliEnv() {
    return {
      CONVEX_SELF_HOSTED_URL: this.url,
      CONVEX_SELF_HOSTED_ADMIN_KEY: this.adminKey,
    };
  }

  override async beforeStart(): Promise<void> {
    // the admin key is derived from the instance's name and secret by a tool in the image
    const output = await exec('docker', [
      'run',
      '--rm',
      '--entrypoint',
      './generate_key',
      IMAGE,
      INSTANCE_NAME,
      this.instanceSecret,
    ]);
    const key = output.split('\n').at(-1)?.trim();
    if (!key?.startsWith(`${INSTANCE_NAME}|`)) {
      throw new Error(`${this.name}: couldn't make an admin key`);
    }
    this.#adminKey = key;
  }

  compose(): ComposeService {
    const port = this.port.value;
    const sitePort = this.sitePort.value;
    return {
      image: IMAGE,
      // the image's own script always listens on 3210 and 3211
      entrypoint: [
        '/bin/bash',
        '-c',
        'mkdir -p "$TMPDIR" /convex/data/storage && exec ./convex-local-backend "$@"',
        'convex',
      ],
      command: [
        '--instance-name',
        INSTANCE_NAME,
        '--instance-secret',
        this.instanceSecret,
        '--port',
        String(port),
        '--site-proxy-port',
        String(sitePort),
        '--convex-origin',
        this.url,
        '--convex-site',
        this.siteUrl,
        '--disable-beacon',
        '--local-storage',
        '/convex/data/storage',
        '/convex/data/db.sqlite3',
      ],
      environment: { TMPDIR: '/convex/data/tmp' },
      ports: [
        { container: this.port, host: this.port },
        { container: this.sitePort, host: this.sitePort },
      ],
      healthcheck: {
        test: ['CMD', 'curl', '-sf', `http://127.0.0.1:${port}/version`],
        interval: '1s',
        timeout: '5s',
        retries: 60,
      },
    };
  }

  override async prepare({ log }: PrepareContext): Promise<void> {
    const { privateKey, publicKey } = await generateKeyPair('RS256', {
      extractable: true,
    });
    await this.setEnv({
      // the same format as @convex-dev/auth's CLI: the PEM on one line
      JWT_PRIVATE_KEY: (await exportPKCS8(privateKey))
        .trimEnd()
        .replace(/\n/g, ' '),
      JWKS: JSON.stringify({
        keys: [{ use: 'sig', ...(await exportJWK(publicKey)) }],
      }),
      ...this.options.env?.(),
    });
    log('set its environment variables and auth keys');
  }

  /** Sets environment variables on the deployment. */
  async setEnv(values: Record<string, string>): Promise<void> {
    await this.request('/api/update_environment_variables', {
      changes: Object.entries(values).map(([name, value]) => ({ name, value })),
    });
  }

  /**
   * Runs a function as an admin, internal ones included, e.g. `access/internal:grant`, and returns
   * its result. Arguments and results are plain JSON.
   */
  async run(
    path: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    return functionResult(
      path,
      await this.request('/api/function', { path, format: 'json', args }),
    );
  }

  /** Runs a public function as a client would: signed out, or as a user with their token. */
  async call(
    kind: 'query' | 'mutation' | 'action',
    path: string,
    args: Record<string, unknown> = {},
    token?: string,
  ): Promise<unknown> {
    return functionResult(
      path,
      await this.request(
        `/api/${kind}`,
        { path, format: 'json', args },
        token ? `Bearer ${token}` : null,
      ),
    );
  }

  describe(): string {
    return `${this.url} (HTTP actions ${this.siteUrl})`;
  }

  private async request(
    path: string,
    body: unknown,
    authorization: string | null = `Convex ${this.adminKey}`,
  ): Promise<unknown> {
    const response = await fetch(`${this.url}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    // a function that throws answers 560 with its error in the body
    if (!response.ok && response.status !== 560) {
      throw new Error(
        `${this.name}: ${path} answered ${response.status}: ${text}`,
      );
    }
    return text ? JSON.parse(text) : undefined;
  }
}

function functionResult(path: string, response: unknown): unknown {
  if (typeof response !== 'object' || response === null) {
    throw new Error(`${path}: unexpected response`);
  }
  if ('status' in response && response.status === 'success') {
    return 'value' in response ? response.value : undefined;
  }
  const message =
    'errorMessage' in response && typeof response.errorMessage === 'string'
      ? response.errorMessage
      : JSON.stringify(response);
  throw new Error(`${path} failed: ${message}`);
}
