# Test results — 1.0.0

## Executed (Linux container, 2026-12-11)
| Test | Result |
|---|---|
| `node --test tests/unit.test.js` — Content-Disposition parsing (plain/quoted/RFC 5987/escaped), id/URL substitution, card-name matching incl. duplicates, base64 chunk round-trip, payload determinism | 6/6 pass |
| `dotnet run --project host/PayloadTests` — C# payload SHA-256 equals JS vector; filename sanitising; duplicate-name dedupe; staging store: chunked transfer + hash verification, size mismatch, hash mismatch, limits, release, memory cap | 19/19 pass |
| `dotnet publish -r win-x64 --self-contained` | builds, 35 MB single-file exe (only compile-checked; **never run**) |

## NOT executed — requires Windows 11 + Chrome (all status: UNVERIFIED)
Run `scripts\run-e2e.ps1`; it writes `e2e-results.json`. Pass = file present in the Explorer folder with the right
name **and** SHA-256 equal to the source.

| Your required test | Covered by | Status |
|---|---|---|
| Explorer receives a real file from a native OLE drag | A1 | not run |
| One XLSX (ZIP signature payload named `Report 1.xlsx`) | A1, B1 | not run |
| One PDF | the generator names odd-index files `.pdf`; use `--files 2` (A2/B2) | not run |
| Two attachments together | A2, B2 | not run |
| Duplicate filenames | B3 | not run |
| Larger attachment | A3 (150 MB), B4 (100 MB) | not run |
| CF_HDROP comparison (approach C) | A4 | not run |
| Rerendering while the mail stays open | **no automated test exists**; field test with real Outlook | not run |
| Expired attachment response | store TTL/`unknown_id` logic unit-tested; end-to-end expiry **not tested** | partial |
| Real Outlook card → Explorer | **no automated test possible without your tenant**; field test | not run |

Test payloads are synthetic (ZIP-signature + xorshift bytes) because the real Outlook attachment was not available here; they
exercise bytes/name/hash, not Outlook's DOM.
