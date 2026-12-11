using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace PnDragHost;

/// <summary>
/// Windows-only verification tools. Success criterion everywhere: bytes on disk in a real Explorer folder, compared by SHA-256.
///   --payload-hash SEED LEN      print SHA-256 of the deterministic payload (cross-check with JS)
///   --selftest-explorer [--mode virtual|hdrop] [--files N]
///        Test A: real OLE drag (DoDragDrop on our STA thread) from our own window, dropped into a real Explorer window,
///        driven with SendInput. Proves Explorer receives genuine files. Does NOT involve Chrome.
///   --e2e-chrome [--mode virtual|hdrop] [--files N] [--len BYTES] [--chrome PATH]
///        Test B: the handoff. Opens the extension's test page in real Chrome, presses the left button on a card in Chrome,
///        and drags to Explorer. Proves the browser-originated mouse gesture reaches the native drag.
///        Needs: extension loaded (chrome://extensions, Developer mode, Load unpacked) and install.ps1 already run.
/// </summary>
internal static class E2E
{
    public const string ExtensionId = "cendopiifdhkoeapjcfeemcdmnlnggip";

    public static int Run(string[] a)
    {
        try
        {
            string cmd = a[0];
            string Opt(string n, string d) { int i = Array.IndexOf(a, n); return i >= 0 && i + 1 < a.Length ? a[i + 1] : d; }
            switch (cmd)
            {
                case "--version": Console.WriteLine(Program.Version); return 0;
                case "--payload-hash":
                    Console.WriteLine(Convert.ToHexString(SHA256.HashData(Payload.Generate(uint.Parse(a[1]), int.Parse(a[2])))).ToLowerInvariant());
                    return 0;
                case "--selftest-explorer": return SelfTestExplorer(Opt("--mode", "virtual"), int.Parse(Opt("--files", "1")), int.Parse(Opt("--len", "3000000")));
                case "--e2e-chrome": return ChromeE2E(Opt("--mode", "virtual"), int.Parse(Opt("--files", "1")), int.Parse(Opt("--len", "3000000")), Opt("--chrome", ""), a.Contains("--dup"));
                default: Console.Error.WriteLine("unknown option " + cmd); return 2;
            }
        }
        catch (Exception ex) { Console.Error.WriteLine("FATAL: " + ex); return 3; }
    }

    // ------------------------------------------------------------------ shared helpers
    static string Hash(byte[] b) => Convert.ToHexString(SHA256.HashData(b)).ToLowerInvariant();

    static string NewDestFolder()
    {
        string root = Path.Combine(Path.GetTempPath(), "PnDragE2E-" + Guid.NewGuid().ToString("N")[..8]);
        string dest = Path.Combine(root, "dest");
        Directory.CreateDirectory(dest);
        return dest;
    }

    static IntPtr OpenExplorer(string folder, int x, int y, int w, int h)
    {
        string leaf = Path.GetFileName(folder);
        Process.Start(new ProcessStartInfo("explorer.exe", "\"" + folder + "\"") { UseShellExecute = true });
        var sw = Stopwatch.StartNew();
        while (sw.Elapsed < TimeSpan.FromSeconds(15))
        {
            IntPtr found = IntPtr.Zero;
            In.EnumWindows((h1, _) =>
            {
                var cls = new StringBuilder(64); In.GetClassName(h1, cls, 64);
                if (cls.ToString() != "CabinetWClass") return true;
                var t = new StringBuilder(512); In.GetWindowText(h1, t, 512);
                if (t.ToString().StartsWith(leaf, StringComparison.OrdinalIgnoreCase)) { found = h1; return false; }
                return true;
            }, IntPtr.Zero);
            if (found != IntPtr.Zero)
            {
                In.ShowWindow(found, 9); // SW_RESTORE
                In.SetWindowPos(found, new IntPtr(-1), x, y, w, h, 0x0040); // HWND_TOPMOST, SWP_SHOWWINDOW
                Thread.Sleep(700);
                return found;
            }
            Thread.Sleep(200);
        }
        throw new Exception("Explorer window for " + folder + " not found");
    }

    static (int x, int y) ExplorerDropPoint(IntPtr hwnd)
    {
        In.GetWindowRect(hwnd, out var r);
        return ((int)(r.Left + (r.Right - r.Left) * 0.65), (int)(r.Top + (r.Bottom - r.Top) * 0.72));
    }

    static void Foreground(IntPtr h)
    {
        In.keybd_event(0x12, 0, 0, 0); In.keybd_event(0x12, 0, 2, 0); // ALT tap lifts the foreground lock
        In.SetForegroundWindow(h);
    }

    static void MoveTo(int x, int y)
    {
        int vx = In.GetSystemMetrics(76), vy = In.GetSystemMetrics(77), vw = In.GetSystemMetrics(78), vh = In.GetSystemMetrics(79);
        var i = new In.INPUT { type = 0 };
        i.mi.dx = (int)(((long)(x - vx) * 65535) / Math.Max(1, vw - 1));
        i.mi.dy = (int)(((long)(y - vy) * 65535) / Math.Max(1, vh - 1));
        i.mi.dwFlags = 0x0001 | 0x8000 | 0x4000; // MOVE | ABSOLUTE | VIRTUALDESK
        In.SendInput(1, new[] { i }, Marshal.SizeOf<In.INPUT>());
    }
    static void Button(bool down)
    {
        var i = new In.INPUT { type = 0 };
        i.mi.dwFlags = down ? 0x0002u : 0x0004u;
        In.SendInput(1, new[] { i }, Marshal.SizeOf<In.INPUT>());
    }
    static void Key(ushort vk, bool down)
    {
        var i = new In.INPUT { type = 1 };
        i.ki.wVk = vk; i.ki.dwFlags = down ? 0u : 2u;
        In.SendInput(1, new[] { i }, Marshal.SizeOf<In.INPUT>());
    }
    static void Glide(int x0, int y0, int x1, int y1, int steps = 25, int delayMs = 20)
    {
        for (int s = 1; s <= steps; s++) { MoveTo(x0 + (x1 - x0) * s / steps, y0 + (y1 - y0) * s / steps); Thread.Sleep(delayMs); }
    }

    static (bool ok, List<object> rows) Verify(string dest, List<(string name, string sha, long len)> expected, int waitSec = 20)
    {
        var sw = Stopwatch.StartNew(); var rows = new List<object>(); bool all = false;
        while (sw.Elapsed < TimeSpan.FromSeconds(waitSec))
        {
            rows.Clear(); all = true;
            foreach (var e in expected)
            {
                string p = Path.Combine(dest, e.name);
                if (!File.Exists(p)) { rows.Add(new { e.name, found = false }); all = false; continue; }
                try
                {
                    var b = File.ReadAllBytes(p); string h = Hash(b);
                    bool ok = h == e.sha && b.Length == e.len;
                    rows.Add(new { e.name, found = true, bytes = b.Length, expectedBytes = e.len, sha256 = h, expectedSha256 = e.sha, match = ok });
                    if (!ok) all = false;
                }
                catch (IOException) { rows.Add(new { e.name, found = true, locked = true }); all = false; }
            }
            if (all) break;
            Thread.Sleep(300);
        }
        return (all, rows);
    }

    static int Report(string test, bool ok, object detail)
    {
        Console.WriteLine(JsonSerializer.Serialize(new { test, result = ok ? "PASS" : "FAIL", detail }, new JsonSerializerOptions { WriteIndented = true }));
        return ok ? 0 : 1;
    }

    // ------------------------------------------------------------------ Test A
    static int SelfTestExplorer(string mode, int files, int len)
    {
        string dest = NewDestFolder();
        var items = new List<DragItem>(); var expected = new List<(string, string, long)>();
        for (int i = 0; i < files; i++)
        {
            var data = Payload.Generate((uint)(1000 + i), len);
            string name = i % 2 == 0 ? $"Report {i + 1}.xlsx" : $"Doc {i + 1}.pdf";
            items.Add(new DragItem(name, data)); expected.Add((name, Hash(data), data.Length));
        }
        var engine = new DragEngine();
        IntPtr exp = OpenExplorer(dest, 520, 80, 900, 650);
        var (tx, ty) = ExplorerDropPoint(exp);

        using var src = new SourceWindow(40, 150, 300, 200);
        Thread.Sleep(400);
        int sx = 190, sy = 250;
        MoveTo(sx, sy); Thread.Sleep(200);
        Button(true); Thread.Sleep(150);                      // press inside OUR window (it takes mouse capture, like a browser page would)
        MoveTo(sx + 8, sy + 4); Thread.Sleep(60);
        var task = engine.StartDrag(items, mode == "hdrop" ? DragMode.HDrop : DragMode.Virtual); // a second thread steals capture
        Thread.Sleep(250);
        Glide(sx + 8, sy + 4, tx, ty);
        Thread.Sleep(500);
        Button(false);
        bool finished = task.Wait(TimeSpan.FromSeconds(30));
        var res = finished ? task.Result : null;
        var (ok, rows) = Verify(dest, expected);
        return Report("A: OLE drag from own window -> Explorer (" + mode + ", " + files + " file(s))", ok, new { dest, drag = res, files = rows });
    }

    // ------------------------------------------------------------------ Test B
    static int ChromeE2E(string mode, int files, int len, string chromePath, bool dup)
    {
        if (string.IsNullOrEmpty(chromePath))
        {
            foreach (var c in new[] {
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? "", @"Google\Chrome\Application\chrome.exe") })
                if (File.Exists(c)) { chromePath = c; break; }
        }
        if (!File.Exists(chromePath)) throw new Exception("chrome.exe not found; pass --chrome PATH");

        string dest = NewDestFolder();
        var expected = new List<(string, string, long)>();
        // The page generates the same payloads (lib/payload.js). Names mirror what the page uses; with --dup all share one name.
        var names = new List<string>();
        for (int i = 0; i < files; i++) names.Add(dup ? "Report.xlsx" : (i % 2 == 0 ? $"Report {i + 1}.xlsx" : $"Doc {i + 1}.pdf"));
        var deduped = Names.Dedupe(names);
        for (int i = 0; i < files; i++)
        {
            var data = Payload.Generate((uint)(1000 + i), len);
            expected.Add((deduped[i], Hash(data), data.Length));
        }
        IntPtr exp = OpenExplorer(dest, 720, 80, 800, 650);
        var (tx, ty) = ExplorerDropPoint(exp);

        string url = $"chrome-extension://{ExtensionId}/test/handoff.html?n={files}&len={len}&mode={mode}" + (dup ? "&dup=1" : "");
        Process.Start(new ProcessStartInfo(chromePath, $"--new-window --window-position=20,80 --window-size=640,600 \"{url}\"") { UseShellExecute = false });

        // Wait for the page to announce itself in its title: "PN-READY cx=<x> cy=<y> n=<k>"
        var sw = Stopwatch.StartNew(); IntPtr chrome = IntPtr.Zero; int cx = 0, cy = 0; string lastTitle = "";
        while (sw.Elapsed < TimeSpan.FromSeconds(40) && chrome == IntPtr.Zero)
        {
            In.EnumWindows((h, _) =>
            {
                var cls = new StringBuilder(64); In.GetClassName(h, cls, 64);
                if (cls.ToString() != "Chrome_WidgetWin_1") return true;
                var t = new StringBuilder(512); In.GetWindowText(h, t, 512);
                var s = t.ToString();
                if (s.Contains("PN-STAGE-FAILED")) lastTitle = s;
                var m = System.Text.RegularExpressions.Regex.Match(s, @"PN-READY cx=(-?\d+) cy=(-?\d+)");
                if (m.Success) { chrome = h; cx = int.Parse(m.Groups[1].Value); cy = int.Parse(m.Groups[2].Value); lastTitle = s; return false; }
                return true;
            }, IntPtr.Zero);
            Thread.Sleep(250);
        }
        if (chrome == IntPtr.Zero)
            return Report("B: Chrome handoff", false, new { error = "Test page never reported PN-READY (extension not loaded? host not registered? staging failed?)", lastTitle });

        Foreground(chrome); Thread.Sleep(600);
        if (files > 1) // multi-select: ctrl+click the other cards (cards laid out vertically, 80px apart; card 0 is dragged)
        {
            Key(0x11, true);
            for (int k = 1; k < files; k++) { MoveTo(cx, cy + 80 * k); Thread.Sleep(150); Button(true); Thread.Sleep(60); Button(false); Thread.Sleep(150); }
            Key(0x11, false); Thread.Sleep(200);
        }
        MoveTo(cx, cy); Thread.Sleep(250);
        Button(true); Thread.Sleep(200);
        Glide(cx, cy, cx + 10, cy + 6, 5, 25); // pointer moves past the 4 px threshold; page now asks the native host to start the drag
        Thread.Sleep(400);
        Glide(cx + 10, cy + 6, tx, ty, 30, 20);
        Thread.Sleep(600);
        Button(false);
        Thread.Sleep(1500);
        var finalTitle = new StringBuilder(512); In.GetWindowText(chrome, finalTitle, 512);
        var (ok, rows) = Verify(dest, expected);
        return Report($"B: Chrome-originated gesture -> native OLE drag -> Explorer ({mode}, {files} file(s))", ok, new { dest, pageTitleAfterDrop = finalTitle.ToString(), files = rows });
    }
}

internal static class In
{
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public UIntPtr extra; public uint pad1, pad2; }
    [StructLayout(LayoutKind.Explicit)] public struct INPUT
    {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public MOUSEINPUT mi;
        [FieldOffset(8)] public KEYBDINPUT ki;
    }
}

/// <summary>A tiny top-most window that takes mouse capture on button-down, like a browser's page does.</summary>
internal sealed class SourceWindow : IDisposable
{
    delegate IntPtr WndProc(IntPtr h, uint m, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WNDCLASS { public uint style; public WndProc lpfnWndProc; public int cbClsExtra, cbWndExtra; public IntPtr hInstance, hIcon, hCursor, hbrBackground; public string? lpszMenuName, lpszClassName; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassW(ref WNDCLASS c);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex, string cls, string title, uint style, int x, int y, int w, int h, IntPtr p, IntPtr m, IntPtr i, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr SetCapture(IntPtr h);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandleW(string? n);
    [DllImport("user32.dll")] static extern IntPtr LoadCursorW(IntPtr i, IntPtr n);

    readonly Thread _t; IntPtr _h; readonly ManualResetEventSlim _up = new(); WndProc? _proc;
    public SourceWindow(int x, int y, int w, int h)
    {
        _t = new Thread(() =>
        {
            _proc = (hh, m, ww, ll) =>
            {
                if (m == 0x0201) SetCapture(hh);       // WM_LBUTTONDOWN
                else if (m == 0x0202) ReleaseCapture(); // WM_LBUTTONUP
                return DefWindowProcW(hh, m, ww, ll);
            };
            var wc = new WNDCLASS { lpfnWndProc = _proc, hInstance = GetModuleHandleW(null), lpszClassName = "PnDragSrc", hbrBackground = (IntPtr)6, hCursor = LoadCursorW(IntPtr.Zero, (IntPtr)32512) };
            RegisterClassW(ref wc);
            _h = CreateWindowExW(0x8 | 0x80, "PnDragSrc", "PN drag source", 0x10000000 | 0x00C00000, x, y, w, h, IntPtr.Zero, IntPtr.Zero, wc.hInstance, IntPtr.Zero); // TOPMOST|TOOLWINDOW, VISIBLE|CAPTION
            _up.Set();
            while (W.GetMessageW(out var msg, IntPtr.Zero, 0, 0) > 0) { W.TranslateMessage(ref msg); W.DispatchMessageW(ref msg); }
        }) { IsBackground = true };
        _t.SetApartmentState(ApartmentState.STA);
        _t.Start(); _up.Wait();
    }
    public void Dispose() { PostMessageW(_h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
}
