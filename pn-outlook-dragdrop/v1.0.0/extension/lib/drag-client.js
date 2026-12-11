// Transfers attachment bytes to the native host and requests the native drag.
// `send(msg)` must return a Promise of the host's reply (it rejects on error replies / disconnect).
(function (root) {
  const CHUNK = 1024 * 1024; // raw bytes per native message (browser->host limit is far higher than this)

  function toBase64(u8) {
    let s = ''; const step = 0x8000;
    for (let i = 0; i < u8.length; i += step) s += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    return btoa(s);
  }
  async function sha256Hex(u8) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', u8));
    return Array.from(d, x => x.toString(16).padStart(2, '0')).join('');
  }

  function create(send) {
    return {
      hello: () => send({ type: 'hello' }),
      /** Stage bytes in the host's memory. Resolves when the host verified size and SHA-256. */
      async stage(id, name, mime, u8) {
        await send({ type: 'stage.begin', id, name, mime: mime || '', size: u8.length });
        for (let off = 0; off < u8.length; off += CHUNK)
          await send({ type: 'stage.chunk', id, data: toBase64(u8.subarray(off, off + CHUNK)) });
        return send({ type: 'stage.end', id, sha256: await sha256Hex(u8) });
      },
      release: id => send({ type: 'release', id }),
      clear: () => send({ type: 'clear' }),
      /** Starts DoDragDrop in the host. Resolves when the drag ends (drop/cancel). Must be called while the mouse button is held. */
      startDrag: (ids, mode) => send({ type: 'drag.start', ids, mode: mode || 'virtual' })
    };
  }
  const api = { create, toBase64, sha256Hex, CHUNK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PnDragClient = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
