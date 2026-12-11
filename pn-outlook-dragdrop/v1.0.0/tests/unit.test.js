// Run: node --test tests/unit.test.js   (no dependencies)
const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const N = require('../extension/lib/names.js'), P = require('../extension/lib/payload.js');
const D = require('../extension/lib/drag-client.js');

test('Content-Disposition: plain, quoted, RFC5987, escaped', () => {
  assert.equal(N.parseContentDisposition('attachment; filename="Report Q3.xlsx"'), 'Report Q3.xlsx');
  assert.equal(N.parseContentDisposition("attachment; filename*=UTF-8''R%C3%A9sum%C3%A9.pdf; filename=\"x.pdf\""), 'Résumé.pdf');
  assert.equal(N.parseContentDisposition('attachment; filename=a.csv'), 'a.csv');
  assert.equal(N.parseContentDisposition('attachment; filename="a \\"b\\".txt"'), 'a "b".txt');
  assert.equal(N.parseContentDisposition('inline'), null);
  assert.equal(N.parseContentDisposition(null), null);
});

test('attachment id from URL and URL template substitution', () => {
  const u = 'https://attachments.office.net/owa/u@x.com/service.svc/s/GetFileAttachment?id=AAMk%2Fabc%3D&X-OWA-CANARY=zz&isDownload=true';
  assert.equal(N.attachmentIdFromUrl(u), 'AAMk/abc=');
  const v = new URL(N.urlForId(u, 'NEW/ID='));
  assert.equal(v.searchParams.get('id'), 'NEW/ID=');
  assert.equal(v.searchParams.get('X-OWA-CANARY'), 'zz');
  assert.ok(N.isAttachmentUrl(u)); assert.ok(!N.isAttachmentUrl('https://outlook.office.com/owa/'));
});

test('card name matching: longest name wins; duplicates resolved by position', () => {
  const known = [{ id: '1', name: 'Report.xlsx' }, { id: '2', name: 'Report.xlsx.pdf' }, { id: '3', name: 'Report.xlsx' }];
  assert.equal(N.matchName('Report.xlsx.pdf 120 KB', known, 0).id, '2');
  assert.equal(N.matchName('Report.xlsx 10 KB', known, 0).id, '1');
  assert.equal(N.matchName('Report.xlsx 10 KB', known, 1).id, '3');
  assert.equal(N.matchName('Other.docx', known, 0), null);
  assert.equal(N.matchName('', known, 0), null);
});

test('base64 chunking round-trips arbitrary bytes at chunk boundaries', () => {
  globalThis.btoa = globalThis.btoa || (s => Buffer.from(s, 'binary').toString('base64'));
  const u8 = P.generate(7, D.CHUNK * 2 + 123);
  const parts = [];
  for (let o = 0; o < u8.length; o += D.CHUNK) parts.push(Buffer.from(D.toBase64(u8.subarray(o, o + D.CHUNK)), 'base64'));
  assert.ok(Buffer.concat(parts).equals(Buffer.from(u8)));
});

test('payload generator is deterministic and starts with ZIP signature', () => {
  const a = P.generate(1000, 1000), b = P.generate(1000, 1000), c = P.generate(1001, 1000);
  assert.deepEqual([...a.slice(0, 4)], [0x50, 0x4B, 3, 4]);
  assert.ok(Buffer.from(a).equals(Buffer.from(b))); assert.ok(!Buffer.from(a).equals(Buffer.from(c)));
});

// Cross-language vector: tests/run-tests.sh recomputes this with the C# generator and compares.
test('payload SHA-256 vector (printed for cross-check)', () => {
  const h = crypto.createHash('sha256').update(P.generate(1000, 3000000)).digest('hex');
  console.log('PAYLOAD_VECTOR', h);
  assert.equal(h.length, 64);
});
