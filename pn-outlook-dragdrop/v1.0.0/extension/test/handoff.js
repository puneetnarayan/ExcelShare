// Test 1B harness: cards with draggable=true (like Outlook's own cards may be) -> Chrome mouse gesture -> native OLE drag.
const q = new URLSearchParams(location.search);
const N = +(q.get('n') || 1), LEN = +(q.get('len') || 3000000), MODE = q.get('mode') || 'virtual', DUP = q.has('dup');
const logEl = document.getElementById('log');
const log = (...a) => { logEl.textContent += a.join(' ') + '\n'; logEl.scrollTop = 1e9; };
let epoch = -1;
const send = msg => new Promise((res, rej) => chrome.runtime.sendMessage({ kind: 'native', msg }, r => {
  if (chrome.runtime.lastError) return rej(new Error(chrome.runtime.lastError.message));
  epoch = r.epoch; r.ok ? res(r.reply) : rej(Object.assign(new Error(r.message), { code: r.code }));
}));
const client = PnDragClient.create(send);
const cards = [];

function title(t) { document.title = t; }

(async () => {
  try {
    const h = await client.hello(); log('host', JSON.stringify(h));
    for (let i = 0; i < N; i++) {
      const name = DUP ? 'Report.xlsx' : (i % 2 === 0 ? `Report ${i + 1}.xlsx` : `Doc ${i + 1}.pdf`);
      const data = PnPayload.generate(1000 + i, LEN);
      const id = 'test-' + i;
      await client.stage(id, name, 'application/octet-stream', data);
      const el = document.createElement('div');
      el.className = 'card'; el.draggable = true; el.style.top = (120 + 80 * i) + 'px'; el.textContent = name + ' (' + LEN + ' bytes)';
      document.getElementById('cards').appendChild(el);
      cards.push({ id, el, sel: false });
      log('staged', name);
    }
    const r = cards[0].el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1, bx = (window.outerWidth - window.innerWidth) / 2;
    const cx = Math.round((window.screenX + bx + r.left + r.width / 2) * dpr);
    const cy = Math.round((window.screenY + (window.outerHeight - window.innerHeight) - bx + r.top + r.height / 2) * dpr);
    title(`PN-READY cx=${cx} cy=${cy}`);
  } catch (e) { log('stage failed', e.message); title('PN-STAGE-FAILED ' + e.message); }
})();

let g = null;
document.addEventListener('pointerdown', ev => {
  g = null;
  const c = cards.find(c => c.el.contains(ev.target)); if (!c || ev.button !== 0) return;
  if (ev.ctrlKey) { c.sel = !c.sel; c.el.classList.toggle('sel', c.sel); return; }
  g = { x: ev.clientX, y: ev.clientY, c, down: true, fired: false };
}, true);
document.addEventListener('pointerup', () => { if (g) g.down = false; }, true);
document.addEventListener('dragstart', ev => { if (g && g.down) { ev.preventDefault(); ev.stopImmediatePropagation(); } }, true);
document.addEventListener('pointermove', async ev => {
  if (!g || g.fired || !(ev.buttons & 1) || Math.hypot(ev.clientX - g.x, ev.clientY - g.y) < 3) return;
  g.fired = true;
  const ids = [g.c.id, ...cards.filter(c => c.sel && c !== g.c).map(c => c.id)];
  const t0 = performance.now();
  title('PN-DRAGGING');
  try {
    const r = await client.startDrag(ids, MODE);
    log('drag result', JSON.stringify(r), 'roundtrip', Math.round(performance.now() - t0), 'ms');
    title(`PN-RESULT status=${r.status} effect=${r.effect} reads=${r.contentReads} bytes=${r.contentBytes} performed=${r.performedEffect}`);
  } catch (e) { log('drag error', e.code, e.message); title('PN-RESULT error=' + e.code); }
}, true);
