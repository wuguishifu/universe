import { scrypt } from 'hash-wasm';

/**
 * How passwords are hashed and checked (auth.ts). Convex Auth does both inside a mutation, which
 * gets one second of CPU. Its default, Lucia's scrypt, is plain JavaScript and can't finish in that
 * on Convex, so this runs the same scrypt as WebAssembly.
 *
 * The output is identical to Lucia's, so hashes made by either one verify with the other. Changing
 * the parameters, the normalization or the format locks out everyone with a stored password.
 */
export const passwordCrypto = {
  async hashSecret(password: string): Promise<string> {
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    return `${salt}:${await deriveKey(password, salt)}`;
  },

  async verifySecret(password: string, hash: string): Promise<boolean> {
    const [salt, key, ...rest] = hash.split(':');
    if (!salt || !key || rest.length > 0) return false;
    return constantTimeEqual(await deriveKey(password, salt), key);
  },
};

/** `salt` is used as its hex text, not the bytes it encodes, because Lucia does. */
async function deriveKey(password: string, salt: string): Promise<string> {
  return await scrypt({
    password: password.normalize('NFKC'),
    salt,
    costFactor: 16384,
    blockSize: 16,
    parallelism: 1,
    hashLength: 64,
    outputType: 'hex',
  });
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

/** Looks at every character whatever differs, so timing doesn't tell how much of a key matched. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}
