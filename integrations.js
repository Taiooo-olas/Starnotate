// StarNotate — send a video's stars to Notion or Readwise (runs in the background script).
// Uses the user's own keys, saved in Settings. Nothing goes through any server of ours.
globalThis.StarIntegrations = (() => {
  'use strict';
  const NOTION = 'https://api.notion.com/*';
  const READWISE = 'https://readwise.io/*';

  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(x).padStart(2, '0')}`;
  }
  const range = (m) => (m.end != null ? `${fmt(m.t)} \u2013 ${fmt(m.end)}` : fmt(m.t));
  const watchUrl = (id, t) => `https://www.youtube.com/watch?v=${id}${t != null ? `&t=${Math.floor(t)}s` : ''}`;

  async function record(id) {
    const k = StarData.key(id);
    const rec = (await chrome.storage.local.get(k))[k];
    if (!rec) throw new Error('That video isn\u2019t in your library any more.');
    return rec;
  }

  async function keys() {
    return (await chrome.storage.local.get('integrations')).integrations || {};
  }


  async function allowed(origin) {
    if (!(await chrome.permissions.contains({ origins: [origin] }))) {
      throw new Error('StarNotate needs permission to connect. Open Settings and press Save on this connection.');
    }
  }

  function chunks(text, size) {
    const out = [];
    for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
    return out;
  }

  function notionPageId(input) {
    const s = String(input || '').replace(/-/g, '');
    const m = s.match(/([0-9a-f]{32})(?:\?|$|#)/i) || s.match(/([0-9a-f]{32})/i);
    return m ? m[1] : null;
  }

  async function notionCall(token, path, method, body) {
    const res = await fetch(`https://api.notion.com/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) throw new Error('Notion didn\u2019t accept the key. Check it in Settings.');
      if (res.status === 404) throw new Error('Notion can\u2019t see that page. In Notion, open the page \u2192 \u2022\u2022\u2022 \u2192 Connections, and add your StarNotate connection.');
      throw new Error(data.message || `Notion error ${res.status}`);
    }
    return data;
  }

  async function notion(id) {
    await allowed(NOTION);
    const { notion: n } = await keys();
    const pageId = notionPageId(n?.page);
    if (!n?.token || !pageId) throw new Error('Add your Notion key and page link in Settings first.');
    const rec = await record(id);
    const text = (s) => ({ type: 'text', text: { content: s } });
    const blocks = [{
      object: 'block', type: 'paragraph',
      paragraph: { rich_text: [{ type: 'text', text: { content: 'Watch on YouTube', link: { url: watchUrl(id) } } }] },
    }];
    for (const m of [...rec.marks].sort((a, b) => a.t - b.t)) {
      if (!m.transcript && !m.note) continue;
      blocks.push({
        object: 'block', type: 'heading_3',
        heading_3: { rich_text: [{ type: 'text', text: { content: `\u2605 ${range(m)}`, link: { url: watchUrl(id, m.t) } } }] },
      });
      if (m.transcript) {
        for (const part of chunks(m.transcript, 1900)) blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: [text(part)] } });
      }
      if (m.note) blocks.push({ object: 'block', type: 'quote', quote: { rich_text: [text(m.note.slice(0, 1900))] } });
    }
    const page = await notionCall(n.token, 'pages', 'POST', {
      parent: { page_id: pageId },
      properties: { title: { title: [text(String(rec.title || id).slice(0, 200))] } },
      children: blocks.slice(0, 100),
    });
    for (let i = 100; i < blocks.length; i += 100) {
      await notionCall(n.token, `blocks/${page.id}/children`, 'PATCH', { children: blocks.slice(i, i + 100) });
    }
    return { url: page.url, count: blocks.length };
  }

  async function readwise(id) {
    await allowed(READWISE);
    const { readwise: r } = await keys();
    if (!r?.token) throw new Error('Add your Readwise key in Settings first.');
    const rec = await record(id);
    const highlights = [...rec.marks].sort((a, b) => a.t - b.t)
      .filter((m) => m.transcript || m.note)
      .map((m) => {
        const h = {
          text: (m.transcript || m.note).slice(0, 8191),
          title: String(rec.title || id).slice(0, 511),
          author: 'YouTube',
          source_url: watchUrl(id),
          source_type: 'star_marks',
          category: 'articles',
          location: Math.floor(m.t),
          location_type: 'time_offset',
          highlight_url: watchUrl(id, m.t),
        };
        if (m.transcript && m.note) h.note = m.note.slice(0, 8191);
        return h;
      });
    if (!highlights.length) throw new Error('This video has no transcripts or notes to send yet.');
    const res = await fetch('https://readwise.io/api/v2/highlights/', {
      method: 'POST',
      headers: { Authorization: `Token ${r.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ highlights }),
    });
    if (res.status === 401 || res.status === 403) throw new Error('Readwise didn\u2019t accept the key. Check it in Settings.');
    if (!res.ok) throw new Error(`Readwise error ${res.status}`);
    return { count: highlights.length };
  }

  return { notion, readwise, notionPageId, NOTION, READWISE };
})();
