using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace PnDragHost;

public static class Program
{
    public const string Version = "1.0.0";
    static readonly object OutLock = new();
    static Stream? _out;
    static readonly Store Store = new();
    static DragEngine? _engine;

    public static int Main(string[] args)
    {
        if (args.Length > 0 && args[0].StartsWith("--"))
            return E2E.Run(args);
        // Chrome starts native hosts with the extension origin as the first argument (chrome-extension://<id>/).
        return RunNativeMessaging();
    }

    // ---- Native messaging framing: 4-byte little-endian length + UTF-8 JSON ----
    static JsonObject? ReadMessage(Stream input)
    {
        var lenBuf = new byte[4];
        if (!ReadFully(input, lenBuf, 4)) return null;
        int len = BitConverter.ToInt32(lenBuf, 0);
        if (len <= 0 || len > 64 * 1024 * 1024) throw new InvalidDataException("bad message length " + len);
        var buf = new byte[len];
        if (!ReadFully(input, buf, len)) return null;
        return JsonNode.Parse(buf) as JsonObject;
    }

    static bool ReadFully(Stream s, byte[] b, int n)
    {
        int o = 0;
        while (o < n) { int r = s.Read(b, o, n - o); if (r <= 0) return false; o += r; }
        return true;
    }

    static void Send(JsonObject msg)
    {
        var bytes = Encoding.UTF8.GetBytes(msg.ToJsonString());
        if (bytes.Length > 1024 * 1024) { bytes = Encoding.UTF8.GetBytes("{\"type\":\"error\",\"code\":\"reply_too_large\"}"); } // Chrome limit host->browser: 1 MB
        lock (OutLock)
        {
            _out!.Write(BitConverter.GetBytes(bytes.Length), 0, 4);
            _out.Write(bytes, 0, bytes.Length);
            _out.Flush();
        }
    }

    static void Reply(string type, string? reqId, Action<JsonObject>? fill = null)
    {
        var o = new JsonObject { ["type"] = type };
        if (reqId != null) o["req"] = reqId;
        fill?.Invoke(o);
        Send(o);
    }

    static int RunNativeMessaging()
    {
        _out = Console.OpenStandardOutput();
        var input = Console.OpenStandardInput();
        SweepStaleTempDirs();
        _engine = new DragEngine();
        try
        {
            while (true)
            {
                JsonObject? m;
                try { m = ReadMessage(input); }
                catch (Exception ex) { Reply("error", null, o => { o["code"] = "bad_frame"; o["message"] = ex.Message; }); break; }
                if (m == null) break; // Chrome closed the pipe: exit, staged memory is discarded with the process
                string? req = m["req"]?.GetValue<string>();
                try { Handle(m, req); }
                catch (HostError he) { Reply("error", req, o => { o["code"] = he.Code; o["message"] = he.Message; o["id"] = m["id"]?.DeepClone(); }); }
                catch (Exception ex) { Reply("error", req, o => { o["code"] = "internal"; o["message"] = ex.GetType().Name + ": " + ex.Message; }); }
            }
        }
        finally { Store.Clear(); _engine.Shutdown(); }
        return 0;
    }

    /// <summary>Remove temp folders left by a crashed/killed helper (older than 1 hour).</summary>
    static void SweepStaleTempDirs()
    {
        try
        {
            foreach (var d in Directory.GetDirectories(Path.GetTempPath(), "PnDragHost-*"))
                if (Directory.GetCreationTimeUtc(d) < DateTime.UtcNow.AddHours(-1)) try { Directory.Delete(d, true); } catch { }
        }
        catch { }
    }

    static void Handle(JsonObject m, string? req)
    {
        string type = m["type"]?.GetValue<string>() ?? "";
        switch (type)
        {
            case "hello":
                Reply("hello", req, o => { o["ok"] = true; o["version"] = Version; o["pid"] = Environment.ProcessId; o["maxItemBytes"] = Store.MaxItemBytes; o["maxTotalBytes"] = Store.MaxTotalBytes; });
                break;
            case "stage.begin":
                Store.Begin(Str(m, "id"), Str(m, "name"), m["mime"]?.GetValue<string>() ?? "", m["size"]!.GetValue<long>());
                Reply("stage.ready", req, o => o["id"] = Str(m, "id"));
                break;
            case "stage.chunk":
                Store.Chunk(Str(m, "id"), Convert.FromBase64String(Str(m, "data")));
                if (req != null) Reply("stage.ack", req, o => o["id"] = Str(m, "id"));
                break;
            case "stage.end":
                var it = Store.End(Str(m, "id"), m["sha256"]?.GetValue<string>());
                Reply("staged", req, o => { o["id"] = it.Id; o["size"] = it.Size; });
                break;
            case "release": Store.Release(Str(m, "id")); Reply("released", req); break;
            case "clear": Store.Clear(); Reply("cleared", req); break;
            case "drag.start":
            {
                var ids = m["ids"]!.AsArray().Select(n => n!.GetValue<string>()).ToList();
                if (ids.Count == 0) throw new HostError("bad_request", "no ids");
                var staged = Store.Take(ids);
                var names = Names.Dedupe(staged.Select(s => s.Name));
                var items = staged.Select((s, i) => new DragItem(names[i], s.Data)).ToList();
                var mode = (m["mode"]?.GetValue<string>() ?? "virtual") == "hdrop" ? DragMode.HDrop : DragMode.Virtual;
                // Do not block the reader: the result is sent when the OLE loop ends.
                _engine!.StartDrag(items, mode).ContinueWith(t =>
                {
                    var r = t.Result;
                    Reply("drag.result", req, o =>
                    {
                        o["status"] = r.Status; o["hr"] = r.Hr; o["effect"] = r.Effect; o["ms"] = r.ElapsedMs;
                        o["contentReads"] = r.ContentReads; o["contentBytes"] = r.ContentBytes; o["performedEffect"] = r.PerformedEffect;
                        o["names"] = new JsonArray(names.Select(n => (JsonNode)n).ToArray());
                        if (r.Detail != null) o["detail"] = r.Detail;
                    });
                });
                break;
            }
            default: throw new HostError("bad_request", "unknown type '" + type + "'");
        }
    }

    static string Str(JsonObject m, string k) => m[k]?.GetValue<string>() ?? throw new HostError("bad_request", "missing " + k);
}
