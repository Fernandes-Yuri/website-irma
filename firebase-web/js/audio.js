/* Dynamic Backend-Streamed Audio Playlist + Offline IndexedDB Downloads + Auto-Play + Resume + Media Session API */
window.StudyAudio = (() => {
  'use strict';

  const SPEEDS = [1, 1.25, 1.5, 1.75, 2];
  const PROG_KEY = 'estudos_enf_audio_progress_v1';
  const SPEED_KEY = 'estudos_enf_audio_speed_v1';
  const AUTOPLAY_KEY = 'estudos_enf_audio_autoplay_v1';
  const OFFLINE_DB = 'estudos_enf_audio_blobs';
  const OFFLINE_STORE = 'mp3s';

  let apiBase = 'https://api.18.223.31.131.nip.io';
  let playlist = [];
  let activeFilter = '';
  let currentEp = null;
  let currentObjectUrl = null;
  let speedIdx = 0;
  let autoplayNext = true;
  let userStarted = false;
  let lastSavedSec = -10;
  let progressMap = {};
  let offlineSet = new Set();
  let downloadingSet = new Set();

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

  /* ---- Progress & Preferences Persistence ---- */
  function loadPrefs() {
    try {
      progressMap = JSON.parse(localStorage.getItem(PROG_KEY) || '{}') || {};
    } catch (_) {
      progressMap = {};
    }
    const savedSpeed = Number(localStorage.getItem(SPEED_KEY));
    const idx = SPEEDS.indexOf(savedSpeed);
    speedIdx = idx >= 0 ? idx : 0;
    const savedAuto = localStorage.getItem(AUTOPLAY_KEY);
    autoplayNext = savedAuto === null ? true : savedAuto === '1';
  }

  function saveProgress(epId, pos, dur, forceDone = false) {
    if (!epId) return;
    const prev = progressMap[epId] || {};
    const validDur = Number.isFinite(dur) && dur > 0 ? dur : (prev.dur || 0);
    const ratio = validDur > 0 ? pos / validDur : 0;
    const done = Boolean(forceDone || prev.done || ratio >= 0.9);
    progressMap[epId] = {
      pos: forceDone ? 0 : Math.floor(pos || 0),
      dur: Math.floor(validDur),
      done,
      updatedAt: Date.now()
    };
    try {
      localStorage.setItem(PROG_KEY, JSON.stringify(progressMap));
    } catch (_) {}
  }

  /* ---- IndexedDB Offline MP3 Storage ---- */
  function openAudioDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB indisponível'));
      const req = indexedDB.open(OFFLINE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OFFLINE_STORE)) {
          db.createObjectStore(OFFLINE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function refreshOfflineKeys() {
    try {
      const db = await openAudioDB();
      const keys = await new Promise((resolve, reject) => {
        const tx = db.transaction(OFFLINE_STORE, 'readonly');
        const req = tx.objectStore(OFFLINE_STORE).getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      offlineSet = new Set(keys.map(String));
    } catch (_) {
      offlineSet = new Set();
    }
    renderPlaylist();
  }

  async function getOfflineBlob(epId) {
    try {
      const db = await openAudioDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(OFFLINE_STORE, 'readonly');
        const req = tx.objectStore(OFFLINE_STORE).get(epId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return null;
    }
  }

  async function saveOfflineBlob(epId, blob) {
    const db = await openAudioDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE, 'readwrite');
      tx.objectStore(OFFLINE_STORE).put(blob, epId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    offlineSet.add(epId);
  }

  async function removeOfflineBlob(epId) {
    const db = await openAudioDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE, 'readwrite');
      tx.objectStore(OFFLINE_STORE).delete(epId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    offlineSet.delete(epId);
  }

  async function toggleOfflineDownload(ep) {
    if (!ep || downloadingSet.has(ep.id)) return;
    if (offlineSet.has(ep.id)) {
      await removeOfflineBlob(ep.id).catch(() => {});
      renderPlaylist();
      syncUI();
      return;
    }
    if (!ep.stream_path) return;
    downloadingSet.add(ep.id);
    renderPlaylist();
    syncUI();
    try {
      const res = await fetch(apiBase + ep.stream_path);
      if (!res.ok) throw new Error('Falha ao baixar áudio.');
      const blob = await res.blob();
      await saveOfflineBlob(ep.id, blob);
    } catch (_) {
      // Silencioso offline
    } finally {
      downloadingSet.delete(ep.id);
      renderPlaylist();
      syncUI();
    }
  }

  function setIcon(btn, iconId) {
    const use = btn && btn.querySelector('use');
    if (use) use.setAttribute('href', '#' + iconId);
  }

  function getFilteredPlaylist() {
    return playlist.filter((ep) => !activeFilter || ep.discipline === activeFilter);
  }

  function playAdjacent(delta) {
    const list = getFilteredPlaylist();
    if (!list.length) return;
    const idx = currentEp ? list.findIndex((x) => x.id === currentEp.id) : -1;
    const nextIdx = idx < 0 ? 0 : idx + delta;
    if (nextIdx >= 0 && nextIdx < list.length) {
      loadEpisode(list[nextIdx], true);
    }
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !els.audio) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: (currentEp && currentEp.title) || 'Podcast de Revisão — Enfermeira SMS',
        artist: (currentEp && currentEp.voice) ? `Voz ${currentEp.voice}` : 'Guia de Estudos VUNESP',
        album: 'Enfermeira SMS Jandira/SP · 03/2026',
        artwork: [
          { src: '/assets/icons/icon-192.webp?v=3', sizes: '192x192', type: 'image/webp' },
          { src: '/assets/icons/icon-512.webp?v=3', sizes: '512x512', type: 'image/webp' }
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
    if (els.btnSpeed) {
      els.btnSpeed.textContent = `${SPEEDS[speedIdx]}×`;
    }
    if (els.btnAutoplay) {
      els.btnAutoplay.classList.toggle('is-active', autoplayNext);
      els.btnAutoplay.textContent = autoplayNext ? 'Auto-play: ON' : 'Auto-play: OFF';
    }
    if (els.btnOffline && currentEp) {
      const isDl = downloadingSet.has(currentEp.id);
      const isSaved = offlineSet.has(currentEp.id);
      els.btnOffline.disabled = isDl;
      els.btnOffline.textContent = isDl ? 'Baixando…' : (isSaved ? 'Salvo offline ✓' : 'Salvar offline');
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
      ? `<p class="small muted" style="margin:0 0 0.5rem;">Auditado por <strong>${esc(ep.reviewed_by || 'equipe')}</strong>${ep.reviewed_at ? ` em ${esc(ep.reviewed_at)}` : ''}</p>`
      : '';
    els.refsBody.innerHTML = `
      ${revLine}
      ${refItems ? `<strong style="display:block;margin-bottom:0.3rem;">Fontes oficiais:</strong><ul style="margin:0 0 0.75rem;padding-left:1.2rem;">${refItems}</ul>` : ''}
      ${transcript ? `<strong style="display:block;margin-bottom:0.3rem;">Roteiro completo:</strong><div style="white-space:pre-line;line-height:1.55;" class="muted">${esc(transcript)}</div>` : ''}
    `;
  }

  async function loadEpisode(ep, autoplay = false) {
    if (!ep || !els.audio) return;
    const changed = !currentEp || currentEp.id !== ep.id;
    if (changed && currentEp && els.audio.currentTime > 3) {
      saveProgress(currentEp.id, els.audio.currentTime, els.audio.duration);
    }
    currentEp = ep;
    if (els.nowTitle) els.nowTitle.textContent = ep.title;
    if (els.nowDesc) {
      const tag = ep.topic_id ? `${ep.topic_id} · ` : '';
      els.nowDesc.textContent = `${tag}${ep.description || ''}`;
    }
    renderReferences(ep);

    if (changed) {
      if (currentObjectUrl) {
        URL.revokeObjectURL(currentObjectUrl);
        currentObjectUrl = null;
      }
      const blob = offlineSet.has(ep.id) ? await getOfflineBlob(ep.id) : null;
      const src = blob ? (currentObjectUrl = URL.createObjectURL(blob)) : (ep.stream_path ? apiBase + ep.stream_path : '');
      if (src) {
        els.audio.src = src;
        els.audio.playbackRate = SPEEDS[speedIdx];
        const saved = progressMap[ep.id];
        const resumeAt = (saved && !saved.done && saved.pos > 5) ? saved.pos : 0;
        lastSavedSec = resumeAt;
        if (resumeAt > 0) {
          const onMeta = () => {
            if (Number.isFinite(els.audio.duration) && resumeAt < els.audio.duration - 5) {
              els.audio.currentTime = resumeAt;
            }
            els.audio.removeEventListener('loadedmetadata', onMeta);
          };
          els.audio.addEventListener('loadedmetadata', onMeta);
        }
      }
    }
    renderPlaylist();
    if (autoplay && els.audio.src) {
      userStarted = true;
      els.audio.play().then(() => showMini(true)).catch(() => {});
    }
    syncUI();
  }

  function renderPlaylist() {
    if (!els.playlist) return;
    const filtered = getFilteredPlaylist();
    const heardCount = filtered.filter((e) => progressMap[e.id]?.done).length;
    if (els.count) {
      els.count.textContent = `${filtered.length} ${filtered.length === 1 ? 'episódio' : 'episódios'}${heardCount ? ` · ${heardCount} ouvidos` : ''}`;
    }
    if (!filtered.length) {
      els.playlist.innerHTML = '<p class="muted small" style="margin:0;">Nenhum episódio disponível nesta categoria ainda.</p>';
      return;
    }
    els.playlist.innerHTML = filtered.map((ep) => {
      const isActive = currentEp && currentEp.id === ep.id;
      const badgeCls = ep.discipline ? `badge--${ep.discipline.toLowerCase()}` : '';
      const badgeTxt = ep.topic_id || 'Edital';
      const refCount = Array.isArray(ep.references) ? ep.references.length : 0;
      const prog = progressMap[ep.id];
      const isDone = Boolean(prog && prog.done);
      const hasResume = Boolean(prog && !prog.done && prog.pos > 10);
      const isSaved = offlineSet.has(ep.id);
      const isDl = downloadingSet.has(ep.id);
      const statusTxt = isDone
        ? ' · ✓ Ouvido'
        : (hasResume ? ` · Retomar em ${fmt(prog.pos)}` : '');
      return `
        <div class="list-row" style="${isActive ? 'border-color:var(--primary);background:var(--primary-soft);' : ''}">
          <div style="min-width:0;flex:1;">
            <strong><span class="badge ${badgeCls}">${esc(badgeTxt)}</span> ${esc(ep.title)}</strong>
            <small class="muted">${fmt(ep.duration_seconds)} · Voz ${esc(ep.voice || 'Carolina')}${refCount ? ` · ${refCount} fontes` : ''}${statusTxt}${isSaved ? ' · Offline' : ''}</small>
          </div>
          <div style="display:flex;gap:0.35rem;flex-shrink:0;">
            <button type="button" class="btn btn--outline btn--sm" data-dl-ep="${esc(ep.id)}" title="${isSaved ? 'Remover download offline' : 'Baixar para ouvir offline'}" ${isDl ? 'disabled' : ''}>
              ${isDl ? '…' : (isSaved ? '✓ Off' : '↓')}
            </button>
            <button type="button" class="btn ${isActive ? 'btn--primary' : 'btn--outline'} btn--sm" data-play-ep="${esc(ep.id)}">
              ${isActive && els.audio && !els.audio.paused ? 'Pausar' : (hasResume ? 'Retomar' : 'Ouvir')}
            </button>
          </div>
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

    els.playlist.querySelectorAll('[data-dl-ep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ep = playlist.find((x) => x.id === btn.dataset.dlEp);
        if (ep) toggleOfflineDownload(ep);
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
          const playing = els.audio && !els.audio.paused;
          currentEp = refreshed;
          if (!playing && els.audio && !els.audio.src) {
            loadEpisode(refreshed, false);
          } else {
            renderReferences(refreshed);
          }
        }
      } else {
        // Abre no primeiro episodio ainda nao concluido para continuar de onde parou
        const firstUnheard = playlist.find((ep) => !progressMap[ep.id]?.done) || playlist[0];
        loadEpisode(firstUnheard, false);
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
    loadPrefs();
    els = {
      audio: document.getElementById('podcast-audio'),
      btnPlay: document.getElementById('aud-play'),
      btnBack: document.getElementById('aud-back'),
      btnFwd: document.getElementById('aud-fwd'),
      btnSpeed: document.getElementById('aud-speed'),
      btnAutoplay: document.getElementById('aud-autoplay'),
      btnOffline: document.getElementById('aud-offline'),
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
        loadEpisode(currentEp, true);
        return;
      }
      userStarted = true;
      if (els.audio.paused) {
        els.audio.playbackRate = SPEEDS[speedIdx];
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
        try { localStorage.setItem(SPEED_KEY, String(SPEEDS[speedIdx])); } catch (_) {}
        syncUI();
      });
    }

    if (els.btnAutoplay) {
      els.btnAutoplay.addEventListener('click', () => {
        autoplayNext = !autoplayNext;
        try { localStorage.setItem(AUTOPLAY_KEY, autoplayNext ? '1' : '0'); } catch (_) {}
        syncUI();
      });
    }

    if (els.btnOffline) {
      els.btnOffline.addEventListener('click', () => {
        if (currentEp) toggleOfflineDownload(currentEp);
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

    els.audio.addEventListener('timeupdate', () => {
      if (currentEp && Math.abs(els.audio.currentTime - lastSavedSec) >= 3) {
        lastSavedSec = els.audio.currentTime;
        saveProgress(currentEp.id, els.audio.currentTime, els.audio.duration);
      }
      syncUI();
    });

    els.audio.addEventListener('pause', () => {
      if (currentEp && els.audio.currentTime > 1) {
        saveProgress(currentEp.id, els.audio.currentTime, els.audio.duration);
      }
      renderPlaylist();
      syncUI();
    });

    els.audio.addEventListener('play', () => {
      if (userStarted) showMini(true);
      els.audio.playbackRate = SPEEDS[speedIdx];
      renderPlaylist();
      syncUI();
    });

    els.audio.addEventListener('loadedmetadata', () => syncUI());

    els.audio.addEventListener('ended', () => {
      if (currentEp) {
        saveProgress(currentEp.id, els.audio.duration || 0, els.audio.duration || 0, true);
      }
      renderPlaylist();
      syncUI();
      if (autoplayNext) {
        playAdjacent(1);
      }
    });

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => els.audio.play().catch(() => {}));
        navigator.mediaSession.setActionHandler('pause', () => els.audio.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => skip(-15));
        navigator.mediaSession.setActionHandler('seekforward', () => skip(15));
        navigator.mediaSession.setActionHandler('previoustrack', () => playAdjacent(-1));
        navigator.mediaSession.setActionHandler('nexttrack', () => playAdjacent(1));
      } catch (_) {}
    }

    refreshOfflineKeys();
    syncUI();
  }

  return { init, setPlaylist, hasTopicAudio, playByTopic };
})();
