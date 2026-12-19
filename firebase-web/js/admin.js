/* Painel Admin Multi-Usuário + Reset de Senha + Fábrica Autônoma + Limpeza de Sessões */
(() => {
  'use strict';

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
    const labels = data.map((a) => `${new Date(a.finished_at).toLocaleDateString('pt-BR')} · ${esc(a.mode)} · ${a.total_questions} questões · ${a.score_pct}%`);
    return `<svg viewBox="0 0 300 142" role="img" aria-label="Notas da mais antiga à mais recente, referências em 60 e 70 por cento">
      ${[0, 60, 70, 100].map((n) => `<text x="2" y="${123 - n}" font-size="9" fill="currentColor">${n}%</text>
        <path d="M32 ${120 - n}H292" stroke="${n === 70 ? 'var(--primary)' : n === 60 ? 'var(--accent)' : 'var(--border)'}" stroke-dasharray="4 3"/>`).join('')}
      <polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="2"/>
      ${points.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="4" fill="var(--primary)"><title>${labels[i]}</title></circle>`).join('')}
      </svg><details><summary>Notas e datas (${data.length})</summary>${labels.map((x) => `<p>${x}</p>`).join('')}</details>`;
  }

  function profile(s, idx, total) {
    const lastSeen = s.last_seen_at ? new Date(s.last_seen_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'sem acesso';
    const openAttr = total <= 2 && idx === 0 ? 'open' : '';
    return `<details class="card" style="margin-bottom:0.75rem;" ${openAttr}>
      <summary style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;font-weight:800;">
        <span>${esc(s.display_name)} <small class="muted" style="font-weight:600;">(@${esc(s.slug)})</small></span>
        <small class="muted">${s.topics_completed}/${s.topics_total} tópicos · ${s.questions_last_7d}q (7d)</small>
      </summary>
      <div style="margin-top:0.85rem;">
        <small class="muted">Último acesso · ${esc(lastSeen)}</small>
        <h3>Últimos 7 dias</h3>
        <p>${s.minutes_last_7d} min · ${s.questions_last_7d} questões · ${s.flashcards_last_7d} cartões</p>
        <div class="daily">${s.daily.map((d) => `<span title="Minutos de estudo"><b>${d.minutes}</b>${esc(d.date.slice(5).split('-').reverse().join('/'))}</span>`).join('')}</div>
        <p>${s.topics_completed}/${s.topics_total} concluídos · ${s.topics_in_progress} em estudo</p>
        <form data-slug="${esc(s.slug)}" style="margin-bottom:0.75rem;">
          <label>Meta diária sugerida (minutos)<input class="select-input" name="minutes" required type="number" min="10" max="600" value="${s.daily_goal_minutes}"></label>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.5rem;">
            <button class="btn btn--outline btn--sm">Salvar meta</button>
            <button type="button" class="btn btn--outline btn--sm" data-reset-pw="${esc(s.slug)}">Redefinir senha</button>
          </div>
          <output style="display:block;margin-top:0.45rem;"></output>
        </form>
        <h3>Últimos simulados</h3>${chart(s.recent_attempts)}
        <h3>Acertos por disciplina</h3>
        ${Object.entries(s.accuracy_by_discipline).map(([d, v]) => `<p>${esc(d)} · ${v.correct}/${v.answered} (${v.pct}%)</p>`).join('') || 'Sem respostas.'}
        <h3>Reforçar · abaixo de 70%</h3>
        ${s.weak_topics.map((t) => `<p><b>${esc(t.topic_id)} · ${t.pct}%</b> (${t.correct}/${t.answered})<br>${esc(t.title)}</p>`).join('') || 'Sem pontos fracos identificados.'}
      </div>
    </details>`;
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
        <section class="card" style="margin-bottom:0.75rem;">
          <h2>Fábrica Autônoma de Áudios</h2>
          <p><strong>${fac.summary.episodes_active}</strong> ativos · <strong>${fac.summary.topics_eligible}</strong> tópicos com ficha · Custo hoje: <strong>US$ ${Number(fac.summary.today_cost_usd || 0).toFixed(3)}</strong> (total US$ ${Number(fac.summary.total_cost_usd || 0).toFixed(3)})</p>
          <details>
            <summary style="cursor:pointer;font-weight:700;">Episódios no catálogo (${(fac.episodes || []).length})</summary>
            <div style="margin-top:0.5rem;">
              ${(fac.episodes || []).map((ep) => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;padding:0.45rem 0;border-bottom:1px solid var(--border);">
                  <div style="min-width:0;">
                    <strong>${esc(ep.topic_id || ep.id)}</strong> · ${esc(ep.title)}<br>
                    <small class="muted">${esc(ep.voice)} · ${Math.round((ep.duration_seconds || 0) / 60)}m · ${esc(ep.reviewed_by || '')}</small>
                  </div>
                  <button type="button" class="btn btn--outline btn--sm" data-toggle-audio="${esc(ep.id)}">${ep.active ? 'Ocultar' : 'Reativar'}</button>
                </div>`).join('') || '<p class="muted">Nenhum episódio.</p>'}
            </div>
          </details>
          ${(fac.runs || []).length ? `<details style="margin-top:0.5rem;"><summary style="cursor:pointer;font-weight:700;">Últimas auditorias (${fac.runs.length})</summary>
            ${fac.runs.map((r) => `<p class="small"><b>${esc(r.topic_id)}</b> · ${esc(r.status)} · nota ${r.factual_score}/100 · risco ${esc(r.hallucination_risk)} · perfil ${esc(r.sound_profile || '-')} · US$ ${Number(r.estimated_cost_usd || 0).toFixed(3)}<br><span class="muted">${esc(r.audit_summary || r.error_message || '')}</span></p>`).join('')}
          </details>` : ''}
        </section>` : '';

      body.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.65rem;">
          <strong>Estudantes cadastrados (${students.length})</strong>
          <small class="muted">Toque no nome para expandir</small>
        </div>
        ${students.map((s, i) => profile(s, i, students.length)).join('')}
        ${factoryHtml}
        <section class="card">
          <h2>Cobertura do banco &amp; Sistema</h2>
          <p>${c.topics_with_sheet}/${c.topics_total} fichas · ${c.questions_total} questões · ${c.flashcards_total} cartões</p>
          ${['CE', 'LP', 'PS'].map((d) => `<p><b>${d}</b> · ${c.questions_by_discipline[d]} questões · ${c.flashcards_by_discipline[d]} cartões</p>`).join('')}
          <h3>Sem questões</h3><p>${esc(c.topics_without_questions.join(', ') || 'Todos os tópicos têm questões.')}</p>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-top:0.5rem;">
            <small>${system.active_sessions} sessões ativas · Banco ${esc(system.db_size_pretty)}</small>
            <button type="button" class="btn btn--outline btn--sm" id="admin-clean-sessions">Limpar sessões expiradas</button>
          </div>
          <p class="small muted" id="admin-sys-msg" style="margin:0.4rem 0 0;" hidden></p>
        </section>`;
    } catch (err) {
      if (current === revision) body.textContent = err.message;
    }
  }

  body.addEventListener('click', async (event) => {
    const toggleBtn = event.target.closest('[data-toggle-audio]');
    if (toggleBtn && isAdmin()) {
      toggleBtn.disabled = true;
      try {
        const res = await API.request('POST', '/v1/admin/audios/' + encodeURIComponent(toggleBtn.dataset.toggleAudio) + '/toggle');
        toggleBtn.textContent = res.active ? 'Ocultar' : 'Reativar';
      } catch (err) {
        alert(err.message);
      } finally {
        toggleBtn.disabled = false;
      }
      return;
    }

    const resetBtn = event.target.closest('[data-reset-pw]');
    if (resetBtn && isAdmin()) {
      const slug = resetBtn.dataset.resetPw;
      if (!confirm(`Gerar nova senha temporária para "${slug}"? A senha anterior deixará de funcionar.`)) return;
      resetBtn.disabled = true;
      const out = resetBtn.closest('form')?.querySelector('output');
      try {
        const res = await API.request('POST', '/v1/admin/students/' + encodeURIComponent(slug) + '/reset-password');
        if (out) {
          out.innerHTML = `<span class="alert alert--ok" style="display:block;">Nova senha temporária: <strong>${esc(res.temporary_password)}</strong> (envie para a pessoa e peça para trocar em Conta → Alterar senha)</span>`;
        }
        try { await navigator.clipboard.writeText(res.temporary_password); } catch (_) {}
      } catch (err) {
        if (out) out.textContent = err.message;
      } finally {
        resetBtn.disabled = false;
      }
      return;
    }

    if (event.target.id === 'admin-clean-sessions' && isAdmin()) {
      const btn = event.target;
      btn.disabled = true;
      try {
        const res = await API.request('POST', '/v1/admin/sessions/cleanup');
        const msg = $('#admin-sys-msg');
        if (msg) {
          msg.textContent = `Limpeza concluída: ${res.removed} sessões expiradas removidas.`;
          msg.hidden = false;
        }
      } catch (err) {
        alert(err.message);
      } finally {
        btn.disabled = false;
      }
    }
  });

  body.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!isAdmin()) return;
    const form = event.target;
    const submit = form.querySelector('button[type="submit"], button:not([type])');
    if (submit) submit.disabled = true;
    try {
      await API.request('PUT', '/v1/admin/students/' + encodeURIComponent(form.dataset.slug) + '/goal',
        { daily_goal_minutes: Number(form.elements.minutes.value) });
      form.querySelector('output').textContent = 'Meta salva.';
    } catch (err) {
      form.querySelector('output').textContent = err.message;
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  $('#admin-open').onclick = $('#admin-refresh').onclick = load;
  $('#admin-close').onclick = close;
  return { close };
  };
})();
