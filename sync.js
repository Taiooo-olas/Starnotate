// StarNotate — sync through Chrome's own account sync (chrome.storage.sync).
// Each video is stored compressed (stars, ranges, colours, notes, collections, tags).
// Transcripts are left out to fit Chrome's sync limits; they rebuild from captions on the other computer.
globalThis.StarSync = (() => {
  'use strict';
  const PREFIX = 'v:';
  const ITEM_LIMIT = 8000;   // Chrome allows 8 KB per synced item
  const pending = new Set();
  let timer = null;

  async function enabled() {
    const settings = await StarData.getSettings();
    return !!settings.sync;
  }

  async function itemFor(rec) {
    return {
      t: String(rec.title || '').slice(0, 120),
      u: rec.updated || 0,
      p: await StarShare.encode(rec.marks || [], { notes: true }),
      c: rec.collections || [],
      g: rec.tags || [],
    };
  }

  async function setStatus(extra) {
    let bytes = null;
    try { bytes = await chrome.storage.sync.getBytesInUse(null); } catch { /* ignore */ }
    const { syncStatus } = await chrome.storage.local.get('syncStatus');
    await chrome.storage.local.set({ syncStatus: { ...(syncStatus || {}), ...extra, bytes, at: Date.now() } });
  }

  async function pushIds(ids) {
    const skipped = [];
    let error = null;
    for (const id of ids) {
      const k = StarData.key(id);
      const rec = (await chrome.storage.local.get(k))[k];
      try {
        if (!rec || !(rec.marks || []).length) { await chrome.storage.sync.remove(PREFIX + id); continue; }
        const item = await itemFor(rec);
        if (JSON.stringify(item).length + id.length + 4 > ITEM_LIMIT) { skipped.push(rec.title || id); continue; }
        const cur = (await chrome.storage.sync.get(PREFIX + id))[PREFIX + id];
        if (cur && cur.u === item.u && cur.p === item.p && JSON.stringify(cur.c) === JSON.stringify(item.c)
          && JSON.stringify(cur.g) === JSON.stringify(item.g)) continue;
        await chrome.storage.sync.set({ [PREFIX + id]: item });
      } catch (e) {
        error = /QUOTA/i.test(String(e?.message)) ? 'Chrome\u2019s sync space is full' : String(e?.message || e);
      }
    }
    await setStatus({ skipped, error });
  }

  async function pushCollections() {
    const settings = await StarData.getSettings();
    try { await chrome.storage.sync.set({ cols: settings.collections || [] }); } catch { /* ignore */ }
  }

  async function applyRemote(id, item) {
    const k = StarData.key(id);
    const local = (await chrome.storage.local.get(k))[k];
    if (local && (local.updated || 0) >= (item.u || 0)) return false;
    const remote = await StarShare.decode(item.p);
    const lm = local?.marks || [];
    // The newer side decides which stars exist; keep local transcripts on stars that match.
    const marks = remote.map((rm) => {
      const hit = lm.find((m) => StarData.same(m, rm));
      const m = hit ? { ...hit } : { id: StarData.uid(), created: Date.now() };
      m.t = rm.t;
      if (rm.end != null) m.end = rm.end; else delete m.end;
      if (rm.color) m.color = rm.color;
      if (rm.note) m.note = rm.note; else delete m.note;
      return m;
    });
    await chrome.storage.local.set({
      [k]: { ...(local || {}), title: item.t || local?.title || id, updated: item.u, marks, collections: item.c || [], tags: item.g || [] },
    });
    return true;
  }

  async function mergeCollections(remoteCols) {
    if (!Array.isArray(remoteCols)) return;
    const settings = await StarData.getSettings();
    const have = settings.collections || [];
    const merged = [...have];
    for (const c of remoteCols) {
      if (!c?.id) continue;
      const i = merged.findIndex((h) => h.id === c.id);
      if (i < 0) merged.push({ id: c.id, name: String(c.name || '').slice(0, 60) });
      else if (merged[i].name !== c.name) merged[i] = { ...merged[i], name: c.name };
    }
    if (JSON.stringify(merged) !== JSON.stringify(have)) await chrome.storage.local.set({ settings: { ...settings, collections: merged } });
  }

  async function pull() {
    const all = await chrome.storage.sync.get(null);
    let applied = 0;
    for (const [k, item] of Object.entries(all)) {
      if (!k.startsWith(PREFIX) || !item?.p) continue;
      try { if (await applyRemote(k.slice(PREFIX.length), item)) applied++; } catch { /* skip broken item */ }
    }
    await mergeCollections(all.cols);
    return applied;
  }

  async function full() {
    if (!(await enabled())) return { synced: false, reason: 'Sync is off' };
    const pulled = await pull();
    const ids = (await StarData.allVideos()).map((v) => v.id);
    await pushIds(ids);
    await pushCollections();
    await setStatus({ lastFull: Date.now(), videos: ids.length });
    return { synced: true, pulled, videos: ids.length };
  }

  function schedule(ids) {
    ids.forEach((id) => pending.add(id));
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const batch = [...pending];
      pending.clear();
      if (await enabled()) await pushIds(batch);
    }, 1500);
  }

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'local') {
      const ids = Object.keys(changes).filter((k) => k.startsWith('marks:')).map((k) => k.slice(6));
      if (ids.length) schedule(ids);
      if (changes.settings) {
        const was = changes.settings.oldValue || {};
        const now = changes.settings.newValue || {};
        if (now.sync && !was.sync) full();
        else if (JSON.stringify(was.collections) !== JSON.stringify(now.collections) && await enabled()) pushCollections();
      }
    } else if (area === 'sync') {
      if (!(await enabled())) return;
      for (const [k, ch] of Object.entries(changes)) {
        if (k === 'cols') { await mergeCollections(ch.newValue); continue; }
        if (!k.startsWith(PREFIX)) continue;
        const id = k.slice(PREFIX.length);
        if (ch.newValue) { try { await applyRemote(id, ch.newValue); } catch { /* ignore */ } }
        else if (ch.oldValue) {
          // Deleted on another computer: remove here unless it changed here since.
          const lk = StarData.key(id);
          const local = (await chrome.storage.local.get(lk))[lk];
          if (local && (local.updated || 0) <= (ch.oldValue.u || 0)) await chrome.storage.local.remove(lk);
        }
      }
    }
  });

  chrome.runtime.onStartup.addListener(() => { full(); });

  return { full, pull, pushIds, enabled };
})();
