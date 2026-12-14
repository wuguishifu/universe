import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { envFilesFor, findLeaks } from './guard';

describe('findLeaks', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'stack-guard-'));
    mkdirSync(join(root, 'apps/api'), { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const write = (file: string, contents: string) =>
    writeFileSync(join(root, file), contents);
  const check = (env: Record<string, string>) =>
    findLeaks({
      workspaceRoot: root,
      projectRoot: 'apps/api',
      target: 'serve',
      configuration: 'development',
      env,
    });

  it('passes when the stack sets every key in the env files', () => {
    write(
      'apps/api/.env.local',
      'REDIS_URL=redis://deployed\nAPI_TOKEN=deployed\n',
    );
    assert.deepEqual(
      check({ REDIS_URL: 'redis://local', API_TOKEN: 'local' }),
      [],
    );
  });

  it('reports keys the stack leaves out, per file', () => {
    write(
      'apps/api/.env.local',
      'REDIS_URL=redis://deployed\nS3_ENDPOINT=https://deployed\n',
    );
    write('.env.local', 'OTHER=1\n');
    assert.deepEqual(check({ REDIS_URL: 'redis://local' }), [
      { file: 'apps/api/.env.local', keys: ['S3_ENDPOINT'], reason: 'unset' },
      { file: '.env.local', keys: ['OTHER'], reason: 'unset' },
    ]);
  });

  it('ignores the root .env, which holds machine settings', () => {
    write('.env', 'WHISPER_MODELS_DIR=/models\n');
    assert.deepEqual(check({}), []);
  });

  it('reports values nx would drop for matching the root .env', () => {
    write('.env', 'ENVIRONMENT=development\n');
    write('apps/api/.env.local', 'ENVIRONMENT=production\n');
    assert.deepEqual(check({ ENVIRONMENT: 'development' }), [
      { file: 'apps/api/.env.local', keys: ['ENVIRONMENT'], reason: 'dropped' },
    ]);
  });

  it("doesn't report a dropped value when the file has the same one", () => {
    write('.env', 'ENVIRONMENT=development\n');
    write('apps/api/.env.local', 'ENVIRONMENT=development\n');
    assert.deepEqual(check({ ENVIRONMENT: 'development' }), []);
  });
});

describe('envFilesFor', () => {
  it("covers nx's task files and Next's development files, but not the root .env", () => {
    const files = envFilesFor({
      projectRoot: 'apps/web',
      target: 'serve',
      configuration: 'development',
    });
    for (const file of [
      'apps/web/.env.serve.development',
      'apps/web/.env.development.local',
      'apps/web/.env.local',
      'apps/web/.env',
      '.env.local',
    ]) {
      assert.ok(files.includes(file), file);
    }
    assert.ok(!files.includes('.env'));
  });
});
