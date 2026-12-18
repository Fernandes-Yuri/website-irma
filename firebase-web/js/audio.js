/* Persistent Podcast Player + Media Session API (Lockscreen Controls) */
window.StudyAudio = (() => {
  'use strict';

  const VOICES = {
    francisca: { label: 'Voz Francisca', src: 'assets/audio_francisca.mp3' },
    thalita:   { label: 'Voz Talita',    src: 'assets/audio_thalita.mp3' }
  };
  const SPEEDS = [1, 1.25, 1.5, 1.75, 2];

  let activeVoice = 'francisca';
  let speedIdx = 0;
  let userStarted = false;

  function fmt(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '--:--';
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function init() {
    const audio = document.getElementById('podcast-audio');
    if (!audio) return;

    const btnPlay = document.getElementById('aud-play');
    const btnBack = document.getElementById('aud-back');
    const btnFwd = document.getElementById('aud-fwd');
    const btnSpeed = document.getElementById('aud-speed');
    const timeEl = document.getElementById('aud-time');
    const seek = document.getElementById('aud-seek');
    const voiceChips = document.getElementById('voice-chips');

    const mini = document.getElementById('mini-player');
    const mpPlay = document.getElementById('mp-play');
    const mpTitle = document.getElementById('mp-title');
    const mpTime = document.getElementById('mp-time');
    const mpFwd = document.getElementById('mp-fwd');
    const mpClose = document.getElementById('mp-close');

    function setIcon(btn, iconId) {
      const use = btn && btn.querySelector('use');
      if (use) use.setAttribute('href', '#' + iconId);
    }

    function updateMediaSession() {
      if (!('mediaSession' in navigator)) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Edital 03/2026 — Enfermeira SMS Jandira/SP',
          artist: VOICES[activeVoice].label,
          album: 'Guia de Estudos VUNESP',
          artwork: [
            { src: '/assets/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/assets/icons/icon-512.png', sizes: '512x512', type: 'image/png' }
          ]
        });
        navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
      } catch (_) {}
    }

    function syncUI() {
      const playing = !audio.paused;
      setIcon(btnPlay, playing ? 'i-pause' : 'i-play');
      if (btnPlay) {
        const textNode = Array.from(btnPlay.childNodes).find((n) => n.nodeType === 3);
        if (textNode) textNode.textContent = playing ? ' Pausar' : ' Ouvir';
      }
      setIcon(mpPlay, playing ? 'i-pause' : 'i-play');
      const txt = `${fmt(audio.currentTime)} / ${fmt(audio.duration)}`;
      if (timeEl) timeEl.textContent = txt;
      if (mpTime) mpTime.textContent = `${VOICES[activeVoice].label} · ${txt}`;
      if (mpTitle) mpTitle.textContent = 'Podcast · Edital 03/2026';
      if (seek && Number.isFinite(audio.duration) && audio.duration > 0) {
        seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
      }
      updateMediaSession();
    }

    function showMini(show) {
      if (!mini) return;
      mini.hidden = !show;
      document.body.classList.toggle('has-mini-player', show);
    }

    function togglePlay() {
      userStarted = true;
      if (audio.paused) {
        audio.play().then(() => showMini(true)).catch(() => {});
      } else {
        audio.pause();
      }
    }

    function skip(delta) {
      if (!Number.isFinite(audio.duration)) return;
      audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
    }

    if (btnPlay) btnPlay.addEventListener('click', togglePlay);
    if (mpPlay) mpPlay.addEventListener('click', togglePlay);
    if (btnBack) btnBack.addEventListener('click', () => skip(-15));
    if (btnFwd) btnFwd.addEventListener('click', () => skip(15));
    if (mpFwd) mpFwd.addEventListener('click', () => skip(15));
    if (mpClose) mpClose.addEventListener('click', () => { audio.pause(); showMini(false); });

    if (btnSpeed) {
      btnSpeed.addEventListener('click', () => {
        speedIdx = (speedIdx + 1) % SPEEDS.length;
        audio.playbackRate = SPEEDS[speedIdx];
        btnSpeed.textContent = `${SPEEDS[speedIdx]}×`;
      });
    }

    if (seek) {
      seek.addEventListener('input', () => {
        if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
        audio.currentTime = (Number(seek.value) / 1000) * audio.duration;
      });
    }

    if (voiceChips) {
      voiceChips.addEventListener('click', (e) => {
        const b = e.target.closest('[data-voice]');
        if (!b || !VOICES[b.dataset.voice]) return;
        activeVoice = b.dataset.voice;
        voiceChips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('is-active', c === b));
        const wasPlaying = !audio.paused;
        audio.src = VOICES[activeVoice].src;
        audio.playbackRate = SPEEDS[speedIdx];
        if (wasPlaying) audio.play().catch(() => {});
        syncUI();
      });
    }

    ['play', 'pause', 'timeupdate', 'loadedmetadata', 'ended'].forEach((ev) => {
      audio.addEventListener(ev, () => {
        if (ev === 'play' && userStarted) showMini(true);
        syncUI();
      });
    });

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => audio.play().catch(() => {}));
        navigator.mediaSession.setActionHandler('pause', () => audio.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => skip(-15));
        navigator.mediaSession.setActionHandler('seekforward', () => skip(15));
      } catch (_) {}
    }

    syncUI();
  }

  return { init };
})();
