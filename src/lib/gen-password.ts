// No look-alike characters (0/O, 1/l/I), so a password read aloud or copied by hand survives.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

/** A random password like "Kq7Rn-Zx3Vb-Hm9Tp-Wd4Fs" (20 characters in groups of 5), made with the browser's secure random source. */
export function generatePassword(): string {
  const bytes = new Uint32Array(20);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]!);
  return [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-');
}
