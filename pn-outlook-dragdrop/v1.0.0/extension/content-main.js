// Runs in Outlook's own JS world (document_start) so it can observe Outlook's authenticated requests.
// It never reads cookies or tokens; it only reads response bodies of attachment downloads that Outlook itself made,
// and (hover prefetch) repeats such a request from the page, so the browser attaches the session exactly as Outlook does.
(function () {
  if (window.__pnDragMain) return; window.__pnDragMain = true;
  const TAG = 'pn-dd-main';
  const MAX_BYTES = 256 * 1024 * 1024;
  let template = null;            // last observed GetFileAttachment URL (id param is replaced when we prefetch)
  const post = (m, transfer) => window.postMessage({ source: TAG, ...m }, location.origin, transfer || []);

  function idFromUrl(u) { try { return new URL(u, location.href).searchParams.get('id'); } catch (e) { return null; } }
  function isAtt(u) { return /GetFileAttachment/i.test(u || ''); }
  function nameFromCD(h) {
    if (!h) return null;
    let m = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(h);
    if (m) { try { return decodeURIComponent(m[2].trim().replace(/^"|"$/g, '')); } catch (e) {} }
    m = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(h); if (m) return m[1].replace(/\\(.)/g, '$1');
    m = /filename\s*=\s*([^;]+)/i.exec(h); return m ? m[1].trim() : null;
  }

  function emitCaptured(url, status, headers, buf, via) {
    if (status !== 200 || !buf || buf.byteLength === 0 || buf.byteLength > MAX_BYTES) {
      post({ type: 'captureFailed', url, status, bytes: buf ? buf.byteLength : 0 }); return;
    }
    template = url;
    post({
      type: 'captured', via, id: idFromUrl(url), url,
      name: nameFromCD(headers.get('content-disposition')),
      mime: headers.get('content-type') || '',
      buffer: buf
    }, [buf]);
  }

  // ---- fetch
  const of = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    const p = of.apply(this, arguments);
    try {
      if (isAtt(url)) p.then(r => r.clone().arrayBuffer().then(b => emitCaptured(r.url || url, r.status, r.headers, b, 'fetch'))).catch(() => {});
      else if (/service\.svc/i.test(url)) p.then(r => scan(r.clone())).catch(() => {});
    } catch (e) {}
    return p;
  };

  // ---- XHR
  const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__pnUrl = String(u); return oo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    const x = this;
    if (isAtt(x.__pnUrl) || /service\.svc/i.test(x.__pnUrl || '')) {
      x.addEventListener('load', function () {
        try {
          if (isAtt(x.__pnUrl)) {
            const h = { get: n => x.getResponseHeader(n) };
            const rt = x.responseType;
            if (rt === 'arraybuffer') emitCaptured(x.responseURL || x.__pnUrl, x.status, h, x.response.slice(0), 'xhr');
            else if (rt === 'blob') x.response.arrayBuffer().then(b => emitCaptured(x.responseURL || x.__pnUrl, x.status, h, b, 'xhr'));
          } else if (x.responseType === '' || x.responseType === 'text') scanText(x.responseText);
          else if (x.responseType === 'json') scanObj(x.response, 0);
        } catch (e) {}
      });
    }
    return os.apply(this, arguments);
  };

  // ---- attachment metadata from Outlook's own service responses (names / ids / sizes, in message order)
  function scan(res) { return res.text().then(scanText); }
  function scanText(t) {
    if (!t || t.length > 8 * 1024 * 1024 || t.indexOf('AttachmentId') < 0) return;
    try { scanObj(JSON.parse(t), 0); } catch (e) {}
  }
  function scanObj(o, d) {
    if (!o || typeof o !== 'object' || d > 14) return;
    const found = [];
    (function walk(x, dd) {
      if (!x || typeof x !== 'object' || dd > 14) return;
      if (Array.isArray(x)) { for (const y of x) walk(y, dd + 1); return; }
      if (x.AttachmentId && x.AttachmentId.Id && x.Name)
        found.push({ id: x.AttachmentId.Id, name: x.Name, mime: x.ContentType || '', size: x.Size || 0, inline: !!x.IsInline });
      for (const k in x) { const v = x[k]; if (v && typeof v === 'object') walk(v, dd + 1); }
    })(o, d);
    if (found.length) post({ type: 'known', items: found });
  }

  // ---- prefetch requested by the isolated script: repeat the download request the way Outlook makes it
  window.addEventListener('message', ev => {
    const m = ev.data;
    if (ev.source !== window || !m || m.source !== 'pn-dd-iso' || m.type !== 'prefetch') return;
    if (!template) { post({ type: 'prefetchFailed', id: m.id, reason: 'no_template' }); return; }
    const u = new URL(template, location.href); u.searchParams.set('id', m.id); u.searchParams.set('isDownload', 'true');
    of.call(window, u.toString(), { credentials: 'include' }).then(r => r.arrayBuffer().then(b => emitCaptured(u.toString(), r.status, r.headers, b, 'prefetch')))
      .catch(e => post({ type: 'prefetchFailed', id: m.id, reason: String(e) }));
  });
})();
