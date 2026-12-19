window.StudyGuide = ({ esc, openTopicSheet, switchTab }) => {
  const plan = document.querySelector('#weekly-plan');
  const weeks = [
    ['18/12–24/12', 'Imunização e vigilância', 'CE-13 CE-14 CE-16 CE-17 PS-03 LP-01'],
    ['25/12–31/12', 'Processo de enfermagem e segurança', 'CE-01 CE-18 CE-19 CE-15 PS-04 LP-04'],
    ['01/01–07/01', 'Urgências e emergências', 'CE-03 CE-04 CE-05 CE-10 CE-11 PS-05 LP-06'],
    ['08/01–14/01', 'Ciclos de vida e condições crônicas', 'CE-07 CE-08 CE-09 PS-06 LP-07'],
    ['15/01–21/01', 'Urgências, cuidados paliativos e indicadores', 'CE-06 CE-21 CE-20 PS-07 PS-08 LP-09'],
    ['22/01–28/01', 'Atenção domiciliar, gestão e equidade', 'CE-22 CE-23 CE-02 CE-26 PS-09 PS-11 LP-05 LP-08'],
    ['29/01–04/02', 'Mobilização, educação e saúde digital', 'CE-12 CE-24 CE-25 PS-10 PS-12 PS-13 PS-14 LP-02 LP-03'],
    ['05/02–11/02', 'Revise os pontos fracos e faça dois simulados de 50 questões em 3h cada.', ''],
    ['12/02–20/02', 'Reta final • revise os cartões, os erros e as cinco resoluções de SP. Descanse em 20/02.', 'CE-17']
  ];
  const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

  function weekly(snapshot, day = today()) {
    if (!snapshot) return;
    if (day >= '2027-02-21') {
      plan.hidden = day > '2027-02-21';
      const who = snapshot.user && snapshot.user.display_name ? `, ${snapshot.user.display_name}` : '';
      plan.textContent = `Hoje é o dia da prova. Boa prova${who}!`;
      return;
    }
    plan.hidden = false;
    const elapsed = (Date.parse(day) - Date.parse('2026-12-18')) / 86400000;
    const index = Math.max(0, Math.min(8, Math.floor(elapsed / 7)));
    const [dates, focus, codes] = weeks[index];
    const ids = index === 7 ? (snapshot.weak_topics || []).filter(t => t.accuracy_pct < 70).map(t => t.topic_id) : codes.split(' ');
    const topics = new Map(snapshot.topics.map(t => [t.id, t]));
    const chips = ids.map(id => {
      const t = topics.get(id);
      if (!t) return '';
      const done = ['revisado', 'dominado'].includes(t.progress?.status);
      return `<button class="week-chip ${done ? 'completed' : ''}" data-topic="${esc(id)}">
        <b>${done ? '✓ ' : ''}${esc(id)}</b> ${esc(t.title.split(':')[0])}</button>`;
    });
    plan.innerHTML = `
      ${day <= '2027-01-04' ? '<a class="registration" href="https://www.vunesp.com.br/PJAN2603" target="_blank" rel="noopener noreferrer">Inscrições VUNESP abertas até 04/01/2027 · Taxa R$ 115 ↗</a>' : ''}
      <small>Semana ${index + 1} de 9 · ${dates}</small>
      <h2>Foco desta semana</h2>
      <small>Meta diária · ${esc(snapshot.user.daily_goal_minutes || 60)} minutos</small>
      <p>${day === '2027-02-20' ? 'Véspera da prova • descanse e separe os documentos.' : focus}</p>
      <div class="week-links">${chips.join('')}
        ${index === 7 ? '<button class="btn btn--primary" data-action="prova50">Iniciar simulado de 3h</button>' : ''}
        ${index === 8 && day !== '2027-02-20' ? '<button class="btn btn--outline" data-action="cards">Flashcards</button><button class="btn btn--outline" data-action="erros">Revisar erros</button>' : ''}
      </div>`;
  }
  plan.addEventListener('click', event => {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.dataset.topic) openTopicSheet(b.dataset.topic);
    else if (b.dataset.action === 'cards') switchTab('flashcards');
    else document.querySelector(`[data-quick-preset="${b.dataset.action}"]`)?.click();
  });

  function renderSafeMarkdown(source) {
    const inline = text => esc(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    const out = [];
    let list = false;
    for (const line of source.split(/\r?\n/).map(x => x.trim())) {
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
      ? `<section class="study-block ${style}"><h3>${title}</h3><ul>${entries.map(x => `<li>${esc(x)}</li>`).join('')}</ul></section>` : '';
    const tables = (t.quick_tables || []).map(table => `
      <div class="study-table table-scroll" role="region" tabindex="0" aria-label="${esc(table.title)}">
        <table><caption>${esc(table.title)}</caption>
        <thead><tr>${table.headers.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${table.rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      </div>`).join('');
    return `<article class="study-copy">${renderSafeMarkdown(t.summary_md)}
      ${block('Pontos-chave para memorizar', t.key_points, 'study-points')}
      ${tables}
      ${block('Pegadinhas clássicas da VUNESP', t.vunesp_traps, 'traps')}
      ${block('Referências', t.legal_refs, 'laws')}</article>`;
  }
  return { weekly, sheet, today };
};
