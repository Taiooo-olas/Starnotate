// StarNotate — restore a backup file (opened in its own tab, since file pickers can close the toolbar dropdown).
const out = document.getElementById('out');
const drop = document.getElementById('drop');

async function handle(file) {
  out.className = '';
  out.textContent = 'Reading\u2026';
  try {
    if (file.size > 50 * 1024 * 1024) throw new Error('That file is too big to be a StarNotate backup.');
    const data = JSON.parse(await file.text());
    const r = await StarData.restore(data);
    out.className = 'ok';
    out.textContent = r.videos
      ? `Restored ${r.videos} video${r.videos === 1 ? '' : 's'}: ${r.added} star${r.added === 1 ? '' : 's'} added${r.filled ? `, ${r.filled} notes or transcripts filled in` : ''}.`
      : 'Everything in that backup is already in your library.';
  } catch (e) {
    out.className = 'bad';
    out.textContent = e instanceof SyntaxError ? 'That file isn\u2019t a StarNotate backup.' : String(e.message || e);
  }
}

document.getElementById('file').addEventListener('change', (e) => { if (e.target.files[0]) handle(e.target.files[0]); });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]); });
