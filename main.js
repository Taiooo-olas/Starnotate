// StarNotate for YouTube — page-world helper.
// Runs in YouTube's own page so it can (1) see the caption file the player
// downloads (it contains the whole video's captions with timestamps) and
// (2) read the list of caption tracks. It only passes caption text to the
// extension's content script via window.postMessage; nothing leaves the page.
(() => {
  'use strict';
  const TAG = 'ysm-captions';

  // Catch a shared-stars link (#sm=...) before YouTube can tidy up the address,
  // and leave it for the extension's content script.
  try {
    const m = location.hash.match(/[#&]sm=([A-Za-z0-9_-]+)/);
    const v = new URLSearchParams(location.search).get('v');
    if (m && v) sessionStorage.setItem('ysm-share', JSON.stringify({ v, p: m[1] }));
  } catch { /* ignore */ }
  const isTimedText = (u) => typeof u === 'string' && u.includes('/api/timedtext');
  const post = (msg) => { try { window.postMessage({ source: TAG, ...msg }, location.origin); } catch { /* ignore */ } };

  // Watch fetch()
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : input?.url;
      if (isTimedText(url)) {
        p.then((r) => r.clone().text()).then((text) => post({ type: 'track', url, text })).catch(() => {});
      }
    } catch { /* ignore */ }
    return p;
  };

  // Watch XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    try { this.__ysmUrl = String(url); } catch { /* ignore */ }
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (isTimedText(this.__ysmUrl)) {
      this.addEventListener('load', () => {
        try {
          let text = '';
          if (!this.responseType || this.responseType === 'text') text = this.responseText;
          else if (this.responseType === 'json') text = JSON.stringify(this.response);
          if (text) post({ type: 'track', url: this.__ysmUrl, text });
        } catch { /* ignore */ }
      });
    }
    return origSend.apply(this, arguments);
  };

  // Answer requests for the caption track list.
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.source !== 'ysm-content' || e.data.type !== 'get-tracks') return;
    let tracks = [];
    let videoId = null;
    let ok = false;   // did we actually get the player's data?
    try {
      const pr = document.getElementById('movie_player')?.getPlayerResponse?.();
      ok = !!pr?.videoDetails;
      videoId = pr?.videoDetails?.videoId || null;
      tracks = (pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || []).map((t) => ({
        baseUrl: t.baseUrl,
        lang: t.languageCode,
        kind: t.kind || '',
        name: t.name?.simpleText || t.name?.runs?.map((r) => r.text).join('') || '',
      }));
    } catch { /* ignore */ }
    post({ type: 'tracks', id: e.data.id, videoId, tracks, ok });
  });
})();
