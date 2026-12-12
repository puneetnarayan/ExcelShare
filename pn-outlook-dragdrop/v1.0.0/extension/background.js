// Service worker: owns the single native-messaging connection and relays requests from content scripts / the test page.
const HOST = 'com.pn.outlook_dragdrop';
const TIMEOUTS = { 'drag.start': 10 * 60 * 1000, default: 30 * 1000 };

let port = null;
let epoch = 0;              // increments on every (re)connect: staged data does not survive a host restart
let seq = 0;
const pending = new Map();  // req -> {resolve,reject,timer}
let lastError = null;

function failAll(err) {
  for (const [, p] of pending) { clearTimeout(p.timer); p.reject(err); }
  pending.clear();
}

function connect() {
  if (port) return port;
  port = chrome.runtime.connectNative(HOST);
  epoch++;
  port.onMessage.addListener(msg => {
    const p = pending.get(msg.req);
    if (!p) return; // unsolicited
    pending.delete(msg.req); clearTimeout(p.timer);
    if (msg.type === 'error') p.reject(Object.assign(new Error(msg.message || msg.code), { code: msg.code }));
    else p.resolve(msg);
  });
  port.onDisconnect.addListener(() => {
    lastError = (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'native host disconnected';
    port = null;
    failAll(Object.assign(new Error(lastError), { code: 'host_disconnected' }));
  });
  return port;
}

function request(msg) {
  return new Promise((resolve, reject) => {
    let p;
    try { p = connect(); } catch (e) { reject(Object.assign(new Error(String(e)), { code: 'host_unavailable' })); return; }
    const req = 'r' + (++seq);
    const t = setTimeout(() => { pending.delete(req); reject(Object.assign(new Error('timeout waiting for native host'), { code: 'timeout' })); }, TIMEOUTS[msg.type] || TIMEOUTS.default);
    pending.set(req, { resolve, reject, timer: t });
    try { p.postMessage({ ...msg, req }); } catch (e) { pending.delete(req); clearTimeout(t); reject(Object.assign(e, { code: 'host_unavailable' })); }
  });
}

chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
  if (!m || m.kind !== 'native') return false;
  request(m.msg).then(
    reply => sendResponse({ ok: true, reply, epoch }),
    err => sendResponse({ ok: false, code: err.code || 'error', message: err.message, epoch, lastError }));
  return true; // async
});
