using System.Text;

namespace PnDragHost;

public static class Names
{
    static readonly HashSet<string> Reserved = new(StringComparer.OrdinalIgnoreCase)
    { "CON","PRN","AUX","NUL","COM1","COM2","COM3","COM4","COM5","COM6","COM7","COM8","COM9","LPT1","LPT2","LPT3","LPT4","LPT5","LPT6","LPT7","LPT8","LPT9" };

    /// <summary>Make a name safe for the Windows shell without changing it when it is already valid.</summary>
    public static string Sanitize(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return "attachment";
        var sb = new StringBuilder(name.Length);
        foreach (char c in name)
            sb.Append(c < 32 || "<>:\"/\\|?*".IndexOf(c) >= 0 ? '_' : c);
        string s = sb.ToString().Trim().TrimEnd('.', ' ');
        if (s.Length == 0) s = "attachment";
        string stem = Path.GetFileNameWithoutExtension(s);
        if (Reserved.Contains(stem)) s = "_" + s;
        if (s.Length > 240)
        {
            string ext = Path.GetExtension(s);
            if (ext.Length > 20) ext = ext[..20];
            s = s[..(240 - ext.Length)] + ext;
        }
        return s;
    }

    /// <summary>"a.xlsx", "a.xlsx" -> "a.xlsx", "a (2).xlsx" (case-insensitive like NTFS).</summary>
    public static List<string> Dedupe(IEnumerable<string> names)
    {
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result = new List<string>();
        foreach (var raw in names)
        {
            string n = Sanitize(raw);
            string stem = Path.GetFileNameWithoutExtension(n), ext = Path.GetExtension(n);
            string cand = n; int i = 2;
            while (!used.Add(cand)) cand = $"{stem} ({i++}){ext}";
            result.Add(cand);
        }
        return result;
    }
}
