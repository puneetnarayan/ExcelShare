using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using IDataObject = System.Runtime.InteropServices.ComTypes.IDataObject;

namespace PnDragHost;

public sealed record DragItem(string Name, byte[] Data);

public enum DragMode { Virtual, HDrop }

/// <summary>Read-only IStream over a byte[] (no copy). One instance per FILECONTENTS request.</summary>
[ClassInterface(ClassInterfaceType.None)]
internal sealed class MemStream : System.Runtime.InteropServices.ComTypes.IStream
{
    readonly byte[] _d; long _pos; readonly Action<int>? _onRead;
    public MemStream(byte[] d, Action<int>? onRead = null) { _d = d; _onRead = onRead; }
    public void Read(byte[] pv, int cb, IntPtr pcbRead)
    {
        int n = (int)Math.Max(0, Math.Min(cb, _d.Length - _pos));
        if (n > 0) Buffer.BlockCopy(_d, (int)_pos, pv, 0, n);
        _pos += n; _onRead?.Invoke(n);
        if (pcbRead != IntPtr.Zero) Marshal.WriteInt32(pcbRead, n);
    }
    public void Seek(long move, int origin, IntPtr newPos)
    {
        long p = origin switch { 0 => move, 1 => _pos + move, 2 => _d.Length + move, _ => throw new COMException("bad origin", W.STG_E_INVALIDFUNCTION) };
        if (p < 0) throw new COMException("neg seek", W.STG_E_INVALIDFUNCTION);
        _pos = p;
        if (newPos != IntPtr.Zero) Marshal.WriteInt64(newPos, _pos);
    }
    public void Stat(out STATSTG s, int flag) { s = new STATSTG { type = 2, cbSize = _d.Length, grfMode = 0 }; }
    public void Clone(out System.Runtime.InteropServices.ComTypes.IStream ppstm) { ppstm = new MemStream(_d, _onRead) { _pos = _pos }; }
    public void Write(byte[] pv, int cb, IntPtr pcbWritten) => throw new COMException("read-only", W.STG_E_INVALIDFUNCTION);
    public void SetSize(long n) => throw new COMException("read-only", W.STG_E_INVALIDFUNCTION);
    public void CopyTo(System.Runtime.InteropServices.ComTypes.IStream dest, long cb, IntPtr r, IntPtr w) => throw new COMException("not impl", W.E_NOTIMPL);
    public void Commit(int f) { }
    public void Revert() { }
    public void LockRegion(long o, long c, int t) => throw new COMException("not impl", W.E_NOTIMPL);
    public void UnlockRegion(long o, long c, int t) => throw new COMException("not impl", W.E_NOTIMPL);
}

[ClassInterface(ClassInterfaceType.None)]
internal sealed class FormatEnum : IEnumFORMATETC
{
    readonly FORMATETC[] _f; int _i;
    public FormatEnum(FORMATETC[] f, int i = 0) { _f = f; _i = i; }
    public int Next(int celt, FORMATETC[] rgelt, int[] fetched)
    {
        int n = 0;
        while (n < celt && _i < _f.Length) rgelt[n++] = _f[_i++];
        if (fetched != null && fetched.Length > 0) fetched[0] = n;
        return n == celt ? W.S_OK : 1; // S_FALSE
    }
    public int Skip(int celt) { _i += celt; return _i <= _f.Length ? W.S_OK : 1; }
    public int Reset() { _i = 0; return W.S_OK; }
    public void Clone(out IEnumFORMATETC e) { e = new FormatEnum(_f, _i); }
}

/// <summary>
/// IDataObject offering real files to the Windows shell.
/// Virtual: CFSTR_FILEDESCRIPTORW + CFSTR_FILECONTENTS (TYMED_ISTREAM) - nothing is written to disk by us.
/// HDrop:   CF_HDROP of temp files (written at construction, deleted by Dispose) - approach C, for comparison.
/// </summary>
[ClassInterface(ClassInterfaceType.None)]
internal sealed class FileDataObject : IDataObject, IDisposable
{
    public static readonly short CfFileGroupDescriptorW = (short)W.RegisterClipboardFormatW("FileGroupDescriptorW");
    public static readonly short CfFileContents = (short)W.RegisterClipboardFormatW("FileContents");
    public static readonly short CfPreferredDropEffect = (short)W.RegisterClipboardFormatW("Preferred DropEffect");
    public static readonly short CfPerformedDropEffect = (short)W.RegisterClipboardFormatW("Performed DropEffect");
    const short CF_HDROP = 15;

    readonly DragItem[] _items; readonly DragMode _mode; string? _tempDir; List<string>? _paths;
    public long ContentReads; public long ContentBytes; public int GetDataCalls; public int PerformedEffect = -1;
    public readonly List<string> Log = new();

    public FileDataObject(IReadOnlyList<DragItem> items, DragMode mode)
    {
        _items = items.ToArray(); _mode = mode;
        if (mode == DragMode.HDrop) WriteTempFiles();
    }

    void WriteTempFiles()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "PnDragHost-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_tempDir);
        _paths = new();
        foreach (var it in _items) { var p = Path.Combine(_tempDir, it.Name); File.WriteAllBytes(p, it.Data); _paths.Add(p); }
    }

    public void Dispose()
    {
        if (_tempDir != null) { try { Directory.Delete(_tempDir, true); } catch { } _tempDir = null; }
    }

    static FORMATETC Fmt(short cf, TYMED t, int lindex = -1) => new() { cfFormat = cf, dwAspect = DVASPECT.DVASPECT_CONTENT, lindex = lindex, ptd = IntPtr.Zero, tymed = t };

    FORMATETC[] Formats()
    {
        var l = new List<FORMATETC>();
        if (_mode == DragMode.Virtual)
        {
            l.Add(Fmt(CfFileGroupDescriptorW, TYMED.TYMED_HGLOBAL));
            for (int i = 0; i < _items.Length; i++) l.Add(Fmt(CfFileContents, TYMED.TYMED_ISTREAM, i));
        }
        else l.Add(Fmt(CF_HDROP, TYMED.TYMED_HGLOBAL));
        l.Add(Fmt(CfPreferredDropEffect, TYMED.TYMED_HGLOBAL));
        return l.ToArray();
    }

    byte[] BuildDescriptors()
    {
        const int size = 592;
        var b = new byte[4 + size * _items.Length];
        BitConverter.GetBytes(_items.Length).CopyTo(b, 0);
        for (int i = 0; i < _items.Length; i++)
        {
            int o = 4 + i * size;
            const uint FD_FILESIZE = 0x40, FD_PROGRESSUI = 0x4000, FD_ATTRIBUTES = 0x4;
            BitConverter.GetBytes(FD_FILESIZE | FD_PROGRESSUI | FD_ATTRIBUTES).CopyTo(b, o);       // dwFlags
            BitConverter.GetBytes(0x80u).CopyTo(b, o + 36);                                          // FILE_ATTRIBUTE_NORMAL
            long len = _items[i].Data.LongLength;
            BitConverter.GetBytes((uint)(len >> 32)).CopyTo(b, o + 64);                              // nFileSizeHigh
            BitConverter.GetBytes((uint)(len & 0xFFFFFFFF)).CopyTo(b, o + 68);                       // nFileSizeLow
            Encoding.Unicode.GetBytes(_items[i].Name).CopyTo(b, o + 72);                             // cFileName[260]
        }
        return b;
    }

    byte[] BuildDropFiles()
    {
        var sb = new StringBuilder();
        foreach (var p in _paths!) sb.Append(p).Append('\0');
        sb.Append('\0');
        var str = Encoding.Unicode.GetBytes(sb.ToString());
        var b = new byte[20 + str.Length];
        BitConverter.GetBytes(20).CopyTo(b, 0);   // pFiles
        BitConverter.GetBytes(1).CopyTo(b, 16);   // fWide
        str.CopyTo(b, 20);
        return b;
    }

    public void GetData(ref FORMATETC f, out STGMEDIUM m)
    {
        GetDataCalls++;
        m = default;
        short cf = f.cfFormat;
        if (_mode == DragMode.Virtual && cf == CfFileGroupDescriptorW && (f.tymed & TYMED.TYMED_HGLOBAL) != 0)
        { m.tymed = TYMED.TYMED_HGLOBAL; m.unionmember = W.AllocGlobal(BuildDescriptors()); return; }

        if (_mode == DragMode.Virtual && cf == CfFileContents)
        {
            if ((f.tymed & TYMED.TYMED_ISTREAM) == 0) throw new COMException("tymed", W.DV_E_TYMED);
            int idx = f.lindex;
            if (idx < 0 || idx >= _items.Length) throw new COMException("lindex", W.DV_E_LINDEX);
            Interlocked.Increment(ref ContentReads);
            var s = new MemStream(_items[idx].Data, n => Interlocked.Add(ref ContentBytes, n));
            m.tymed = TYMED.TYMED_ISTREAM;
            m.unionmember = Marshal.GetComInterfaceForObject(s, typeof(System.Runtime.InteropServices.ComTypes.IStream));
            return;
        }
        if (_mode == DragMode.HDrop && cf == CF_HDROP && (f.tymed & TYMED.TYMED_HGLOBAL) != 0)
        { m.tymed = TYMED.TYMED_HGLOBAL; m.unionmember = W.AllocGlobal(BuildDropFiles()); return; }

        if (cf == CfPreferredDropEffect && (f.tymed & TYMED.TYMED_HGLOBAL) != 0)
        { m.tymed = TYMED.TYMED_HGLOBAL; m.unionmember = W.AllocGlobal(BitConverter.GetBytes(W.DROPEFFECT_COPY)); return; }

        throw new COMException("format", W.DV_E_FORMATETC);
    }

    public void GetDataHere(ref FORMATETC f, ref STGMEDIUM m) => throw new COMException("not impl", W.E_NOTIMPL);

    public int QueryGetData(ref FORMATETC f)
    {
        short cf = f.cfFormat;
        if (f.dwAspect != DVASPECT.DVASPECT_CONTENT) return W.DV_E_FORMATETC;
        if (_mode == DragMode.Virtual && cf == CfFileGroupDescriptorW) return (f.tymed & TYMED.TYMED_HGLOBAL) != 0 ? W.S_OK : W.DV_E_TYMED;
        if (_mode == DragMode.Virtual && cf == CfFileContents) return (f.tymed & TYMED.TYMED_ISTREAM) != 0 ? W.S_OK : W.DV_E_TYMED;
        if (_mode == DragMode.HDrop && cf == CF_HDROP) return (f.tymed & TYMED.TYMED_HGLOBAL) != 0 ? W.S_OK : W.DV_E_TYMED;
        if (cf == CfPreferredDropEffect) return W.S_OK;
        return W.DV_E_FORMATETC;
    }

    public int GetCanonicalFormatEtc(ref FORMATETC i, out FORMATETC o) { o = i; o.ptd = IntPtr.Zero; return W.DATA_S_SAMEFORMATETC; }

    public void SetData(ref FORMATETC f, ref STGMEDIUM m, bool release)
    {
        // The shell reports "Performed DropEffect" after a drop. Record it (diagnostics) and accept.
        try
        {
            if (f.cfFormat == CfPerformedDropEffect && m.tymed == TYMED.TYMED_HGLOBAL && m.unionmember != IntPtr.Zero)
            {
                IntPtr p = W.GlobalLock(m.unionmember);
                if (p != IntPtr.Zero) { PerformedEffect = Marshal.ReadInt32(p); W.GlobalUnlock(m.unionmember); }
            }
        }
        catch { }
        if (release) W.ReleaseStgMedium(ref m);
    }

    public IEnumFORMATETC EnumFormatEtc(DATADIR d)
    {
        if (d != DATADIR.DATADIR_GET) throw new COMException("not impl", W.E_NOTIMPL);
        return new FormatEnum(Formats());
    }

    public int DAdvise(ref FORMATETC f, ADVF a, IAdviseSink s, out int c) { c = 0; return W.OLE_E_ADVISENOTSUPPORTED; }
    public void DUnadvise(int c) => throw new COMException("no advise", W.OLE_E_ADVISENOTSUPPORTED);
    public int EnumDAdvise(out IEnumSTATDATA e) { e = null!; return W.OLE_E_ADVISENOTSUPPORTED; }
}
