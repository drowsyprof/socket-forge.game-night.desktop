// What the window shows: Socket Forge's pages, Adventure's, and the app's own page while it waits.

/** True for a page the window may show: the app's own, or one served on one of these ports of this computer. */
export function isOurPage(url, ports) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === 'data:') return true;
  return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) && ports.includes(Number(u.port));
}

const escape = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A page saying what the app is waiting for, as a data: URL. */
export function loadingPage(title, detail = '') {
  const html = `<!doctype html><meta charset="utf-8"><title>Game Night</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#000;color:#ccc;font:16px system-ui,sans-serif;text-align:center">
<div><div style="font-size:22px;color:#eee;margin-bottom:8px">${escape(title)}</div><div>${escape(detail)}</div></div>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
