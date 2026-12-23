// StarNotate — share links.
// A video's stars are packed into the link itself (compressed), so no server is needed:
//   https://www.youtube.com/watch?v=VIDEO#sm=PAYLOAD
// Transcripts are left out to keep links short; the receiver rebuilds them from captions.
(() => {
  'use strict';
  const FORMAT = 1;
  const MAX_MARKS = 500;
  const MAX_NOTE = 5000;
  const HEX = /^#[0-9a-f]{6}$/i;

  function toB64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromB64Url(s) {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function pipe(bytes, stream) {
    const s = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  const r1 = (n) => Math.round(n * 10) / 10;

  // marks: [{t, end, color, note, transcript/transcribed}] ; opts.notes = include notes
  async function encode(marks, opts = {}) {
    const m = [...marks].sort((a, b) => a.t - b.t).slice(0, MAX_MARKS).map((x) => [
      r1(x.t),
      x.end != null ? r1(x.end) : 0,
      x.color && HEX.test(x.color) ? x.color.slice(1).toLowerCase() : '',
      opts.notes !== false && x.note ? String(x.note).slice(0, MAX_NOTE) : '',
      x.transcribed || x.transcript ? 1 : 0,
    ]);
    const json = new TextEncoder().encode(JSON.stringify({ f: FORMAT, m }));
    return toB64Url(await pipe(json, new CompressionStream('deflate-raw')));
  }

  // Returns a clean list of marks, or throws if the payload is broken.
  async function decode(payload) {
    if (!/^[A-Za-z0-9_-]{4,200000}$/.test(payload || '')) throw new Error('bad link');
    const bytes = await pipe(fromB64Url(payload), new DecompressionStream('deflate-raw'));
    if (bytes.length > 2_000_000) throw new Error('too large');
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || data.f !== FORMAT || !Array.isArray(data.m)) throw new Error('unknown format');
    const out = [];
    for (const row of data.m.slice(0, MAX_MARKS)) {
      if (!Array.isArray(row)) continue;
      const t = Number(row[0]);
      const end = Number(row[1]);
      if (!Number.isFinite(t) || t < 0 || t > 360000) continue;
      const mark = { t };
      if (Number.isFinite(end) && end > t) mark.end = Math.min(end, 360000);
      if (typeof row[2] === 'string' && /^[0-9a-f]{6}$/i.test(row[2])) mark.color = `#${row[2].toLowerCase()}`;
      if (typeof row[3] === 'string' && row[3].trim()) mark.note = row[3].slice(0, MAX_NOTE);
      if (row[4] === 1 && mark.end != null) mark.wantsTranscript = true;
      out.push(mark);
    }
    return out;
  }

  async function link(videoId, marks, opts) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}#sm=${await encode(marks, opts)}`;
  }

  // ---- Share pages and collections (format 3): one or more videos, optionally with transcripts ----
  const DOC = 3;
  const VID = /^[A-Za-z0-9_-]{6,20}$/;
  const MAX_VIDEOS = 200;
  const MAX_TEXT = 20000;

  async function packJson(obj) {
    const json = new TextEncoder().encode(JSON.stringify(obj));
    return toB64Url(await pipe(json, new CompressionStream('deflate-raw')));
  }

  async function unpackJson(payload) {
    if (!/^[A-Za-z0-9_-]{4,2000000}$/.test(payload || '')) throw new Error('bad link');
    const bytes = await pipe(fromB64Url(payload), new DecompressionStream('deflate-raw'));
    if (bytes.length > 8_000_000) throw new Error('too large');
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // doc: { kind: 'video'|'collection', name, videos: [{ id, title, marks }] }
  async function encodeDoc(doc, opts = {}) {
    const v = (doc.videos || []).slice(0, MAX_VIDEOS).map((vid) => ({
      i: vid.id,
      t: String(vid.title || '').slice(0, 300),
      m: [...(vid.marks || [])].sort((a, b) => a.t - b.t).slice(0, MAX_MARKS).map((x) => [
        r1(x.t),
        x.end != null ? r1(x.end) : 0,
        x.color && HEX.test(x.color) ? x.color.slice(1).toLowerCase() : '',
        opts.notes !== false && x.note ? String(x.note).slice(0, MAX_NOTE) : '',
        opts.transcripts && x.transcript ? String(x.transcript).slice(0, MAX_TEXT) : (x.transcribed || x.transcript ? 1 : 0),
      ]),
    }));
    return packJson({ f: DOC, k: doc.kind === 'collection' ? 'collection' : 'video', n: String(doc.name || '').slice(0, 120), v });
  }

  async function decodeDoc(payload) {
    const data = await unpackJson(payload);
    if (!data || data.f !== DOC || !Array.isArray(data.v)) throw new Error('unknown format');
    const videos = [];
    for (const vid of data.v.slice(0, MAX_VIDEOS)) {
      if (!vid || !VID.test(vid.i || '') || !Array.isArray(vid.m)) continue;
      const marks = [];
      for (const row of vid.m.slice(0, MAX_MARKS)) {
        if (!Array.isArray(row)) continue;
        const t = Number(row[0]);
        const end = Number(row[1]);
        if (!Number.isFinite(t) || t < 0 || t > 360000) continue;
        const mark = { t };
        if (Number.isFinite(end) && end > t) mark.end = Math.min(end, 360000);
        if (typeof row[2] === 'string' && /^[0-9a-f]{6}$/i.test(row[2])) mark.color = `#${row[2].toLowerCase()}`;
        if (typeof row[3] === 'string' && row[3].trim()) mark.note = row[3].slice(0, MAX_NOTE);
        if (typeof row[4] === 'string' && row[4].trim()) mark.transcript = row[4].slice(0, MAX_TEXT);
        else if (row[4] === 1 && mark.end != null) mark.wantsTranscript = true;
        marks.push(mark);
      }
      videos.push({ id: vid.i, title: typeof vid.t === 'string' ? vid.t.slice(0, 300) : '', marks });
    }
    return { kind: data.k === 'collection' ? 'collection' : 'video', name: typeof data.n === 'string' ? data.n.slice(0, 120) : '', videos };
  }

  // Recognise any StarNotate link: a YouTube link with #sm=, or a share page link with #d=.
  function parseLink(text) {
    const s = String(text || '').trim();
    let m = s.match(/[#&]d=([A-Za-z0-9_-]+)/);
    if (m) return { type: 'doc', payload: m[1] };
    m = s.match(/[#&]sm=([A-Za-z0-9_-]+)/);
    if (m) {
      const v = s.match(/[?&]v=([A-Za-z0-9_-]{6,20})/);
      if (v) return { type: 'video', videoId: v[1], payload: m[1] };
    }
    return null;
  }

  globalThis.StarShare = { encode, decode, link, encodeDoc, decodeDoc, packJson, unpackJson, parseLink };
})();
