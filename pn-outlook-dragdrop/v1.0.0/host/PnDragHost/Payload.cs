namespace PnDragHost;

/// <summary>
/// Deterministic test payload. MUST stay byte-identical to extension/lib/payload.js
/// (verified by tests/run-tests.sh via a SHA-256 vector).
/// First 4 bytes are the ZIP signature "PK\x03\x04" so it looks like an XLSX; the rest is xorshift32.
/// </summary>
public static class Payload
{
    public static byte[] Generate(uint seed, int length)
    {
        var b = new byte[length];
        uint x = seed == 0 ? 0x9E3779B9u : seed;
        for (int i = 0; i < length; i++)
        {
            x ^= x << 13; x ^= x >> 17; x ^= x << 5;
            b[i] = (byte)(x & 0xFF);
        }
        if (length >= 4) { b[0] = 0x50; b[1] = 0x4B; b[2] = 3; b[3] = 4; }
        return b;
    }
}
