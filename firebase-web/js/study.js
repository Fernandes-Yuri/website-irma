/* Trilha Flexível Sem Culpa + Estudo Guiado (1 toque) + Renderizador de Fichas */
(() => {
  'use strict';

  window.StudyGuide = ({ esc, openTopicSheet, switchTab }) => {

  const plan = document.querySelector('#weekly-plan');
  const blocks = [
    ['Bloco 1', 'Imunização, Vigilância e Resoluções SP', 'CE-13 CE-14 CE-16 CE-17 PS-03 LP-01'],
    ['Bloco 2', 'Processo de Enfermagem, Ética e Segurança', 'CE-01 CE-18 CE-19 CE-15 PS-04 LP-04'],
    ['Bloco 3', 'Urgências e Emergências', 'CE-03 CE-04 CE-05 CE-10 CE-11 PS-05 LP-06'],
    ['Bloco 4', 'Ciclos de Vida e Condições Crônicas', 'CE-07 CE-08 CE-09 PS-06 LP-07'],
    ['Bloco 5', 'Urgências Obstétricas, Cuidados Paliativos e Indicadores', 'CE-06 CE-21 CE-20 PS-07 PS-08 LP-09'],
    ['Bloco 6', 'Atenção Domiciliar, Gestão e Equidade', 'CE-22 CE-23 CE-02 CE-26 PS-09 PS-11 LP-05 LP-08'],
    ['Bloco 7', 'Mobilização, Educação e Saúde Digital', 'CE-12 CE-24 CE-25 PS-10 PS-12 PS-13 PS-14 LP-02 LP-03'],
    ['Bloco 8', 'Revisão de Pontos Fracos e Simulados Fechados', '']
  ];

  let selectedBlock = null;
  let lastSnapshot = null;

  const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

  function suggestNextTopic(snapshot) {
    if (!snapshot || !snapshot.topics) return null;
    const topics = snapshot.topics;
    const byId = new Map(topics.map((t) => [t.id, t]));

    // 1. Se existe ponto fraco (< 70%) ainda nao dominado, sugere reforcar
    const weak = (snapshot.weak_topics || []).find((w) => {
      const t = byId.get(w.topic_id);
      return w.accuracy_pct < 70 && t && t.progress?.status !== 'dominado';
    });
    if (weak) {
      return { topic: byId.get(weak.topic_id), reason: `Reforço rápido (${weak.accuracy_pct}% de acerto até agora)` };
    }

    // 2. Proximo topico em andamento
    const studying = topics.find((t) => t.progress?.status === 'estudando');
    if (studying) {
      return { topic: studying, reason: 'Continuar de onde você parou' };
    }

    // 3. Primeiro topico P1 nao iniciado (CE -> PS -> LP)
    const prioOrder = { CE: 1, PS: 2, LP: 3 };
    const nextNew = topics
      .filter((t) => !['revisado', 'dominado'].includes(t.progress?.status))
      .sort((a, b) => (a.priority - b.priority) || ((prioOrder[a.discipline] || 9) - (prioOrder[b.discipline] || 9)) || (a.order_index - b.order_index))[0];
    if (nextNew) {
      return { topic: nextNew, reason: nextNew.priority === 1 ? 'Tópico Prioridade 1 do Edital' : 'Próximo passo da sua trilha' };
    }
    return null;
  }

  function findActiveBlockIndex(snapshot) {
    const topics = new Map((snapshot.topics || []).map((t) => [t.id, t]));
    for (let i = 0; i < blocks.length - 1; i++) {
      const ids = blocks[i][2].split(' ').filter(Boolean);
      const anyPending = ids.some((id) => {
        const st = topics.get(id)?.progress?.status;
        return !['revisado', 'dominado'].includes(st);
      });
      if (anyPending) return i;
    }
    return blocks.length - 1;
  }

  function weekly(snapshot, day = today()) {
    if (!snapshot || !plan) return;
    lastSnapshot = snapshot;

    if (day >= '2027-02-21') {
      plan.hidden = day > '2027-02-21';
      const who = snapshot.user && snapshot.user.display_name ? `, ${snapshot.user.display_name}` : '';
      plan.textContent = `Hoje é o dia da prova. Boa prova${who}!`;
      return;
    }
    plan.hidden = false;

    const activeIdx = selectedBlock !== null ? selectedBlock : findActiveBlockIndex(snapshot);
    const [label, focus, codes] = blocks[activeIdx];
    const topics = new Map(snapshot.topics.map((t) => [t.id, t]));
    const ids = activeIdx === blocks.length - 1
      ? (snapshot.weak_topics || []).filter((t) => t.accuracy_pct < 70).map((t) => t.topic_id)
      : codes.split(' ').filter(Boolean);

    const doneCount = ids.filter((id) => ['revisado', 'dominado'].includes(topics.get(id)?.progress?.status)).length;
    const pct = ids.length ? Math.round((doneCount / ids.length) * 100) : 0;
    const suggestion = suggestNextTopic(snapshot);

    const chips = ids.map((id) => {
      const t = topics.get(id);
      if (!t) return '';
      const done = ['revisado', 'dominado'].includes(t.progress?.status);
      return `<button class="week-chip ${done ? 'completed' : ''}" data-topic="${esc(id)}">
        <b>${done ? '✓ ' : ''}${esc(id)}</b> ${esc(t.title.split(':')[0])}</button>`;
    });

    plan.innerHTML = `
      ${day <= '2027-01-04' ? '<a class="registration" href="https://www.vunesp.com.br/PJAN2603" target="_blank" rel="noopener noreferrer">Inscrições VUNESP abertas até 04/01/2027 · Taxa R$ 115 ↗</a>' : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.25rem;">
        <small>Trilha no seu ritmo · <strong>${esc(label)} de ${blocks.length}</strong>${ids.length ? ` · ${doneCount}/${ids.length} feitos` : ''}</small>
        <div style="display:flex;gap:0.3rem;">
          <button type="button" class="btn btn--outline btn--sm" data-block-nav="-1" ${activeIdx === 0 ? 'disabled' : ''} aria-label="Bloco anterior">←</button>
          <button type="button" class="btn btn--outline btn--sm" data-block-nav="1" ${activeIdx === blocks.length - 1 ? 'disabled' : ''} aria-label="Próximo bloco">→</button>
        </div>
      </div>
      <h2>${esc(focus)}</h2>
      <small class="muted">Sem prazos rígidos — avance quando puder · meta sugerida ${esc(snapshot.user.daily_goal_minutes || 60)} min/dia</small>
      ${ids.length ? `<div class="progress-track" style="margin:0.6rem 0 0.75rem;"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}
      <div class="week-links">${chips.join('')}
        ${activeIdx === blocks.length - 1 ? '<button class="btn btn--primary btn--sm" data-action="prova50">Fazer simulado de 3h</button><button class="btn btn--outline btn--sm" data-action="erros">Revisar erros</button>' : ''}
      </div>
      ${suggestion ? `
        <div style="margin-top:0.85rem;padding-top:0.8rem;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:0.45rem;">
          <small class="muted">Sugestão de estudo agora · <strong>${esc(suggestion.reason)}</strong></small>
          <button type="button" class="btn btn--primary btn--block" data-topic="${esc(suggestion.topic.id)}">
            Estudar agora: ${esc(suggestion.topic.id)} · ${esc(suggestion.topic.title.split(':')[0])}
          </button>
        </div>` : ''}`;
  }

  if (plan) {
    plan.addEventListener('click', (event) => {
      const b = event.target.closest('button');
      if (!b) return;
      if (b.dataset.blockNav && lastSnapshot) {
        const cur = selectedBlock !== null ? selectedBlock : findActiveBlockIndex(lastSnapshot);
        selectedBlock = Math.max(0, Math.min(blocks.length - 1, cur + Number(b.dataset.blockNav)));
        weekly(lastSnapshot);
        return;
      }
      if (b.dataset.topic) openTopicSheet(b.dataset.topic);
      else if (b.dataset.action === 'cards') switchTab('flashcards');
      else document.querySelector(`[data-quick-preset="${b.dataset.action}"]`)?.click();
    });
  }

  function renderSafeMarkdown(source) {
    const inline = (text) => esc(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    const out = [];
    let list = false;
    for (const line of source.split(/\r?\n/).map((x) => x.trim())) {
      const item = line.startsWith('- ');
      if (item !== list) out.push(item ? '<ul>' : '</ul>');
      list = item;
      if (item) out.push(`<li>${inline(line.slice(2))}</li>`);
      else if (line.startsWith('### ')) out.push(`<h3>${inline(line.slice(4))}</h3>`);
      else if (line) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push('</ul>');
    return out.join('');
  }

  function sheet(t) {
    const block = (title, entries, style) => entries?.length
      ? `<section class="study-block ${style}"><h3>${title}</h3><ul>${entries.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : '';
    const tables = (t.quick_tables || []).map((table) => `
      <div class="study-table table-scroll" role="region" tabindex="0" aria-label="${esc(table.title)}">
        <table><caption>${esc(table.title)}</caption>
        <thead><tr>${table.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${table.rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      </div>`).join('');
    return `<article class="study-copy">${renderSafeMarkdown(t.summary_md)}
      ${block('Pontos-chave para memorizar', t.key_points, 'study-points')}
      ${tables}
      ${block('Pegadinhas clássicas da VUNESP', t.vunesp_traps, 'traps')}
      ${block('Referências', t.legal_refs, 'laws')}</article>`;
  }

  return { weekly, sheet, today };
  };
})();
