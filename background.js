// StarNotate — background script.
importScripts('config.js', 'share.js', 'data.js', 'sync.js', 'integrations.js');


const EXT_ORIGIN = chrome.runtime.getURL('');

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // The "Hub" button in a star's popup on YouTube opens the toolbar dropdown on that video.
  if (msg?.type === 'open-hub') {
    (async () => {
      try { await chrome.storage.session.set({ hubSelect: msg.videoId || null }); } catch { /* ignore */ }
      try { await chrome.action.openPopup(); } catch { /* window not focused etc. — user can click the icon */ }
    })();
    return;
  }

  // Everything below may only be asked for by the extension's own pages, never by a website.
  if (!sender?.url || !sender.url.startsWith(EXT_ORIGIN)) return;
  const handlers = {
    'notion-send': () => StarIntegrations.notion(msg.videoId),
    'readwise-send': () => StarIntegrations.readwise(msg.videoId),
    'sync-now': () => StarSync.full(),
  };
  const run = handlers[msg?.type];
  if (!run) return;
  Promise.resolve()
    .then(run)
    .then((r) => reply({ ok: true, ...(r || {}) }), (e) => reply({ ok: false, error: String(e?.message || e) }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => { StarSync.full().catch(() => {}); });
