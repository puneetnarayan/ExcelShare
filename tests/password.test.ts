import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, verifyPassword } from '../server/auth/password.js';

describe('password hashing', () => {
  it('hashes with a random salt and verifies the right password only', async () => {
    const a = await hashPassword('correct horse battery staple');
    const b = await hashPassword('correct horse battery staple');
    expect(a).not.toEqual(b);
    expect(a.startsWith('scrypt$')).toBe(true);
    expect(a).not.toContain('correct horse');
    expect(await verifyPassword('correct horse battery staple', a)).toBe(true);
    expect(await verifyPassword('wrong password', a)).toBe(false);
  });

  it('rejects malformed, forged or oversized-parameter hashes without throwing', async () => {
    expect(await verifyPassword('x', 'plaintext')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$1$1$1$AA$')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$1073741824$8$1$AAAA$AAAA')).toBe(false);
  });

  it('flags hashes made with different parameters for rehash', async () => {
    expect(needsRehash(await hashPassword('abc'))).toBe(false);
    expect(needsRehash('scrypt$16384$8$1$AAAA$AAAA')).toBe(true);
    expect(needsRehash('garbage')).toBe(true);
  });
});
