// Your Ko-fi page, e.g. 'https://ko-fi.com/starnotate'. Leave empty to hide the Ko-fi links.
const KOFI_URL = 'https://ko-fi.com/starnotate';
if (KOFI_URL) {
  document.querySelectorAll('[data-kofi-link]').forEach((a) => { a.href = KOFI_URL; });
  document.querySelectorAll('[data-kofi]').forEach((e) => { e.hidden = false; });
}

// StarNotate landing page: optional click sounds for the hero demo.
// Browsers only allow sound after a visitor clicks, so it starts muted and the
// "Play with sound" button turns it on. The clicks follow the demo's 61-second CSS animation.
(() => {
  'use strict';

  const LOOP_MS = 61000;
  // Seconds into the loop where the pointer clicks something in the demo.
  const CLICKS = [2.0, 3.8, 6.4, 8.3, 14.5, 17.7, 23.85, 31.2, 35.9, 38.0, 39.3, 41.2, 45.0, 55.8];

  const button = document.getElementById('soundBtn');
  const labelOn = document.getElementById('soundOn');
  const labelOff = document.getElementById('soundOff');
  const clock = document.getElementById('demoClock');
  if (!button || !clock) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let audio = null;
  let soundOn = false;
  let lastT = null;

  // A short mouse click made in code: a sharp press and a softer release.
  function click() {
    if (!audio) return;
    const tick = (when, level, freq) => {
      const len = Math.floor(audio.sampleRate * 0.025);
      const buf = audio.createBuffer(1, len, audio.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
      const src = audio.createBufferSource();
      src.buffer = buf;
      const band = audio.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = freq;
      band.Q.value = 1.2;
      const gain = audio.createGain();
      gain.gain.value = level;
      src.connect(band).connect(gain).connect(audio.destination);
      src.start(when);
    };
    const now = audio.currentTime + 0.01;
    tick(now, 0.9, 2600);
    tick(now + 0.07, 0.45, 3400);
  }

  function setSound(on) {
    soundOn = on;
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    labelOn.hidden = !on;
    labelOff.hidden = on;
  }

  button.addEventListener('click', () => {
    if (!soundOn) {
      if (!audio) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audio = new AC();
      }
      if (audio.state === 'suspended') audio.resume();
      lastT = null;
      setSound(true);
      click();
    } else {
      setSound(false);
    }
  });

  // Watch the demo's animation clock and click when it passes each moment.
  setInterval(() => {
    if (!soundOn || reduceMotion.matches || !clock.getAnimations) return;
    const anim = clock.getAnimations()[0];
    if (!anim || anim.currentTime == null) return;
    const t = (anim.currentTime % LOOP_MS) / 1000;
    const prev = lastT;
    lastT = t;
    if (prev == null) return;
    for (const c of CLICKS) {
      const crossed = prev <= t ? (c > prev && c <= t) : (c > prev || c <= t);
      if (crossed) click();
    }
  }, 30);
})();

// On narrow screens, shrink the demo and the library picture as a whole (like a
// scaled-down screenshot) instead of squashing their contents.
(() => {
  const boxes = [...document.querySelectorAll('[data-fit]')];
  if (!boxes.length || !('zoom' in document.body.style)) return;
  function fit() {
    for (const box of boxes) {
      const design = Number(box.dataset.fit);
      box.style.zoom = '';
      box.style.width = '';
      const avail = box.parentElement.clientWidth;
      if (avail && avail < design) {
        box.style.width = `${design}px`;
        box.style.zoom = String(avail / design);
      }
    }
  }
  fit();
  window.addEventListener('resize', fit);
})();
