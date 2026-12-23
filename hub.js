// StarNotate hub — every starred video, Notes-app style.
const PALETTE = ['#3ea6ff', '#ff4e45', '#ffd23f', '#2ecc71', '#b06bff', '#ff6fb5', '#ff9f1c', '#ffffff'];
const BLUE = '#3ea6ff';
const DAY = 86400000;

const $ = (s) => document.querySelector(s);
const listEl = $('#list');
const docEl = $('#doc');
const sharePanel = $('#sharePanel');

let videos = [];
let settings = {};
let selectedId = null;
let mode = safeGet('ysm-mode') || 'transcripts';
let query = '';
let filter = '';           // '' = all, 'c:<collection id>', 't:<tag>'
const expanded = new Set();   // videos whose timestamp list is open

// ---------- helpers ----------
function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function fmt(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(x).padStart(2, '0')}`;
}
const range = (m) => (m.end != null ? `${fmt(m.t)} – ${fmt(m.end)}` : fmt(m.t));
const watchUrl = (id, t) => `https://www.youtube.com/watch?v=${id}${t != null ? `&t=${Math.floor(t)}s` : ''}`;
const colorOf = (m) => m.color || settings.defaultColor || BLUE;
const startOfToday = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime(); };

function groupLabel(ts) {
  const today = startOfToday();
  const d = new Date(ts);
  if (ts >= today) return 'Today';
  if (ts >= today - DAY) return 'Yesterday';
  if (ts >= today - 7 * DAY) return 'Previous 7 Days';
  if (ts >= today - 30 * DAY) return 'Previous 30 Days';
  if (d.getFullYear() === new Date().getFullYear()) return d.toLocaleString(undefined, { month: 'long' });
  return String(d.getFullYear());
}

function shortDate(ts) {
  const today = startOfToday();
  const d = new Date(ts);
  if (ts >= today) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (ts >= today - DAY) return 'Yesterday';
  if (ts >= today - 7 * DAY) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString();
}

function longDate(ts) {
  return new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const transcribed = (v) => (v.marks || []).filter((m) => m.transcript);
const noted = (v) => (v.marks || []).filter((m) => m.note);

function snippet(v) {
  const list = mode === 'notes' ? noted(v) : transcribed(v);
  const first = list[0];
  if (first) return (mode === 'notes' ? first.note : first.transcript).replace(/\s+/g, ' ');
  return mode === 'notes' ? 'No notes yet' : 'No transcripts yet';
}

// ---------- data ----------
async function loadAll() {
  const all = await chrome.storage.local.get(null);
  settings = all.settings || {};
  videos = Object.entries(all)
    .filter(([k]) => k.startsWith('marks:'))
    .map(([k, v]) => ({ id: k.slice(6), title: v.title || k.slice(6), updated: v.updated || 0, marks: v.marks || [], collections: v.collections || [], tags: v.tags || [] }))
    .sort((a, b) => b.updated - a.updated);
}

async function writeVideo(id, mutate) {
  const k = `marks:${id}`;
  const r = await chrome.storage.local.get(k);
  const v = r[k];
  if (!v) return;
  mutate(v);
  v.updated = Date.now();
  await chrome.storage.local.set({ [k]: v });
}

// ---------- sidebar ----------
function matches(v) {
  if (filter.startsWith('c:') && !(v.collections || []).includes(filter.slice(2))) return false;
  if (filter.startsWith('t:') && !(v.tags || []).includes(filter.slice(2))) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return v.title.toLowerCase().includes(q)
    || v.marks.some((m) => (m.transcript || '').toLowerCase().includes(q) || (m.note || '').toLowerCase().includes(q));
}

function renderList() {
  listEl.textContent = '';
  const shown = videos.filter(matches);
  if (!shown.length) {
    listEl.append(el('div', 'empty-list', videos.length ? 'No matches.' : 'No starred videos yet.'));
    return;
  }
  let lastGroup = null;
  for (const v of shown) {
    const g = groupLabel(v.updated);
    if (g !== lastGroup) { listEl.append(el('div', 'group', g)); lastGroup = g; }

    const item = el('div', 'item' + (v.id === selectedId ? ' selected' : ''));
    item.dataset.id = v.id;
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    const row = el('div', 'item-row');
    const body = el('div', 'item-body');
    body.append(el('div', 'item-title', v.title));
    const meta = el('div', 'item-meta');
    meta.append(el('span', 'item-date', shortDate(v.updated)), el('span', 'item-snip', snippet(v)));
    body.append(meta);

    // "★ 2 stars ▾" opens a list of the video's timestamps.
    const sub = el('div', 'item-sub');
    const open = expanded.has(v.id);
    const toggle = el('button', 'stars-toggle' + (open ? ' open' : ''));
    toggle.type = 'button';
    toggle.title = open ? 'Hide timestamps' : 'Show timestamps';
    const starIco = el('span', 'stars', '\u2605');
    starIco.style.setProperty('--c', v.marks[0] ? colorOf(v.marks[0]) : BLUE);
    toggle.append(starIco, ` ${v.marks.length} star${v.marks.length === 1 ? '' : 's'} `, el('span', 'caret', '\u25BE'));
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (expanded.has(v.id)) expanded.delete(v.id); else expanded.add(v.id);
      renderList();
    });
    const nT = transcribed(v).length, nN = noted(v).length;
    sub.append(toggle, el('span', 'counts', `${nT} transcript${nT === 1 ? '' : 's'} \u00b7 ${nN} note${nN === 1 ? '' : 's'}`));
    body.append(sub);

    const img = el('img', 'thumb');
    img.alt = '';
    img.loading = 'lazy';
    img.src = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`;
    img.addEventListener('error', () => img.remove());

    row.append(body, img);
    item.append(row);

    if (open) {
      const list = el('div', 'star-list');
      for (const m of [...v.marks].sort((a, b) => a.t - b.t)) {
        const r = el('button', 'star-row');
        r.type = 'button';
        r.title = 'Jump to this moment';
        r.style.setProperty('--c', colorOf(m));
        r.append(el('span', 'sr-star', '\u2605'), el('span', 'sr-time', range(m)));
        const text = (m.note || m.transcript || '').replace(/\s+/g, ' ');
        if (text) r.append(el('span', 'sr-snip', text));
        r.addEventListener('click', (e) => { e.stopPropagation(); jumpTo(v.id, m.t); });
        list.append(r);
      }
      if (!v.marks.length) list.append(el('div', 'sr-empty', 'No stars'));
      item.append(list);
    }

    item.addEventListener('click', () => select(v.id));
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === item) select(v.id); });
    listEl.append(item);
  }
}

// ---------- document pane ----------
function current() { return videos.find((v) => v.id === selectedId) || null; }

function renderToolbar() {
  const v = current();
  document.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $('#countT').textContent = v ? transcribed(v).length : '';
  $('#countN').textContent = v ? noted(v).length : '';
  const open = $('#openVideo');
  if (v) { open.href = watchUrl(v.id); open.removeAttribute('aria-disabled'); } else { open.removeAttribute('href'); open.setAttribute('aria-disabled', 'true'); }
  $('#exportBtn').disabled = !v;
  $('#shareBtn').disabled = !v || !v.marks.length;
  $('#orgBtn').disabled = !v;
  $('#deleteBtn').disabled = !v;
}

function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; }

function renderDoc() {
  renderToolbar();
  docEl.textContent = '';
  const v = current();
  if (!v) {
    const e = el('div', 'empty-doc');
    e.append(el('div', 'big', '★'), el('div', null, videos.length ? 'Select a video on the left.' : 'Nothing here yet.'));
    if (!videos.length) {
      const tip = el('div');
      tip.append('On any YouTube video, click the ★ in the player or press ', el('kbd', null, 'Alt'), ' + ', el('kbd', null, 'S'), '.');
      e.append(tip);
    }
    docEl.append(e);
    return;
  }

  const inner = el('div', 'doc-inner');
  inner.append(el('div', 'doc-date', longDate(v.updated)));
  inner.append(el('h1', null, v.title));
  const sub = el('div', 'doc-sub');
  const a = el('a', null, 'Watch on YouTube');
  a.href = watchUrl(v.id);
  a.target = '_blank';
  a.rel = 'noopener';
  sub.append(a, ` · ${v.marks.length} star${v.marks.length === 1 ? '' : 's'}`);
  inner.append(sub);
  const cols = (settings.collections || []).filter((c) => (v.collections || []).includes(c.id));
  if (cols.length || (v.tags || []).length) {
    const org = el('div', 'doc-org');
    for (const c of cols) org.append(el('span', 'org-chip', c.name));
    for (const t of v.tags || []) org.append(el('span', 'org-tag', `#${t}`));
    inner.append(org);
  }

  const marks = [...v.marks].sort((x, y) => x.t - y.t);

  if (mode === 'transcripts') {
    const list = marks.filter((m) => m.transcript);
    for (const m of list) {
      const entry = el('section', 'entry');
      entry.append(stamp(v, m, m.heard ? 'heard from audio' : m.auto ? 'auto captions' : ''));
      entry.append(el('p', null, m.transcript));
      inner.append(entry);
    }
    const missing = marks.length - list.length;
    if (!list.length) inner.append(el('div', 'hint', 'No transcripts for this video yet. Open it, hover a star and press Transcribe.'));
    else if (missing) inner.append(el('div', 'hint', `${missing} star${missing === 1 ? ' has' : 's have'} no transcript yet.`));
  } else {
    for (const m of marks) {
      const entry = el('section', 'entry');
      const st = stamp(v, m, m.transcript ? 'transcribed' : '');
      const saved = el('span', 'saved', 'Saved');
      const head = el('div');
      head.append(st, saved);
      const ta = el('textarea', 'note-edit');
      ta.rows = 1;
      ta.placeholder = 'Add a note…';
      ta.value = m.note || '';
      let timer = null;
      ta.addEventListener('input', () => {
        autoGrow(ta);
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const text = ta.value.trim();
          await writeVideo(v.id, (data) => {
            const mk = data.marks.find((x) => x.id === m.id);
            if (mk) { if (text) mk.note = text; else delete mk.note; }
          });
          saved.classList.add('show');
          setTimeout(() => saved.classList.remove('show'), 1200);
        }, 500);
      });
      entry.append(head, ta);
      inner.append(entry);
      requestAnimationFrame(() => autoGrow(ta));
    }
    if (!marks.length) inner.append(el('div', 'hint', 'This video has no stars.'));
  }
  docEl.append(inner);
}

// Jump to a moment: seek the current tab if it's already on this video, otherwise open it.
async function jumpTo(id, t) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const u = tab?.url ? new URL(tab.url) : null;
    if (u && /(^|\.)youtube\.com$/.test(u.hostname) && u.pathname === '/watch' && u.searchParams.get('v') === id) {
      const r = await chrome.tabs.sendMessage(tab.id, { type: 'seek', videoId: id, t });
      if (r?.ok) return;
      await chrome.tabs.update(tab.id, { url: watchUrl(id, t) });
      return;
    }
  } catch { /* fall through */ }
  chrome.tabs.create({ url: watchUrl(id, t) });
}

function stamp(v, m, kind) {
  const s = el('a', 'stamp');
  s.href = watchUrl(v.id, m.t);
  s.target = '_blank';
  s.rel = 'noopener';
  s.title = 'Jump to this moment';
  s.addEventListener('click', (e) => { e.preventDefault(); jumpTo(v.id, m.t); });
  s.style.setProperty('--c', colorOf(m));
  s.append(el('span', null, '★'), el('span', null, range(m)));
  if (kind) s.append(el('span', 'kind', `· ${kind}`));
  return s;
}

function select(id) {
  selectedId = id;
  sharePanel.hidden = true;
  renderList();
  renderDoc();
  listEl.querySelector('.item.selected')?.scrollIntoView({ block: 'nearest' });
}

// ---------- export ----------
function download(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeName = (s) => (s || 'video').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'video';

function exportVideo(kind) {
  const v = current();
  if (!v) return;
  const marks = [...v.marks].sort((x, y) => x.t - y.t);
  let out = '';
  if (kind === 'both') {
    out = `# ${v.title}\n\n[Watch on YouTube](${watchUrl(v.id)})\n`;
    for (const m of marks) {
      if (!m.transcript && !m.note) continue;
      out += `\n## ★ [${range(m)}](${watchUrl(v.id, m.t)})\n\n`;
      if (m.transcript) out += `${m.transcript}\n\n`;
      if (m.note) out += `> **Note:** ${m.note.replace(/\n/g, '\n> ')}\n\n`;
    }
    download(`${safeName(v.title)}.md`, out, 'text/markdown');
    return;
  }
  const field = kind === 'notes' ? 'note' : 'transcript';
  out = `${v.title}\n${watchUrl(v.id)}\n${kind === 'notes' ? 'Notes' : 'Transcripts'}\n`;
  const list = marks.filter((m) => m[field]);
  for (const m of list) out += `\n[${range(m)}] ${watchUrl(v.id, m.t)}\n${m[field]}\n`;
  if (!list.length) out += `\n(No ${kind} yet)\n`;
  download(`${safeName(v.title)} - ${kind === 'notes' ? 'notes' : 'transcripts'}.txt`, out, 'text/plain');
}

// ---------- share ----------

async function refreshShareLink(copy) {
  const v = current();
  if (!v) return;
  const input = $('#shareLink');
  const info = $('#shareInfo');
  const withNotes = $('#shareNotes').checked;
  input.value = 'Making link\u2026';
  try {
    const url = await StarShare.link(v.id, v.marks, { notes: withNotes });
    input.value = url;
    const nN = withNotes ? noted(v).length : 0;
    info.textContent = `${v.marks.length} star${v.marks.length === 1 ? '' : 's'}${nN ? ` \u00b7 ${nN} note${nN === 1 ? '' : 's'}` : ''} \u00b7 ${url.length.toLocaleString()} characters`;
    if (copy) await copyShare();
  } catch (e) {
    input.value = '';
    info.textContent = 'Couldn\u2019t make a link for this video.';
  }
}

async function copyShare() {
  const input = $('#shareLink');
  const btnEl = $('#shareCopy');
  try {
    await navigator.clipboard.writeText(input.value);
  } catch {
    input.select();
    document.execCommand('copy');
  }
  btnEl.textContent = 'Copied \u2713';
  btnEl.classList.add('done');
  setTimeout(() => { btnEl.textContent = 'Copy'; btnEl.classList.remove('done'); }, 1500);
}

$('#shareBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  menu.hidden = true;
  orgPanel.hidden = true;
  if (!sharePanel.hidden) { sharePanel.hidden = true; return; }
  requireSignup(() => { sharePanel.hidden = false; refreshShareLink(true); });
});
sharePanel.addEventListener('click', (e) => e.stopPropagation());
$('#shareNotes').addEventListener('change', () => refreshShareLink(false));
$('#shareCopy').addEventListener('click', copyShare);
$('#shareLink').addEventListener('focus', (e) => e.target.select());
document.addEventListener('click', () => { sharePanel.hidden = true; });

// ---------- settings palette ----------
function renderPalette() {
  const box = $('#palette');
  box.textContent = '';
  const cur = (settings.defaultColor || BLUE).toLowerCase();
  const set = (c) => chrome.storage.local.set({ settings: { ...settings, defaultColor: c } });
  for (const c of PALETTE) {
    const b = el('button', 'sw' + (c === cur ? ' on' : ''));
    b.title = c;
    b.style.background = c;
    b.addEventListener('click', () => set(c));
    box.append(b);
  }
  const custom = el('label', 'sw custom' + (PALETTE.includes(cur) ? '' : ' on'));
  custom.title = 'Custom colour';
  if (!PALETTE.includes(cur)) custom.style.background = cur;
  const input = el('input');
  input.type = 'color';
  input.value = cur.length === 7 ? cur : BLUE;
  input.addEventListener('change', () => set(input.value));
  custom.append(input);
  box.append(custom);
}

// ---------- listening language ----------
const LANGS = [['', 'Same as browser'], ['en-GB', 'English (UK)'], ['en-US', 'English (US)'], ['es-ES', 'Spanish'],
  ['fr-FR', 'French'], ['de-DE', 'German'], ['it-IT', 'Italian'], ['pt-BR', 'Portuguese (Brazil)'], ['pt-PT', 'Portuguese'],
  ['nl-NL', 'Dutch'], ['ar-SA', 'Arabic'], ['ur-PK', 'Urdu'], ['hi-IN', 'Hindi'], ['bn-BD', 'Bengali'], ['pa-IN', 'Punjabi'],
  ['tr-TR', 'Turkish'], ['pl-PL', 'Polish'], ['ru-RU', 'Russian'], ['sw-KE', 'Swahili'], ['yo-NG', 'Yoruba'],
  ['zh-CN', 'Chinese (Mandarin)'], ['ja-JP', 'Japanese'], ['ko-KR', 'Korean']];

function renderVoiceFilter() {
  const box = $('#voiceFilter');
  box.checked = settings.voiceFilter !== false;
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('change', () => chrome.storage.local.set({ settings: { ...settings, voiceFilter: box.checked } }));
  }
}

function renderLang() {
  const sel = $('#speechLang');
  if (!sel.options.length) {
    for (const [code, name] of LANGS) sel.append(new Option(name, code));
    sel.addEventListener('change', () => chrome.storage.local.set({ settings: { ...settings, speechLang: sel.value } }));
  }
  const cur = settings.speechLang || '';
  if (![...sel.options].some((o) => o.value === cur)) sel.append(new Option(cur, cur));
  sel.value = cur;
}

// ---------- events ----------
document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
  mode = b.dataset.mode;
  safeSet('ysm-mode', mode);
  renderList();
  renderDoc();
}));

$('#search').addEventListener('input', (e) => { query = e.target.value.trim(); renderList(); });

const menu = $('#exportMenu');
$('#exportBtn').addEventListener('click', (e) => {
  e.stopPropagation(); sharePanel.hidden = true; orgPanel.hidden = true;
  if (!menu.hidden) { menu.hidden = true; return; }
  requireSignup(() => { menu.hidden = false; });
});
menu.addEventListener('click', (e) => {
  const k = e.target.closest('button')?.dataset.export;
  if (!k) return;
  menu.hidden = true;
  if (['notion', 'readwise', 'obsidian', 'gdocs'].includes(k)) sendTo(k); else exportVideo(k);
});
document.addEventListener('click', () => { menu.hidden = true; });

$('#deleteBtn').addEventListener('click', async () => {
  const v = current();
  if (!v || !confirm(`Remove "${v.title}" and all ${v.marks.length} of its stars?`)) return;
  const idx = videos.indexOf(v);
  await chrome.storage.local.remove(`marks:${v.id}`);
  const next = videos[idx + 1] || videos[idx - 1];
  selectedId = next && next.id !== v.id ? next.id : null;
});


// Up / down arrows move through the list (when not typing).
document.addEventListener('keydown', (e) => {
  if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const t = e.target;
  if (t.matches?.('textarea, input')) return;
  const ids = videos.filter(matches).map((v) => v.id);
  if (!ids.length) return;
  e.preventDefault();
  const i = ids.indexOf(selectedId);
  const n = e.key === 'ArrowDown' ? Math.min(ids.length - 1, i + 1) : Math.max(0, i - 1);
  select(ids[n]);
});

// Live updates from YouTube tabs.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  await loadAll();
  if (selectedId && !current()) selectedId = videos[0]?.id || null;
  renderPalette();
  renderLang();
  renderVoiceFilter();
  renderFilter();
  renderSettings();
  if (!orgPanel.hidden && !orgPanel.contains(document.activeElement)) renderOrg();
  renderList();
  // Don't rebuild the page under someone who is typing a note.
  if (document.activeElement?.classList.contains('note-edit')) { renderToolbar(); return; }
  renderDoc();
});

// ======================================================================
// Organise (collections + tags), share pages, shared collections,
// import, backup, sync and sending to other apps.
// ======================================================================
const CFG = globalThis.STAR_MARKS_CONFIG || {};
const orgPanel = $('#orgPanel');


function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
  const ta = el('textarea'); ta.value = text; document.body.append(ta); ta.select();
  const ok = document.execCommand('copy'); ta.remove(); return ok;
}

// ---------- modals ----------
let lastFocus = null;
function openModal(id) {
  lastFocus = document.activeElement;
  document.querySelectorAll('.modal').forEach((m) => { m.hidden = m.id !== id; });
  closeMenus();
  const m = $(`#${id}`);
  setTimeout(() => m.querySelector('input:not([type=checkbox]), textarea, button.primary-btn, button')?.focus(), 0);
}
function closeModals() {
  document.querySelectorAll('.modal').forEach((m) => { m.hidden = true; });
  lastFocus?.focus?.();
}
function closeMenus() { menu.hidden = true; sharePanel.hidden = true; orgPanel.hidden = true; }
document.querySelectorAll('.modal').forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) closeModals(); });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModals(); closeMenus(); } });

// ---------- collections & tags ----------
const cleanTag = (t) => String(t).trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, 40);

function renderFilter() {
  const sel = $('#filter');
  const cols = settings.collections || [];
  const tags = [...new Set(videos.flatMap((v) => v.tags || []))].sort();
  if (filter.startsWith('c:') && !cols.some((c) => `c:${c.id}` === filter)) filter = '';
  if (filter.startsWith('t:') && !tags.includes(filter.slice(2))) filter = '';
  sel.textContent = '';
  sel.append(new Option(`All videos (${videos.length})`, ''));
  if (cols.length) {
    const g = document.createElement('optgroup'); g.label = 'Collections';
    for (const c of cols) g.append(new Option(`${c.name} (${videos.filter((v) => (v.collections || []).includes(c.id)).length})`, `c:${c.id}`));
    sel.append(g);
  }
  if (tags.length) {
    const g = document.createElement('optgroup'); g.label = 'Tags';
    for (const t of tags) g.append(new Option(`#${t}`, `t:${t}`));
    sel.append(g);
  }
  sel.value = filter;
  $('#shareColBtn').hidden = !filter.startsWith('c:');
}

$('#filter').addEventListener('change', (e) => {
  filter = e.target.value;
  $('#shareColBtn').hidden = !filter.startsWith('c:');
  const shown = videos.filter(matches);
  if (!shown.some((v) => v.id === selectedId)) selectedId = shown[0]?.id || null;
  renderList();
  renderDoc();
});

function renderOrg() {
  const v = current();
  const box = $('#orgCols');
  box.textContent = '';
  const cols = settings.collections || [];
  if (!cols.length) box.append(el('div', 'share-info', 'No collections yet. Add one below.'));
  for (const c of cols) {
    const lab = el('label', 'share-opt');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!v && (v.collections || []).includes(c.id);
    cb.addEventListener('change', async () => {
      await writeVideo(v.id, (d) => {
        const set = new Set(d.collections || []);
        if (cb.checked) set.add(c.id); else set.delete(c.id);
        d.collections = [...set];
      });
    });
    lab.append(cb, ` ${c.name}`);
    box.append(lab);
  }
  $('#orgTags').value = v ? (v.tags || []).join(', ') : '';
}

$('#orgBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = orgPanel.hidden;
  closeMenus();
  orgPanel.hidden = !open;
  if (open) renderOrg();
});
orgPanel.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', () => { orgPanel.hidden = true; });

$('#addCol').addEventListener('click', async () => {
  const name = $('#newCol').value.trim();
  const v = current();
  if (!name || !v) return;
  const id = await StarData.ensureCollection(name);
  await writeVideo(v.id, (d) => { d.collections = [...new Set([...(d.collections || []), id])]; });
  $('#newCol').value = '';
  await loadAll();
  renderOrg();
});
$('#newCol').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#addCol').click(); });

$('#saveTags').addEventListener('click', async () => {
  const v = current();
  if (!v) return;
  const tags = [...new Set($('#orgTags').value.split(',').map(cleanTag).filter(Boolean))].slice(0, 20);
  await writeVideo(v.id, (d) => { d.tags = tags; });
  toast(tags.length ? `Tags saved: ${tags.map((t) => `#${t}`).join(' ')}` : 'Tags cleared');
});
$('#orgTags').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#saveTags').click(); });

// ---------- share pages (anyone can open) ----------
async function sharePage(doc, opts, { forceDownload = false } = {}) {
  const payload = await StarShare.encodeDoc(doc, opts);
  if (CFG.viewerUrl && !forceDownload) {
    const url = `${CFG.viewerUrl}#d=${payload}`;
    await copyText(url);
    return { url };
  }
  const html = await (await fetch('viewer.html')).text();
  const safe = (x) => JSON.stringify(String(x || '')).replace(/</g, '\\u003c');
  const inject = `<script>window.__STAR_DATA=${safe(payload)};window.__STAR_HOME=${safe(CFG.homepageUrl)};</script>\n`;
  const out = html.replace('<script id="viewer-main">', `${inject}<script id="viewer-main">`);
  const name = doc.kind === 'collection' ? doc.name : doc.videos[0]?.title;
  download(`${safeName(name)} - StarNotate.html`, out, 'text/html');
  return { downloaded: true, payload };
}

$('#pageBtn').textContent = CFG.viewerUrl ? 'Copy page link' : 'Download page';
$('#pageBtn').addEventListener('click', async () => {
  const v = current();
  if (!v) return;
  const r = await sharePage({ kind: 'video', videos: [v] }, { notes: $('#shareNotes').checked, transcripts: $('#pageTranscripts').checked });
  $('#pageInfo').textContent = r.url
    ? `Link copied (${r.url.length.toLocaleString()} characters). Anyone can open it.`
    : 'Page downloaded. Send the file to anyone; it opens in any browser.';
});

// ---------- share a whole collection ----------
$('#shareColBtn').addEventListener('click', () => {
  if (!filter.startsWith('c:')) return;
  requireSignup(openColShare);
});
function openColShare() {
  const col = (settings.collections || []).find((c) => `c:${c.id}` === filter);
  const list = videos.filter((v) => (v.collections || []).includes(col.id));
  $('#csTitle').textContent = `Share \u201c${col.name}\u201d`;
  $('#csDesc').textContent = `${list.length} video${list.length === 1 ? '' : 's'}. ` + (CFG.viewerUrl
    ? 'The link opens a page anyone can read. StarNotate users can also import it to get every star.'
    : 'No share-page address is set up yet, so Copy link gives a code StarNotate users can import. Download page makes a file anyone can open.');
  $('#csGo').textContent = CFG.viewerUrl ? 'Copy link' : 'Copy import code';
  $('#csInfo').textContent = '';
  openModal('colShareModal');
}
function currentCollectionDoc() {
  const col = (settings.collections || []).find((c) => `c:${c.id}` === filter);
  return { kind: 'collection', name: col?.name || 'Collection', videos: videos.filter((v) => (v.collections || []).includes(col?.id)) };
}
$('#csGo').addEventListener('click', async () => {
  const doc = currentCollectionDoc();
  const opts = { notes: $('#csNotes').checked, transcripts: $('#csTranscripts').checked };
  if (CFG.viewerUrl) {
    const r = await sharePage(doc, opts);
    $('#csInfo').textContent = `Link copied (${r.url.length.toLocaleString()} characters).`;
  } else {
    const payload = await StarShare.encodeDoc(doc, opts);
    await copyText(`starnotate:#d=${payload}`);
    $('#csInfo').textContent = 'Import code copied. The other person pastes it into Import link in their library.';
  }
});
$('#csDownload').addEventListener('click', async () => {
  await sharePage(currentCollectionDoc(), { notes: $('#csNotes').checked, transcripts: $('#csTranscripts').checked }, { forceDownload: true });
  $('#csInfo').textContent = 'Page downloaded. It opens in any browser.';
});

// ---------- import a shared link (free) ----------
$('#importBtn').addEventListener('click', () => { $('#importStatus').textContent = ''; openModal('importModal'); });
$('#importGo').addEventListener('click', async () => {
  const st = $('#importStatus');
  const link = StarShare.parseLink($('#importText').value);
  if (!link) { st.textContent = 'That doesn\u2019t look like a StarNotate link.'; return; }
  try {
    let r;
    if (link.type === 'video') {
      const marks = await StarShare.decode(link.payload);
      r = await StarData.importVideos([{ id: link.videoId, title: '', marks }]);
    } else {
      const doc = await StarShare.decodeDoc(link.payload);
      r = await StarData.importVideos(doc.videos, { collectionName: doc.kind === 'collection' ? doc.name : '' });
    }
    st.textContent = r.videos
      ? `Added ${r.added} star${r.added === 1 ? '' : 's'} across ${r.videos} video${r.videos === 1 ? '' : 's'}.`
      : 'You already have everything in that link.';
    $('#importText').value = '';
  } catch {
    st.textContent = 'That link looks broken or cut off.';
  }
});

// ---------- send to other apps ----------
function markdownFor(v) {
  let out = `# ${v.title}\n\n[Watch on YouTube](${watchUrl(v.id)})\n`;
  if ((v.tags || []).length) out += `\n${v.tags.map((t) => `#${t}`).join(' ')}\n`;
  for (const m of [...v.marks].sort((x, y) => x.t - y.t)) {
    if (!m.transcript && !m.note) continue;
    out += `\n## \u2605 [${range(m)}](${watchUrl(v.id, m.t)})\n\n`;
    if (m.transcript) out += `${m.transcript}\n\n`;
    if (m.note) out += `> **Note:** ${m.note.replace(/\n/g, '\n> ')}\n\n`;
  }
  return out;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function htmlFor(v) {
  let h = `<h1>${esc(v.title)}</h1><p><a href="${esc(watchUrl(v.id))}">Watch on YouTube</a></p>`;
  for (const m of [...v.marks].sort((x, y) => x.t - y.t)) {
    if (!m.transcript && !m.note) continue;
    h += `<h3><a href="${esc(watchUrl(v.id, m.t))}">\u2605 ${esc(range(m))}</a></h3>`;
    if (m.transcript) h += `<p>${esc(m.transcript)}</p>`;
    if (m.note) h += `<blockquote><b>Note:</b> ${esc(m.note)}</blockquote>`;
  }
  return h;
}

async function sendTo(kind) {
  const v = current();
  if (!v) return;
  const names = { notion: 'Sending to Notion', readwise: 'Sending to Readwise', obsidian: 'Opening in Obsidian', gdocs: 'Copying for Google Docs' };
  if (!v.marks.some((m) => m.transcript || m.note)) { toast('This video has no transcripts or notes yet.'); return; }
  if (kind === 'notion' || kind === 'readwise') {
    toast(`${names[kind]}\u2026`, 10000);
    const r = await chrome.runtime.sendMessage({ type: `${kind}-send`, videoId: v.id });
    if (!r?.ok) { toast(r?.error || 'Something went wrong.', 6000); return; }
    toast(kind === 'notion' ? 'Added to Notion.' : `Sent ${r.count} highlight${r.count === 1 ? '' : 's'} to Readwise.`, 4000);
    if (kind === 'notion' && r.url) chrome.tabs.create({ url: r.url, active: false });
    return;
  }
  if (kind === 'obsidian') {
    const { integrations = {} } = await chrome.storage.local.get('integrations');
    const o = integrations.obsidian || {};
    await copyText(markdownFor(v));
    const file = `${o.folder ? `${o.folder.replace(/\/+$/, '')}/` : ''}${safeName(v.title)}`;
    const url = `obsidian://new?${o.vault ? `vault=${encodeURIComponent(o.vault)}&` : ''}file=${encodeURIComponent(file)}&clipboard=true`;
    const a = el('a'); a.href = url; document.body.append(a); a.click(); a.remove();
    toast('Opening Obsidian\u2026 If nothing happens, the note is on your clipboard to paste.', 5000);
    return;
  }
  if (kind === 'gdocs') {
    const html = htmlFor(v);
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([markdownFor(v)], { type: 'text/plain' }),
      })]);
    } catch { await copyText(markdownFor(v)); }
    chrome.tabs.create({ url: 'https://docs.new' });
    toast('Copied. Paste into the new Google Doc (Ctrl+V or \u2318V).', 5000);
  }
}

// ---------- settings ----------
function renderSettings() {
  // sync
  $('#syncToggle').checked = !!settings.sync;
  // collections
  const box = $('#colManage');
  box.textContent = '';
  const cols = settings.collections || [];
  if (!cols.length) box.append(el('p', 'set-desc', 'None yet. Use Organise on a video to make one.'));
  for (const c of cols) {
    const row = el('div', 'set-row between');
    const n = videos.filter((v) => (v.collections || []).includes(c.id)).length;
    row.append(el('span', null, `${c.name} \u00b7 ${n} video${n === 1 ? '' : 's'}`));
    const del = el('button', 'ghost-btn small', 'Delete');
    del.title = 'Delete the collection (the videos stay in your library)';
    del.addEventListener('click', async () => {
      if (!confirm(`Delete the collection \u201c${c.name}\u201d? Its videos stay in your library.`)) return;
      await chrome.storage.local.set({ settings: { ...settings, collections: cols.filter((x) => x.id !== c.id) } });
      for (const v of videos.filter((x) => (x.collections || []).includes(c.id))) {
        await writeVideo(v.id, (d) => { d.collections = (d.collections || []).filter((x) => x !== c.id); });
      }
    });
    row.append(del);
    box.append(row);
  }
  renderSyncStatus();
}

async function renderSyncStatus() {
  const { syncStatus: s } = await chrome.storage.local.get('syncStatus');
  const out = $('#syncStatus');
  if (!settings.sync) { out.textContent = ''; return; }
  if (!s) { out.textContent = 'Not synced yet.'; return; }
  const bits = [`Last synced ${new Date(s.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`];
  if (s.bytes != null) bits.push(`${Math.round(s.bytes / 1024)} KB of 100 KB used`);
  if (s.skipped?.length) bits.push(`${s.skipped.length} too large to sync`);
  if (s.error) bits.push(s.error);
  out.textContent = bits.join(' \u00b7 ');
}

async function loadConnections() {
  const { integrations = {} } = await chrome.storage.local.get('integrations');
  $('#notionToken').value = integrations.notion?.token || '';
  $('#notionPage').value = integrations.notion?.page || '';
  $('#readwiseToken').value = integrations.readwise?.token || '';
  $('#obsVault').value = integrations.obsidian?.vault || '';
  $('#obsFolder').value = integrations.obsidian?.folder || '';
}
async function saveConnection(name, value) {
  const { integrations = {} } = await chrome.storage.local.get('integrations');
  await chrome.storage.local.set({ integrations: { ...integrations, [name]: value } });
}

$('#settingsBtn').addEventListener('click', () => {
  renderSettings();
  loadConnections();
  openModal('settingsModal');
});

$('#syncToggle').addEventListener('change', async (e) => {
  await chrome.storage.local.set({ settings: { ...settings, sync: e.target.checked } });
  toast(e.target.checked ? 'Sync is on.' : 'Sync is off. Nothing is removed from this computer.');
});
$('#syncNow').addEventListener('click', async () => {
  if (!settings.sync) { toast('Turn sync on first.'); return; }
  $('#syncStatus').textContent = 'Syncing\u2026';
  const r = await chrome.runtime.sendMessage({ type: 'sync-now' });
  if (!r?.ok) toast(r?.error || 'Sync failed.', 5000);
  renderSyncStatus();
});

$('#backupBtn').addEventListener('click', async () => {
  const data = await StarData.backup();
  download(`starnotate-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
});
$('#restoreBtn').addEventListener('click', () => chrome.tabs.create({ url: 'restore.html' }));

$('#notionSave').addEventListener('click', async () => {
  const granted = await chrome.permissions.request({ origins: ['https://api.notion.com/*'] });
  const token = $('#notionToken').value.trim();
  const page = $('#notionPage').value.trim();
  await saveConnection('notion', { token, page });
  $('#notionStatus').textContent = !granted ? 'Saved, but StarNotate wasn\u2019t allowed to connect to Notion.'
    : (token && /[0-9a-f]{32}/i.test(page.replace(/-/g, ''))) ? 'Saved.' : 'Saved. Add both the secret and a page link.';
});
$('#readwiseSave').addEventListener('click', async () => {
  const granted = await chrome.permissions.request({ origins: ['https://readwise.io/*'] });
  await saveConnection('readwise', { token: $('#readwiseToken').value.trim() });
  $('#readwiseStatus').textContent = granted ? 'Saved.' : 'Saved, but StarNotate wasn\u2019t allowed to connect to Readwise.';
});
$('#obsSave').addEventListener('click', async () => {
  await saveConnection('obsidian', { vault: $('#obsVault').value.trim(), folder: $('#obsFolder').value.trim() });
  $('#obsStatus').textContent = 'Saved.';
});


// ---------- sign up once, before the first share or export ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let signedUp = null;        // cached record once known
let afterSignup = null;     // what to do once they've signed up

async function getSignup() {
  if (signedUp) return signedUp;
  const local = (await chrome.storage.local.get('signup')).signup;
  if (local?.email) return (signedUp = local);
  try {
    const synced = (await chrome.storage.sync.get('signup')).signup;
    if (synced?.email) {
      await chrome.storage.local.set({ signup: { ...synced, sent: true } });
      return (signedUp = { ...synced, sent: true });
    }
  } catch { /* sync unavailable */ }
  return null;
}

async function sendSignup(rec) {
  const cfg = CFG.signup || {};
  if (!cfg.url) return false;
  const f = cfg.fields || {};
  const body = new URLSearchParams();
  body.set(f.email || 'email', rec.email);
  if (f.updates) body.set(f.updates, rec.updates ? 'yes' : 'no');
  if (f.source) body.set(f.source, 'extension');
  try {
    await fetch(cfg.url, { method: 'POST', mode: 'no-cors', body });
    return true;
  } catch { return false; }
}

async function saveSignup(email, updates) {
  const rec = { email, updates, at: Date.now(), sent: false };
  rec.sent = await sendSignup(rec);
  signedUp = rec;
  await chrome.storage.local.set({ signup: rec });
  try { await chrome.storage.sync.set({ signup: { email, updates, at: rec.at } }); } catch { /* ignore */ }
  return rec;
}

// Runs `then` straight away if they've signed up, otherwise asks first.
async function requireSignup(then) {
  if (await getSignup()) return then();
  afterSignup = then;
  $('#signupEmail').value = '';
  $('#signupEmail').classList.remove('bad');
  $('#signupUpdates').checked = false;
  $('#signupError').textContent = '';
  $('.signup-go').disabled = false;
  openModal('signupModal');
}

$('#signupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#signupEmail');
  const email = input.value.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    input.classList.add('bad');
    $('#signupError').textContent = 'Please enter a valid email address.';
    input.focus();
    return;
  }
  $('.signup-go').disabled = true;
  await saveSignup(email, $('#signupUpdates').checked);
  const then = afterSignup;
  afterSignup = null;
  closeModals();
  toast('Thanks, you\u2019re all set.');
  then?.();
});
$('#signupEmail').addEventListener('input', (e) => { e.target.classList.remove('bad'); $('#signupError').textContent = ''; });

// If an earlier sign-up couldn't be sent (offline), try again quietly.
(async () => {
  const rec = await getSignup();
  if (rec && !rec.sent && CFG.signup?.url && await sendSignup(rec)) {
    signedUp = { ...rec, sent: true };
    await chrome.storage.local.set({ signup: signedUp });
  }
})();

// ---------- start ----------
(async () => {
  await loadAll();
  // Open on: the video the YouTube "Hub" button asked for, else the video in the current tab, else the newest.
  let want = null;
  try {
    const r = await chrome.storage.session.get('hubSelect');
    want = r.hubSelect || null;
    if (want) await chrome.storage.session.remove('hubSelect');
  } catch { /* ignore */ }
  if (!want) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const u = tab?.url ? new URL(tab.url) : null;
      if (u && /(^|\.)youtube\.com$/.test(u.hostname) && u.pathname === '/watch') want = u.searchParams.get('v');
    } catch { /* ignore */ }
  }
  selectedId = (want && videos.some((v) => v.id === want)) ? want : videos[0]?.id || null;
  renderPalette();
  renderLang();
  renderVoiceFilter();
  renderFilter();
  renderList();
  renderDoc();
})();

