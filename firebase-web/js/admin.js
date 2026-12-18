window.StudyAdmin = ({ $, esc, API, isAdmin }) => {
  const body = $('#admin-body');
  const sheet = $('#admin-sheet');
  let revision = 0;

  function close() {
    revision++;
    sheet.hidden = true;
    body.replaceChildren();
  }

  function chart(attempts) {
    if (!attempts.length) return '<p class="muted">Nenhum simulado concluído.</p>';
    const data = [...attempts].reverse();
    const points = data.map((a, i) => [38 + i * 244 / Math.max(1, data.length - 1), 120 - a.score_pct]);
    const labels = data.map(a => `${new Date(a.finished_at).toLocaleDateString('pt-BR')} · ${esc(a.mode)} · ${a.total_questions} questões · ${a.score_pct}%`);
    return `<svg viewBox="0 0 300 142" role="img" aria-label="Notas da mais antiga à mais recente, referências em 60 e 70 por cento">
      ${[0,60,70,100].map(n => `<text x="2" y="${123-n}" font-size="9" fill="currentColor">${n}%</text>
        <path d="M32 ${120-n}H292" stroke="${n === 70 ? 'var(--primary)' : n === 60 ? 'var(--accent)' : 'var(--border)'}" stroke-dasharray="4 3"/>`).join('')}
      <polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="2"/>
      ${points.map(([x,y], i) => `<circle cx="${x}" cy="${y}" r="4" fill="var(--primary)"><title>${labels[i]}</title></circle>`).join('')}
      </svg><details><summary>Notas e datas (${data.length})</summary>${labels.map(x => `<p>${x}</p>`).join('')}</details>`;
  }

  function profile(s) {
    return `<article class="card">
      <h2>${esc(s.display_name)}</h2>
      <small>Último acesso · ${s.last_seen_at ? new Date(s.last_seen_at).toLocaleString('pt-BR') : 'sem sessão registrada'}</small>
      <h3>Últimos 7 dias</h3>
      <p>${s.minutes_last_7d} min · ${s.questions_last_7d} questões · ${s.flashcards_last_7d} cartões</p>
      <div class="daily">${s.daily.map(d => `<span title="Minutos de estudo"><b>${d.minutes}</b>${esc(d.date.slice(5).split('-').reverse().join('/'))}</span>`).join('')}</div>
      <p>${s.streak_days} dias seguidos · ${s.topics_completed}/${s.topics_total} concluídos · ${s.topics_in_progress} em estudo</p>
      <form data-slug="${esc(s.slug)}">
        <label>Meta diária em minutos<input class="select-input" name="minutes" required type="number" min="10" max="600" value="${s.daily_goal_minutes}"></label>
        <button class="btn btn--outline btn--sm">Salvar meta</button> <output></output>
      </form>
      <h3>Últimos simulados</h3>${chart(s.recent_attempts)}
      <h3>Acertos por disciplina</h3>
      ${Object.entries(s.accuracy_by_discipline).map(([d,v]) => `<p>${esc(d)} · ${v.correct}/${v.answered} (${v.pct}%)</p>`).join('') || 'Sem respostas.'}
      <h3>Reforçar • abaixo de 70%</h3>
      ${s.weak_topics.map(t => `<p><b>${esc(t.topic_id)} · ${t.pct}%</b> (${t.correct}/${t.answered})<br>${esc(t.title)}</p>`).join('') || 'Sem pontos fracos identificados.'}
    </article>`;
  }

  async function load() {
    if (!isAdmin()) return;
    const current = ++revision;
    $('#account-sheet').hidden = true;
    sheet.hidden = false;
    body.textContent = 'Consultando indicadores…';
    try {
      const [ov, fac] = await Promise.all([
        API.request('GET', '/v1/admin/overview'),
        API.request('GET', '/v1/admin/audio-factory').catch(() => null),
      ]);
      const { students, content_coverage: c, system } = ov;
      if (current !== revision || !isAdmin()) return;
      const factoryHtml = fac ? `
        <section class="card">
          <h2>Fábrica Autônoma de Áudios</h2>
          <p><strong>${fac.summary.episodes_active}</strong> ativos · <strong>${fac.summary.quarantined}</strong> em quarentena · Custo hoje: <strong>US$ ${Number(fac.summary.today_cost_usd || 0).toFixed(3)}</strong> (total US$ ${Number(fac.summary.total_cost_usd || 0).toFixed(3)})</p>
          <h3>Episódios no catálogo (${(fac.episodes || []).length})</h3>
          ${(fac.episodes || []).map(ep => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;padding:0.45rem 0;border-bottom:1px solid var(--border);">
              <div style="min-width:0;">
                <strong>${esc(ep.topic_id || ep.id)}</strong> · ${esc(ep.title)}<br>
                <small class="muted">${esc(ep.voice)} · ${Math.round((ep.duration_seconds || 0)/60)}m · ${esc(ep.reviewed_by || '')}</small>
              </div>
              <button type="button" class="btn btn--outline btn--sm" data-toggle-audio="${esc(ep.id)}">${ep.active ? 'Ocultar' : 'Reativar'}</button>
            </div>`).join('') || '<p class="muted">Nenhum episódio.</p>'}
          ${(fac.runs || []).length ? `<details style="margin-top:0.6rem;"><summary>Últimas auditorias (${fac.runs.length})</summary>
            ${fac.runs.map(r => `<p class="small"><b>${esc(r.topic_id)}</b> · ${esc(r.status)} · nota ${r.factual_score}/100 · risco ${esc(r.hallucination_risk)} · perfil ${esc(r.sound_profile || '-')} · US$ ${Number(r.estimated_cost_usd || 0).toFixed(3)}<br><span class="muted">${esc(r.audit_summary || r.error_message || '')}</span></p>`).join('')}
          </details>` : ''}
        </section>` : '';
      body.innerHTML = students.map(profile).join('') + factoryHtml + `
        <section class="card"><h2>Cobertura do banco</h2>
        <p>${c.topics_with_sheet}/${c.topics_total} fichas · ${c.questions_total} questões · ${c.flashcards_total} cartões</p>
        ${['CE','LP','PS'].map(d => `<p><b>${d}</b> · ${c.questions_by_discipline[d]} questões · ${c.flashcards_by_discipline[d]} cartões</p>`).join('')}
        <h3>Sem questões</h3><p>${esc(c.topics_without_questions.join(', ') || 'Todos os tópicos têm questões.')}</p>
        <small>${system.active_sessions} sessões ativas · Banco ${esc(system.db_size_pretty)}</small></section>`;
    } catch (err) {
      if (current === revision) body.textContent = err.message;
    }
  }

  body.addEventListener('click', async event => {
    const btn = event.target.closest('[data-toggle-audio]');
    if (!btn || !isAdmin()) return;
    btn.disabled = true;
    try {
      const res = await API.request('POST', '/v1/admin/audios/' + encodeURIComponent(btn.dataset.toggleAudio) + '/toggle');
      btn.textContent = res.active ? 'Ocultar' : 'Reativar';
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
    }
  });
  body.addEventListener('submit', async event => {
    event.preventDefault();
    if (!isAdmin()) return;
    const form = event.target;
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      await API.request('PUT', '/v1/admin/students/' + encodeURIComponent(form.dataset.slug) + '/goal',
        { daily_goal_minutes: Number(form.elements.minutes.value) });
      form.querySelector('output').textContent = 'Meta salva.';
    } catch (err) {
      form.querySelector('output').textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
  $('#admin-open').onclick = $('#admin-refresh').onclick = load;
  $('#admin-close').onclick = close;
  return { close };
};
