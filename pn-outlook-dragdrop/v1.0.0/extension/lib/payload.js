// Deterministic test payload. MUST match host/PnDragHost/Payload.cs byte for byte (tests/run-tests.sh checks a SHA-256 vector).
(function (root) {
  function generate(seed, length) {
    const b = new Uint8Array(length);
    let x = (seed >>> 0) || 0x9E3779B9;
    for (let i = 0; i < length; i++) {
      x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      b[i] = x & 0xFF;
    }
    if (length >= 4) { b[0] = 0x50; b[1] = 0x4B; b[2] = 3; b[3] = 4; }
    return b;
  }
  const api = { generate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PnPayload = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
