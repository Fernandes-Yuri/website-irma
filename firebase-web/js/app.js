(() => {
  'use strict';

  const API_BASE = 'https://api.18.223.31.131.nip.io';
  const TOKEN_KEY = 'estudos_enf_token';
  const LETTERS = ['A', 'B', 'C', 'D', 'E'];
  const DISC_NAMES = { LP: 'Língua Portuguesa', PS: 'Política de Saúde', CE: 'Conhecimentos Específicos' };
  const STATUS_LABELS = {
    nao_iniciado: 'Não iniciado',
    estudando: 'Estudando',
    revisado: 'Revisado',
    dominado: 'Dominado'
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    user: null,
    topics: [],
    topicFilter: { disc: '', status: '', query: '' },
    activeTopicId: null,
    pendingMinutes: 0,
    quizConfig: { mode: 'estudo', disc: 'todas', topicId: '', count: 20 },
    quiz: null,
    flashcards: { disc: '', topicId: '', queue: [], index: 0, revealed: false }
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  async function api(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
    const res = await fetch(API_BASE + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/v1/auth/session') {
      clearSession();
      showLogin('Sua sessão expirou. Entre novamente.');
      throw new Error('Sessão expirada');
    }
    if (!res.ok) {
      throw new Error((data.error && data.error.message) || `Erro ${res.status}`);
    }
    return data;
  }

  function clearSession() {
    state.token = '';
    state.user = null;
    localStorage.removeItem(TOKEN_KEY);
  }

  function showLogin(msg = '') {
    $('#view-login').hidden = false;
    $('#view-app').hidden = true;
    const errEl = $('#login-error');
    if (msg) {
      errEl.textContent = msg;
      errEl.hidden = false;
    } else {
      errEl.hidden = true;
    }
  }

  function showApp() {
    $('#view-login').hidden = true;
    $('#view-app').hidden = false;
  }

  /* ================= AUTH ================= */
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
      const res = await api('POST', '/v1/auth/session', {
        name,
        password,
        device_label: navigator.userAgent.slice(0, 60)
      });
      state.token = res.token;
      state.user = res.user;
      localStorage.setItem(TOKEN_KEY, res.token);
      $('#login-pass').value = '';
      await bootstrapApp();
    } catch (err) {
      errEl.textContent = err.message || 'Não foi possível entrar.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  });

  $('#btn-logout').addEventListener('click', async () => {
    try { await api('DELETE', '/v1/auth/session'); } catch (_) {}
    clearSession();
    showLogin();
  });

  /* ================= TABS ================= */
  function switchTab(tabName) {
    $$('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tabName));
    $$('.panel-view').forEach((sec) => { sec.hidden = sec.id !== `tab-${tabName}`; });
    if (tabName === 'painel') loadDashboard();
    if (tabName === 'conteudo') loadTopics();
    if (tabName === 'simulado') loadAttemptsHistory();
    if (tabName === 'flashcards') loadDueFlashcards();
  }

  $$('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $$('[data-tab-link]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); switchTab(a.dataset.tabLink); }));
  $$('[data-go-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.goTab)));
  $$('[data-quick-quiz]').forEach((b) => b.addEventListener('click', () => {
    setQuizMode(b.dataset.quickQuiz);
    switchTab('simulado');
  }));

  /* ================= DASHBOARD ================= */
  async function loadDashboard() {
    try {
      const [me, weak] = await Promise.all([
        api('GET', '/v1/me'),
        api('GET', '/v1/analytics/weak-topics')
      ]);
      state.user = me.user;
      $('#user-pill').textContent = me.user.display_name + (me.user.role === 'admin' ? ' · Admin' : '');
      $('#welcome-title').textContent = `Olá, ${me.user.display_name}!`;
      $('#stat-days').textContent = me.user.days_until_exam;
      $('#stat-topics').textContent = `${me.summary.topics_completed} / ${me.summary.topics_total}`;
      $('#stat-topics-sub').textContent = `${me.summary.topics_in_progress} em andamento`;
      $('#stat-fc-due').textContent = me.summary.flashcards_due_today;
      $('#stat-streak').textContent = `${me.summary.streak_days} ${me.summary.streak_days === 1 ? 'dia' : 'dias'}`;
      $('#stat-attempts').textContent = `${me.summary.attempts_count} ${me.summary.attempts_count === 1 ? 'simulado salvo' : 'simulados salvos'}`;

      const barsEl = $('#disc-bars');
      const acc = me.summary.accuracy_by_discipline || {};
      barsEl.innerHTML = ['CE', 'LP', 'PS'].map((d) => {
        const item = acc[d] || { answered: 0, correct: 0, pct: 0 };
        const cls = item.answered === 0 ? '' : (item.pct >= 60 ? '' : (item.pct >= 45 ? 'progress-fill--warn' : 'progress-fill--danger'));
        const detail = item.answered > 0 ? `${item.correct}/${item.answered} (${item.pct}%)` : 'Sem respostas ainda';
        return `
          <div class="bar-row">
            <div class="bar-row__top"><span>${esc(DISC_NAMES[d])}</span><span>${esc(detail)}</span></div>
            <div class="progress-track"><div class="progress-fill ${cls}" style="width:${Math.min(100, item.pct)}%"></div></div>
          </div>`;
      }).join('');

      const weakEl = $('#weak-topics-list');
      if (!weak.topics || weak.topics.length === 0) {
        weakEl.innerHTML = '<p class="muted">Responda seu primeiro simulado para o sistema mapear seus pontos fracos por tópico.</p>';
      } else {
        weakEl.innerHTML = weak.topics.slice(0, 6).map((t) => `
          <div class="weak-item">
            <div>
              <strong><span class="badge badge--${t.discipline.toLowerCase()}">${esc(t.topic_id)}</span> ${esc(t.title)}</strong>
              <small>${t.correct}/${t.answered} acertos (${t.accuracy_pct}%)</small>
            </div>
            <button type="button" class="btn btn--outline btn--sm" data-train-topic="${esc(t.topic_id)}" data-train-disc="${esc(t.discipline)}">Treinar</button>
          </div>
        `).join('');
        $$('[data-train-topic]', weakEl).forEach((btn) => {
          btn.addEventListener('click', () => startTopicQuiz(btn.dataset.trainTopic, btn.dataset.trainDisc));
        });
      }
    } catch (err) {
      console.error(err);
    }
  }

  /* ================= 49 TÓPICOS ================= */
  async function loadTopics() {
    const res = await api('GET', '/v1/topics');
    state.topics = res.topics || [];
    populateQuizTopicSelect();
    renderTopics();
  }

  function populateQuizTopicSelect() {
    const sel = $('#quiz-topic-select');
    const current = sel.value;
    const disc = state.quizConfig.disc;
    const list = state.topics.filter((t) => disc === 'todas' || t.discipline === disc);
    sel.innerHTML = '<option value="">Qualquer tópico da disciplina selecionada</option>' +
      list.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.title)} (${t.questions_count}q)</option>`).join('');
    if (list.some((t) => t.id === current)) sel.value = current;
  }

  function renderTopics() {
    const { disc, status, query } = state.topicFilter;
    const q = query.toLowerCase();
    const filtered = state.topics.filter((t) => {
      if (disc && t.discipline !== disc) return false;
      if (status && t.progress.status !== status) return false;
      if (q && !(`${t.id} ${t.title} ${t.progress.notes}`.toLowerCase().includes(q))) return false;
      return true;
    });
    const grid = $('#topics-list');
    if (filtered.length === 0) {
      grid.innerHTML = '<p class="muted">Nenhum tópico encontrado com esse filtro.</p>';
      return;
    }
    grid.innerHTML = filtered.map((t) => {
      const st = t.progress.status || 'nao_iniciado';
      const prioTag = t.priority === 1 ? '★ Alta prioridade' : (t.priority === 2 ? 'Prioridade média' : 'Complementar');
      const accTxt = t.progress.accuracy_pct !== null ? ` · ${t.progress.accuracy_pct}% acerto` : '';
      return `
        <button type="button" class="topic-card" data-open-topic="${esc(t.id)}">
          <div class="topic-card__top">
            <span class="badge badge--${t.discipline.toLowerCase()}">${esc(t.id)}</span>
            <span class="status-pill status-${esc(st)}">${esc(STATUS_LABELS[st] || st)}</span>
          </div>
          <div class="topic-card__title">${esc(t.title)}</div>
          <div class="topic-card__meta">
            <span>${prioTag}</span>
            <span>${t.questions_count}q · ${t.flashcards_count}fc${accTxt}</span>
          </div>
        </button>`;
    }).join('');
    $$('[data-open-topic]', grid).forEach((el) => {
      el.addEventListener('click', () => openTopicModal(el.dataset.openTopic));
    });
  }

  $('#topic-disc-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-disc]');
    if (!btn) return;
    $$('#topic-disc-filter .chip').forEach((c) => c.classList.toggle('is-active', c === btn));
    state.topicFilter.disc = btn.dataset.disc;
    renderTopics();
  });
  $('#topic-status-filter').addEventListener('change', (e) => {
    state.topicFilter.status = e.target.value;
    renderTopics();
  });
  $('#topic-search').addEventListener('input', (e) => {
    state.topicFilter.query = e.target.value.trim();
    renderTopics();
  });

  async function openTopicModal(topicId) {
    state.activeTopicId = topicId;
    state.pendingMinutes = 0;
    $('#tm-saved-msg').hidden = true;
    const t = await api('GET', `/v1/topics/${encodeURIComponent(topicId)}`);
    $('#tm-id').textContent = `${t.id} · ${DISC_NAMES[t.discipline] || t.discipline}`;
    $('#tm-title').textContent = t.title;
    $('#tm-status').value = t.progress.status || 'nao_iniciado';
    $('#tm-confidence').value = t.progress.confidence ? String(t.progress.confidence) : '';
    $('#tm-notes').value = t.progress.notes || '';
    $('#tm-minutes').textContent = `${t.progress.study_minutes || 0} min`;

    const sheetEl = $('#tm-sheet-content');
    if (t.summary_md) {
      const legal = (t.legal_refs || []).map((x) => `<li>${esc(x)}</li>`).join('');
      const traps = (t.vunesp_traps || []).map((x) => `<li>${esc(x)}</li>`).join('');
      sheetEl.innerHTML = `
        <p style="white-space:pre-line;margin-top:0">${esc(t.summary_md)}</p>
        ${legal ? `<strong>Base legal:</strong><ul>${legal}</ul>` : ''}
        ${traps ? `<strong>Pegadinhas VUNESP:</strong><ul>${traps}</ul>` : ''}
      `;
    } else {
      sheetEl.innerHTML = `<p class="muted" style="margin:0">Ficha resumida deste tópico em preparação. Você já pode registrar seu status, anotações pessoais e praticar as <strong>${t.questions_count}</strong> questões e <strong>${t.flashcards_count}</strong> flashcards vinculados.</p>`;
    }

    $('#tm-practice').disabled = t.questions_count === 0;
    $('#tm-flashcards').disabled = t.flashcards_count === 0;
    $('#topic-modal').hidden = false;
  }

  function closeTopicModal() {
    $('#topic-modal').hidden = true;
    state.activeTopicId = null;
  }
  $('#tm-close').addEventListener('click', closeTopicModal);
  $('#topic-modal').addEventListener('click', (e) => { if (e.target.id === 'topic-modal') closeTopicModal(); });

  $('#tm-add-mins').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add]');
    if (!btn) return;
    state.pendingMinutes += Number(btn.dataset.add);
    $('#tm-minutes').textContent += ` (+${btn.dataset.add}m pendente)`;
  });

  $('#tm-progress-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeTopicId) return;
    const confRaw = $('#tm-confidence').value;
    const payload = {
      status: $('#tm-status').value,
      confidence: confRaw ? Number(confRaw) : null,
      notes: $('#tm-notes').value,
      add_minutes: state.pendingMinutes
    };
    const res = await api('PUT', `/v1/topics/${encodeURIComponent(state.activeTopicId)}/progress`, payload);
    state.pendingMinutes = 0;
    $('#tm-minutes').textContent = `${res.study_minutes} min`;
    $('#tm-saved-msg').hidden = false;
    await loadTopics();
  });

  $('#tm-practice').addEventListener('click', () => {
    const tid = state.activeTopicId;
    const t = state.topics.find((x) => x.id === tid);
    closeTopicModal();
    if (tid) startTopicQuiz(tid, t ? t.discipline : 'todas');
  });

  $('#tm-flashcards').addEventListener('click', () => {
    const tid = state.activeTopicId;
    closeTopicModal();
    state.flashcards.topicId = tid || '';
    state.flashcards.disc = '';
    switchTab('flashcards');
  });

  /* ================= SIMULADO CONECTADO ================= */
  function setQuizMode(mode) {
    state.quizConfig.mode = mode;
    $$('#quiz-mode-chips .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.mode === mode));
  }

  $('#quiz-mode-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) setQuizMode(b.dataset.mode);
  });
  $('#quiz-disc-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-disc]');
    if (!b) return;
    state.quizConfig.disc = b.dataset.disc;
    state.quizConfig.topicId = '';
    $$('#quiz-disc-chips .chip').forEach((c) => c.classList.toggle('is-active', c === b));
    populateQuizTopicSelect();
  });
  $('#quiz-topic-select').addEventListener('change', (e) => {
    state.quizConfig.topicId = e.target.value;
  });
  $('#quiz-count-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-count]');
    if (!b) return;
    state.quizConfig.count = Number(b.dataset.count);
    $$('#quiz-count-chips .chip').forEach((c) => c.classList.toggle('is-active', c === b));
  });

  function startTopicQuiz(topicId, disc) {
    state.quizConfig.mode = 'estudo';
    state.quizConfig.disc = disc || 'todas';
    state.quizConfig.topicId = topicId;
    state.quizConfig.count = 10;
    setQuizMode('estudo');
    $$('#quiz-disc-chips .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.disc === state.quizConfig.disc));
    populateQuizTopicSelect();
    $('#quiz-topic-select').value = topicId;
    switchTab('simulado');
    startQuiz();
  }

  $('#btn-start-quiz').addEventListener('click', startQuiz);

  async function startQuiz() {
    const errEl = $('#quiz-setup-error');
    errEl.hidden = true;
    try {
      const res = await api('POST', '/v1/quizzes/generate', {
        count: state.quizConfig.count,
        discipline: state.quizConfig.disc,
        topic_id: state.quizConfig.topicId,
        mode: state.quizConfig.mode
      });
      if (!res.questions || res.questions.length === 0) {
        errEl.textContent = state.quizConfig.mode === 'erros'
          ? 'Você não tem questões erradas pendentes nesse filtro!'
          : 'Nenhuma questão disponível para esse filtro no momento.';
        errEl.hidden = false;
        return;
      }
      if (state.quiz && state.quiz.timerId) clearInterval(state.quiz.timerId);
      state.quiz = {
        mode: state.quizConfig.mode,
        disc: state.quizConfig.disc,
        topicId: state.quizConfig.topicId || null,
        questions: res.questions,
        answers: new Array(res.questions.length).fill(null),
        struck: res.questions.map(() => new Set()),
        index: 0,
        startedAt: new Date(),
        elapsed: 0,
        timerId: null
      };
      const isExam = state.quiz.mode === 'prova';
      const limitSec = 3 * 3600;
      state.quiz.timerId = setInterval(() => {
        state.quiz.elapsed++;
        $('#q-timer').textContent = isExam
          ? `Restam ${formatDuration(Math.max(0, limitSec - state.quiz.elapsed))}`
          : formatDuration(state.quiz.elapsed);
      }, 1000);
      $('#q-timer').textContent = isExam ? 'Restam 3:00:00' : '00:00';

      $('#quiz-setup-wrap').hidden = true;
      $('#quiz-result').hidden = true;
      $('#quiz-runner').hidden = false;
      renderQuestion();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  }

  function renderQuestion() {
    const qz = state.quiz;
    const q = qz.questions[qz.index];
    const sel = qz.answers[qz.index];
    const instant = qz.mode !== 'prova';
    const locked = instant && sel !== null;

    $('#q-disc-badge').textContent = DISC_NAMES[q.discipline] || q.discipline;
    $('#q-topic-badge').textContent = q.topic_id;
    $('#q-num').textContent = qz.index + 1;
    $('#q-total').textContent = qz.questions.length;
    const answeredN = qz.answers.filter((a) => a !== null).length;
    $('#q-progress').style.width = `${(answeredN / qz.questions.length) * 100}%`;

    const ctxEl = $('#q-context');
    if (q.context_text) {
      ctxEl.textContent = q.context_text;
      ctxEl.hidden = false;
    } else {
      ctxEl.hidden = true;
    }
    $('#q-stem').textContent = q.stem;

    const optsEl = $('#q-options');
    optsEl.innerHTML = q.options.map((text, idx) => {
      const classes = ['q-opt'];
      if (sel === idx) classes.push('is-selected');
      if (qz.struck[qz.index].has(idx)) classes.push('is-struck');
      if (locked) {
        if (idx === q.correct_index) classes.push('is-correct');
        else if (sel === idx) classes.push('is-wrong');
      }
      return `
        <div class="q-opt-wrap">
          <button type="button" class="${classes.join(' ')}" data-opt="${idx}" ${locked ? 'disabled' : ''}>
            <span class="q-opt__letter">${LETTERS[idx]})</span>
            <span>${esc(text)}</span>
          </button>
          <button type="button" class="q-strike-btn" data-strike="${idx}" title="Riscar alternativa eliminada" aria-label="Riscar alternativa ${LETTERS[idx]}">✕</button>
        </div>`;
    }).join('');

    $$('[data-opt]', optsEl).forEach((b) => {
      b.addEventListener('click', () => {
        qz.answers[qz.index] = Number(b.dataset.opt);
        renderQuestion();
      });
    });
    $$('[data-strike]', optsEl).forEach((b) => {
      b.addEventListener('click', () => {
        const i = Number(b.dataset.strike);
        if (qz.struck[qz.index].has(i)) qz.struck[qz.index].delete(i);
        else qz.struck[qz.index].add(i);
        renderQuestion();
      });
    });

    const fb = $('#q-feedback');
    if (locked) {
      const ok = sel === q.correct_index;
      fb.className = `q-feedback ${ok ? 'is-ok' : 'is-err'}`;
      fb.innerHTML = `<strong>${ok ? 'Correta!' : `Incorreta — gabarito ${LETTERS[q.correct_index]})`}</strong> ${esc(q.explanation)}${q.legal_ref ? ` <small>(${esc(q.legal_ref)})</small>` : ''}`;
      fb.hidden = false;
    } else {
      fb.hidden = true;
    }

    $('#btn-q-prev').disabled = qz.index === 0;
    $('#btn-q-next').disabled = qz.index === qz.questions.length - 1;

    $('#q-palette').innerHTML = qz.questions.map((item, idx) => {
      const cls = ['pal-btn'];
      if (idx === qz.index) cls.push('is-current');
      const ans = qz.answers[idx];
      if (ans !== null) {
        if (instant) cls.push(ans === item.correct_index ? 'is-ok' : 'is-err');
        else cls.push('is-answered');
      }
      return `<button type="button" class="${cls.join(' ')}" data-jump="${idx}">${idx + 1}</button>`;
    }).join('');
    $$('[data-jump]', $('#q-palette')).forEach((b) => {
      b.addEventListener('click', () => { qz.index = Number(b.dataset.jump); renderQuestion(); });
    });
  }

  $('#btn-q-prev').addEventListener('click', () => { if (state.quiz && state.quiz.index > 0) { state.quiz.index--; renderQuestion(); } });
  $('#btn-q-next').addEventListener('click', () => { if (state.quiz && state.quiz.index < state.quiz.questions.length - 1) { state.quiz.index++; renderQuestion(); } });
  $('#btn-q-cancel').addEventListener('click', () => {
    if (state.quiz && state.quiz.timerId) clearInterval(state.quiz.timerId);
    state.quiz = null;
    $('#quiz-runner').hidden = true;
    $('#quiz-setup-wrap').hidden = false;
  });

  $('#btn-q-finish').addEventListener('click', async () => {
    const qz = state.quiz;
    if (!qz) return;
    if (qz.timerId) clearInterval(qz.timerId);
    const btn = $('#btn-q-finish');
    btn.disabled = true;
    btn.textContent = 'Salvando…';
    try {
      const payload = {
        mode: qz.topicId ? 'topico' : qz.mode,
        discipline_filter: qz.disc,
        topic_id_filter: qz.topicId,
        duration_seconds: qz.elapsed,
        started_at: qz.startedAt.toISOString(),
        answers: qz.questions.map((q, i) => ({
          question_id: q.id,
          selected_index: qz.answers[i]
        }))
      };
      const saved = await api('POST', '/v1/quizzes/attempts', payload);
      renderQuizResult(saved, qz);
      loadAttemptsHistory();
    } catch (err) {
      alert('Erro ao salvar simulado: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Finalizar e salvar';
    }
  });

  function renderQuizResult(saved, qz) {
    $('#quiz-runner').hidden = true;
    $('#quiz-result').hidden = false;
    $('#res-pct').textContent = `${Math.round(saved.score_pct)}%`;
    $('#res-title').textContent = saved.score_pct >= 60 ? 'Meta atingida! Simulado salvo.' : 'Simulado salvo — hora de revisar os erros!';
    $('#res-summary').textContent = `${saved.correct_count} acertos · ${saved.wrong_count} erros · ${saved.blank_count} em branco (de ${saved.total_questions} questões).`;

    $('#btn-retry-wrong').hidden = saved.wrong_count === 0;

    $('#res-by-disc').innerHTML = Object.entries(saved.by_discipline || {}).map(([d, b]) => `
      <div class="bar-row">
        <div class="bar-row__top"><span>${esc(DISC_NAMES[d] || d)}</span><span>${b.correct}/${b.total} (${b.pct}%)</span></div>
        <div class="progress-track"><div class="progress-fill ${b.pct < 60 ? 'progress-fill--warn' : ''}" style="width:${b.pct}%"></div></div>
      </div>`).join('');

    $('#res-by-topic').innerHTML = (saved.by_topic || []).sort((a, b) => a.pct - b.pct).map((t) => `
      <div class="bar-row">
        <div class="bar-row__top"><span>${esc(t.topic_id)} · ${esc(t.title)}</span><span>${t.correct}/${t.total} (${t.pct}%)</span></div>
        <div class="progress-track"><div class="progress-fill ${t.pct < 60 ? 'progress-fill--danger' : ''}" style="width:${t.pct}%"></div></div>
      </div>`).join('');

    $('#res-review-list').innerHTML = qz.questions.map((q, i) => {
      const sel = qz.answers[i];
      const ok = sel === q.correct_index;
      const marked = sel === null ? 'Em branco' : `${LETTERS[sel]}) ${q.options[sel]}`;
      return `
        <div class="review-item ${ok ? 'is-ok' : 'is-err'}">
          <div><span class="badge">${esc(q.topic_id)}</span> <strong>Questão ${i + 1}</strong> — ${ok ? 'Acerto' : 'Erro'}</div>
          <p style="margin:0.4rem 0">${esc(q.stem)}</p>
          <p class="small" style="margin:0.25rem 0"><strong>Sua resposta:</strong> ${esc(marked)}</p>
          <p class="small" style="margin:0.25rem 0"><strong>Gabarito:</strong> ${LETTERS[q.correct_index]}) ${esc(q.options[q.correct_index])}</p>
          <p class="small muted" style="margin:0.25rem 0">${esc(q.explanation)}</p>
        </div>`;
    }).join('');
  }

  $('#btn-new-quiz').addEventListener('click', () => {
    $('#quiz-result').hidden = true;
    $('#quiz-setup-wrap').hidden = false;
  });
  $('#btn-retry-wrong').addEventListener('click', () => {
    setQuizMode('erros');
    state.quizConfig.topicId = '';
    $('#quiz-topic-select').value = '';
    startQuiz();
  });

  async function loadAttemptsHistory() {
    try {
      const res = await api('GET', '/v1/quizzes/attempts?limit=10');
      const el = $('#attempts-history');
      if (!res.attempts || res.attempts.length === 0) {
        el.innerHTML = '<p class="muted">Nenhum simulado salvo ainda.</p>';
        return;
      }
      el.innerHTML = res.attempts.map((a) => {
        const dt = new Date(a.finished_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
        return `
          <div class="history-item">
            <div>
              <strong>${Math.round(a.score_pct)}% (${a.correct_count}/${a.total_questions})</strong>
              <div class="small muted">${esc(dt)} · modo ${esc(a.mode)} · ${esc(a.discipline_filter)}</div>
            </div>
            <span class="badge">${formatDuration(a.duration_seconds)}</span>
          </div>`;
      }).join('');
    } catch (_) {}
  }

  /* ================= FLASHCARDS SM-2 ================= */
  $('#fc-disc-filter').addEventListener('click', (e) => {
    const b = e.target.closest('[data-disc]');
    if (!b) return;
    $$('#fc-disc-filter .chip').forEach((c) => c.classList.toggle('is-active', c === b));
    state.flashcards.disc = b.dataset.disc;
    state.flashcards.topicId = '';
    loadDueFlashcards();
  });

  async function loadDueFlashcards() {
    const stage = $('#fc-stage');
    stage.innerHTML = '<p class="muted">Carregando cartões pendentes…</p>';
    const params = new URLSearchParams({ limit: '25' });
    if (state.flashcards.disc) params.set('discipline', state.flashcards.disc);
    if (state.flashcards.topicId) params.set('topic_id', state.flashcards.topicId);
    const res = await api('GET', `/v1/flashcards/due?${params.toString()}`);
    state.flashcards.queue = res.flashcards || [];
    state.flashcards.index = 0;
    state.flashcards.revealed = false;
    renderFlashcard();
  }

  function renderFlashcard() {
    const fc = state.flashcards;
    const rem = fc.queue.length - fc.index;
    $('#fc-counter').textContent = `${Math.max(0, rem)} pendentes`;
    const stage = $('#fc-stage');
    if (rem <= 0) {
      stage.innerHTML = `
        <h3>Tudo revisado por hoje!</h3>
        <p class="muted">Seus cartões já estão agendados pela revisão espaçada (SM-2). Volte amanhã ou troque o filtro.</p>
        <button type="button" class="btn btn--outline" id="fc-reload">Recarregar fila</button>`;
      $('#fc-reload').addEventListener('click', loadDueFlashcards);
      return;
    }
    const card = fc.queue[fc.index];
    stage.innerHTML = `
      <div>
        <span class="badge badge--${card.discipline.toLowerCase()}">${esc(card.topic_id)}</span>
        <span class="small muted">${esc(card.topic_title)}</span>
      </div>
      <div class="fc-front">${esc(card.front)}</div>
      ${fc.revealed ? `
        <div class="fc-back">
          <div>${esc(card.back)}</div>
          ${card.hint ? `<div class="fc-hint"><strong>Dica:</strong> ${esc(card.hint)}</div>` : ''}
        </div>
        <p class="small muted">Como você se saiu neste cartão?</p>
        <div class="fc-ratings">
          <button type="button" class="btn btn--rate-1" data-rate="1">1 · Errei (amanhã)</button>
          <button type="button" class="btn btn--rate-2" data-rate="2">2 · Difícil</button>
          <button type="button" class="btn btn--rate-3" data-rate="3">3 · Bom</button>
          <button type="button" class="btn btn--rate-4" data-rate="4">4 · Fácil</button>
        </div>
      ` : `
        <button type="button" class="btn btn--primary btn--lg" id="fc-reveal">Mostrar resposta</button>
      `}
    `;
    if (!fc.revealed) {
      $('#fc-reveal').addEventListener('click', () => { fc.revealed = true; renderFlashcard(); });
    } else {
      $$('[data-rate]', stage).forEach((b) => {
        b.addEventListener('click', async () => {
          b.disabled = true;
          await api('POST', `/v1/flashcards/${encodeURIComponent(card.id)}/review`, { rating: Number(b.dataset.rate) });
          fc.index++;
          fc.revealed = false;
          renderFlashcard();
        });
      });
    }
  }

  /* ================= PODCAST ================= */
  const audioEl = $('#podcast-audio');
  $('#voice-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-src]');
    if (!b) return;
    $$('#voice-chips .chip').forEach((c) => c.classList.toggle('is-active', c === b));
    const wasPlaying = !audioEl.paused;
    audioEl.src = b.dataset.src;
    if (wasPlaying) audioEl.play().catch(() => {});
  });
  $$('.podcast-speeds .chip').forEach((b) => {
    b.addEventListener('click', () => {
      $$('.podcast-speeds .chip').forEach((c) => c.classList.toggle('is-active', c === b));
      audioEl.playbackRate = Number(b.dataset.rate);
    });
  });

  /* ================= BOOT ================= */
  async function bootstrapApp() {
    showApp();
    await Promise.all([loadDashboard(), loadTopics(), loadAttemptsHistory()]);
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  if (state.token) {
    bootstrapApp().catch(() => showLogin());
  } else {
    showLogin();
  }
})();
