/* App Orchestrator - Enfermeira SMS Mobile-First Offline-First PWA */
(() => {
  'use strict';

  const API = window.StudyAPI;
  const Store = window.StudyStore;
  const PWA = window.StudyPWA;
  const Audio = window.StudyAudio;

  const LETTERS = ['A', 'B', 'C', 'D', 'E'];
  const DISC_NAMES = { LP: 'Língua Portuguesa', PS: 'Política de Saúde', CE: 'Enfermagem' };
  const TAB_TITLES = {
    painel: 'Início',
    conteudo: '49 Tópicos',
    simulado: 'Simulado',
    flashcards: 'Flashcards',
    recursos: 'Podcast & Editais'
  };
  const STATUS_LABELS = {
    nao_iniciado: 'Não iniciado',
    estudando: 'Estudando',
    revisado: 'Revisado',
    dominado: 'Dominado'
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const state = {
    snapshot: null,
    activeTab: 'painel',
    topicFilter: { disc: '', status: '', query: '' },
    activeTopicId: null,
    pendingMinutes: 0,
    quizConfig: { mode: 'estudo', disc: 'todas', topicId: '', count: 20 },
    quiz: null,
    fcFilter: { disc: '', topicId: '' },
    fcQueue: [],
    fcIndex: 0,
    fcRevealed: false,
    syncing: false
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function vibrate(ms = 10) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {}
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
  }

  function predictSM2Interval(card, rating) {
    const ease = Math.max(1.3, Number(card.ease_factor || 2.5));
    const iv = Number(card.interval_days || 0);
    const reps = Number(card.repetitions || 0);
    if (rating === 1) return 1;
    if (rating === 2) return iv <= 1 ? 1 : Math.max(1, Math.round(iv * 1.2));
    if (rating === 3) {
      if (reps === 0) return 1;
      if (reps === 1) return 3;
      return Math.max(1, Math.round(iv * ease));
    }
    if (reps === 0) return 3;
    return Math.max(3, Math.round(iv * ease * 1.3));
  }

  /* ================= SYNC & OUTBOX ================= */
  async function updateSyncPill(mode = '') {
    const pill = $('#sync-pill');
    const txt = $('#sync-pill-text');
    const info = $('#acc-sync-info');
    if (!pill || !txt) return;

    const pending = await Store.listOutbox().catch(() => []);
    const n = pending.length;
    pill.classList.remove('is-offline', 'is-syncing');

    if (mode === 'syncing') {
      pill.classList.add('is-syncing');
      txt.textContent = 'Sincronizando…';
    } else if (!navigator.onLine) {
      pill.classList.add('is-offline');
      txt.textContent = n > 0 ? `Offline (${n})` : 'Offline';
    } else if (n > 0) {
      pill.classList.add('is-offline');
      txt.textContent = `Pendente (${n})`;
    } else {
      txt.textContent = 'Sincronizado';
    }

    if (info && state.snapshot) {
      const dt = state.snapshot.synced_at
        ? new Date(state.snapshot.synced_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
        : '—';
      info.textContent = `Última sincronização: ${dt}${n > 0 ? ` · ${n} ações aguardando conexão` : ''}`;
    }
  }

  async function flushOutbox() {
    if (!navigator.onLine || !API.getToken()) return 0;
    const items = await Store.listOutbox();
    let flushed = 0;
    for (const item of items) {
      try {
        await API.request(item.method, item.path, item.body);
        await Store.removeOutbox(item.id);
        flushed++;
      } catch (err) {
        if (err && err.isNetwork) break;
        // Permanent 4xx error: discard bad entry so queue never stalls
        await Store.removeOutbox(item.id);
      }
    }
    return flushed;
  }

  async function syncFromServer() {
    if (state.syncing || !API.getToken()) return;
    state.syncing = true;
    await updateSyncPill('syncing');
    try {
      await flushOutbox();
      const snap = await API.request('GET', '/v1/sync/bootstrap');
      state.snapshot = snap;
      await Store.setKV('snapshot', snap);
      renderAll();
    } catch (err) {
      if (!err || !err.isNetwork) console.error('sync_error', err);
    } finally {
      state.syncing = false;
      await updateSyncPill();
    }
  }

  async function mutateOrQueue(method, path, body) {
    try {
      const res = await API.request(method, path, body);
      await updateSyncPill();
      return { synced: true, data: res };
    } catch (err) {
      if (err && err.isNetwork) {
        await Store.enqueue({ method, path, body });
        await updateSyncPill();
        return { synced: false, data: null };
      }
      throw err;
    }
  }

  window.addEventListener('online', () => { syncFromServer(); });
  window.addEventListener('offline', () => { updateSyncPill(); });

  /* ================= AUTH ================= */
  let result, review;
  const guide = StudyGuide({ esc, openTopicSheet, switchTab });
  const isAdmin = () => state.snapshot?.user.role === 'admin';
  const admin = StudyAdmin({ $, esc, API, isAdmin });
  let planDate;
  let countdownTimerId = null;

  function renderCountdown() {
    const daysEl = $('#cd-days');
    if (!daysEl) return;
    const examIso = (state.snapshot && state.snapshot.user && state.snapshot.user.exam_date) || '2027-02-21';
    const [y, m, d] = examIso.split('-');
    const brDate = `${d}/${m}/${y}`;
    const chip = $('#hero-exam-chip');
    const lbl = $('#cd-date-label');
    if (chip) chip.textContent = brDate;
    if (lbl) lbl.textContent = `${brDate} · 08h`;

    const targetMs = Date.parse(`${examIso}T08:00:00-03:00`);
    const startMs = Date.parse('2026-12-18T00:00:00-03:00');
    const nowMs = Date.now();
    const diffMs = Math.max(0, targetMs - nowMs);
    const totalSec = Math.floor(diffMs / 1000);

    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');

    daysEl.textContent = String(days);
    const daysWord = $('#cd-days-word');
    if (daysWord) daysWord.textContent = days === 1 ? 'DIA' : 'DIAS';
    $('#cd-hours').textContent = pad(hours);
    $('#cd-mins').textContent = pad(mins);
    const secsEl = $('#cd-secs');
    if (secsEl) {
      if (secsEl.textContent !== pad(secs)) {
        secsEl.textContent = pad(secs);
        secsEl.classList.add('is-tick');
        setTimeout(() => secsEl.classList.remove('is-tick'), 180);
      }
    }

    const totalSpan = Math.max(1, targetMs - startMs);
    const elapsedPct = Math.max(3, Math.min(100, ((nowMs - startMs) / totalSpan) * 100));
    const fillEl = $('#cd-bar-fill');
    if (fillEl) fillEl.style.width = `${elapsedPct.toFixed(1)}%`;

    const stEl = $('#cd-status-text');
    if (stEl) {
      stEl.textContent = diffMs === 0 ? 'Hoje é o dia da prova! Boa prova!' : 'Rumo à aprovação · Jandira/SP';
    }
  }

  function startCountdownClock() {
    renderCountdown();
    if (countdownTimerId) clearInterval(countdownTimerId);
    countdownTimerId = setInterval(() => {
      if (!document.hidden) renderCountdown();
    }, 1000);
  }

  function updatePlan() {
    planDate = guide.today();
    guide.weekly(state.snapshot, planDate);
    startCountdownClock();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) updatePlan();
  });
  setInterval(() => { if (planDate !== guide.today()) updatePlan(); }, 60000);

  function showLogin(msg = '') {
    admin.close();
    closeReview();
    result = null;
    if (state.quiz?.timerId) clearInterval(state.quiz.timerId);
    state.quiz = null;
    $('#quiz-runner').hidden = true;
    $('#map-sheet').hidden = true;
    $('#res-review-list').replaceChildren();
    $('#attempts-history').replaceChildren();
    $('#admin-open').hidden = true;
    $('#quiz-result').hidden = true;
    $('#quiz-setup-wrap').hidden = false;
    $('#topic-sheet').hidden = true;
    $('#account-sheet').hidden = true;
    $('#export-sheet').hidden = true;
    $('#password-sheet').hidden = true;
    $('#quick-quiz-sheet').hidden = true;
    document.documentElement.classList.remove('has-session');
    $('#view-login').hidden = false;
    $('#view-app').hidden = true;
    const errEl = $('#login-error');
    errEl.textContent = msg;
    errEl.hidden = !msg;
  }

  function showApp() {
    document.documentElement.classList.add('has-session');
    $('#view-login').hidden = true;
    $('#view-app').hidden = false;
  }

  API.setUnauthorizedHandler(async () => {
    await Store.clearAll().catch(() => {});
    state.snapshot = null;
    showLogin('Sua sessão expirou. Entre novamente.');
  });

  // Password visibility toggle helper
  function bindPassToggle(btnSel, inputSel) {
    const btn = $(btnSel);
    const inp = $(inputSel);
    if (!btn || !inp) return;
    btn.addEventListener('click', () => {
      const isPass = inp.type === 'password';
      inp.type = isPass ? 'text' : 'password';
      const use = btn.querySelector('use');
      if (use) use.setAttribute('href', isPass ? '#i-eye-off' : '#i-eye');
    });
  }
  bindPassToggle('#btn-toggle-pass', '#login-pass');
  bindPassToggle('#btn-toggle-reg-pass', '#reg-pass');
  bindPassToggle('#btn-toggle-pw-new', '#pw-new');

  // Auth mode tabs (Entrar | Criar conta)
  function setAuthMode(mode) {
    const isReg = mode === 'register';
    $$('#auth-mode-tabs button').forEach((b) => b.classList.toggle('is-active', b.dataset.authMode === mode));
    $('#login-form').hidden = isReg;
    $('#register-form').hidden = !isReg;
    $('#login-error').hidden = true;
    $('#reg-error').hidden = true;
    $('#auth-heading').textContent = isReg ? 'Criar sua conta gratuita' : 'Sua memória de estudos';
    $('#auth-subtitle').textContent = isReg
      ? 'Apenas um nome ou apelido e uma senha — sem e-mail e sem dados pessoais. Seu progresso fica salvo na nuvem.'
      : 'Sem e-mail e sem dados pessoais — apenas seu nome e sua senha para salvar progresso, anotações, simulados e flashcards entre celular e computador.';
  }
  $('#auth-mode-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-auth-mode]');
    if (b) setAuthMode(b.dataset.authMode);
  });

  $('#register-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('#reg-name').value.trim();
    const password = $('#reg-pass').value;
    const pass2 = $('#reg-pass2').value;
    const errEl = $('#reg-error');
    const btn = $('#reg-submit');
    errEl.hidden = true;

    if (name.length < 2) {
      errEl.textContent = 'Informe um nome ou apelido com pelo menos 2 caracteres.';
      errEl.hidden = false;
      return;
    }
    if (password.length < 6) {
      errEl.textContent = 'A senha precisa ter pelo menos 6 caracteres.';
      errEl.hidden = false;
      return;
    }
    if (password !== pass2) {
      errEl.textContent = 'As duas senhas não coincidem. Confira e tente novamente.';
      errEl.hidden = false;
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Criando conta…';
    try {
      const res = await API.request('POST', '/v1/auth/register', {
        name,
        password,
        device_label: navigator.userAgent.slice(0, 60)
      });
      await Store.clearAll().catch(() => {});
      API.setToken(res.token);
      $('#reg-pass').value = '';
      $('#reg-pass2').value = '';
      await bootAuthenticated();
    } catch (err) {
      errEl.textContent = err.message || 'Não foi possível criar a conta.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Criar conta e entrar';
    }
  });

  $('#login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('#login-name').value.trim();
    const password = $('#login-pass').value;
    const errEl = $('#login-error');
    const btn = $('#login-submit');
    errEl.hidden = true;

    if (!name || !password) {
      errEl.textContent = 'Preencha seu nome e sua senha.';
      errEl.hidden = false;
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Entrando…';
    try {
      const res = await API.request('POST', '/v1/auth/session', {
        name,
        password,
        device_label: navigator.userAgent.slice(0, 60)
      });
      API.setToken(res.token);
      $('#login-pass').value = '';
      await bootAuthenticated();
    } catch (err) {
      errEl.textContent = err.message || 'Não foi possível entrar.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  });

  async function doLogout() {
    try { await API.request('DELETE', '/v1/auth/session'); } catch (_) {}
    API.setToken('');
    await Store.clearAll().catch(() => {});
    state.snapshot = null;
    $('#account-sheet').hidden = true;
    showLogin();
  }
  $('#btn-logout').addEventListener('click', doLogout);

  /* ================= NAVIGATION ================= */
  function switchTab(tabName) {
    if (!TAB_TITLES[tabName]) tabName = 'painel';
    state.activeTab = tabName;
    $('#appbar-title').textContent = TAB_TITLES[tabName];
    $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tabName));
    $$('.panel-view').forEach((sec) => { sec.hidden = sec.id !== `tab-${tabName}`; });
    if (tabName === 'flashcards') rebuildFlashcardQueue();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $$('[data-go-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.goTab)));

  // Account sheet
  $$('[data-open-account]').forEach((b) => b.addEventListener('click', async () => {
    await updateSyncPill();
    $('#account-sheet').hidden = false;
  }));
  $('#acc-close').addEventListener('click', () => { $('#account-sheet').hidden = true; });
  $('#account-sheet').addEventListener('click', (e) => { if (e.target.id === 'account-sheet') $('#account-sheet').hidden = true; });

  // Change password sheet
  function openPasswordSheet() {
    $('#account-sheet').hidden = true;
    $('#pw-current').value = '';
    $('#pw-new').value = '';
    $('#pw-confirm').value = '';
    $('#pw-error').hidden = true;
    $('#pw-ok').hidden = true;
    $('#password-sheet').hidden = false;
  }
  $('#btn-open-password').addEventListener('click', openPasswordSheet);
  $('#pw-close').addEventListener('click', () => { $('#password-sheet').hidden = true; });
  $('#password-sheet').addEventListener('click', (e) => { if (e.target.id === 'password-sheet') $('#password-sheet').hidden = true; });

  $('#password-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const cur = $('#pw-current').value;
    const next = $('#pw-new').value;
    const conf = $('#pw-confirm').value;
    const errEl = $('#pw-error');
    const okEl = $('#pw-ok');
    const btn = $('#pw-submit');
    errEl.hidden = true;
    okEl.hidden = true;

    if (!cur) {
      errEl.textContent = 'Informe sua senha atual.';
      errEl.hidden = false;
      return;
    }
    if (next.length < 6) {
      errEl.textContent = 'A nova senha precisa ter pelo menos 6 caracteres.';
      errEl.hidden = false;
      return;
    }
    if (next !== conf) {
      errEl.textContent = 'A confirmação da nova senha não confere.';
      errEl.hidden = false;
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Salvando…';
    try {
      await API.request('PUT', '/v1/auth/password', {
        current_password: cur,
        new_password: next
      });
      $('#pw-current').value = '';
      $('#pw-new').value = '';
      $('#pw-confirm').value = '';
      vibrate(12);
      okEl.textContent = 'Senha alterada com sucesso! Já pode usar sua nova senha nos próximos acessos.';
      okEl.hidden = false;
    } catch (err) {
      errEl.textContent = err.message || 'Não foi possível alterar a senha.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Salvar nova senha';
    }
  });

  // Export PDF for AI (Gemini / ChatGPT) sheet
  function openExportSheet() {
    if (!state.snapshot) return;
    $('#account-sheet').hidden = true;
    const fb = $('#exp-feedback');
    if (fb) fb.hidden = true;
    const native = StudyReports.canNativeShare();
    const lbl = $('#exp-dossier-lbl');
    if (lbl) lbl.textContent = native ? 'Compartilhar Dossiê Completo (PDF)' : 'Baixar Dossiê Completo (PDF)';
    const dlOnly = $('#exp-dossier-dl');
    if (dlOnly) dlOnly.hidden = !native;
    $('#export-sheet').hidden = false;
  }
  function showExportMsg(msg) {
    const fb = $('#exp-feedback');
    if (!fb) return;
    fb.textContent = msg;
    fb.hidden = false;
  }
  $$('[data-open-export]').forEach((b) => b.addEventListener('click', openExportSheet));
  $('#exp-close').addEventListener('click', () => { $('#export-sheet').hidden = true; });
  $('#export-sheet').addEventListener('click', (e) => { if (e.target.id === 'export-sheet') $('#export-sheet').hidden = true; });

  $('#exp-dossier').addEventListener('click', async () => {
    if (!state.snapshot) return;
    const r = await StudyReports.dossier(state.snapshot, { preferShare: true });
    if (!r.cancelled) showExportMsg(r.shared ? `Dossiê (${r.pages} págs.) pronto para enviar à IA!` : `Salvo: ${r.filename} (${r.pages} págs.)`);
  });
  $('#exp-dossier-dl').addEventListener('click', async () => {
    if (!state.snapshot) return;
    const r = await StudyReports.dossier(state.snapshot, { preferShare: false });
    showExportMsg(`Baixado: ${r.filename} (${r.pages} págs.)`);
  });
  $('#exp-errors').addEventListener('click', async () => {
    if (!state.snapshot) return;
    const r = await StudyReports.errorsBook(state.snapshot, { preferShare: true });
    if (!r.cancelled) showExportMsg(r.shared ? `Caderno de erros (${r.pages} págs.) compartilhado!` : `Salvo: ${r.filename} (${r.pages} págs.)`);
  });
  $('#exp-notes').addEventListener('click', async () => {
    if (!state.snapshot) return;
    const r = await StudyReports.notesBook(state.snapshot, { preferShare: true });
    if (!r.cancelled) showExportMsg(r.shared ? `Anotações (${r.pages} págs.) compartilhadas!` : `Salvo: ${r.filename} (${r.pages} págs.)`);
  });
  $('#exp-copy-prompt').addEventListener('click', async () => {
    if (!state.snapshot) return;
    const prompt = StudyReports.buildAIPrompt(state.snapshot);
    try {
      await navigator.clipboard.writeText(prompt);
      vibrate(10);
      showExportMsg('Prompt copiado! Abra o Gemini ou ChatGPT, cole e anexe o PDF.');
    } catch (_) {
      window.prompt('Copie o prompt pronto abaixo:', prompt);
    }
  });
  $('#btn-force-sync').addEventListener('click', async () => {
    $('#account-sheet').hidden = true;
    await syncFromServer();
  });
  $('#sync-pill').addEventListener('click', () => syncFromServer());

  /* ================= RENDER ALL FROM SNAPSHOT ================= */
  function renderAll() {
    if (!state.snapshot) return;
    renderDashboard();
    renderTopics();
    populateQuizTopicSelect();
    renderAttemptsHistory();
    rebuildFlashcardQueue();
    Audio.setPlaylist(state.snapshot.audios || [], API.API_BASE);
    updateSyncPill();
  }

  function renderDashboard() {
    const { user, summary, weak_topics } = state.snapshot;
    updatePlan();
    $('#admin-open').hidden = !isAdmin();
    if (!isAdmin()) admin.close();
    $('#welcome-title').textContent = `Olá, ${user.display_name}!`;
    $('#sb-user-name').textContent = user.display_name;
    $('#acc-name').textContent = user.display_name + (user.role === 'admin' ? ' · Admin' : '');
    $('#stat-topics').textContent = `${summary.topics_completed} / ${summary.topics_total}`;
    $('#stat-topics-sub').textContent = `${summary.topics_in_progress} estudando`;
    $('#stat-fc-due').textContent = summary.flashcards_due_today;
    $('#cta-fc-count').textContent = summary.flashcards_due_today;
    const totalDays = summary.study_days_total ?? summary.streak_days ?? 0;
    const weekDays = summary.study_days_week ?? 0;
    $('#stat-streak').textContent = `${totalDays} ${totalDays === 1 ? 'dia' : 'dias'}`;
    $('#stat-attempts').textContent = `${weekDays}/7 na semana · ${summary.attempts_count} ${summary.attempts_count === 1 ? 'simulado' : 'simulados'}`;

    const dueN = summary.flashcards_due_today || 0;
    ['#bn-fc-badge', '#sb-fc-badge'].forEach((sel) => {
      const b = $(sel);
      if (!b) return;
      b.textContent = dueN > 99 ? '99+' : String(dueN);
      b.hidden = dueN === 0;
    });

    const acc = summary.accuracy_by_discipline || {};
    $('#disc-bars').innerHTML = ['CE', 'LP', 'PS'].map((d) => {
      const it = acc[d] || { answered: 0, correct: 0, pct: 0 };
      const cls = it.answered === 0 ? '' : (it.pct >= 70 ? '' : (it.pct >= 45 ? 'progress-fill--warn' : 'progress-fill--danger'));
      const lbl = it.answered > 0 ? `${it.correct}/${it.answered} (${it.pct}%)` : 'Sem respostas';
      return `
        <div>
          <div class="bar-row__top"><span>${esc(DISC_NAMES[d])}</span><span>${esc(lbl)}</span></div>
          <div class="progress-track"><div class="progress-fill ${cls}" style="width:${Math.min(100, it.pct)}%"></div></div>
        </div>`;
    }).join('');

    const weakEl = $('#weak-topics-list');
    if (!weak_topics || weak_topics.length === 0) {
      weakEl.innerHTML = '<p class="muted small" style="margin:0;">Responda seu primeiro simulado para mapear seus pontos prioritários por tópico.</p>';
    } else {
      weakEl.innerHTML = weak_topics.slice(0, 5).map((t) => `
        <div class="list-row">
          <div style="min-width:0;">
            <strong><span class="badge badge--${t.discipline.toLowerCase()}">${esc(t.topic_id)}</span> ${esc(t.title)}</strong>
            <small class="muted">${t.correct}/${t.answered} (${t.accuracy_pct}%)</small>
          </div>
          <button type="button" class="btn btn--outline btn--sm" data-train-topic="${esc(t.topic_id)}" data-train-disc="${esc(t.discipline)}">Treinar</button>
        </div>`).join('');
      $$('[data-train-topic]', weakEl).forEach((btn) => {
        btn.addEventListener('click', () => startTopicQuiz(btn.dataset.trainTopic, btn.dataset.trainDisc));
      });
    }
  }

  /* ================= 49 TÓPICOS + FULLSCREEN SHEET ================= */
  function renderTopics() {
    const topics = (state.snapshot && state.snapshot.topics) || [];
    const { disc, status, query } = state.topicFilter;
    const q = query.toLowerCase();
    const list = topics.filter((t) => {
      if (disc && t.discipline !== disc) return false;
      if (status && t.progress.status !== status) return false;
      if (q && !`${t.id} ${t.title} ${t.progress.notes || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const el = $('#topics-list');
    if (list.length === 0) {
      el.innerHTML = '<p class="muted">Nenhum tópico encontrado com esse filtro.</p>';
      return;
    }
    el.innerHTML = list.map((t) => {
      const st = t.progress.status || 'nao_iniciado';
      const hasNote = t.progress.notes && t.progress.notes.trim().length > 0;
      const prio = t.priority === 1 ? '★ Alta' : (t.priority === 2 ? 'Média' : 'Compl.');
      const acc = t.progress.accuracy_pct !== null && t.progress.accuracy_pct !== undefined ? ` · ${t.progress.accuracy_pct}%` : '';
      return `
        <button type="button" class="topic-card" data-open-topic="${esc(t.id)}">
          <div class="topic-card__top">
            <span class="badge badge--${t.discipline.toLowerCase()}">${esc(t.id)}</span>
            <span class="status-pill status-${esc(st)}">${esc(STATUS_LABELS[st] || st)}</span>
          </div>
          <div class="topic-card__title">${esc(t.title)}</div>
          <div class="topic-card__meta">
            <span>${prio}${hasNote ? ' · Com nota' : ''}</span>
            <span>${t.questions_count}q · ${t.flashcards_count}fc${acc}</span>
          </div>
        </button>`;
    }).join('');
    $$('[data-open-topic]', el).forEach((b) => b.addEventListener('click', () => openTopicSheet(b.dataset.openTopic)));
  }

  $('#topic-disc-filter').addEventListener('click', (e) => {
    const b = e.target.closest('[data-disc]');
    if (!b) return;
    $$('#topic-disc-filter .chip').forEach((c) => c.classList.toggle('is-active', c === b));
    state.topicFilter.disc = b.dataset.disc;
    renderTopics();
  });
  $('#topic-status-filter').addEventListener('change', (e) => { state.topicFilter.status = e.target.value; renderTopics(); });
  $('#topic-search').addEventListener('input', (e) => { state.topicFilter.query = e.target.value.trim(); renderTopics(); });

  function setTopicSheetTab(panel) {
    $$('#ts-seg-tabs button').forEach((b) => b.classList.toggle('is-active', b.dataset.tsPanel === panel));
    $('#ts-panel-ficha').hidden = panel !== 'ficha';
    $('#ts-panel-notas').hidden = panel !== 'notas';
  }
  $('#ts-seg-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ts-panel]');
    if (b) setTopicSheetTab(b.dataset.tsPanel);
  });

  function openTopicSheet(topicId) {
    const t = (state.snapshot.topics || []).find((x) => x.id === topicId);
    if (!t) return;
    state.activeTopicId = topicId;
    state.pendingMinutes = 0;
    $('#ts-saved-msg').hidden = true;
    $('#ts-id').textContent = `${t.id} · ${DISC_NAMES[t.discipline] || t.discipline}`;
    $('#ts-title').textContent = t.title;
    $('#ts-status').value = t.progress.status || 'nao_iniciado';
    $('#ts-confidence').value = t.progress.confidence ? String(t.progress.confidence) : '';
    $('#ts-notes').value = t.progress.notes || '';
    $('#ts-minutes').textContent = `${t.progress.study_minutes || 0} min`;

    const ficha = $('#ts-panel-ficha');
    $('#ts-pdf').hidden = !t.summary_md;
    $('#ts-pdf').onclick = () => StudyReports.topic(t);
    const audioBtn = $('#ts-audio');
    if (audioBtn) {
      audioBtn.hidden = !Audio.hasTopicAudio(t.id);
      audioBtn.onclick = () => { closeTopicSheet(); Audio.playByTopic(t.id); };
    }
    $('#topic-sheet .sheet__body').scrollTop = 0;
    if (t.summary_md) {
      ficha.innerHTML = guide.sheet(t);
    } else {
      ficha.innerHTML = `
        <div class="card">
          <p class="muted" style="margin:0;">Ficha resumida deste tópico em produção. Use a aba <strong>Progresso &amp; Anotações</strong> para marcar seu avanço e guardar seus resumos — e os botões abaixo para treinar as <strong>${t.questions_count}</strong> questões e <strong>${t.flashcards_count}</strong> flashcards vinculados.</p>
        </div>`;
    }

    $('#ts-practice').disabled = t.questions_count === 0;
    $('#ts-flashcards').disabled = t.flashcards_count === 0;
    setTopicSheetTab(t.summary_md ? 'ficha' : 'notas');
    $('#topic-sheet').hidden = false;
  }

  function closeTopicSheet() {
    $('#topic-sheet').hidden = true;
    state.activeTopicId = null;
  }
  $('#ts-close').addEventListener('click', closeTopicSheet);
  $('#topic-sheet').addEventListener('click', (e) => { if (e.target.id === 'topic-sheet') closeTopicSheet(); });

  $('#ts-add-mins').addEventListener('click', (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    state.pendingMinutes += Number(b.dataset.add);
    vibrate(8);
    const t = state.snapshot.topics.find((x) => x.id === state.activeTopicId);
    const base = (t && t.progress.study_minutes) || 0;
    $('#ts-minutes').textContent = `${base} min (+${state.pendingMinutes}m)`;
  });

  $('#ts-save').addEventListener('click', async () => {
    if (!state.activeTopicId) return;
    const t = state.snapshot.topics.find((x) => x.id === state.activeTopicId);
    if (!t) return;
    const confRaw = $('#ts-confidence').value;
    const payload = {
      status: $('#ts-status').value,
      confidence: confRaw ? Number(confRaw) : null,
      notes: $('#ts-notes').value,
      add_minutes: state.pendingMinutes
    };

    // Optimistic local update (works 100% offline!)
    const prevStatus = t.progress.status;
    t.progress.status = payload.status;
    t.progress.confidence = payload.confidence;
    t.progress.notes = payload.notes;
    t.progress.study_minutes = (t.progress.study_minutes || 0) + payload.add_minutes;
    state.pendingMinutes = 0;

    // Recalculate completed/in_progress counters locally
    if (prevStatus !== payload.status) {
      state.snapshot.summary.topics_completed = state.snapshot.topics.filter((x) => ['revisado', 'dominado'].includes(x.progress.status)).length;
      state.snapshot.summary.topics_in_progress = state.snapshot.topics.filter((x) => x.progress.status === 'estudando').length;
    }
    await Store.setKV('snapshot', state.snapshot);
    renderDashboard();
    renderTopics();

    const r = await mutateOrQueue('PUT', `/v1/topics/${encodeURIComponent(t.id)}/progress`, payload);
    vibrate(12);
    $('#ts-minutes').textContent = `${t.progress.study_minutes} min`;
    $('#ts-saved-msg').textContent = r.synced ? 'Salvo e sincronizado!' : 'Salvo offline — sincronizará quando a internet voltar.';
    $('#ts-saved-msg').hidden = false;
  });

  $('#ts-practice').addEventListener('click', () => {
    const tid = state.activeTopicId;
    const t = state.snapshot.topics.find((x) => x.id === tid);
    closeTopicSheet();
    if (tid) startTopicQuiz(tid, t ? t.discipline : 'todas');
  });

  $('#ts-flashcards').addEventListener('click', () => {
    const tid = state.activeTopicId;
    closeTopicSheet();
    state.fcFilter = { disc: '', topicId: tid || '' };
    $$('#fc-disc-filter .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.disc === ''));
    switchTab('flashcards');
  });

  /* ================= SIMULADO (ONLINE + OFFLINE + THUMB BAR) ================= */
  function populateQuizTopicSelect() {
    const sel = $('#quiz-topic-select');
    const topics = (state.snapshot && state.snapshot.topics) || [];
    const disc = state.quizConfig.disc;
    const list = topics.filter((t) => disc === 'todas' || t.discipline === disc);
    sel.innerHTML = '<option value="">Qualquer tópico</option>' +
      list.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.title)} (${t.questions_count}q)</option>`).join('');
  }

  function setQuizMode(mode) {
    state.quizConfig.mode = mode;
    $$('#quiz-mode-chips .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.mode === mode));
  }

  $('#quiz-mode-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setQuizMode(b.dataset.mode); });
  $('#quiz-disc-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-disc]');
    if (!b) return;
    state.quizConfig.disc = b.dataset.disc;
    state.quizConfig.topicId = '';
    $$('#quiz-disc-chips .chip').forEach((c) => c.classList.toggle('is-active', c === b));
    populateQuizTopicSelect();
  });
  $('#quiz-topic-select').addEventListener('change', (e) => { state.quizConfig.topicId = e.target.value; });
  $('#quiz-count-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-count]');
    if (!b) return;
    state.quizConfig.count = Number(b.dataset.count);
    $$('#quiz-count-chips .chip').forEach((c) => c.classList.toggle('is-active', c === b));
  });

  // Quick Quiz confirmation sheet (5 / 10 / 15 / 20 questões)
  const QQ_COUNT_KEY = 'estudos_enf_qq_count';
  const qqState = {
    count: [5, 10, 15, 20].includes(Number(localStorage.getItem(QQ_COUNT_KEY))) ? Number(localStorage.getItem(QQ_COUNT_KEY)) : 10,
    disc: 'todas',
    mode: 'estudo'
  };
  const QQ_DISC_LABELS = { todas: 'Todas as matérias', CE: 'Enfermagem', PS: 'Política de Saúde', LP: 'Português' };
  const QQ_MODE_LABELS = { estudo: 'Corrige na hora', ineditas: 'Só inéditas', prova: 'Gabarito só no fim' };

  function syncQuickQuizUI() {
    $$('#qq-count-grid .qq-opt').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.qqCount) === qqState.count));
    $$('#qq-disc-chips .chip').forEach((b) => b.classList.toggle('is-active', b.dataset.qqDisc === qqState.disc));
    $$('#qq-mode-chips .chip').forEach((b) => b.classList.toggle('is-active', b.dataset.qqMode === qqState.mode));
    const sumEl = $('#qq-summary');
    if (sumEl) {
      sumEl.textContent = `${qqState.count} questões · ${QQ_DISC_LABELS[qqState.disc] || 'Todas'} · ${QQ_MODE_LABELS[qqState.mode] || 'Corrige na hora'} (~${qqState.count} min)`;
    }
    const startBtn = $('#qq-start');
    if (startBtn) startBtn.textContent = `Começar agora (${qqState.count} questões)`;
  }

  function openQuickQuizSheet() {
    syncQuickQuizUI();
    $('#quick-quiz-sheet').hidden = false;
  }

  function closeQuickQuizSheet() {
    $('#quick-quiz-sheet').hidden = true;
  }

  $('#qq-close').addEventListener('click', closeQuickQuizSheet);
  $('#qq-cancel').addEventListener('click', closeQuickQuizSheet);
  $('#quick-quiz-sheet').addEventListener('click', (e) => {
    if (e.target.id === 'quick-quiz-sheet') closeQuickQuizSheet();
  });
  $('#qq-count-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-qq-count]');
    if (!b) return;
    qqState.count = Number(b.dataset.qqCount);
    try { localStorage.setItem(QQ_COUNT_KEY, String(qqState.count)); } catch (_) {}
    vibrate(8);
    syncQuickQuizUI();
  });
  $('#qq-disc-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-qq-disc]');
    if (!b) return;
    qqState.disc = b.dataset.qqDisc;
    syncQuickQuizUI();
  });
  $('#qq-mode-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-qq-mode]');
    if (!b) return;
    qqState.mode = b.dataset.qqMode;
    syncQuickQuizUI();
  });
  $('#qq-start').addEventListener('click', () => {
    closeQuickQuizSheet();
    state.quizConfig = { mode: qqState.mode, disc: qqState.disc, topicId: '', count: qqState.count };
    setQuizMode(state.quizConfig.mode);
    $$('#quiz-disc-chips .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.disc === qqState.disc));
    $$('#quiz-count-chips .chip').forEach((c) => c.classList.toggle('is-active', Number(c.dataset.count) === qqState.count));
    switchTab('simulado');
    startQuiz();
  });

  $$('[data-quick-preset]').forEach((b) => b.addEventListener('click', () => {
    const p = b.dataset.quickPreset;
    if (p === 'rapido') {
      openQuickQuizSheet();
      return;
    }
    if (p === 'erros') state.quizConfig = { mode: 'erros', disc: 'todas', topicId: '', count: 20 };
    if (p === 'prova50') state.quizConfig = { mode: 'prova', disc: 'todas', topicId: '', count: 50 };
    setQuizMode(state.quizConfig.mode);
    switchTab('simulado');
    startQuiz();
  }));

  function startTopicQuiz(topicId, disc) {
    state.quizConfig = { mode: 'estudo', disc: disc || 'todas', topicId, count: 10 };
    setQuizMode('estudo');
    switchTab('simulado');
    startQuiz();
  }

  function pickQuestionsLocally({ mode, disc, topicId, count }) {
    const bank = ((state.snapshot && state.snapshot.questions) || []).slice();
    let pool = bank.filter((q) => {
      if (q.source?.startsWith('simulado_fechado_')) return false;
      if (disc && disc !== 'todas' && q.discipline !== disc) return false;
      if (topicId && q.topic_id !== topicId) return false;
      if (mode === 'erros') return q.last_correct === false;
      if (mode === 'ineditas') return q.last_correct === null || q.last_correct === undefined;
      return true;
    });
    // Shuffle Fisher-Yates
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    if (mode === 'estudo' || mode === 'prova') {
      // Prioritize unseen, then missed, then already correct
      pool.sort((a, b) => {
        const rank = (x) => (x.last_correct == null ? 0 : (x.last_correct === false ? 1 : 2));
        return rank(a) - rank(b);
      });
    }
    return pool.slice(0, count);
  }

  $('#btn-start-quiz').addEventListener('click', startQuiz);

  $$('[data-book]').forEach(button => button.addEventListener('click', async () => {
    const source = 'simulado_fechado_' + button.dataset.book;
    const error = $('#book-error');
    error.hidden = true;
    const owner = state.snapshot.user.id;
    $$('[data-book]').forEach(b => b.disabled = true);
    try {
      const { questions } = await API.request('POST', '/v1/quizzes/generate', { source, mode: 'prova', count: 50 });
      if (state.snapshot?.user.id !== owner || $('#quiz-setup-wrap').hidden || state.activeTab !== 'simulado') return;
      if (questions.length !== 50 || questions.some(q => q.source !== source)) throw new Error('Caderno indisponível.');
      runQuiz(questions, { mode: 'prova', disc: 'todas', topicId: '', book: button.dataset.book });
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      $$('[data-book]').forEach(b => b.disabled = false);
    }
  }));

  async function startQuiz() {
    const errEl = $('#quiz-setup-error');
    errEl.hidden = true;
    const cfg = state.quizConfig;
    if (cfg.mode === 'prova' && cfg.count === 50 && cfg.disc === 'todas' && !cfg.topicId) {
      const exam = [['LP', 15], ['PS', 10], ['CE', 25]].flatMap(([disc, count]) =>
        pickQuestionsLocally({ ...cfg, disc, count }));
      if (exam.length === 50) {
        runQuiz(exam, cfg);
        return;
      }
    }
    let questions = [];
    try {
      if (navigator.onLine) {
        const res = await API.request('POST', '/v1/quizzes/generate', {
          count: state.quizConfig.count,
          discipline: state.quizConfig.disc,
          topic_id: state.quizConfig.topicId,
          mode: state.quizConfig.mode
        });
        questions = res.questions || [];
      } else {
        questions = pickQuestionsLocally(state.quizConfig);
      }
    } catch (err) {
      if (err && err.isNetwork) questions = pickQuestionsLocally(state.quizConfig);
      else { errEl.textContent = err.message; errEl.hidden = false; return; }
    }

    if (!questions.length) {
      errEl.textContent = state.quizConfig.mode === 'erros'
        ? 'Você não tem questões erradas pendentes nesse filtro!'
        : 'Nenhuma questão disponível para esse filtro.';
      errEl.hidden = false;
      return;
    }

    runQuiz(questions, state.quizConfig);
  }

  function runQuiz(questions, config) {
    if (state.quiz && state.quiz.timerId) clearInterval(state.quiz.timerId);
    state.quiz = {
      mode: config.mode,
      book: config.book,
      disc: config.disc,
      topicId: config.topicId || null,
      questions,
      answers: new Array(questions.length).fill(null),
      struck: questions.map(() => new Set()),
      index: 0,
      startedAt: new Date(),
      elapsed: 0,
      timerId: null
    };

    const isExam = state.quiz.mode === 'prova';
    const limit = 3 * 3600;
    state.quiz.timerId = setInterval(() => {
      state.quiz.elapsed = Math.floor((Date.now() - state.quiz.startedAt.getTime()) / 1000);
      if (state.quiz.book && state.quiz.elapsed >= limit) {
        state.quiz.elapsed = limit;
        $('#map-sheet').hidden = true;
        finishQuiz();
        return;
      }
      $('#q-timer').textContent = isExam ? fmtDur(Math.max(0, limit - state.quiz.elapsed)) : fmtDur(state.quiz.elapsed);
    }, 1000);
    $('#q-timer').textContent = isExam ? '3:00:00' : '00:00';

    $('#quiz-setup-wrap').hidden = true;
    $('#quiz-result').hidden = true;
    $('#quiz-runner').hidden = false;
    renderQuestion();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderQuestion() {
    const qz = state.quiz;
    const q = qz.questions[qz.index];
    const sel = qz.answers[qz.index];
    const instant = qz.mode !== 'prova';
    const locked = instant && sel !== null;

    $('#q-disc-badge').textContent = q.discipline;
    $('#q-disc-badge').className = `badge badge--${q.discipline.toLowerCase()}`;
    $('#q-topic-badge').textContent = q.topic_id;
    $('#q-num').textContent = qz.book ? '#' + qz.book + ' · ' + (qz.index + 1) : qz.index + 1;
    $('#q-total').textContent = qz.questions.length;
    const answered = qz.answers.filter((x) => x !== null).length;
    $('#q-progress').style.width = `${(answered / qz.questions.length) * 100}%`;

    const ctxEl = $('#q-context');
    ctxEl.textContent = q.context_text || '';
    ctxEl.hidden = !q.context_text;
    $('#q-stem').textContent = q.stem;

    const optsEl = $('#q-options');
    optsEl.innerHTML = q.options.map((text, idx) => {
      const cls = ['q-opt'];
      if (sel === idx) cls.push('is-selected');
      if (qz.struck[qz.index].has(idx)) cls.push('is-struck');
      if (locked) {
        if (idx === q.correct_index) cls.push('is-correct');
        else if (sel === idx) cls.push('is-wrong');
      }
      return `
        <div class="q-opt-wrap">
          <button type="button" class="${cls.join(' ')}" data-opt="${idx}" ${locked ? 'disabled' : ''}>
            <span class="q-opt__letter">${LETTERS[idx]})</span>
            <span>${esc(text)}</span>
          </button>
          <button type="button" class="q-strike-btn" data-strike="${idx}" title="Riscar alternativa" aria-label="Riscar ${LETTERS[idx]}">✕</button>
        </div>`;
    }).join('');

    $$('[data-opt]', optsEl).forEach((b) => b.addEventListener('click', () => {
      qz.answers[qz.index] = Number(b.dataset.opt);
      vibrate(instant ? (qz.answers[qz.index] === q.correct_index ? 12 : 25) : 8);
      renderQuestion();
    }));
    $$('[data-strike]', optsEl).forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.strike);
      if (qz.struck[qz.index].has(i)) qz.struck[qz.index].delete(i);
      else qz.struck[qz.index].add(i);
      renderQuestion();
    }));

    const fb = $('#q-feedback');
    if (locked) {
      const ok = sel === q.correct_index;
      fb.className = `q-feedback ${ok ? 'is-ok' : 'is-err'}`;
      fb.innerHTML = `<strong>${ok ? 'Correta!' : `Gabarito: ${LETTERS[q.correct_index]})`}</strong> ${esc(q.explanation)}${q.legal_ref ? ` <small>(${esc(q.legal_ref)})</small>` : ''}`;
      fb.hidden = false;
    } else {
      fb.hidden = true;
    }

    const isLast = qz.index === qz.questions.length - 1;
    $('#btn-q-prev').disabled = qz.index === 0;
    $('#btn-q-next').textContent = isLast ? 'Finalizar ✓' : 'Próxima →';
  }

  function renderMapSheet() {
    const qz = state.quiz;
    if (!qz) return;
    const instant = qz.mode !== 'prova';
    $('#q-palette').innerHTML = qz.questions.map((item, idx) => {
      const cls = ['pal-btn'];
      if (idx === qz.index) cls.push('is-current');
      const a = qz.answers[idx];
      if (a !== null) {
        if (instant) cls.push(a === item.correct_index ? 'is-ok' : 'is-err');
        else cls.push('is-answered');
      }
      return `<button type="button" class="${cls.join(' ')}" data-jump="${idx}">${idx + 1}</button>`;
    }).join('');
    $$('[data-jump]', $('#q-palette')).forEach((b) => b.addEventListener('click', () => {
      qz.index = Number(b.dataset.jump);
      $('#map-sheet').hidden = true;
      renderQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
  }

  $('#btn-q-prev').addEventListener('click', () => { if (state.quiz && state.quiz.index > 0) { state.quiz.index--; renderQuestion(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
  $('#btn-q-next').addEventListener('click', () => {
    if (!state.quiz) return;
    if (state.quiz.index < state.quiz.questions.length - 1) {
      state.quiz.index++;
      renderQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      finishQuiz();
    }
  });
  $('#btn-q-map').addEventListener('click', () => { renderMapSheet(); $('#map-sheet').hidden = false; });
  $('#map-close').addEventListener('click', () => { $('#map-sheet').hidden = true; });
  $('#map-sheet').addEventListener('click', (e) => { if (e.target.id === 'map-sheet') $('#map-sheet').hidden = true; });
  $('#btn-q-finish-sheet').addEventListener('click', () => { $('#map-sheet').hidden = true; finishQuiz(); });
  $('#btn-q-cancel').addEventListener('click', () => {
    if (state.quiz && state.quiz.timerId) clearInterval(state.quiz.timerId);
    state.quiz = null;
    $('#quiz-runner').hidden = true;
    $('#quiz-setup-wrap').hidden = false;
  });

  function computeLocalScore(qz) {
    let correct = 0, wrong = 0, blank = 0;
    const byDisc = {}, byTopic = {};
    const topicTitles = Object.fromEntries((state.snapshot.topics || []).map((t) => [t.id, t.title]));
    qz.questions.forEach((q, i) => {
      const sel = qz.answers[i];
      if (!byDisc[q.discipline]) byDisc[q.discipline] = { total: 0, correct: 0 };
      if (!byTopic[q.topic_id]) byTopic[q.topic_id] = { topic_id: q.topic_id, title: topicTitles[q.topic_id] || q.topic_id, total: 0, correct: 0 };
      byDisc[q.discipline].total++;
      byTopic[q.topic_id].total++;
      if (sel === null) blank++;
      else if (sel === q.correct_index) { correct++; byDisc[q.discipline].correct++; byTopic[q.topic_id].correct++; }
      else wrong++;

      // Update local question bank last_correct for offline "erros" mode
      const bq = (state.snapshot.questions || []).find((x) => x.id === q.id);
      if (bq && sel !== null) bq.last_correct = sel === q.correct_index;
    });
    const total = qz.questions.length;
    Object.values(byDisc).forEach((b) => { b.pct = Math.round((b.correct / b.total) * 1000) / 10; });
    const topicArr = Object.values(byTopic).map((b) => ({ ...b, pct: Math.round((b.correct / b.total) * 1000) / 10 }));
    return {
      total_questions: total,
      correct_count: correct,
      wrong_count: wrong,
      blank_count: blank,
      score_pct: total > 0 ? Math.round((correct / total) * 10000) / 100 : 0,
      by_discipline: byDisc,
      by_topic: topicArr
    };
  }

  async function finishQuiz() {
    const qz = state.quiz;
    if (!qz) return;
    if (qz.timerId) clearInterval(qz.timerId);

    const payload = {
      mode: qz.topicId ? 'topico' : qz.mode,
      discipline_filter: qz.disc,
      topic_id_filter: qz.topicId,
      duration_seconds: qz.elapsed,
      started_at: qz.startedAt.toISOString(),
      answers: qz.questions.map((q, i) => ({ question_id: q.id, selected_index: qz.answers[i] }))
    };

    const localResult = computeLocalScore(qz);
    const res = await mutateOrQueue('POST', '/v1/quizzes/attempts', payload);
    const display = res.synced && res.data ? res.data : localResult;

    // Update local attempts list immediately
    state.snapshot.attempts = [{
      id: (display.attempt_id) || 'local-' + Date.now(),
      mode: payload.mode,
      discipline_filter: payload.discipline_filter,
      total_questions: display.total_questions,
      correct_count: display.correct_count,
      wrong_count: display.wrong_count,
      blank_count: display.blank_count,
      score_pct: display.score_pct,
      duration_seconds: payload.duration_seconds,
      finished_at: new Date().toISOString()
    }, ...(state.snapshot.attempts || [])].slice(0, 15);
    await Store.setKV('snapshot', state.snapshot);

    renderQuizResult(display, qz, res.synced);
    renderAttemptsHistory();
    if (res.synced) syncFromServer();
  }

  function renderQuizResult(saved, qz, synced) {
    $('#quiz-runner').hidden = true;
    result = {
      ...state.snapshot.attempts[0],
      answers: qz.questions.map((q, i) => ({ ...q, question_id: q.id, selected_index: qz.answers[i] }))
    };
    Store.setKV('review:' + state.snapshot.user.id + ':' + result.id, result).catch(() => {});
    $('#quiz-result').hidden = false;
    $('#res-pct').textContent = `${Math.round(saved.score_pct)}%`;
    $('#res-title').textContent = saved.score_pct >= 70 ? 'Meta atingida!' : 'Hora de revisar os erros!';
    $('#res-summary').textContent = `${saved.correct_count} acertos · ${saved.wrong_count} erros · ${saved.blank_count} em branco${synced ? ' · salvo na nuvem' : ' · salvo offline (sincronizará depois)'}.`;
    $('#btn-retry-wrong').hidden = saved.wrong_count === 0;

    $('#res-by-disc').innerHTML = Object.entries(saved.by_discipline || {}).map(([d, b]) => `
      <div>
        <div class="bar-row__top"><span>${esc(DISC_NAMES[d] || d)}</span><span>${b.correct}/${b.total} (${b.pct}%)</span></div>
        <div class="progress-track"><div class="progress-fill ${b.pct < 70 ? 'progress-fill--warn' : ''}" style="width:${b.pct}%"></div></div>
      </div>`).join('');

    $('#res-by-topic').innerHTML = (saved.by_topic || []).sort((a, b) => a.pct - b.pct).map((t) => `
      <div>
        <div class="bar-row__top"><span>${esc(t.topic_id)} · ${esc(t.title)}</span><span>${t.correct}/${t.total} (${t.pct}%)</span></div>
        <div class="progress-track"><div class="progress-fill ${t.pct < 70 ? 'progress-fill--danger' : ''}" style="width:${t.pct}%"></div></div>
      </div>`).join('');

    $('#res-review-list').innerHTML = qz.questions.map((q, i) => {
      const sel = qz.answers[i];
      const ok = sel === q.correct_index;
      return `
        <div class="review-item ${ok ? 'is-ok' : 'is-err'}">
          <div><span class="badge badge--${q.discipline.toLowerCase()}">${esc(q.topic_id)}</span> <strong>Q${i + 1}</strong> · ${ok ? 'Acerto' : sel === null ? 'Em branco' : 'Erro'}</div>
          ${q.context_text ? `<p>${esc(q.context_text)}</p>` : ''}
          <p style="margin:0.35rem 0;font-size:0.93rem;">${esc(q.stem)}</p>
          <p class="small" style="margin:0.2rem 0;"><strong>Sua resposta:</strong> ${sel === null ? 'Em branco' : esc(`${LETTERS[sel]}) ${q.options[sel]}`)}</p>
          <p class="small" style="margin:0.2rem 0;"><strong>Gabarito:</strong> ${esc(`${LETTERS[q.correct_index]}) ${q.options[q.correct_index]}`)}</p>
          <p class="small muted" style="margin:0.2rem 0;">${esc(q.explanation)}</p>
          ${q.legal_ref ? `<small>${esc(q.legal_ref)}</small>` : ''}
        </div>`;
    }).join('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $('#btn-new-quiz').addEventListener('click', () => { $('#quiz-result').hidden = true; $('#quiz-setup-wrap').hidden = false; });
  function wrong(q) {
    return q.selected_index != null && q.selected_index !== q.correct_index;
  }

  function retry(attempt) {
    const questions = attempt.answers.filter(wrong).map(q => ({ ...q, id: q.question_id }));
    if (!questions.length) return;
    closeReview();
    switchTab('simulado');
    runQuiz(questions, { mode: 'erros', disc: 'todas', topicId: '' });
  }

  function closeReview() {
    review = null;
    $('#review-sheet').hidden = true;
    $('#review-list').replaceChildren();
    $('#review-summary').replaceChildren();
  }

  function filterReview(kind) {
    $$('#review-tabs button').forEach(b => {
      b.classList.toggle('is-active', b.dataset.kind === kind);
      b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    });
    $('#review-list').innerHTML = review.answers.map((q, i) => {
      const ok = q.selected_index === q.correct_index;
      if ((kind === 'wrong' && !wrong(q)) || (kind === 'right' && !ok)) return '';
      const option = n => n == null ? 'Em branco' : esc(LETTERS[n] + ') ' + q.options[n]);
      return `<article class="review-item ${ok ? 'is-ok' : 'is-err'}">
        <b>Q${i + 1} · ${esc(q.topic_id)} · ${ok ? 'Acerto' : wrong(q) ? 'Erro' : 'Em branco'}</b>
        ${q.context_text ? `<p class="reading">${esc(q.context_text)}</p>` : ''}
        <p>${esc(q.stem)}</p>
        <p>Sua resposta · ${option(q.selected_index)}</p>
        <p><strong>Gabarito · ${option(q.correct_index)}</strong></p>
        <p>${esc(q.explanation)}</p><small>${esc(q.legal_ref || '')}</small></article>`;
    }).join('') || '<p>Nenhuma questão neste filtro.</p>';
    $('#review-sheet .sheet__body').scrollTop = 0;
  }

  function openReview(saved) {
    review = saved;
    const counts = [saved.correct_count + (saved.correct_count === 1 ? ' acerto' : ' acertos'),
      saved.wrong_count + (saved.wrong_count === 1 ? ' erro' : ' erros'), saved.blank_count + ' em branco'];
    $('#review-summary').textContent = [new Date(saved.finished_at).toLocaleString('pt-BR'),
      fmtDur(saved.duration_seconds), saved.score_pct + '%', ...counts].join(' · ');
    $('#review-retry').hidden = !saved.answers.some(wrong);
    $('#review-sheet').hidden = false;
    filterReview('all');
    $('#review-close').focus();
  }

  $('#review-close').onclick = closeReview;
  $('#review-retry').onclick = () => retry(review);
  $('#review-pdf').onclick = () => StudyReports.attempt(review);
  $('#result-pdf').onclick = () => StudyReports.attempt(result);
  $('#btn-retry-wrong').onclick = () => retry(result);
  $$('#review-tabs button').forEach(b => b.onclick = () => filterReview(b.dataset.kind));

  $('#attempts-history').addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const error = $('#quiz-setup-error');
    const owner = state.snapshot.user.id;
    error.hidden = true;
    button.disabled = true;
    try {
      if (button.hasAttribute('data-more')) {
        const offset = Number(button.dataset.more);
        const page = await API.request('GET', '/v1/quizzes/attempts?limit=15&offset=' + offset);
        if (state.snapshot?.user.id !== owner || !button.isConnected) return;
        button.remove();
        appendHistory(page.attempts, offset + page.count);
        return;
      }
      const id = button.dataset.attempt;
      const key = 'review:' + owner + ':' + id;
      let saved;
      if (id.startsWith('local-')) {
        saved = await Store.getKV(key);
      } else {
        try {
          saved = await API.request('GET', '/v1/quizzes/attempts/' + encodeURIComponent(id));
          if (state.snapshot?.user.id === owner) Store.setKV(key, saved).catch(() => {});
        } catch (error) {
          if (!error.isNetwork) throw error;
          saved = await Store.getKV(key);
        }
      }
      if (!saved) throw new Error('Correção não disponível offline.');
      if (state.snapshot?.user.id !== owner || $('#quiz-setup-wrap').hidden) return;
      openReview(saved);
    } catch {
      error.textContent = 'Não foi possível abrir o histórico. Verifique a conexão e tente novamente.';
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  function renderAttemptsHistory() {
    const list = state.snapshot.attempts || [];
    $('#attempts-history').innerHTML = list.length ? '' : '<p class="muted small">Nenhum simulado concluído ainda.</p>';
    appendHistory(list, list.filter(a => !a.id.startsWith('local-')).length);
  }

  function appendHistory(list, offset) {
    const el = $('#attempts-history');
    el.insertAdjacentHTML('beforeend', list.map(a => {
      const local = a.id.startsWith('local-');
      const dt = new Date(a.finished_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
      return `<button type="button" class="list-row attempt-review" data-attempt="${esc(a.id)}">
        <span><strong>${Math.round(a.score_pct)}% (${a.correct_count}/${a.total_questions})</strong>
        <small class="muted">${esc(dt)} · ${esc(a.mode)} · ${esc(a.discipline_filter)}</small>
        <small>${local ? 'Ver correção · aguardando sincronização' : 'Ver correção'}</small></span>
        <span class="badge">${fmtDur(a.duration_seconds)}</span></button>`;
    }).join(''));
    if (list.length && offset < state.snapshot.summary.attempts_count) {
      el.insertAdjacentHTML('beforeend', `<button class="btn btn--outline" data-more="${offset}">Mostrar anteriores</button>`);
    }
  }

  /* ================= FLASHCARDS SM-2 ================= */
  $('#fc-disc-filter').addEventListener('click', (e) => {
    const b = e.target.closest('[data-disc]');
    if (!b) return;
    $$('#fc-disc-filter .chip').forEach((c) => c.classList.toggle('is-active', c === b));
    state.fcFilter = { disc: b.dataset.disc, topicId: '' };
    rebuildFlashcardQueue();
  });

  function rebuildFlashcardQueue() {
    const all = (state.snapshot && state.snapshot.flashcards) || [];
    const now = Date.now();
    state.fcQueue = all.filter((c) => {
      const isDue = !c.due_at || new Date(c.due_at).getTime() <= now;
      if (!isDue) return false;
      if (state.fcFilter.disc && c.discipline !== state.fcFilter.disc) return false;
      if (state.fcFilter.topicId && c.topic_id !== state.fcFilter.topicId) return false;
      return true;
    });
    state.fcIndex = 0;
    state.fcRevealed = false;
    renderFlashcard();
  }

  function renderFlashcard() {
    const rem = state.fcQueue.length - state.fcIndex;
    $('#fc-counter').textContent = `${Math.max(0, rem)} pendentes`;
    const stage = $('#fc-stage');
    if (rem <= 0) {
      stage.innerHTML = `
        <div class="card" style="text-align:center;padding:2rem 1.25rem;max-width:520px;margin:0 auto;">
          <h3 style="margin:0 0 0.4rem;">Tudo revisado por hoje!</h3>
          <p class="muted small" style="margin:0 0 1rem;">Os cartões foram reagendados automaticamente pelo algoritmo SM-2.</p>
          <button type="button" class="btn btn--outline" id="fc-sync-btn">Verificar atualizações</button>
        </div>`;
      $('#fc-sync-btn').addEventListener('click', () => syncFromServer());
      return;
    }

    const card = state.fcQueue[state.fcIndex];
    const iv1 = predictSM2Interval(card, 1);
    const iv2 = predictSM2Interval(card, 2);
    const iv3 = predictSM2Interval(card, 3);
    const iv4 = predictSM2Interval(card, 4);

    stage.innerHTML = `
      <div class="fc-card" id="fc-tap-card" role="button" tabindex="0" aria-label="Toque para virar o cartão">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
          <span class="badge badge--${card.discipline.toLowerCase()}">${esc(card.topic_id)}</span>
          <span class="small muted">${state.fcIndex + 1} / ${state.fcQueue.length}</span>
        </div>
        <div class="fc-front">${esc(card.front)}</div>
        ${state.fcRevealed ? `
          <div class="fc-back">
            <div>${esc(card.back)}</div>
            ${card.hint ? `<div class="small muted" style="margin-top:0.45rem;"><strong>Dica:</strong> ${esc(card.hint)}</div>` : ''}
          </div>
        ` : `
          <div class="small muted" style="text-align:center;padding:0.75rem 0;">Toque no cartão para revelar a resposta</div>
        `}
      </div>
      ${state.fcRevealed ? `
        <div class="fc-ratings">
          <button type="button" class="rate-btn rate-1" data-rate="1">Errei<small>${iv1}d</small></button>
          <button type="button" class="rate-btn rate-2" data-rate="2">Difícil<small>${iv2}d</small></button>
          <button type="button" class="rate-btn rate-3" data-rate="3">Bom<small>${iv3}d</small></button>
          <button type="button" class="rate-btn rate-4" data-rate="4">Fácil<small>${iv4}d</small></button>
        </div>
      ` : ''}
    `;

    if (!state.fcRevealed) {
      const reveal = () => { state.fcRevealed = true; vibrate(8); renderFlashcard(); };
      $('#fc-tap-card').addEventListener('click', reveal);
    } else {
      $$('[data-rate]', stage).forEach((b) => b.addEventListener('click', async () => {
        const rating = Number(b.dataset.rate);
        b.disabled = true;
        vibrate(12);
        const days = predictSM2Interval(card, rating);
        card.due_at = new Date(Date.now() + days * 86400000).toISOString();
        card.interval_days = days;
        card.repetitions = rating === 1 ? 0 : (card.repetitions || 0) + 1;
        state.snapshot.summary.flashcards_due_today = Math.max(0, (state.snapshot.summary.flashcards_due_today || 1) - 1);
        await Store.setKV('snapshot', state.snapshot);
        renderDashboard();

        await mutateOrQueue('POST', `/v1/flashcards/${encodeURIComponent(card.id)}/review`, { rating });
        state.fcIndex++;
        state.fcRevealed = false;
        renderFlashcard();
      }));
    }
  }

  /* ================= BOOT ================= */
  async function bootAuthenticated() {
    showApp();
    // 1. Instant 0ms load from local IndexedDB cache if available!
    const cached = await Store.getKV('snapshot').catch(() => null);
    if (cached) {
      state.snapshot = cached;
      renderAll();
    }
    // 2. Refresh from server in background (or foreground if first load)
    await syncFromServer();

    // Respect PWA icon shortcut (?tab=simulado|flashcards|recursos)
    const tabParam = new URLSearchParams(location.search).get('tab');
    if (tabParam && TAB_TITLES[tabParam]) switchTab(tabParam);
  }

  // Remove eventuais credenciais da URL caso um envio nativo antigo tenha deixado query string
  if (location.search && /[?&](password|name)=/i.test(location.search)) {
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (_) {}
  }

  PWA.init();
  Audio.init();

  if (API.getToken()) {
    bootAuthenticated().catch(() => showLogin());
  } else {
    showLogin();
  }
})();
