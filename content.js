// StarNotate for YouTube — content script
// Blue stars on the timeline. Hover a star to: transcribe the video from that
// point until you press Stop (the section turns blue), or leave a note instead.
(() => {
  'use strict';

  const STAR = '★';
  const BLUE = '#3ea6ff';
  const PALETTE = ['#3ea6ff', '#ff4e45', '#ffd23f', '#2ecc71', '#b06bff', '#ff6fb5', '#ff9f1c', '#ffffff'];
  let defaultColor = BLUE;
  let speechLang = '';   // '' = browser language
  let voiceFilter = true;  // clean up audio before speech recognition
  const colorOf = (m) => m.color || defaultColor;

  async function loadSettings() {
    try {
      const r = await chrome.storage.local.get('settings');
      defaultColor = r.settings?.defaultColor || BLUE;
      speechLang = r.settings?.speechLang || '';
      voiceFilter = r.settings?.voiceFilter !== false;
    } catch { /* keep default */ }
    const b = $('#movie_player .ysm-btn');
    if (b) b.style.color = defaultColor;
  }

  let videoId = null;
  let marks = [];          // [{id, t, end?, transcript?, note?, created}]
  let layer = null;        // overlay inside the progress bar
  let popover = null;
  let hideTimer = null;
  let rec = null;          // active transcription session
  let boundVideo = null;
  let initToken = 0;

  // ---------- helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const getPlayer = () => $('#movie_player');
  const getVideo = () => $('#movie_player video.html5-main-video') || $('#movie_player video');
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const getMark = (id) => marks.find((m) => m.id === id);
  const pct = (t, d) => `${Math.max(0, Math.min(100, (t / d) * 100))}%`;
  const key = (id) => `marks:${id}`;

  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(x).padStart(2, '0')}`;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function btn(label, onClick, variant) {
    const b = el('button', 'ysm-b' + (variant ? ` ysm-b-${variant}` : ''), label);
    b.type = 'button';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); });
    return b;
  }

  // Keep YouTube's own shortcuts / seeking from reacting to clicks and typing in our UI.
  function isolate(node) {
    ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'pointerdown', 'pointerup',
      'click', 'dblclick', 'wheel', 'contextmenu'].forEach((t) =>
      node.addEventListener(t, (e) => e.stopPropagation()));
  }

  function currentWatchId() {
    if (location.pathname !== '/watch') return null;
    return new URLSearchParams(location.search).get('v');
  }

  function videoTitle() {
    const h = $('h1.ytd-watch-metadata yt-formatted-string') || $('h1.ytd-watch-metadata');
    return (h?.textContent || document.title.replace(/ - YouTube$/, '')).trim();
  }

  // ---------- storage ----------
  async function load() {
    const r = await chrome.storage.local.get(key(videoId));
    marks = r[key(videoId)]?.marks || [];
  }

  async function save() {
    if (!alive() || !videoId) return;
    const k = key(videoId);
    try {
      if (!marks.length) { await chrome.storage.local.remove(k); return; }
      // Keep anything else stored on the video (collections, tags) and only update ours.
      const prev = (await chrome.storage.local.get(k))[k] || {};
      await chrome.storage.local.set({ [k]: { ...prev, title: videoTitle(), updated: Date.now(), marks } });
    } catch (e) { console.warn('[StarNotate] save failed', e); }
  }

  // ---------- timeline rendering ----------
  function ensureLayer() {
    const bar = $('#movie_player .ytp-progress-bar');
    if (!bar) return null;
    if (layer && layer.isConnected && bar.contains(layer)) return layer;
    layer?.remove();
    layer = el('div', 'ysm-layer');
    bar.appendChild(layer);
    return layer;
  }

  function render() {
    if (!videoId) return;
    const L = ensureLayer();
    const v = getVideo();
    if (!L || !v || !isFinite(v.duration) || !v.duration) return;
    const d = v.duration;
    L.textContent = '';

    for (const m of marks) {
      if (m.end != null && m.end > m.t) {
        const seg = el('div', 'ysm-seg');
        seg.style.left = pct(m.t, d);
        seg.style.width = pct(m.end - m.t, d);
        seg.style.setProperty('--ysm-c', colorOf(m));
        seg.dataset.id = m.id;
        seg.dataset.t = m.t;
        seg.dataset.end = m.end;
        seg.appendChild(el('div', 'ysm-fill'));
        L.appendChild(seg);
      }
    }
    updateFills();

    if (sharePreview) {
      for (const m of sharePreview) {
        const c = m.color || defaultColor;
        if (m.end != null && m.end > m.t) {
          const g = el('div', 'ysm-seg ysm-ghost-seg');
          g.style.left = pct(m.t, d);
          g.style.width = pct(m.end - m.t, d);
          g.style.setProperty('--ysm-c', c);
          L.appendChild(g);
        }
        const gs = el('div', 'ysm-star ysm-ghost-star', STAR);
        gs.style.left = pct(m.t, d);
        gs.style.setProperty('--ysm-c', c);
        L.appendChild(gs);
      }
    }

    if (rec) {
      const live = el('div', 'ysm-seg ysm-live');
      live.style.left = pct(rec.start, d);
      live.style.width = pct(Math.max(0, rec.max - rec.start), d);
      const rm = getMark(rec.id);
      if (rm) live.style.setProperty('--ysm-c', colorOf(rm));
      L.appendChild(live);
    }

    for (const m of marks) {
      const s = el('div', 'ysm-star', STAR);
      if (m.note) s.classList.add('ysm-has-note');
      if (rec && rec.id === m.id) s.classList.add('ysm-recording');
      s.style.left = pct(m.t, d);
      s.style.setProperty('--ysm-c', colorOf(m));
      s.dataset.id = m.id;
      s.title = '';
      isolate(s);
      s.addEventListener('click', () => { if (!justDragged) seek(m.t, false); });
      s.addEventListener('mouseenter', () => { setHover(true); if (!dragging) showPopover(m.id, s); });
      s.addEventListener('mouseleave', () => { setHover(false); scheduleHide(); });
      attachDrag(s, m.id, 'star');
      L.appendChild(s);

      // White circle marking the end of a range.
      if (m.end != null && m.end > m.t) {
        const e = el('div', 'ysm-end');
        e.style.left = pct(m.end, d);
        e.style.setProperty('--ysm-c', colorOf(m));
        e.dataset.id = m.id;
        isolate(e);
        e.addEventListener('click', () => { if (!justDragged) seek(m.end, false); });
        e.addEventListener('mouseenter', () => { setHover(true); if (!dragging) showPopover(m.id, e); });
        e.addEventListener('mouseleave', () => { setHover(false); scheduleHide(); });
        attachDrag(e, m.id, 'end');
        L.appendChild(e);
      }
    }
  }

  // ---------- drag to create / adjust a range ----------
  // Drag a plain star  -> pull out an end circle (creates a range).
  // Drag a range's star -> move the start.  Drag the white circle -> move the end.
  let dragging = false;
  let justDragged = false;
  const MIN_RANGE = 0.5;

  function attachDrag(node, id, kind) {
    node.style.touchAction = 'none';
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || rec) return;
      const m = getMark(id);
      const v = getVideo();
      const bar = $('#movie_player .ytp-progress-bar');
      if (!m || !v || !bar || !v.duration) return;
      e.preventDefault();

      const d = v.duration;
      const mode = kind === 'end' ? 'end' : (m.end != null ? 'start' : 'create');
      const startX = e.clientX;
      let moved = false;
      let val = mode === 'start' ? m.t : (m.end ?? m.t);
      let handle = null, preview = null, tip = null;

      try { node.setPointerCapture(e.pointerId); } catch { /* ignore */ }

      const timeAt = (x) => {
        const r = bar.getBoundingClientRect();
        return Math.max(0, Math.min(d, ((x - r.left) / r.width) * d));
      };

      const setup = () => {
        dragging = true;
        keepAwake('drag', true);
        hidePopover();
        document.documentElement.classList.add('ysm-dragging');
        const old = layer.querySelector(`.ysm-seg[data-id="${CSS.escape(id)}"]`);
        if (old) old.style.display = 'none';
        preview = el('div', 'ysm-seg ysm-preview');
        preview.style.setProperty('--ysm-c', colorOf(m));
        layer.prepend(preview);
        if (mode === 'create') {
          handle = el('div', 'ysm-end ysm-ghost');
          handle.style.setProperty('--ysm-c', colorOf(m));
          layer.appendChild(handle);
        } else {
          handle = node;
          if (mode === 'end') layer.querySelector(`.ysm-star[data-id="${CSS.escape(id)}"]`)?.classList.add('ysm-anchor');
        }
        tip = el('div', 'ysm-tip');
        layer.appendChild(tip);
      };

      const update = (t) => {
        let s, en;
        if (mode === 'start') {
          val = Math.min(t, m.end - MIN_RANGE);
          s = val; en = m.end;
        } else {
          val = Math.max(t, m.t + MIN_RANGE);
          s = m.t; en = val;
        }
        handle.style.left = pct(val, d);
        preview.style.left = pct(s, d);
        preview.style.width = pct(en - s, d);
        tip.style.left = pct(val, d);
        tip.textContent = `${fmt(s)} – ${fmt(en)}  (${fmt(en - s)})`;
      };

      const onMove = (ev) => {
        if (!moved && Math.abs(ev.clientX - startX) < 4) return;
        if (!moved) { moved = true; setup(); }
        update(timeAt(ev.clientX));
      };

      let done = false;
      const finish = async (apply) => {
        if (done) return;
        done = true;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
        window.removeEventListener('blur', onCancel);
        node.removeEventListener('lostpointercapture', onLost);
        try { node.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        if (!moved) return;
        dragging = false;
        keepAwake('drag', false);
        justDragged = true;
        setTimeout(() => { justDragged = false; }, 50);
        document.documentElement.classList.remove('ysm-dragging');
        const mk = getMark(id);
        if (apply && mk) {
          if (mode === 'start') mk.t = val; else mk.end = val;
          refreshTranscript(mk);
          marks.sort((a, b) => a.t - b.t);
          await save();
          if (mode === 'create') toast(`Range ${fmt(mk.t)} – ${fmt(mk.end)} set — hover it to transcribe or add a note`);
        }
        render();
      };
      const onUp = (ev) => { if (ev.pointerId == null || ev.pointerId === e.pointerId) finish(true); };
      const onCancel = () => finish(false);
      // If YouTube redraws the bar mid-drag we lose the capture; the window listeners still see the release.
      const onLost = () => { if (!moved) finish(false); };

      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('blur', onCancel);
      node.addEventListener('lostpointercapture', onLost);
    });
  }

  // Fill each range rail solid up to the playhead, so progress through it is visible.
  function updateFills() {
    const v = getVideo();
    if (!layer || !v) return;
    const now = v.currentTime;
    for (const seg of layer.querySelectorAll('.ysm-seg[data-end]')) {
      const t = +seg.dataset.t, end = +seg.dataset.end;
      const f = Math.max(0, Math.min(1, (now - t) / (end - t)));
      const fill = seg.firstElementChild;
      if (fill) fill.style.width = `${f * 100}%`;
    }
  }

  const findStarEl = (id) => layer?.querySelector(`.ysm-star[data-id="${CSS.escape(id)}"]`) || null;

  function seek(t, play) {
    const v = getVideo();
    if (!v) return;
    v.currentTime = t;
    if (play) v.play();
  }

  // ---------- popover ----------
  // While the mouse is on our stars or popover, hide YouTube's own hover preview
  // (thumbnail, chapter title, "pull up for precise seeking") so it can't cover them.
  function setHover(on) {
    getPlayer()?.classList.toggle('ysm-hover', !!on);
    keepAwake('hover', !!on);
  }

  // YouTube hides its controls after a few seconds without mouse movement. While
  // you're dragging, hovering a star or using a star's popup, keep them showing.
  const awake = new Set();
  let awakeTimer = null;
  let lastMouse = { x: 0, y: 0 };
  window.addEventListener('mousemove', (e) => { lastMouse = { x: e.clientX, y: e.clientY }; }, true);

  function nudgePlayer() {
    const p = getPlayer();
    if (!p) return;
    const r = p.getBoundingClientRect();
    const x = Math.min(Math.max(lastMouse.x, r.left + 1), r.right - 1);
    const y = Math.min(Math.max(lastMouse.y, r.top + 1), r.bottom - 1);
    p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
  }

  function keepAwake(reason, on) {
    if (on) awake.add(reason); else awake.delete(reason);
    const p = getPlayer();
    p?.classList.toggle('ysm-keep', awake.size > 0);
    if (awake.size && !awakeTimer) {
      nudgePlayer();
      awakeTimer = setInterval(nudgePlayer, 1000);
    } else if (!awake.size && awakeTimer) {
      clearInterval(awakeTimer);
      awakeTimer = null;
    }
  }

  function hidePopover() {
    clearTimeout(hideTimer);
    if (popover?.matches(':hover')) setHover(false);
    popover?.remove();
    popover = null;
    keepAwake('popover', false);
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (popover && !popover.classList.contains('ysm-editing')) hidePopover();
    }, 350);
  }

  function positionPopover(p, anchor, player) {
    const pr = player.getBoundingClientRect();
    const ar = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : null;
    const w = p.offsetWidth;
    let x = ar ? ar.left + ar.width / 2 - pr.left - w / 2 : (pr.width - w) / 2;
    x = Math.max(8, Math.min(pr.width - w - 8, x));
    const bottom = ar && ar.width ? pr.bottom - ar.top + 6 : 72;
    p.style.left = `${x}px`;
    p.style.bottom = `${bottom}px`;
  }

  function showPopover(id, anchor, mode = 'view') {
    const m = getMark(id);
    const player = getPlayer();
    if (!m || !player) return;
    hidePopover();

    const p = el('div', 'ysm-pop');
    popover = p;
    keepAwake('popover', true);
    isolate(p);
    p.addEventListener('mouseenter', () => { clearTimeout(hideTimer); setHover(true); });
    p.addEventListener('mouseleave', () => { setHover(false); scheduleHide(); });

    const head = el('div', 'ysm-head');
    head.append(el('span', 'ysm-head-star', STAR),
      el('span', 'ysm-head-time', m.end != null ? `${fmt(m.t)} – ${fmt(m.end)}` : fmt(m.t)));
    head.querySelector('.ysm-head-star').style.color = colorOf(m);
    p.append(head);

    if (mode !== 'note') {
      const setColor = async (c) => {
        const mk = getMark(id);
        if (!mk) return;
        mk.color = c;
        await save();
        render();
        showPopover(id, findStarEl(id));
      };
      const sw = el('div', 'ysm-swatches');
      const cur = colorOf(m).toLowerCase();
      for (const c of PALETTE) {
        const s = el('button', 'ysm-sw' + (c === cur ? ' ysm-sw-on' : ''));
        s.type = 'button';
        s.title = c;
        s.style.background = c;
        s.addEventListener('click', (e) => { e.stopPropagation(); setColor(c); });
        sw.append(s);
      }
      const custom = el('label', 'ysm-sw ysm-sw-custom' + (PALETTE.includes(cur) ? '' : ' ysm-sw-on'));
      custom.title = 'Custom colour';
      if (!PALETTE.includes(cur)) custom.style.background = cur;
      const input = el('input');
      input.type = 'color';
      input.value = cur.length === 7 ? cur : BLUE;
      // Keep the popover open while the native picker is in use.
      input.addEventListener('click', () => p.classList.add('ysm-editing'));
      input.addEventListener('change', () => setColor(input.value));
      custom.append(input);
      sw.append(custom);
      head.append(sw);
    }

    if (mode === 'note') {
      p.classList.add('ysm-editing');
      const ta = el('textarea', 'ysm-ta');
      ta.value = m.note || '';
      ta.placeholder = 'Write a note about this moment…';
      ta.rows = 4;
      const row = el('div', 'ysm-row');
      const cancel = btn('Cancel', () => showPopover(id, findStarEl(id)));
      const ok = btn('Save note', async () => {
        const mk = getMark(id);
        if (!mk) return hidePopover();
        mk.note = ta.value.trim() || undefined;
        await save();
        render();
        showPopover(id, findStarEl(id));
      }, 'primary');
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ok.click();
        if (e.key === 'Escape') cancel.click();
      });
      row.append(el('span', 'ysm-hint', 'Ctrl+Enter to save'), cancel, ok);
      p.append(ta, row);
      setTimeout(() => ta.focus(), 0);
    } else {
      const recordingThis = rec && rec.id === m.id;
      if (recordingThis) {
        p.append(el('div', 'ysm-muted', 'Transcribing… press Stop when you’re done.'));
      } else if (m.transcript) {
        p.append(el('div', 'ysm-label', m.heard ? 'Transcript \u00b7 heard from audio' : m.auto ? 'Transcript \u00b7 auto captions' : 'Transcript'), el('div', 'ysm-transcript', m.transcript));
      } else if (m.end != null && m.transcribed) {
        p.append(el('div', 'ysm-muted', 'No captions were available, so only the section was marked.'));
      }
      if (m.note) p.append(el('div', 'ysm-label', 'Note'), el('div', 'ysm-note', m.note));
      if (!recordingThis) {
        if (m.end == null) {
          if (!m.note) p.append(el('div', 'ysm-muted', 'Transcribe plays from here until you stop. Or drag the star sideways to mark a range \u2014 ranges transcribe instantly, no replay needed.'));
        } else {
          p.append(el('div', 'ysm-muted', 'Drag the star or the white circle to adjust.'));
        }
      }

      const actions = el('div', 'ysm-actions');
      if (recordingThis) {
        actions.append(btn('■ Stop', () => stopTranscribe(), 'primary'));
      } else {
        actions.append(btn(m.transcribed ? '🎙 Re-transcribe' : m.end != null ? '🎙 Transcribe range' : '🎙 Transcribe',
          () => startTranscribe(id), 'primary'));
      }
      actions.append(btn(m.note ? '📝 Edit note' : '📝 Note', () => showPopover(id, anchor, 'note')));
      actions.append(btn('▶ Play', () => seek(m.t, true)));
      actions.append(btn('\uD83D\uDCD2 Hub', () => { try { chrome.runtime.sendMessage({ type: 'open-hub', videoId }); } catch { /* extension reloaded */ } }));
      if (m.transcript || m.note) {
        actions.append(btn('Copy', async (e) => {
          const text = [`${fmt(m.t)}${m.end != null ? ' – ' + fmt(m.end) : ''}`, m.transcript, m.note && `Note: ${m.note}`]
            .filter(Boolean).join('\n');
          try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Failed'; }
        }));
      }
      actions.append(btn('🗑', async () => {
        if (rec && rec.id === id) await stopTranscribe(true);
        marks = marks.filter((x) => x.id !== id);
        hidePopover();
        await save();
        render();
      }, 'danger'));
      p.append(actions);
    }

    player.appendChild(p);
    positionPopover(p, anchor, player);
  }

  // Close an open note editor when clicking elsewhere.
  document.addEventListener('mousedown', () => {
    if (popover && popover.classList.contains('ysm-editing')) hidePopover();
  });

  // ---------- instant transcription (no replay needed) ----------
  // The player downloads the whole caption file with timestamps; main.js passes
  // it to us. For a range we just cut out the words between the star and circle.
  const captionCache = new Map();   // videoId -> { cues: [{t, d, text}], lang, kind }

  function decodeEntities(s) {
    if (!s || !s.includes('&')) return s;
    return new DOMParser().parseFromString(s, 'text/html').documentElement.textContent;
  }

  function parseCaptions(text) {
    const cues = [];
    const src = (text || '').trimStart();
    if (src.startsWith('{')) {
      let j;
      try { j = JSON.parse(src); } catch { return cues; }
      for (const ev of j.events || []) {
        if (!ev.segs) continue;
        const base = ev.tStartMs || 0;
        const d = (ev.dDurationMs || 0) / 1000;
        if (ev.segs.length === 1) {
          const w = ev.segs[0].utf8 || '';
          if (w.trim()) cues.push({ t: base / 1000, d, text: w });
          continue;
        }
        for (const sg of ev.segs) {                       // auto-captions: one seg per word
          const w = sg.utf8 || '';
          if (w.trim()) cues.push({ t: (base + (sg.tOffsetMs || 0)) / 1000, d: 0, text: w });
        }
      }
    } else if (src.startsWith('<')) {
      const doc = new DOMParser().parseFromString(src, 'text/xml');
      doc.querySelectorAll('p').forEach((p) => {               // srv3
        const base = +p.getAttribute('t') || 0;
        const d = (+p.getAttribute('d') || 0) / 1000;
        const ss = p.querySelectorAll('s');
        if (ss.length) ss.forEach((x) => cues.push({ t: (base + (+x.getAttribute('t') || 0)) / 1000, d: 0, text: x.textContent }));
        else if (p.textContent.trim()) cues.push({ t: base / 1000, d, text: p.textContent });
      });
      doc.querySelectorAll('text').forEach((x) => {            // srv1
        cues.push({ t: +x.getAttribute('start') || 0, d: +x.getAttribute('dur') || 0, text: decodeEntities(x.textContent) });
      });
    }
    return cues.sort((a, b) => a.t - b.t);
  }

  function sliceTranscript(cues, t, end) {
    return cues
      .filter((c) => c.t < end && (c.t >= t - 0.25 || (c.d && c.t + c.d > t + 0.5)))
      .map((c) => c.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/ ([,.!?;:])/g, '$1')
      .trim();
  }

  function storeTrack(url, text) {
    let u;
    try { u = new URL(url, location.origin); } catch { return; }
    const vid = u.searchParams.get('v');
    if (!vid) return;
    if (u.searchParams.get('tlang')) return;   // skip auto-translated tracks
    const cues = parseCaptions(text);
    if (!cues.length) return;
    captionCache.set(vid, { cues, lang: u.searchParams.get('lang') || '', kind: u.searchParams.get('kind') || '' });
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.source !== 'ysm-captions' || e.data.type !== 'track') return;
    storeTrack(e.data.url, e.data.text);
  });

  function requestTracks() {
    return new Promise((resolve) => {
      const id = uid();
      const on = (e) => {
        if (e.source !== window || e.data?.source !== 'ysm-captions' || e.data.type !== 'tracks' || e.data.id !== id) return;
        window.removeEventListener('message', on);
        clearTimeout(timer);
        resolve(e.data);
      };
      const timer = setTimeout(() => { window.removeEventListener('message', on); resolve(null); }, 1500);
      window.addEventListener('message', on);
      window.postMessage({ source: 'ysm-content', type: 'get-tracks', id }, location.origin);
    });
  }

  function pickTrack(tracks) {
    const pref = (navigator.language || 'en').slice(0, 2).toLowerCase();
    const manual = tracks.filter((t) => t.kind !== 'asr');
    return manual.find((t) => t.lang?.toLowerCase().startsWith(pref))
      || manual[0]
      || tracks.find((t) => t.lang?.toLowerCase().startsWith(pref))
      || tracks[0];
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Returns { status: 'ok', data } | { status: 'none' } (video has no captions) | { status: 'failed' }
  async function getCaptions(vid) {
    if (captionCache.has(vid)) return { status: 'ok', data: captionCache.get(vid) };

    const info = await requestTracks();
    const tracks = info && info.ok && info.videoId === vid ? info.tracks : null;   // null = couldn't tell
    if (tracks && !tracks.length) return { status: 'none' };

    // 1) Ask YouTube for the caption file directly.
    const tr = tracks && tracks.length ? pickTrack(tracks) : null;
    if (tr?.baseUrl) {
      try {
        const url = new URL(tr.baseUrl, location.origin);
        url.searchParams.set('fmt', 'json3');
        const res = await fetch(url.toString(), { credentials: 'include' });
        if (res.ok) storeTrack(url.toString(), await res.text());
        if (captionCache.has(vid)) return { status: 'ok', data: captionCache.get(vid) };
      } catch { /* fall through */ }
    }

    // 2) Briefly switch captions on so the player downloads the file itself.
    const cc = captionsButton();
    if (!cc) return { status: tracks && tracks.length ? 'failed' : 'none' };
    const wasOn = cc.getAttribute('aria-pressed') === 'true';
    if (!wasOn) hideCaptions(true);                 // switched on only for us: keep them invisible
    if (wasOn) { cc.click(); await sleep(150); }   // off/on makes the player re-request it
    cc.click();
    for (let i = 0; i < 40 && !captionCache.has(vid); i++) await sleep(100);
    if (!wasOn && cc.getAttribute('aria-pressed') === 'true') cc.click();
    if (!wasOn) setTimeout(() => { if (!rec) hideCaptions(false); }, 300);
    return captionCache.has(vid) ? { status: 'ok', data: captionCache.get(vid) } : { status: 'failed' };
  }

  // ---------- listening to the audio (for videos without captions) ----------
  // Takes the sound straight from the <video> and runs it through Chrome's speech
  // recogniser. Uses on-device recognition when Chrome offers it for the language.
  const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
  const speechSupported = () => !!SR() && typeof HTMLMediaElement.prototype.captureStream === 'function';
  const listenLang = () => speechLang || navigator.language || 'en-US';

  // Light voice filter: keep the speech band, a gentle gate that waits before
  // closing (so word starts and ends aren't clipped), then even out the volume.
  // Only the recogniser hears this; what you hear from the video is unchanged.
  function buildVoiceFilter(rawTrack) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    const src = ctx.createMediaStreamSource(new MediaStream([rawTrack]));

    const highpass = ctx.createBiquadFilter();       // cut rumble, hum, bass (two stages = steeper)
    highpass.type = 'highpass';
    highpass.frequency.value = 110;
    highpass.Q.value = 0.54;
    const highpass2 = ctx.createBiquadFilter();
    highpass2.type = 'highpass';
    highpass2.frequency.value = 110;
    highpass2.Q.value = 1.31;
    const lowpass = ctx.createBiquadFilter();        // cut hiss and cymbals (two stages = steeper)
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 7000;
    lowpass.Q.value = 0.54;
    const lowpass2 = ctx.createBiquadFilter();
    lowpass2.type = 'lowpass';
    lowpass2.frequency.value = 7000;
    lowpass2.Q.value = 1.31;
    const presence = ctx.createBiquadFilter();       // lift the clarity of voices a little
    presence.type = 'peaking';
    presence.frequency.value = 2500;
    presence.Q.value = 1;
    presence.gain.value = 3;

    const gate = ctx.createGain();
    const meter = ctx.createAnalyser();
    meter.fftSize = 1024;

    const comp = ctx.createDynamicsCompressor();    // lift quiet speakers, tame loud bursts
    comp.threshold.value = -32;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    const makeup = ctx.createGain();
    makeup.gain.value = 1.2;
    const out = ctx.createMediaStreamDestination();

    src.connect(highpass).connect(highpass2).connect(lowpass).connect(lowpass2).connect(presence);
    presence.connect(meter);
    presence.connect(gate).connect(comp).connect(makeup).connect(out);

    // Gate: open fast on sound above about -50 dB, close slowly after 350 ms of quiet,
    // and never fully shut (floor at 10%) so nothing is cut dead.
    const OPEN_DB = -50, HOLD_MS = 350, FLOOR = 0.1;
    const buf = new Float32Array(meter.fftSize);
    let lastLoud = 0, open = true;
    gate.gain.value = 1;
    const timer = setInterval(() => {
      meter.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const db = 10 * Math.log10(sum / buf.length + 1e-12);
      const now = performance.now();
      if (db > OPEN_DB) lastLoud = now;
      const shouldOpen = now - lastLoud < HOLD_MS;
      if (shouldOpen !== open) {
        open = shouldOpen;
        gate.gain.setTargetAtTime(open ? 1 : FLOOR, ctx.currentTime, open ? 0.005 : 0.12);
      }
    }, 20);

    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return {
      track: out.stream.getAudioTracks()[0],
      close() {
        clearInterval(timer);
        try { rawTrack.stop(); } catch { /* ignore */ }
        try { out.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
        ctx.close().catch(() => {});
      },
    };
  }

  async function getAudioTrack(v) {
    let stream;
    try { stream = v.captureStream(); } catch { return null; }
    for (let i = 0; i < 30; i++) {          // the audio track appears once the video is playing
      const t = stream.getAudioTracks().find((x) => x.readyState === 'live');
      if (t) return t;
      await sleep(100);
    }
    return null;
  }

  function createListener(r, v) {
    const L = { stopped: false, recog: null, track: null, interim: '', error: '', local: false, ended: null };
    const Ctor = SR();

    const begin = () => {
      if (L.stopped || rec !== r) return;
      const recog = new Ctor();
      recog.continuous = true;
      recog.interimResults = true;
      recog.lang = listenLang();
      if (L.local) { try { recog.processLocally = true; } catch { /* ignore */ } }
      recog.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const txt = (e.results[i][0]?.transcript || '').trim();
          if (!txt) continue;
          if (e.results[i].isFinal) r.lines.push(txt); else interim += ` ${txt}`;
        }
        L.interim = interim.trim();
      };
      recog.onerror = (e) => {
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        const msgs = {
          'network': 'Couldn\u2019t reach Chrome\u2019s speech service',
          'not-allowed': 'Chrome blocked speech recognition here',
          'service-not-allowed': 'Chrome blocked speech recognition here',
          'language-not-supported': `Chrome can\u2019t recognise ${listenLang()} \u2014 change the language in the library`,
          'audio-capture': 'Couldn\u2019t get the video\u2019s audio',
        };
        L.error = msgs[e.error] || `Speech recognition stopped (${e.error})`;
      };
      recog.onend = () => {
        if (L.interim) { r.lines.push(L.interim); L.interim = ''; }
        if (L.stopped) { L.ended?.(); return; }
        if (L.error || rec !== r) return;
        // Chrome ends recognition after silences; carry on while the video plays.
        if (v.paused) v.addEventListener('play', () => setTimeout(begin, 150), { once: true });
        else setTimeout(begin, 150);
      };
      L.recog = recog;
      try { recog.start(L.track); } catch (err) { L.error = 'This version of Chrome can\u2019t listen to video audio'; }
    };

    L.start = async () => {
      L.track = await getAudioTrack(v);
      if (!L.track) { L.error = 'Couldn\u2019t get the video\u2019s audio'; return; }
      if (voiceFilter) {
        try {
          L.filter = buildVoiceFilter(L.track);
          if (L.filter?.track) L.track = L.filter.track;
        } catch { L.filter = null; }   // fall back to the raw audio
      }
      try {
        if (typeof Ctor.available === 'function') {
          const st = await Ctor.available({ langs: [listenLang()], processLocally: true });
          L.local = st === 'available';
        }
      } catch { /* on-device not offered */ }
      begin();
    };

    L.finish = () => new Promise((resolve) => {
      L.stopped = true;
      const done = () => {
        try { L.track?.stop(); } catch { /* ignore */ }
        try { L.filter?.close(); } catch { /* ignore */ }
        resolve();
      };
      if (!L.recog) return done();
      L.ended = done;
      try { L.recog.stop(); } catch { done(); return; }
      setTimeout(() => { if (L.interim) { r.lines.push(L.interim); L.interim = ''; } done(); }, 1500);   // don't wait forever
    });

    return L;
  }

  function switchToListening(why) {
    const r = rec;
    const v = getVideo();
    if (!r || r.mode === 'listen' || !v) return;
    if (r.ccTurnedOn) {
      const cc = $('#movie_player .ytp-subtitles-button');
      if (cc && cc.getAttribute('aria-pressed') === 'true') cc.click();
      r.ccTurnedOn = false;
      setTimeout(() => hideCaptions(false), 300);
    }
    r.mode = 'listen';
    r.lines = [];
    r.switchedAt = v.currentTime;
    r.listenBtn?.remove();
    r.listener = createListener(r, v);
    r.listener.start();
    if (why === 'auto') toast('No captions came through \u2014 listening to the audio instead');
  }

  // Captions we switch on ourselves are made invisible (they're still read behind the scenes);
  // the transcription bar at the top shows the words instead.
  function hideCaptions(on) {
    getPlayer()?.classList.toggle('ysm-cc-hidden', !!on);
  }

  async function startTranscribe(id) {
    const m = getMark(id);
    if (!m) return;
    if (m.end == null || m.end <= m.t) return startLiveTranscribe(id);   // single star: transcribe as it plays

    hidePopover();
    if (rec) await stopTranscribe();
    const forVideo = videoId;
    toast('Transcribing range…');
    const r = await getCaptions(forVideo);
    if (videoId !== forVideo) return;
    const mk = getMark(id);
    if (!mk) return;

    if (r.status === 'ok') {
      mk.transcript = sliceTranscript(r.data.cues, mk.t, mk.end) || undefined;
      mk.transcribed = true;
      if (r.data.kind === 'asr') mk.auto = true; else delete mk.auto;
      await save();
      render();
      toast(mk.transcript ? `Transcribed ${fmt(mk.t)} – ${fmt(mk.end)}` : 'No speech in this range');
      const star = findStarEl(id);
      if (star) showPopover(id, star);
    } else if (r.status === 'none') {
      if (speechSupported()) {
        toast('No captions on this video \u2014 listening to the audio instead');
        startLiveTranscribe(id);
      } else {
        mk.transcribed = true;
        delete mk.transcript;
        await save();
        render();
        toast('This video has no captions, and this version of Chrome can\u2019t listen to video audio');
      }
    } else {
      toast('Couldn’t load the captions directly — transcribing while it plays instead');
      startLiveTranscribe(id);
    }
  }

  // After dragging a transcribed range, refresh its text from the cached captions.
  function refreshTranscript(mk) {
    const c = captionCache.get(videoId);
    if (!mk?.transcribed || !c) return false;
    mk.transcript = sliceTranscript(c.cues, mk.t, mk.end) || undefined;
    return true;
  }

  // ---------- transcription (captures the video's captions) ----------
  function captionsButton() {
    const b = $('#movie_player .ytp-subtitles-button');
    if (!b) return null;
    const cs = getComputedStyle(b);
    if (cs.display === 'none' || b.disabled || b.getAttribute('aria-disabled') === 'true') return null;
    const label = `${b.getAttribute('title') || ''} ${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-title-no-tooltip') || ''} ${b.getAttribute('data-tooltip-title') || ''}`;
    if (/unavailable/i.test(label)) return null;   // YouTube shows the button greyed out on some videos
    return b;
  }

  // Ask the player for its real caption list (more reliable than the CC button).
  // Returns true / false, or null if the player didn't answer.
  async function videoHasCaptions() {
    const info = await requestTracks();
    if (!info || !info.ok || info.videoId !== videoId) return null;   // couldn't tell
    return info.tracks.length > 0;
  }

  function addLine(line) {
    const L = rec.lines;
    for (let i = Math.max(0, L.length - 4); i < L.length; i++) {
      if (L[i] === line || L[i].startsWith(line)) return;      // already have it
      if (line.startsWith(L[i])) { L[i] = line; return; }      // auto-captions grow word by word
    }
    L.push(line);
  }

  function captureCaptions() {
    if (!rec) return;
    const lines = $$('#movie_player .ytp-caption-window-container .caption-visual-line')
      .map((l) => l.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (!lines.length) {
      // Fallback for caption layouts without visual-line wrappers.
      const segs = $$('#movie_player .ytp-caption-segment').map((s) => s.textContent.trim()).filter(Boolean);
      if (segs.length) lines.push(segs.join(' '));
    }
    lines.forEach(addLine);
  }

  function tick() {
    if (!rec) return;
    const v = getVideo();
    if (v && v.currentTime > rec.max) rec.max = v.currentTime;
    if (rec.autoEnd != null && rec.max >= rec.autoEnd) { stopTranscribe(); return; }
    // Captions chosen but nothing has appeared after 6 s of playing: listen instead.
    if (rec.mode === 'captions' && !rec.lines.length && !captionCache.has(videoId)
        && rec.max - rec.start > 6 && speechSupported()) {
      switchToListening('auto');
    }
    captureCaptions();
    const d = v?.duration;
    const live = layer?.querySelector('.ysm-live');
    if (live && d) live.style.width = pct(Math.max(0, rec.max - rec.start), d);
    if (rec.labelEl) rec.labelEl.textContent = `Transcribing ${fmt(rec.start)} → ${fmt(rec.max)}`
      + (rec.autoEnd != null ? ` of ${fmt(rec.autoEnd)}` : '');
    if (rec.liveEl) {
      if (rec.mode === 'captions') {
        rec.liveEl.textContent = rec.lines[rec.lines.length - 1] || 'Waiting for speech\u2026';
      } else if (rec.mode === 'listen') {
        const L = rec.listener;
        const heard = [rec.lines[rec.lines.length - 1], L?.interim].filter(Boolean).join(' ');
        rec.liveEl.textContent = L?.error || heard
          || `Listening${L?.local ? ' on this device' : ''}${L?.filter ? ' \u00b7 voice filter on' : ''}\u2026`;
        rec.pill?.classList.toggle('ysm-pill-error', !!L?.error);
      } else {
        rec.liveEl.textContent = 'No captions, and this Chrome can\u2019t listen to video audio \u2014 marking the section only';
      }
    }
  }

  async function startLiveTranscribe(id) {
    const m = getMark(id);
    const v = getVideo();
    const player = getPlayer();
    if (!m || !v || !player) return;
    if (rec) await stopTranscribe();
    hidePopover();

    const has = await videoHasCaptions();
    const cc = has === false ? null : captionsButton();
    let ccTurnedOn = false;
    if (cc && cc.getAttribute('aria-pressed') !== 'true') { hideCaptions(true); cc.click(); ccTurnedOn = true; }

    const mode = cc ? 'captions' : speechSupported() ? 'listen' : 'none';
    rec = { id, start: m.t, max: m.t, lines: [], hasCC: !!cc, ccTurnedOn, timer: null, mode,
      autoEnd: m.end != null && m.end > m.t ? m.end : null };

    const pill = el('div', 'ysm-pill');
    isolate(pill);
    rec.labelEl = el('span', 'ysm-pill-label');
    rec.liveEl = el('span', 'ysm-pill-live');
    pill.append(el('span', 'ysm-dot'), rec.labelEl, rec.liveEl);
    if (mode === 'captions' && speechSupported()) {
      rec.listenBtn = btn('\uD83C\uDFA7 Listen', () => switchToListening('manual'));
      rec.listenBtn.title = 'Ignore captions and listen to the audio instead';
      pill.append(rec.listenBtn);
    }
    pill.append(btn('■ Stop', () => stopTranscribe(), 'primary'));
    player.appendChild(pill);
    rec.pill = pill;

    v.currentTime = m.t;
    v.play();
    if (mode === 'listen') {
      rec.listener = createListener(rec, v);
      rec.listener.start();
    }
    rec.timer = setInterval(tick, 250);
    render();
    tick();
  }

  async function stopTranscribe(discard = false) {
    if (!rec) return;
    captureCaptions();   // grab any last caption on screen
    const r = rec;
    const vEnd = getVideo();
    const endAt = Math.max(r.max, vEnd ? vEnd.currentTime : 0);
    rec = null;
    clearInterval(r.timer);
    if (r.listener) {
      if (r.labelEl) r.labelEl.textContent = 'Finishing\u2026';
      await r.listener.finish();
    }
    r.pill?.remove();

    if (r.ccTurnedOn) {
      const cc = $('#movie_player .ytp-subtitles-button');
      if (cc && cc.getAttribute('aria-pressed') === 'true') cc.click();
      setTimeout(() => { if (!rec) hideCaptions(false); }, 300);
    }

    const m = getMark(r.id);
    if (m && !discard) {
      const v = getVideo();
      const end = endAt;
      if (r.autoEnd != null && end >= r.autoEnd) m.end = r.autoEnd;   // range finished: keep it exact
      else m.end = end > m.t + 0.5 ? end : m.t + 1;                  // stopped by hand
      m.transcribed = true;
      if (r.autoEnd != null && end >= r.autoEnd) v?.pause();
      // Prefer the full caption file (the player downloaded it when captions came on):
      // it's cleaner than words read off the screen. Fall back to what we read.
      const cached = r.mode === 'listen' ? null : captionCache.get(videoId);
      const fromFile = cached ? sliceTranscript(cached.cues, m.t, m.end) : '';
      m.transcript = fromFile || r.lines.join(' ').replace(/\s+/g, ' ').trim() || undefined;
      if (fromFile && cached.kind === 'asr') m.auto = true;
      if (!fromFile && r.mode === 'listen' && m.transcript) { m.heard = true; delete m.auto; } else delete m.heard;
      await save();
      toast(m.transcript ? `Section ${fmt(m.t)} \u2013 ${fmt(m.end)} saved`
        : r.listener?.error ? `Section marked \u2014 ${r.listener.error}`
        : r.mode === 'listen' ? 'Section marked (no speech heard)' : 'Section marked (no captions found)');
    }
    render();
  }

  // ---------- toolbar button, toast, shortcuts ----------
  function ensureButton() {
    const rc = $('#movie_player .ytp-right-controls');
    if (!rc || rc.querySelector('.ysm-btn')) return;
    const b = el('button', 'ytp-button ysm-btn', STAR);
    b.type = 'button';
    b.title = 'Star this moment (Alt+S)';
    b.style.color = defaultColor;
    b.setAttribute('aria-label', 'Star this moment');
    b.addEventListener('click', (e) => { e.stopPropagation(); rec ? stopTranscribe() : addStar(); });
    rc.prepend(b);
  }

  function toast(msg) {
    const player = getPlayer();
    if (!player) return;
    $('.ysm-toast', player)?.remove();
    const t = el('div', 'ysm-toast', msg);
    player.appendChild(t);
    setTimeout(() => t.classList.add('ysm-toast-out'), 2200);
    setTimeout(() => t.remove(), 2700);
  }

  async function addStar() {
    const v = getVideo();
    if (!v || !videoId) return;
    if (getPlayer()?.classList.contains('ad-showing')) return toast('Can’t star during an ad');
    const t = v.currentTime;
    if (marks.some((m) => Math.abs(m.t - t) < 1)) return toast('There’s already a star here');
    marks.push({ id: uid(), t, color: defaultColor, created: Date.now() });
    marks.sort((a, b) => a.t - b.t);
    await save();
    render();
    toast(`${STAR} Starred at ${fmt(t)} — hover the star for options`);
  }

  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyS' || !videoId) return;
    const tg = e.target;
    if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
    e.preventDefault();
    e.stopPropagation();
    rec ? stopTranscribe() : addStar();
  }, true);

  // ---------- lifecycle ----------
  function bindVideo() {
    const v = getVideo();
    if (!v || v === boundVideo) return;
    boundVideo = v;
    v.addEventListener('loadedmetadata', render);
    v.addEventListener('durationchange', render);
    v.addEventListener('ended', () => { if (rec) stopTranscribe(); });
    v.addEventListener('timeupdate', updateFills);
    v.addEventListener('seeked', updateFills);
  }

  async function init() {
    if (!alive()) return;
    const id = currentWatchId();
    if (id === videoId && layer?.isConnected) return;
    if (rec) await stopTranscribe();
    hidePopover();
    layer?.remove();
    layer = null;
    videoId = id;
    marks = [];
    if (!id) return;
    const tok = ++initToken;
    try { await load(); } catch { return; }
    if (tok !== initToken) return;
    bindVideo();
    ensureButton();
    render();
    checkShared();
  }

  // ---------- receiving shared stars ----------
  let shareBanner = null;
  let sharePreview = null;   // incoming stars shown faintly until accepted

  function pendingShare() {
    let p = null;
    try {
      const raw = sessionStorage.getItem('ysm-share');
      if (raw) {
        const o = JSON.parse(raw);
        if (o.v === videoId) { p = o.p; sessionStorage.removeItem('ysm-share'); }
      }
    } catch { /* ignore */ }
    if (!p) {
      const m = location.hash.match(/[#&]sm=([A-Za-z0-9_-]+)/);
      if (m) p = m[1];
    }
    return p;
  }

  async function checkShared() {
    const p = pendingShare();
    if (!p) return;
    if (/[#&]sm=/.test(location.hash)) {
      try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* ignore */ }
    }
    let incoming;
    try { incoming = await StarShare.decode(p); } catch { toast('That shared-stars link looks broken'); return; }
    if (!incoming.length) return;
    for (let i = 0; i < 50 && !getPlayer(); i++) await sleep(200);
    showShareBanner(incoming);
  }

  function closeShareBanner() {
    shareBanner?.remove();
    shareBanner = null;
    sharePreview = null;
    render();
  }

  function showShareBanner(incoming) {
    const player = getPlayer();
    if (!player) return;
    shareBanner?.remove();
    const n = incoming.length;
    const nR = incoming.filter((m) => m.end != null).length;
    const nN = incoming.filter((m) => m.note).length;
    const bits = [];
    if (nR) bits.push(`${nR} range${nR === 1 ? '' : 's'}`);
    if (nN) bits.push(`${nN} note${nN === 1 ? '' : 's'}`);

    const b = el('div', 'ysm-share');
    isolate(b);
    const text = el('div', 'ysm-share-text');
    text.append(el('strong', null, `\u2605 Shared with you: ${n} star${n === 1 ? '' : 's'}`),
      el('span', null, bits.length ? ` \u00b7 ${bits.join(' \u00b7 ')}` : ''),
      el('div', 'ysm-share-sub', 'Shown faintly on the timeline. Add them to your own stars?'));
    const add = btn('Add to my stars', async () => {
      add.disabled = true;
      add.textContent = 'Adding\u2026';
      await importShared(incoming);
    }, 'primary');
    b.append(text, add, btn('No thanks', closeShareBanner));
    player.appendChild(b);
    shareBanner = b;
    sharePreview = incoming;
    render();
  }

  async function importShared(incoming) {
    let added = 0, merged = 0;
    const needTranscript = [];
    for (const sm of incoming) {
      const same = marks.find((m) => Math.abs(m.t - sm.t) < 1
        && ((m.end == null && sm.end == null) || (m.end != null && sm.end != null && Math.abs(m.end - sm.end) < 1)));
      if (same) {
        if (sm.note && !same.note) { same.note = sm.note; merged++; }
        continue;
      }
      const m = { id: uid(), t: sm.t, color: sm.color || defaultColor, created: Date.now(), shared: true };
      if (sm.end != null) m.end = sm.end;
      if (sm.note) m.note = sm.note;
      marks.push(m);
      added++;
      if (sm.wantsTranscript) needTranscript.push(m.id);
    }
    marks.sort((a, b) => a.t - b.t);
    await save();
    closeShareBanner();
    if (!added && !merged) { toast('You already have all of these stars'); return; }
    const msg = `Added ${added} star${added === 1 ? '' : 's'}${merged ? ` (+${merged} note${merged === 1 ? '' : 's'})` : ''}`;
    if (!needTranscript.length) { toast(msg); return; }

    toast(`${msg} \u2014 rebuilding transcripts\u2026`);
    const r = await getCaptions(videoId);
    if (r.status !== 'ok') { toast(`${msg}. Couldn\u2019t load captions \u2014 hover a range to transcribe it`); return; }
    for (const id of needTranscript) {
      const m = getMark(id);
      if (!m || m.end == null) continue;
      m.transcript = sliceTranscript(r.data.cues, m.t, m.end) || undefined;
      m.transcribed = true;
      if (r.data.kind === 'asr') m.auto = true;
    }
    await save();
    render();
    toast(`${msg}, with transcripts`);
  }

  window.addEventListener('hashchange', () => { if (videoId) checkShared(); });

  document.addEventListener('yt-navigate-start', () => { if (rec) stopTranscribe(); });
  document.addEventListener('yt-navigate-finish', init);

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'seek' && msg.videoId && msg.videoId === videoId) {
      seek(msg.t, true);
      reply({ ok: true });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) { loadSettings().then(render); }
    if (!videoId) return;
    const c = changes[key(videoId)];
    if (!c) return;
    if (dragging) return;
    const next = c.newValue?.marks || [];
    if (JSON.stringify(next) === JSON.stringify(marks)) return;   // our own write
    marks = next;
    hidePopover();
    render();
  });

  // YouTube rebuilds parts of the player; keep our pieces attached.
  const keeper = setInterval(() => {
    if (!alive()) { clearInterval(keeper); return; }
    if (currentWatchId() !== videoId) { init(); return; }
    if (!videoId) return;
    bindVideo();
    ensureButton();
    if (!layer || !layer.isConnected) render();
  }, 1500);

  loadSettings().then(init);
})();
