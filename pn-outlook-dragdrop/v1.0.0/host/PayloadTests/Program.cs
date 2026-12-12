// Cross-platform unit tests for the host's pure logic (payload parity with JS, filename safety/dedupe, staging store).
// The COM/OLE parts can only be tested on Windows: see PnDragHost.exe --selftest-explorer.
using System.Security.Cryptography;
using PnDragHost;

int fails = 0;
void Check(string name, bool ok, string extra = "") { Console.WriteLine((ok ? "PASS " : "FAIL ") + name + (ok ? "" : "  " + extra)); if (!ok) fails++; }
void Throws(string name, string code, Action a) { try { a(); Check(name, false, "no exception"); } catch (HostError e) { Check(name, e.Code == code, "got " + e.Code); } }

string expected = args.Length > 0 ? args[0] : "";
string h = Convert.ToHexString(SHA256.HashData(Payload.Generate(1000, 3000000))).ToLowerInvariant();
Check("payload SHA-256 equals the JavaScript generator's vector", h == expected, h + " vs " + expected);

Check("sanitize keeps valid names", Names.Sanitize("Q3 Report (final).xlsx") == "Q3 Report (final).xlsx");
Check("sanitize replaces illegal chars", Names.Sanitize("a:b*c?.pdf") == "a_b_c_.pdf");
Check("sanitize strips path separators", !Names.Sanitize("..\\..\\evil.exe").Contains('\\'));
Check("sanitize reserved device name", Names.Sanitize("CON.txt") == "_CON.txt");
Check("sanitize trailing dot/space", Names.Sanitize("name. ") == "name");
Check("sanitize empty", Names.Sanitize("  ") == "attachment");
Check("sanitize long name keeps extension and fits", Names.Sanitize(new string('a', 400) + ".xlsx").EndsWith(".xlsx") && Names.Sanitize(new string('a', 400) + ".xlsx").Length <= 240);
var d = Names.Dedupe(new[] { "a.xlsx", "A.XLSX", "a.xlsx", "b.pdf" });
Check("dedupe duplicates, case-insensitive", d.SequenceEqual(new[] { "a.xlsx", "A (2).XLSX", "a (3).xlsx", "b.pdf" }), string.Join("|", d));

var s = new Store();
var data = Payload.Generate(5, 100000);
s.Begin("x", "n.bin", "", data.Length);
s.Chunk("x", data[..60000]); s.Chunk("x", data[60000..]);
var it = s.End("x", Convert.ToHexString(SHA256.HashData(data)));
Check("store: chunked transfer verified by sha256", it.Complete && it.Data.SequenceEqual(data));
s.Begin("y", "n", "", 10);
Throws("store: end before all bytes", "size_mismatch", () => s.End("y", null));
s.Chunk("y", new byte[10]);
Throws("store: more bytes than announced", "size_mismatch", () => s.Chunk("y", new byte[1]));
Throws("store: wrong hash rejected", "hash_mismatch", () => s.End("y", new string('0', 64)));
Throws("store: hash failure removes item", "not_ready", () => s.Take(new[] { "y" }));
Throws("store: item over limit", "too_large", () => s.Begin("z", "n", "", Store.MaxItemBytes + 1));
Throws("store: unknown id (expired)", "unknown_id", () => s.Chunk("nope", new byte[1]));
s.Release("x"); Throws("store: released item not available", "not_ready", () => s.Take(new[] { "x" }));
for (int i = 0; i < 2; i++) s.Begin("big" + i, "n", "", 200L * 1024 * 1024);
Throws("store: total memory cap", "too_large", () => s.Begin("big2", "n", "", 200L * 1024 * 1024));
s.Clear(); Check("store: clear empties", s.Count == 0);

Console.WriteLine(fails == 0 ? "ALL PASSED" : fails + " FAILED");
return fails == 0 ? 0 : 1;
