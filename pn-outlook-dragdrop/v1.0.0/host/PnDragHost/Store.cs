using System.Security.Cryptography;

namespace PnDragHost;

public sealed class StagedItem
{
    public string Id = ""; public string Name = ""; public string Mime = "";
    public long Size; public byte[] Data = Array.Empty<byte>(); public long Received; public bool Complete;
    public DateTime Expires;
}

/// <summary>In-memory staging of attachment bytes. Nothing is written to disk. Entries expire; the sweep timer only runs while something is staged.</summary>
public sealed class Store
{
    public const long MaxItemBytes = 256L * 1024 * 1024;
    public const long MaxTotalBytes = 512L * 1024 * 1024;
    public static readonly TimeSpan Ttl = TimeSpan.FromMinutes(10);

    readonly Dictionary<string, StagedItem> _items = new();
    readonly object _lock = new();
    System.Threading.Timer? _timer;

    long Total() => _items.Values.Sum(i => i.Size);

    public void Begin(string id, string name, string mime, long size)
    {
        if (string.IsNullOrEmpty(id)) throw new HostError("bad_request", "missing id");
        if (size < 0 || size > MaxItemBytes) throw new HostError("too_large", $"Attachment is {size} bytes; limit is {MaxItemBytes}");
        lock (_lock)
        {
            _items.Remove(id);
            if (Total() + size > MaxTotalBytes) throw new HostError("too_large", "Total staged data would exceed the memory limit");
            _items[id] = new StagedItem { Id = id, Name = name, Mime = mime, Size = size, Data = new byte[size], Expires = DateTime.UtcNow + Ttl };
            _timer ??= new System.Threading.Timer(_ => Sweep(), null, TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(1));
        }
    }

    public void Chunk(string id, byte[] bytes)
    {
        lock (_lock)
        {
            if (!_items.TryGetValue(id, out var it)) throw new HostError("unknown_id", "No such staged attachment (expired?)");
            if (it.Received + bytes.Length > it.Size) throw new HostError("size_mismatch", "More data than announced");
            Buffer.BlockCopy(bytes, 0, it.Data, (int)it.Received, bytes.Length);
            it.Received += bytes.Length;
        }
    }

    public StagedItem End(string id, string? sha256)
    {
        lock (_lock)
        {
            if (!_items.TryGetValue(id, out var it)) throw new HostError("unknown_id", "No such staged attachment");
            if (it.Received != it.Size) throw new HostError("size_mismatch", $"Received {it.Received} of {it.Size} bytes");
            if (!string.IsNullOrEmpty(sha256))
            {
                string h = Convert.ToHexString(SHA256.HashData(it.Data));
                if (!h.Equals(sha256, StringComparison.OrdinalIgnoreCase)) { _items.Remove(id); throw new HostError("hash_mismatch", "SHA-256 mismatch after transfer"); }
            }
            it.Complete = true; it.Expires = DateTime.UtcNow + Ttl;
            return it;
        }
    }

    public List<StagedItem> Take(IEnumerable<string> ids)
    {
        lock (_lock)
        {
            var list = new List<StagedItem>();
            foreach (var id in ids)
            {
                if (!_items.TryGetValue(id, out var it) || !it.Complete) throw new HostError("not_ready", $"Attachment '{id}' is not staged (expired or incomplete)");
                list.Add(it);
            }
            return list;
        }
    }

    public void Release(string id) { lock (_lock) { _items.Remove(id); StopIfEmpty(); } }
    public void Clear() { lock (_lock) { _items.Clear(); StopIfEmpty(); } }
    public int Count { get { lock (_lock) return _items.Count; } }

    void Sweep()
    {
        lock (_lock)
        {
            var now = DateTime.UtcNow;
            foreach (var k in _items.Where(kv => kv.Value.Expires <= now).Select(kv => kv.Key).ToList()) _items.Remove(k);
            StopIfEmpty();
        }
    }
    void StopIfEmpty() { if (_items.Count == 0) { _timer?.Dispose(); _timer = null; } }
}

public sealed class HostError : Exception
{
    public string Code { get; }
    public HostError(string code, string msg) : base(msg) { Code = code; }
}
