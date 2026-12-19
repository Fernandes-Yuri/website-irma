/* Dynamic Backend-Streamed Audio Playlist + Persistent Mini-Player + Media Session API */
window.StudyAudio = (() => {
  'use strict';

  const SPEEDS = [1, 1.25, 1.5, 1.75, 2];

  let apiBase = 'https://api.18.223.31.131.nip.io';
  let playlist = [];
  let activeFilter = '';
  let currentEp = null;
  let speedIdx = 0;
  let userStarted = false;

  let els = {};

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmt(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '--:--';
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function setIcon(btn, iconId) {
    const use = btn && btn.querySelector('use');
    if (use) use.setAttribute('href', '#' + iconId);
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !els.audio) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: (currentEp && currentEp.title) || 'Podcast de Revisão — Enfermeira SMS',
        artist: (currentEp && currentEp.voice) ? `Voz ${currentEp.voice}` : 'Guia de Estudos VUNESP',
        album: 'Enfermeira SMS Jandira/SP · 03/2026',
        artwork: [
          { src: '/assets/icons/icon-192.png?v=2', sizes: '192x192', type: 'image/png' },
          { src: '/assets/icons/icon-512.png?v=2', sizes: '512x512', type: 'image/png' }
        ]
      });
      navigator.mediaSession.playbackState = els.audio.paused ? 'paused' : 'playing';
    } catch (_) {}
  }

  function showMini(show) {
    if (!els.mini) return;
    els.mini.hidden = !show;
    document.body.classList.toggle('has-mini-player', show);
  }

  function syncUI() {
    const audio = els.audio;
    if (!audio) return;
    const playing = !audio.paused;
    setIcon(els.btnPlay, playing ? 'i-pause' : 'i-play');
    if (els.btnPlay) {
      const textNode = Array.from(els.btnPlay.childNodes).find((n) => n.nodeType === 3);
      if (textNode) textNode.textContent = playing ? ' Pausar' : ' Ouvir';
    }
    setIcon(els.mpPlay, playing ? 'i-pause' : 'i-play');

    const totalDur = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : ((currentEp && currentEp.duration_seconds) || 0);
    const txt = `${fmt(audio.currentTime)} / ${fmt(totalDur)}`;
    if (els.timeEl) els.timeEl.textContent = txt;
    if (els.mpTitle) els.mpTitle.textContent = (currentEp && currentEp.title) || 'Podcast de Revisão';
    if (els.mpTime) {
      const voice = (currentEp && currentEp.voice) ? `${currentEp.voice} · ` : '';
      els.mpTime.textContent = `${voice}${txt}`;
    }
    if (els.seek && Number.isFinite(audio.duration) && audio.duration > 0) {
      els.seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    }
    updateMediaSession();
  }

  function renderReferences(ep) {
    if (!els.refsBox || !els.refsBody) return;
    const refs = (ep && Array.isArray(ep.references)) ? ep.references : [];
    const transcript = (ep && ep.transcript) ? String(ep.transcript).trim() : '';
    if (!refs.length && !transcript) {
      els.refsBox.hidden = true;
      return;
    }
    els.refsBox.hidden = false;
    const refItems = refs.map((r) =>
      `<li><strong>${esc(r.norma || r)}</strong>${r.fonte_oficial ? ` — <span class="muted">${esc(r.fonte_oficial)}</span>` : ''}</li>`
    ).join('');
    const revLine = (ep.reviewed_by || ep.reviewed_at)
      ? `<p class="small muted" style="margin:0 0 0.5rem;">Revisado por <strong>${esc(ep.reviewed_by || 'equipe')}</strong>${ep.reviewed_at ? ` em ${esc(ep.reviewed_at)}` : ''}</p>`
      : '';
    els.refsBody.innerHTML = `
      ${revLine}
      ${refItems ? `<strong style="display:block;margin-bottom:0.3rem;">Fontes oficiais:</strong><ul style="margin:0 0 0.75rem;padding-left:1.2rem;">${refItems}</ul>` : ''}
      ${transcript ? `<strong style="display:block;margin-bottom:0.3rem;">Roteiro completo:</strong><div style="white-space:pre-line;line-height:1.55;" class="muted">${esc(transcript)}</div>` : ''}
    `;
  }

  function loadEpisode(ep, autoplay = false) {
    if (!ep || !els.audio) return;
    const changed = !currentEp || currentEp.id !== ep.id;
    currentEp = ep;
    if (els.nowTitle) els.nowTitle.textContent = ep.title;
    if (els.nowDesc) {
      const tag = ep.topic_id ? `${ep.topic_id} · ` : '';
      els.nowDesc.textContent = `${tag}${ep.description || ''}`;
    }
    renderReferences(ep);

    const streamURL = ep.stream_path ? (apiBase + ep.stream_path) : '';
    if (changed && streamURL) {
      els.audio.src = streamURL;
      els.audio.playbackRate = SPEEDS[speedIdx];
    }
    renderPlaylist();
    if (autoplay && streamURL) {
      userStarted = true;
      els.audio.play().then(() => showMini(true)).catch(() => {});
    }
    syncUI();
  }

  function renderPlaylist() {
    if (!els.playlist) return;
    const filtered = playlist.filter((ep) => !activeFilter || ep.discipline === activeFilter);
    if (els.count) {
      els.count.textContent = `${filtered.length} ${filtered.length === 1 ? 'episódio' : 'episódios'}`;
    }
    if (!filtered.length) {
      els.playlist.innerHTML = '<p class="muted small" style="margin:0;">Nenhum episódio aprovado nesta categoria ainda.</p>';
      return;
    }
    els.playlist.innerHTML = filtered.map((ep) => {
      const isActive = currentEp && currentEp.id === ep.id;
      const badgeCls = ep.discipline ? `badge--${ep.discipline.toLowerCase()}` : '';
      const badgeTxt = ep.topic_id || 'Edital';
      const refCount = Array.isArray(ep.references) ? ep.references.length : 0;
      return `
        <div class="list-row" style="${isActive ? 'border-color:var(--primary);background:var(--primary-soft);' : ''}">
          <div style="min-width:0;flex:1;">
            <strong><span class="badge ${badgeCls}">${esc(badgeTxt)}</span> ${esc(ep.title)}</strong>
            <small class="muted">${fmt(ep.duration_seconds)} · Voz ${esc(ep.voice || 'Carolina')}${refCount ? ` · ${refCount} fontes` : ''}</small>
          </div>
          <button type="button" class="btn ${isActive ? 'btn--primary' : 'btn--outline'} btn--sm" data-play-ep="${esc(ep.id)}">
            ${isActive && els.audio && !els.audio.paused ? 'Pausar' : 'Ouvir'}
          </button>
        </div>`;
    }).join('');

    els.playlist.querySelectorAll('[data-play-ep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ep = playlist.find((x) => x.id === btn.dataset.playEp);
        if (!ep) return;
        if (currentEp && currentEp.id === ep.id && els.audio && !els.audio.paused) {
          els.audio.pause();
        } else {
          loadEpisode(ep, true);
        }
      });
    });
  }

  function setPlaylist(episodes, base) {
    if (base) apiBase = base.replace(/\/+$/, '');
    playlist = Array.isArray(episodes) ? episodes : [];
    if (playlist.length > 0) {
      if (currentEp) {
        const refreshed = playlist.find((x) => x.id === currentEp.id);
        if (refreshed) {
          // Keep current playback position if already playing; refresh metadata & signed URL for next load
          const playing = els.audio && !els.audio.paused;
          currentEp = refreshed;
          if (!playing && els.audio && !els.audio.src) {
            loadEpisode(refreshed, false);
          } else {
            renderReferences(refreshed);
          }
        }
      } else {
        loadEpisode(playlist[0], false);
      }
    }
    renderPlaylist();
  }

  function hasTopicAudio(topicId) {
    return playlist.some((ep) => ep.topic_id === topicId);
  }

  function playByTopic(topicId) {
    const ep = playlist.find((x) => x.topic_id === topicId);
    if (ep) loadEpisode(ep, true);
  }

  function init() {
    els = {
      audio: document.getElementById('podcast-audio'),
      btnPlay: document.getElementById('aud-play'),
      btnBack: document.getElementById('aud-back'),
      btnFwd: document.getElementById('aud-fwd'),
      btnSpeed: document.getElementById('aud-speed'),
      timeEl: document.getElementById('aud-time'),
      seek: document.getElementById('aud-seek'),
      nowTitle: document.getElementById('aud-now-title'),
      nowDesc: document.getElementById('aud-now-desc'),
      refsBox: document.getElementById('aud-refs-box'),
      refsBody: document.getElementById('aud-refs-body'),
      playlist: document.getElementById('aud-playlist'),
      count: document.getElementById('aud-playlist-count'),
      discFilter: document.getElementById('aud-disc-filter'),
      mini: document.getElementById('mini-player'),
      mpPlay: document.getElementById('mp-play'),
      mpTitle: document.getElementById('mp-title'),
      mpTime: document.getElementById('mp-time'),
      mpFwd: document.getElementById('mp-fwd'),
      mpClose: document.getElementById('mp-close')
    };
    if (!els.audio) return;

    function togglePlay() {
      if (!currentEp && playlist.length > 0) {
        loadEpisode(playlist[0], true);
        return;
      }
      if (!els.audio.src && currentEp && currentEp.stream_path) {
        els.audio.src = apiBase + currentEp.stream_path;
      }
      userStarted = true;
      if (els.audio.paused) {
        els.audio.play().then(() => showMini(true)).catch(() => {});
      } else {
        els.audio.pause();
      }
    }

    function skip(delta) {
      if (!Number.isFinite(els.audio.duration)) return;
      els.audio.currentTime = Math.max(0, Math.min(els.audio.duration, els.audio.currentTime + delta));
    }

    if (els.btnPlay) els.btnPlay.addEventListener('click', togglePlay);
    if (els.mpPlay) els.mpPlay.addEventListener('click', togglePlay);
    if (els.btnBack) els.btnBack.addEventListener('click', () => skip(-15));
    if (els.btnFwd) els.btnFwd.addEventListener('click', () => skip(15));
    if (els.mpFwd) els.mpFwd.addEventListener('click', () => skip(15));
    if (els.mpClose) els.mpClose.addEventListener('click', () => { els.audio.pause(); showMini(false); });

    if (els.btnSpeed) {
      els.btnSpeed.addEventListener('click', () => {
        speedIdx = (speedIdx + 1) % SPEEDS.length;
        els.audio.playbackRate = SPEEDS[speedIdx];
        els.btnSpeed.textContent = `${SPEEDS[speedIdx]}×`;
      });
    }

    if (els.seek) {
      els.seek.addEventListener('input', () => {
        if (!Number.isFinite(els.audio.duration) || els.audio.duration <= 0) return;
        els.audio.currentTime = (Number(els.seek.value) / 1000) * els.audio.duration;
      });
    }

    if (els.discFilter) {
      els.discFilter.addEventListener('click', (e) => {
        const b = e.target.closest('[data-disc]');
        if (!b) return;
        els.discFilter.querySelectorAll('.chip').forEach((c) => c.classList.toggle('is-active', c === b));
        activeFilter = b.dataset.disc;
        renderPlaylist();
      });
    }

    ['play', 'pause', 'timeupdate', 'loadedmetadata', 'ended'].forEach((ev) => {
      els.audio.addEventListener(ev, () => {
        if (ev === 'play' && userStarted) showMini(true);
        if (ev === 'play' || ev === 'pause' || ev === 'ended') renderPlaylist();
        syncUI();
      });
    });

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => els.audio.play().catch(() => {}));
        navigator.mediaSession.setActionHandler('pause', () => els.audio.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => skip(-15));
        navigator.mediaSession.setActionHandler('seekforward', () => skip(15));
      } catch (_) {}
    }

    syncUI();
  }

  return { init, setPlaylist, hasTopicAudio, playByTopic };
})();
