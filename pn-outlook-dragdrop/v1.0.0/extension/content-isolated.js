// Isolated-world content script: finds attachment cards, keeps captured bytes, stages them in the native host,
// and turns a genuine left-button gesture on a card into a native drag request.
(function () {
  if (window.__pnDragIso) return; window.__pnDragIso = true;
  const LOG = (...a) => console.debug('[PN DragDrop]', ...a);
  const MAX_CACHE = 300 * 1024 * 1024, DRAG_PX = 3;
  // 'hdrop' = real temp files (works with Explorer and web/desktop drop targets). 'virtual' = in-memory virtual files (Explorer only, no disk).
  const DRAG_MODE = 'hdrop';

  // -------- messaging to the background worker -> native host
  let epoch = -1;
  function send(msg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage({ kind: 'native', msg }, r => {
          if (chrome.runtime.lastError) return reject(Object.assign(new Error(chrome.runtime.lastError.message), { code: 'extension_unavailable' }));
          if (!r) return reject(Object.assign(new Error('no response'), { code: 'no_response' }));
          if (r.epoch !== undefined) { if (epoch !== -1 && r.epoch !== epoch) for (const e of items.values()) e.stagedEpoch = -1; epoch = r.epoch; }
          if (r.ok) resolve(r.reply); else reject(Object.assign(new Error(r.message), { code: r.code }));
        });
      } catch (e) { reject(Object.assign(e, { code: 'extension_unavailable' })); }
    });
  }
  const client = PnDragClient.create(send);

  // -------- attachment bookkeeping
  /** id -> {id,name,mime,size,buf?:Uint8Array,stagedEpoch,staging?:Promise,order} */
  const items = new Map();
  let known = [];   // metadata in message order (from service.svc), may include several messages; names resolved per card
  let cacheBytes = 0;

  function remember(it) {
    const prev = items.get(it.id);
    if (prev) { Object.assign(prev, it); return prev; }
    items.set(it.id, { stagedEpoch: -1, ...it }); return items.get(it.id);
  }
  function evict() {
    for (const e of items.values()) {
      if (cacheBytes <= MAX_CACHE) break;
      if (e.buf) { cacheBytes -= e.buf.length; e.buf = null; e.stagedEpoch = -1; client.release(e.id).catch(() => {}); }
    }
  }

  window.addEventListener('message', ev => {
    const m = ev.data;
    if (ev.source !== window || !m || m.source !== 'pn-dd-main') return;
    if (m.type === 'known') {
      for (const k of m.items) { if (!known.some(x => x.id === k.id)) known.push(k); const e = items.get(k.id); if (e) { e.name = e.name || k.name; } }
    } else if (m.type === 'captured') {
      const id = m.id || ('anon-' + Math.random().toString(36).slice(2));
      const u8 = new Uint8Array(m.buffer);
      const meta = known.find(k => k.id === id);
      const name = m.name || (meta && meta.name) || 'attachment';
      const old = items.get(id); if (old && old.buf) cacheBytes -= old.buf.length;
      const e = remember({ id, name, mime: m.mime || (meta && meta.mime) || '', size: u8.length, buf: u8, stagedEpoch: -1 });
      cacheBytes += u8.length; evict();
      LOG('captured', name, u8.length, 'bytes via', m.via);
      stage(e).catch(err => LOG('stage failed', err.code, err.message));
    } else if (m.type === 'captureFailed') {
      LOG('capture failed', m.status, m.bytes);
    } else if (m.type === 'prefetchFailed') {
      LOG('prefetch failed', m.id, m.reason);
    }
  });

  function stage(e) {
    if (!e.buf) return Promise.reject(Object.assign(new Error('bytes no longer cached'), { code: 'expired' }));
    if (e.stagedEpoch === epoch && epoch !== -1) return Promise.resolve();
    if (e.staging) return e.staging;
    e.staging = client.stage(e.id, e.name, e.mime, e.buf).then(() => { e.stagedEpoch = epoch; }).finally(() => { e.staging = null; });
    return e.staging;
  }

  function ensureBytes(entryOrMeta, timeoutMs) {
    const id = entryOrMeta.id;
    const have = items.get(id);
    if (have && have.buf) return Promise.resolve(have);
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      window.postMessage({ source: 'pn-dd-iso', type: 'prefetch', id }, location.origin);
      const iv = setInterval(() => {
        const e = items.get(id);
        if (e && e.buf) { clearInterval(iv); resolve(e); }
        else if (Date.now() - t0 > timeoutMs) { clearInterval(iv); reject(Object.assign(new Error('attachment bytes not available'), { code: 'not_available' })); }
      }, 50); // short-lived: only while a user gesture is waiting on bytes
    });
  }

  // -------- card detection (heuristic: Outlook's DOM does not expose file URLs, only names)
  const CARD_SEL = '[role="option"],[role="listitem"],[data-testid*="ttachment" i],[class*="ttachment" i],[aria-label*="ttachment" i]';
  function cardOf(target) {
    let el = target instanceof Element ? target : null;
    for (let d = 0; el && d < 10; d++, el = el.parentElement) {
      if (!el.matches(CARD_SEL)) continue;
      const m = resolveCard(el);
      if (m) return { el, meta: m };
    }
    return null;
  }
  function cardText(el) { return (el.getAttribute('aria-label') || '') + ' ' + (el.textContent || ''); }
  function resolveCard(el) {
    const text = cardText(el);
    const candidates = [...items.values(), ...known].filter((v, i, a) => a.findIndex(x => x.id === v.id) === i);
    if (!candidates.length) return null;
    const first = PnNames.matchName(text, candidates, 0);
    if (!first) return null;
    // duplicate filenames: n-th card with this name <-> n-th known item with this name
    const same = candidates.filter(c => c.name.toLowerCase() === first.name.toLowerCase());
    if (same.length < 2) return first;
    const cards = [...document.querySelectorAll(CARD_SEL)].filter(c => cardText(c).toLowerCase().includes(first.name.toLowerCase()) && !c.querySelector(CARD_SEL));
    const idx = Math.max(0, cards.indexOf(el));
    return same[Math.min(idx, same.length - 1)];
  }
  function selectedCards(anchorEl) {
    const out = [];
    for (const c of document.querySelectorAll(CARD_SEL)) {
      if (c === anchorEl || c.contains(anchorEl) || anchorEl.contains(c)) continue;
      if (c.getAttribute('aria-selected') === 'true' || c.getAttribute('aria-checked') === 'true') {
        const m = resolveCard(c); if (m && !out.some(x => x.id === m.id)) out.push(m);
      }
    }
    return out;
  }

  // -------- toast
  let toastEl;
  function toast(text, ms) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      Object.assign(toastEl.style, { position: 'fixed', right: '16px', bottom: '16px', zIndex: 2147483647, background: '#202124', color: '#fff', font: '13px Segoe UI, sans-serif', padding: '8px 12px', borderRadius: '6px', maxWidth: '360px', pointerEvents: 'none', boxShadow: '0 2px 8px rgba(0,0,0,.4)' });
      (document.body || document.documentElement).appendChild(toastEl);
    }
    toastEl.textContent = text; toastEl.style.display = 'block';
    clearTimeout(toast.t); toast.t = setTimeout(() => { toastEl.style.display = 'none'; }, ms || 4000);
  }

  // -------- gesture handling
  let g = null; // {x,y,card,meta,fired,buttonDown}
  document.addEventListener('pointerover', ev => {
    if (!ev.isTrusted) return;
    const c = cardOf(ev.target); if (!c) return;
    const e = items.get(c.meta.id);
    if (!e || !e.buf) ensureBytes(c.meta, 20000).then(stage).catch(() => {}); // hover prefetch: one request per card, not polling
    else stage(e).catch(() => {});
  }, true);

  document.addEventListener('pointerdown', ev => {
    g = null;
    if (!ev.isTrusted || ev.button !== 0 || ev.ctrlKey || ev.shiftKey) return;
    const c = cardOf(ev.target); if (!c) return;
    g = { x: ev.clientX, y: ev.clientY, el: c.el, meta: c.meta, fired: false, down: true };
  }, true);

  document.addEventListener('pointerup', () => { if (g) g.down = false; }, true);
  document.addEventListener('pointercancel', () => { if (g) g.down = false; }, true);

  // Stop Chrome's own HTML5 drag from starting on the card (it would start a competing OS drag).
  document.addEventListener('dragstart', ev => {
    if (g && g.down) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, true);

  document.addEventListener('pointermove', ev => {
    if (!g || g.fired || !ev.isTrusted || !(ev.buttons & 1)) return;
    if (Math.hypot(ev.clientX - g.x, ev.clientY - g.y) < DRAG_PX) return;
    g.fired = true;
    ev.preventDefault();
    beginNativeDrag(g);
  }, true);

  async function beginNativeDrag(gest) {
    const metas = [gest.meta, ...selectedCards(gest.el)].filter((m, i, a) => a.findIndex(x => x.id === m.id) === i);
    try {
      // Bytes normally already staged by the hover prefetch. If not, wait for them while the button is still held.
      const entries = await Promise.all(metas.map(m => ensureBytes(m, 15000)));
      await Promise.all(entries.map(stage));
      if (!gest.down) { toast('Released before the attachment was ready - try again'); return; }
      const names = entries.map(e => e.name).join(', ');
      LOG('native drag', names);
      const r = await client.startDrag(entries.map(e => e.id), DRAG_MODE);
      LOG('drag result', r);
      if (r.status === 'button_not_down') toast('Mouse button was released before the drag could start');
      else if (r.status === 'cancelled') { /* user pressed Esc or dropped outside: nothing to report */ }
      else if (r.status === 'error') toast('Drag failed: ' + (r.detail || r.hr));
      else if (r.status === 'dropped_rejected') toast('The drop target did not accept the file');
    } catch (err) {
      LOG('drag error', err.code, err.message);
      const msg = {
        host_unavailable: 'PN helper is not installed or not registered (run install.ps1).',
        host_disconnected: 'PN helper stopped. Try the drag again.',
        not_available: 'Attachment content is not available yet. Open the attachment list once, then retry.',
        expired: 'Attachment expired - reopen the email.',
        too_large: 'Attachment is too large for the drag helper.'
      }[err.code] || ('Drag failed: ' + err.message);
      toast(msg, 6000);
    }
  }

  // Diagnostics: Ctrl+Alt+D dumps what the card detector sees.
  document.addEventListener('keydown', ev => {
    if (ev.ctrlKey && ev.altKey && ev.key.toLowerCase() === 'd') {
      const cards = [...document.querySelectorAll(CARD_SEL)].map(c => ({ tag: c.tagName, role: c.getAttribute('role'), label: (c.getAttribute('aria-label') || '').slice(0, 80), match: (resolveCard(c) || {}).name }));
      console.log('[PN DragDrop] known', known, 'cached', [...items.values()].map(e => ({ id: e.id.slice(0, 12), name: e.name, bytes: e.buf ? e.buf.length : 0 })), 'cards', cards.filter(c => c.match));
      toast('PN DragDrop: ' + known.length + ' known, ' + items.size + ' cached - see console', 3000);
    }
  }, true);

  // Pre-launch the host so the first drag does not pay process start-up time.
  send({ type: 'hello' }).then(r => LOG('host', r.version), e => LOG('host unavailable:', e.code));
})();
