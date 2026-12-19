import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { passwordCrypto } from '../convex/access/passwordHash.ts';

// Made by `new Scrypt().hash(PASSWORD)` from lucia 3.2.2, Convex Auth's default. The ligature and
// the combining accent check the NFKC normalization.
const PASSWORD = 'o\uFB03ce cafe\u0301 1234';
const LUCIA_HASH =
  '3b7f12f006b8ad6f04a2977b1f975b8d:c594fb2fd90a4742facb08f7b7a323df98793c99b812140e4ae6f1f40f2f57f269ab3dd26e9d4937ac78109e473f7006be6dba70e95877ea5e7606c54b7c9fb6';

describe('passwordCrypto', () => {
  it("accepts a hash made by Convex Auth's default hasher", async () => {
    assert.ok(await passwordCrypto.verifySecret(PASSWORD, LUCIA_HASH));
    assert.ok(!(await passwordCrypto.verifySecret('wrong', LUCIA_HASH)));
  });

  it('accepts its own hashes, in the same format, with a new salt each time', async () => {
    const a = await passwordCrypto.hashSecret(PASSWORD);
    const b = await passwordCrypto.hashSecret(PASSWORD);
    assert.match(a, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
    assert.notEqual(a, b);
    assert.ok(await passwordCrypto.verifySecret(PASSWORD, a));
  });

  it('rejects a malformed hash', async () => {
    for (const hash of ['', 'salt', 'salt:', ':key', `${LUCIA_HASH}:extra`]) {
      assert.equal(await passwordCrypto.verifySecret(PASSWORD, hash), false);
    }
  });
});
