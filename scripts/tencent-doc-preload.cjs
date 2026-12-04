'use strict';

const { ipcRenderer } = require('electron');

function maybeSend(url, body) {
  if (!url || !body) return;
  const u = String(url);
  if (!u.includes('docs.qq.com') && !u.startsWith('/')) return;
  if (!/smartdoc|pagechunk|dop-api|get_pad/i.test(u)) return;
  if (typeof body !== 'string') return;
  if (!body.includes('"records"') && !body.includes('bilibili.com') && !body.includes('b23.tv')) return;
  try {
    ipcRenderer.send('smartdoc-chunk', { url: u, body });
  } catch {}
}

const origFetch = window.fetch;
if (typeof origFetch === 'function') {
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || res.url || '');
      if (/smartdoc|pagechunk|dop-api|get_pad/i.test(reqUrl)) {
        res.clone().text().then(txt => maybeSend(reqUrl, txt)).catch(() => {});
      }
    } catch {}
    return res;
  };
}

const origOpen = XMLHttpRequest.prototype.open;
const origSend = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.open = function (method, url, ...rest) {
  this.__scUrl = String(url || '');
  return origOpen.call(this, method, url, ...rest);
};
XMLHttpRequest.prototype.send = function (...args) {
  this.addEventListener('load', () => {
    try {
      if (this.__scUrl && /smartdoc|pagechunk|dop-api|get_pad/i.test(this.__scUrl) && typeof this.responseText === 'string') {
        maybeSend(this.__scUrl, this.responseText);
      }
    } catch {}
  });
  return origSend.apply(this, args);
};
