// Filename helpers shared by the content scripts and the node tests.
(function (root) {
  /** Parse a Content-Disposition header. Prefers RFC 5987 filename*= over filename=. Returns null if no name. */
  function parseContentDisposition(h) {
    if (!h) return null;
    let m = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(h);
    if (m) {
      try { return decodeURIComponent(m[2].trim().replace(/^"|"$/g, '')); } catch (e) { /* fall through */ }
    }
    m = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(h);
    if (m) return m[1].replace(/\\(.)/g, '$1');
    m = /filename\s*=\s*([^;]+)/i.exec(h);
    if (m) return m[1].trim();
    return null;
  }

  /** Attachment id from a GetFileAttachment URL, decoded; null if absent. */
  function attachmentIdFromUrl(url) {
    try {
      const u = new URL(url, 'https://outlook.office.com/');
      const id = u.searchParams.get('id');
      return id ? id : null;
    } catch (e) { return null; }
  }

  /** Replace the id= parameter, keeping every other parameter. */
  function urlForId(template, id) {
    const u = new URL(template, 'https://outlook.office.com/');
    u.searchParams.set('id', id);
    u.searchParams.set('isDownload', 'true');
    return u.toString();
  }

  function isAttachmentUrl(url) { return /GetFileAttachment/i.test(url || ''); }

  /**
   * Choose which known attachment a card element belongs to.
   * text: card aria-label + visible text. known: [{name}]. Longest contained name wins.
   * dupIndex: when several cards carry the same name, the position among them selects the n-th known item with that name.
   */
  function matchName(text, known, dupIndex) {
    if (!text) return null;
    const t = text.toLowerCase();
    let best = null;
    for (const k of known) if (k.name && t.includes(k.name.toLowerCase()) && (!best || k.name.length > best.name.length)) best = k;
    if (!best) return null;
    const same = known.filter(k => k.name.toLowerCase() === best.name.toLowerCase());
    return same[Math.min(dupIndex || 0, same.length - 1)];
  }

  const api = { parseContentDisposition, attachmentIdFromUrl, urlForId, isAttachmentUrl, matchName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PnNames = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
