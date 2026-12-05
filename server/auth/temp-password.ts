import { randomInt } from 'node:crypto';

// No look-alike characters (0/O, 1/l/I) so a password read aloud or copied by hand survives.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

/**
 * One-time temporary password for an Admin-created or Admin-reset account.
 * 20 chars from a 54-symbol alphabet (~115 bits) generated with crypto.randomInt, in
 * dash-separated groups of 5 for readability. It meets the 12-character policy and is
 * only ever shown to the Admin once; the user must replace it at first login.
 */
export function generateTemporaryPassword(): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g++) {
    let part = '';
    for (let i = 0; i < 5; i++) part += ALPHABET[randomInt(ALPHABET.length)];
    groups.push(part);
  }
  return groups.join('-');
}
