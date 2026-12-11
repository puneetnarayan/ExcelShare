using System.Diagnostics;
using System.Runtime.InteropServices;

namespace PnDragHost;

public sealed record DragResult(string Status, int Hr, int Effect, long ElapsedMs, long ContentReads, long ContentBytes, int PerformedEffect, string? Detail);

[ClassInterface(ClassInterfaceType.None)]
internal sealed class DropSource : IDropSource
{
    public volatile bool EverSawButtonDown;
    public int QueryContinueDrag(bool esc, uint keys)
    {
        if (esc) return W.DRAGDROP_S_CANCEL;
        if ((keys & W.MK_LBUTTON) == 0) return W.DRAGDROP_S_DROP;
        EverSawButtonDown = true;
        return W.S_OK;
    }
    public int GiveFeedback(uint effect) => W.DRAGDROP_S_USEDEFAULTCURSORS;
}

/// <summary>
/// One long-lived STA thread with a message loop. DoDragDrop runs on it, and it keeps pumping afterwards
/// because Explorer may pull FILECONTENTS from our IDataObject after DoDragDrop has returned (async copy).
/// </summary>
public sealed class DragEngine
{
    readonly Thread _thread;
    readonly Queue<Action> _q = new();
    readonly List<(FileDataObject obj, DateTime until)> _lingering = new();
    readonly List<System.Threading.Timer> _timers = new();
    uint _tid; readonly ManualResetEventSlim _ready = new();
    public static readonly TimeSpan Linger = TimeSpan.FromMinutes(10); // web targets may read the temp file lazily after the drop
    const uint WM_CLEANUP = W.WM_APP + 1;

    public DragEngine()
    {
        _thread = new Thread(Run) { IsBackground = true, Name = "PnDragSta" };
        _thread.SetApartmentState(ApartmentState.STA);
        _thread.Start();
        _ready.Wait();
    }

    void Run()
    {
        W.OleInitialize(IntPtr.Zero);
        _tid = W.GetCurrentThreadId();
        W.PeekMessageW(out _, IntPtr.Zero, 0, 0, 0); // force message queue creation
        _ready.Set();
        while (W.GetMessageW(out var m, IntPtr.Zero, 0, 0) > 0)
        {
            if (m.message == W.WM_APP)
            {
                Action? a; lock (_q) a = _q.Count > 0 ? _q.Dequeue() : null;
                try { a?.Invoke(); } catch { }
                continue;
            }
            if (m.message == WM_CLEANUP) { Sweep(); continue; }
            W.TranslateMessage(ref m); W.DispatchMessageW(ref m);
        }
        foreach (var l in _lingering) l.obj.Dispose();
        W.OleUninitialize();
    }

    void Sweep()
    {
        var now = DateTime.UtcNow;
        for (int i = _lingering.Count - 1; i >= 0; i--)
            if (_lingering[i].until <= now) { _lingering[i].obj.Dispose(); _lingering.RemoveAt(i); }
        if (_lingering.Count == 0) { foreach (var t in _timers) t.Dispose(); _timers.Clear(); }
    }

    void Post(Action a) { lock (_q) _q.Enqueue(a); W.PostThreadMessageW(_tid, W.WM_APP, IntPtr.Zero, IntPtr.Zero); }

    public void Shutdown() => W.PostThreadMessageW(_tid, W.WM_QUIT, IntPtr.Zero, IntPtr.Zero);

    /// <summary>Cancel any drag in progress by posting nothing: OLE ends the loop when the button goes up or Esc.</summary>
    public Task<DragResult> StartDrag(IReadOnlyList<DragItem> items, DragMode mode)
    {
        var tcs = new TaskCompletionSource<DragResult>();
        Post(() =>
        {
            var sw = Stopwatch.StartNew();
            if ((W.GetAsyncKeyState(W.VK_LBUTTON) & 0x8000) == 0)
            {
                tcs.SetResult(new("button_not_down", 0, 0, 0, 0, 0, -1, "Left mouse button was already released when the native drag was requested"));
                return;
            }
            FileDataObject? obj = null;
            try
            {
                obj = new FileDataObject(items, mode);
                var src = new DropSource();
                int hr = W.DoDragDrop(obj, src, W.DROPEFFECT_COPY, out int effect);
                sw.Stop();
                string status = hr == W.DRAGDROP_S_DROP ? (effect != 0 ? "dropped" : "dropped_rejected")
                              : hr == W.DRAGDROP_S_CANCEL ? "cancelled" : "error";
                tcs.SetResult(new(status, hr, effect, sw.ElapsedMilliseconds, obj.ContentReads, obj.ContentBytes, obj.PerformedEffect, null));
                _lingering.Add((obj, DateTime.UtcNow + Linger));
                var t = new System.Threading.Timer(_ => W.PostThreadMessageW(_tid, WM_CLEANUP, IntPtr.Zero, IntPtr.Zero), null, Linger + TimeSpan.FromSeconds(1), Timeout.InfiniteTimeSpan);
                _timers.Add(t);
                obj = null;
            }
            catch (Exception ex)
            {
                tcs.TrySetResult(new("error", ex.HResult, 0, sw.ElapsedMilliseconds, 0, 0, -1, ex.GetType().Name + ": " + ex.Message));
            }
            finally { obj?.Dispose(); }
        });
        return tcs.Task;
    }
}
