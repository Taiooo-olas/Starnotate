// StarNotate — shared helpers for reading and merging the library (library, background, restore page).
globalThis.StarData = (() => {
  'use strict';
  const key = (id) => `marks:${id}`;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const VID = /^[A-Za-z0-9_-]{6,20}$/;

  // Two stars are "the same" if they start (and end) within a second of each other.
  function same(a, b) {
    return Math.abs(a.t - b.t) < 1
      && ((a.end == null && b.end == null) || (a.end != null && b.end != null && Math.abs(a.end - b.end) < 1));
  }

  // Add incoming stars to a list without duplicating; fills gaps (note, transcript) on matches.
  function unionMarks(local, incoming, { shared = false } = {}) {
    const out = (local || []).map((m) => ({ ...m }));
    let added = 0, filled = 0;
    for (const s of incoming || []) {
      const hit = out.find((m) => same(m, s));
      if (hit) {
        if (s.note && !hit.note) { hit.note = s.note; filled++; }
        if (s.transcript && !hit.transcript) { hit.transcript = s.transcript; hit.transcribed = true; filled++; }
        continue;
      }
      const m = { id: uid(), t: s.t, created: Date.now() };
      if (s.end != null) m.end = s.end;
      if (s.color) m.color = s.color;
      if (s.note) m.note = s.note;
      if (s.transcript) { m.transcript = s.transcript; m.transcribed = true; }
      if (s.auto) m.auto = true;
      if (s.heard) m.heard = true;
      if (shared) m.shared = true;
      out.push(m);
      added++;
    }
    out.sort((a, b) => a.t - b.t);
    return { marks: out, added, filled };
  }

  async function getSettings() {
    return (await chrome.storage.local.get('settings')).settings || {};
  }

  // Find or create a collection by name; returns its id.
  async function ensureCollection(name) {
    const settings = await getSettings();
    const cols = settings.collections || [];
    const clean = String(name).trim().slice(0, 60);
    let col = cols.find((c) => c.name.toLowerCase() === clean.toLowerCase());
    if (!col) {
      col = { id: uid(), name: clean };
      await chrome.storage.local.set({ settings: { ...settings, collections: [...cols, col] } });
    }
    return col.id;
  }

  // videos: [{ id, title, marks, collections?, tags? }]. Returns counts.
  async function importVideos(videos, { collectionName = '', shared = true } = {}) {
    const colId = collectionName ? await ensureCollection(collectionName) : null;
    let videoCount = 0, added = 0, filled = 0;
    for (const v of videos || []) {
      if (!v || !VID.test(v.id || '')) continue;
      const k = key(v.id);
      const local = (await chrome.storage.local.get(k))[k];
      const res = unionMarks(local?.marks, v.marks, { shared });
      if (!res.added && !res.filled && local && (!colId || (local.collections || []).includes(colId))) continue;
      const collections = [...new Set([...(local?.collections || []), ...(v.collections || []), ...(colId ? [colId] : [])])];
      const tags = [...new Set([...(local?.tags || []), ...(v.tags || [])])];
      await chrome.storage.local.set({
        [k]: { ...(local || {}), title: local?.title || v.title || v.id, updated: Date.now(), marks: res.marks, collections, tags },
      });
      videoCount++; added += res.added; filled += res.filled;
    }
    return { videos: videoCount, added, filled };
  }

  async function allVideos() {
    const all = await chrome.storage.local.get(null);
    return Object.entries(all)
      .filter(([k]) => k.startsWith('marks:'))
      .map(([k, v]) => ({ id: k.slice(6), ...v }));
  }

  // Full backup (everything, including transcripts and settings except private keys).
  async function backup() {
    const settings = await getSettings();
    return {
      format: 'star-marks-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: { collections: settings.collections || [], defaultColor: settings.defaultColor, speechLang: settings.speechLang, voiceFilter: settings.voiceFilter },
      videos: await allVideos(),
    };
  }

  // Accepts a backup file or the older "Export everything" list. Merges, never deletes.
  async function restore(data) {
    const videos = Array.isArray(data) ? data : data?.videos;
    if (!Array.isArray(videos)) throw new Error('This file is not a StarNotate backup.');
    if (data?.settings?.collections?.length) {
      const settings = await getSettings();
      const have = settings.collections || [];
      const extra = data.settings.collections.filter((c) => c && c.id && c.name && !have.some((h) => h.id === c.id));
      if (extra.length) await chrome.storage.local.set({ settings: { ...settings, collections: [...have, ...extra.map((c) => ({ id: String(c.id), name: String(c.name).slice(0, 60) }))] } });
    }
    const clean = videos.map((v) => ({
      id: v.id,
      title: typeof v.title === 'string' ? v.title.slice(0, 300) : '',
      marks: (Array.isArray(v.marks) ? v.marks : []).filter((m) => m && Number.isFinite(m.t)).map((m) => ({
        t: m.t, end: Number.isFinite(m.end) ? m.end : undefined,
        color: typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : undefined,
        note: typeof m.note === 'string' ? m.note : undefined,
        transcript: typeof m.transcript === 'string' ? m.transcript : undefined,
        auto: !!m.auto, heard: !!m.heard,
      })),
      collections: Array.isArray(v.collections) ? v.collections.map(String) : [],
      tags: Array.isArray(v.tags) ? v.tags.map((t) => String(t).slice(0, 40)) : [],
    }));
    return importVideos(clean, { shared: false });
  }

  return { key, uid, same, unionMarks, getSettings, ensureCollection, importVideos, allVideos, backup, restore };
})();
