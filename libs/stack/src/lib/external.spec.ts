import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { External } from './external';

describe('External', () => {
  it('reads STACK_<key> and passes it as <key>', () => {
    const external = new External(
      'GEMINI_API_KEY',
      { for: 'AI clips' },
      { STACK_GEMINI_API_KEY: 'real', GEMINI_API_KEY: 'deployed' },
    );
    assert.equal(external.provided, true);
    assert.deepEqual(external.env(), { GEMINI_API_KEY: 'real' });
  });

  it('passes the placeholder, or an empty value, while unset', () => {
    const withPlaceholder = new External(
      'PLAID_CLIENT_ID',
      { for: 'linking', placeholder: 'unset' },
      { STACK_PLAID_CLIENT_ID: '' },
    );
    assert.equal(withPlaceholder.provided, false);
    assert.deepEqual(withPlaceholder.env(), { PLAID_CLIENT_ID: 'unset' });

    const empty = new External('GITHUB_TOKEN', { for: 'downloads' }, {});
    assert.deepEqual(empty.env(), { GITHUB_TOKEN: '' });

    const spaces = new External(
      'GITHUB_TOKEN',
      { for: 'downloads' },
      { STACK_GITHUB_TOKEN: '  ' },
    );
    assert.equal(spaces.provided, false);
  });

  it('reads another variable when told to', () => {
    const external = new External(
      'DISCORD_TOKEN',
      { for: 'a second bot', from: 'STACK_JANKBOT_WORKER_DISCORD_TOKEN' },
      { STACK_JANKBOT_WORKER_DISCORD_TOKEN: 'token' },
    );
    assert.equal(external.name, 'STACK_JANKBOT_WORKER_DISCORD_TOKEN');
    assert.deepEqual(external.env(), { DISCORD_TOKEN: 'token' });
  });
});
