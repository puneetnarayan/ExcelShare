/* global document, sessionStorage, window, location, fetch */
/*
 * Repairs a start that would leave an empty page. While a new version is being put online a browser can be told that one of the app's
 * files does not exist, and it then remembers that answer. When a file of the app fails to load, it is asked for again past the
 * browser's memory and the page is opened once more: one time only. If that does not help, a message says what to do.
 */
(function () {
  var KEY = 'bhq.boot';
  var busy = false;
  function message() {
    var root = document.getElementById('root');
    if (!root || root.childNodes.length) return; // the app is running
    var box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'margin:48px auto;max-width:520px;padding:16px;border:1px solid #c9d4e8;border-radius:10px;background:#fff;font:15px/1.5 system-ui,sans-serif;color:#0b1f3a';
    box.textContent = 'The app could not start. Check your internet connection, then press Ctrl + Shift + R (on a Mac: Cmd + Shift + R) to load it again.';
    root.appendChild(box);
  }
  function tried() {
    try {
      var last = Number(sessionStorage.getItem(KEY)) || 0;
      if (Date.now() - last < 60000) return true;
      sessionStorage.setItem(KEY, String(Date.now()));
      return false;
    } catch {
      return true; // cannot remember that it was tried: never risk reloading again and again
    }
  }
  window.addEventListener(
    'error',
    function (e) {
      var el = e.target;
      var url = el && (el.src || el.href);
      if (!url || !/^(SCRIPT|LINK)$/.test(el.tagName) || url.indexOf(location.origin + '/assets/') !== 0 || busy) return;
      busy = true;
      if (tried()) return message();
      var files = [].map.call(document.querySelectorAll('script[src*="/assets/"],link[href*="/assets/"]'), function (x) {
        return fetch(x.src || x.href, { cache: 'reload' });
      });
      Promise.all(files).then(function () { location.reload(); }, message);
    },
    true,
  );
})();
