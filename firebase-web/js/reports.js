/* Offline PDF Generator & AI-Ready Export (Gemini / ChatGPT) */
window.StudyReports = (() => {
  'use strict';

  const DISC_NAMES = {
    LP: 'Lingua Portuguesa',
    PS: 'Politica de Saude (SUS / Legislacao)',
    CE: 'Conhecimentos Especificos (Enfermagem)'
  };
  const STATUS_NAMES = {
    nao_iniciado: 'Nao iniciado',
    estudando: 'Estudando',
    revisado: 'Revisado',
    dominado: 'Dominado'
  };
  const LETTERS = ['A', 'B', 'C', 'D', 'E'];

  function cleanText(raw) {
    return String(raw ?? '')
      .replace(/\*\*|^###\s*/gm, '')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/[–—]/g, '-')
      .replace(/→/g, '->')
      .replace(/≥/g, '>=')
      .replace(/≤/g, '<=')
      .replace(/•|·/g, '-')
      .replace(/✓|✔/g, '[OK]')
      .replace(/★/g, '*')
      .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
  }

  function todayStamp() {
    try {
      return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    } catch (_) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function canNativeShare() {
    try {
      if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare || typeof File === 'undefined') {
        return false;
      }
      const probe = new File(['ok'], 'teste.pdf', { type: 'application/pdf' });
      return navigator.canShare({ files: [probe] });
    } catch (_) {
      return false;
    }
  }

  async function deliverPdf(pdf, filename, { preferShare = false, shareTitle = '', shareText = '' } = {}) {
    const safeName = filename.replace(/[^A-Za-z0-9._-]+/g, '-');
    const pages = pdf.getNumberOfPages();
    if (preferShare && canNativeShare()) {
      try {
        const blob = pdf.output('blob');
        const file = new File([blob], `${safeName}.pdf`, { type: 'application/pdf' });
        await navigator.share({
          files: [file],
          title: shareTitle || safeName,
          text: shareText || 'Relatorio de estudos - Enfermeira SMS Jandira/SP (VUNESP 03/2026)'
        });
        return { shared: true, filename: `${safeName}.pdf`, pages };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return { shared: false, cancelled: true, filename: `${safeName}.pdf`, pages };
        }
      }
    }
    pdf.save(`${safeName}.pdf`);
    return { shared: false, filename: `${safeName}.pdf`, pages };
  }

  function createDoc(title, subtitle = '') {
    const pdf = new window.jspdf.jsPDF({ compress: true, unit: 'mm', format: 'a4' });
    let y = 0;

    function page() {
      if (y) pdf.addPage();
      pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor('#0b6b62');
      pdf.text('ENFERMEIRA SMS JANDIRA/SP  |  EDITAL 03/2026 VUNESP  |  PROVA 21/02/2027', 15, 13);
      pdf.text(`Pag. ${pdf.getNumberOfPages()}`, 195, 13, { align: 'right' });
      pdf.setDrawColor('#b6d6d3').line(15, 16.5, 195, 16.5);
      y = 24;
    }

    function ensureSpace(minMm) {
      if (y + minMm > 282) page();
    }

    function section(text) {
      ensureSpace(16);
      y += 2;
      pdf.setFillColor('#eef7f6');
      pdf.rect(15, y - 4.5, 180, 7.5, 'F');
      pdf.setFont('helvetica', 'bold').setFontSize(11.5).setTextColor('#075b56');
      pdf.text(cleanText(text), 17, y + 0.5);
      y += 7;
    }

    function write(text, opts = {}) {
      if (text === null || text === undefined || text === '') return;
      const heading = Boolean(opts.heading || opts === true);
      const muted = Boolean(opts.muted);
      const indent = Number(opts.indent || 0);
      const size = opts.size || (heading ? 12 : 10);
      const lineH = heading ? 6 : 4.8;
      const maxW = 180 - indent;
      const clean = cleanText(text);
      if (!clean.trim()) return;

      pdf.setFont('helvetica', heading ? 'bold' : 'normal').setFontSize(size);
      const lines = pdf.splitTextToSize(clean, maxW);
      if (heading && y > 266) page();
      for (const line of lines) {
        if (y > 282) page();
        pdf.setFont('helvetica', heading ? 'bold' : 'normal')
          .setFontSize(size)
          .setTextColor(heading ? '#075b56' : (muted ? '#4f6262' : '#162b2b'))
          .text(line, 15 + indent, y);
        y += lineH;
      }
      y += opts.gap !== undefined ? opts.gap : 1.4;
    }

    function divider() {
      ensureSpace(5);
      pdf.setDrawColor('#dce8e7').line(15, y, 195, y);
      y += 3.5;
    }

    page();
    write(title, { heading: true, size: 15, gap: 1.5 });
    if (subtitle) write(subtitle, { muted: true, size: 9.5, gap: 3 });

    return { pdf, section, write, divider, ensureSpace };
  }

  function buildAIPrompt(snapshot) {
    const user = (snapshot && snapshot.user) || {};
    const summary = (snapshot && snapshot.summary) || {};
    const weak = (snapshot && snapshot.weak_topics) || [];
    const topWeak = weak.slice(0, 4).map((w) => `${w.topic_id} (${w.title} - ${w.accuracy_pct}%)`).join('; ');
    const days = user.days_until_exam != null ? `${user.days_until_exam} dias` : 'prova em 21/02/2027';

    return [
      `Anexei meu relatorio em PDF do concurso de Enfermeira do Sistema Municipal de Saude de Jandira/SP (Edital 03/2026, banca VUNESP, 50 questoes objetivas, prova em 21/02/2027 - faltam ${days}).`,
      `Progresso atual: ${summary.topics_completed || 0} de ${summary.topics_total || 49} topicos revisados/dominados e ${summary.attempts_count || 0} simulados feitos.`,
      topWeak ? `Meus pontos prioritarios de menor acerto hoje sao: ${topWeak}.` : 'Ainda estou mapeando meus pontos fracos nos simulados.',
      '',
      'Como quero que voce me ajude com base no PDF anexado:',
      '1. Analise meus erros e pontos fracos e me explique os conceitos de forma clara, didatica e acolhedora (sem tom punitivo).',
      '2. Monte um mini-plano pratico para minha proxima sessao de estudos focando no que mais cai na VUNESP (especialmente Conhecimentos Especificos, que valem 30 de 50 questoes).',
      '3. Crie 5 questoes ineditas no estilo VUNESP (5 alternativas A-E) sobre meus pontos mais fracos e so mostre o gabarito comentado depois que eu responder.',
      '4. REGRA IMPORTANTE: Use apenas normas vigentes do SUS, Ministerio da Saude, COFEN (Resolucao 736/2024 para Processo de Enfermagem) e Secretaria de Saude de SP (Resolucoes SS-SP 119/2026, 199/2024, 131/2025 e 105/2026). Nunca invente leis, artigos ou doses; se nao tiver certeza de um detalhe normativo, avise.'
    ].join('\n');
  }

  async function topic(t, opts = {}) {
    const doc = createDoc(
      `${t.id} - ${t.title}`,
      `${DISC_NAMES[t.discipline] || t.discipline} | Exportado em ${new Date().toLocaleDateString('pt-BR')}`
    );
    if (t.progress) {
      const st = STATUS_NAMES[t.progress.status] || t.progress.status || 'Nao iniciado';
      const conf = t.progress.confidence ? ` | Confianca: ${t.progress.confidence}/5` : '';
      const mins = t.progress.study_minutes ? ` | Tempo: ${t.progress.study_minutes} min` : '';
      doc.write(`Status atual: ${st}${conf}${mins}`, { muted: true });
      if (t.progress.notes && t.progress.notes.trim()) {
        doc.section('Minhas Anotacoes Pessoais');
        doc.write(t.progress.notes.trim());
      }
    }
    doc.section('Resumo Tecnico da Ficha');
    for (const line of String(t.summary_md || '').split('\n')) {
      doc.write(line, { heading: line.startsWith('### ') });
    }
    for (const [heading, items] of [
      ['Pontos-chave para Memorizar', t.key_points],
      ['Pegadinhas Classicas da VUNESP', t.vunesp_traps],
      ['Referencias Oficiais', t.legal_refs]
    ]) {
      if (items && items.length) {
        doc.section(heading);
        for (const item of items) doc.write('- ' + item, { indent: 2 });
      }
    }
    for (const table of t.quick_tables || []) {
      doc.section(table.title);
      for (const row of table.rows) {
        doc.write(row.map((cell, i) => `${table.headers[i]}: ${cell}`).join('  |  '), { indent: 2 });
      }
    }
    return deliverPdf(doc.pdf, `Ficha-${t.id}`, {
      preferShare: opts.preferShare,
      shareTitle: `Ficha ${t.id} - ${t.title}`,
      shareText: `Ficha de estudo ${t.id} para revisao no Gemini/ChatGPT.`
    });
  }

  async function attempt(a, opts = {}) {
    const dt = new Date(a.finished_at).toLocaleString('pt-BR');
    const doc = createDoc(
      `Simulado - ${Math.round(a.score_pct)}% de acertos`,
      `Realizado em ${dt} | Duracao: ${Math.round((a.duration_seconds || 0) / 60)} min | ${a.correct_count} acertos, ${a.wrong_count} erros, ${a.blank_count} em branco`
    );
    (a.answers || []).forEach((q, i) => {
      doc.section(`Questao ${i + 1} (${q.topic_id})`);
      if (q.context_text) doc.write(q.context_text, { muted: true });
      doc.write(q.stem);
      (q.options || []).forEach((opt, j) => doc.write(`${LETTERS[j]}) ${opt}`, { indent: 3, gap: 0.6 }));
      const sel = q.selected_index != null ? LETTERS[q.selected_index] : 'Em branco';
      doc.write(`Sua resposta: ${sel}  |  Gabarito oficial: ${LETTERS[q.correct_index]}`, { heading: true, size: 10 });
      if (q.explanation) doc.write(`Explicacao: ${q.explanation}`);
      if (q.legal_ref) doc.write(`Referencia: ${q.legal_ref}`, { muted: true });
    });
    return deliverPdf(doc.pdf, `Simulado-${String(a.finished_at || todayStamp()).slice(0, 10)}`, {
      preferShare: opts.preferShare,
      shareTitle: `Correcao de Simulado (${Math.round(a.score_pct)}%)`,
      shareText: 'Correcao completa do simulado VUNESP para revisar com IA.'
    });
  }

  async function dossier(snapshot, opts = {}) {
    const user = snapshot.user || {};
    const summary = snapshot.summary || {};
    const topics = snapshot.topics || [];
    const weak = snapshot.weak_topics || [];
    const attempts = snapshot.attempts || [];
    const wrongQs = (snapshot.questions || []).filter((q) => q.last_correct === false);
    const hardCards = (snapshot.flashcards || [])
      .filter((c) => Number(c.ease_factor || 2.5) < 2.25 || c.is_due)
      .slice(0, 20);

    const totalMinutes = topics.reduce((acc, t) => acc + Number((t.progress && t.progress.study_minutes) || 0), 0);
    const stamp = todayStamp();

    const doc = createDoc(
      `Dossie Completo de Estudos - ${user.display_name || 'Aluna'}`,
      `Gerado em ${new Date().toLocaleString('pt-BR')} | Pronto para enviar ao Gemini ou ChatGPT`
    );

    doc.section('1. Contexto do Concurso (Leitura para IA)');
    doc.write('Cargo: Enfermeira do Sistema Municipal de Saude de Jandira/SP');
    doc.write('Edital: 03/2026 | Banca: Fundacao VUNESP (PJAN2603) | 46 vagas | Data da prova: 21/02/2027');
    doc.write('Estrutura da prova: 50 questoes objetivas (10 Lingua Portuguesa + 10 Politica de Saude + 30 Conhecimentos Especificos de Enfermagem). Meta recomendada: >= 70% (35+ acertos).');
    doc.write(`Estudante: ${user.display_name || 'Estudante'} | Meta diaria flexivel: ${user.daily_goal_minutes || 60} min | Faltam ${user.days_until_exam ?? '-'} dias para a prova.`);

    doc.section('2. Resumo Executivo do Progresso');
    doc.write(`Topicos revisados/dominados: ${summary.topics_completed || 0} de ${summary.topics_total || topics.length} (${summary.topics_in_progress || 0} em estudo)`);
    doc.write(`Tempo total registrado nos topicos: ${totalMinutes} minutos (${(totalMinutes / 60).toFixed(1)} horas)`);
    doc.write(`Simulados concluidos: ${summary.attempts_count || 0} | Flashcards pendentes hoje: ${summary.flashcards_due_today || 0}`);

    const acc = summary.accuracy_by_discipline || {};
    for (const d of ['CE', 'PS', 'LP']) {
      const it = acc[d] || { answered: 0, correct: 0, pct: 0 };
      const txt = it.answered > 0 ? `${it.correct}/${it.answered} acertos (${it.pct}%)` : 'Ainda sem questoes respondidas';
      doc.write(`- ${DISC_NAMES[d]}: ${txt}`, { indent: 2 });
    }

    doc.section('3. Pontos Prioritarios (Menor Acuracia)');
    if (!weak.length) {
      doc.write('Nenhum ponto fraco mapeado ainda (aguardando primeiros simulados).', { muted: true });
    } else {
      weak.forEach((w, idx) => {
        doc.write(`${idx + 1}. [${w.topic_id}] ${w.title} - ${w.correct}/${w.answered} (${w.accuracy_pct}%)`, { indent: 2 });
      });
    }

    if (attempts.length) {
      doc.section('4. Ultimos Simulados Realizados');
      attempts.slice(0, 10).forEach((a) => {
        const dt = new Date(a.finished_at).toLocaleDateString('pt-BR');
        doc.write(`- ${dt} | Modo: ${a.mode} (${a.discipline_filter}) | Nota: ${Math.round(a.score_pct)}% (${a.correct_count} acertos, ${a.wrong_count} erros, ${a.blank_count} em branco)`, { indent: 2 });
      });
    }

    doc.section('5. Mapa dos 49 Topicos + Anotacoes Pessoais');
    for (const d of ['CE', 'PS', 'LP']) {
      doc.write(DISC_NAMES[d], { heading: true, size: 10.5 });
      const group = topics.filter((t) => t.discipline === d);
      for (const t of group) {
        const p = t.progress || {};
        const st = STATUS_NAMES[p.status] || p.status || 'Nao iniciado';
        const accStr = p.accuracy_pct != null ? ` | Acerto: ${p.accuracy_pct}% (${p.correct_count}/${p.answered_count})` : '';
        const confStr = p.confidence ? ` | Confianca: ${p.confidence}/5` : '';
        const minStr = p.study_minutes ? ` | ${p.study_minutes}m` : '';
        doc.write(`[${t.id}] ${t.title} -> ${st}${confStr}${minStr}${accStr}`, { indent: 2, gap: 0.7 });
        if (p.notes && p.notes.trim()) {
          doc.write(`Anotacao da aluna: ${p.notes.trim()}`, { indent: 5, muted: true, size: 9.5, gap: 1.2 });
        }
      }
    }

    doc.section(`6. Caderno de Questoes Erradas (${wrongQs.length} registradas)`);
    if (!wrongQs.length) {
      doc.write('Nenhuma questao errada pendente no momento.', { muted: true });
    } else {
      wrongQs.slice(0, 25).forEach((q, idx) => {
        doc.write(`${idx + 1}. [${q.topic_id}] ${q.stem}`, { heading: true, size: 10 });
        if (q.context_text) doc.write(`Contexto: ${q.context_text}`, { indent: 2, muted: true, size: 9.2 });
        const optsArr = Array.isArray(q.options) ? q.options : [];
        optsArr.forEach((o, j) => doc.write(`${LETTERS[j]}) ${o}`, { indent: 3, size: 9.5, gap: 0.5 }));
        doc.write(`Gabarito: ${LETTERS[q.correct_index]} | Explicacao: ${q.explanation || '-'}`, { indent: 2, size: 9.5 });
        if (q.legal_ref) doc.write(`Norma/Ref: ${q.legal_ref}`, { indent: 2, muted: true, size: 9 });
      });
      if (wrongQs.length > 25) {
        doc.write(`... mais ${wrongQs.length - 25} questoes erradas disponiveis no "Caderno So de Erros".`, { muted: true });
      }
    }

    if (hardCards.length) {
      doc.section(`7. Flashcards Pendentes ou Dificeis (${hardCards.length})`);
      hardCards.forEach((c, idx) => {
        doc.write(`${idx + 1}. [${c.topic_id}] Pergunta: ${c.front}`, { indent: 2, gap: 0.5 });
        doc.write(`Resposta: ${c.back}`, { indent: 5, muted: true, size: 9.3, gap: 1.2 });
      });
    }

    doc.section('8. Instrucoes Sugeridas para a IA (Gemini / ChatGPT)');
    doc.write(buildAIPrompt(snapshot), { size: 9.5 });

    return deliverPdf(doc.pdf, `Dossie-Estudos-${user.slug || 'estudante'}-${stamp}`, {
      preferShare: opts.preferShare,
      shareTitle: `Dossie de Estudos - ${user.display_name || 'Estudante'}`,
      shareText: 'Meu dossie completo de estudos (VUNESP Enfermeira SMS Jandira) para analisar no Gemini ou ChatGPT.'
    });
  }

  async function errorsBook(snapshot, opts = {}) {
    const user = snapshot.user || {};
    const weak = snapshot.weak_topics || [];
    const wrongQs = (snapshot.questions || []).filter((q) => q.last_correct === false);
    const stamp = todayStamp();

    const doc = createDoc(
      `Caderno de Erros e Pontos Fracos - ${user.display_name || 'Aluna'}`,
      `Gerado em ${new Date().toLocaleString('pt-BR')} | ${wrongQs.length} questoes erradas | Ideal para revisao com IA`
    );

    doc.section('Topicos Prioritarios para Revisar');
    if (!weak.length) {
      doc.write('Ainda nao ha topicos com erros registrados. Faca um simulado para gerar seu raio-x!', { muted: true });
    } else {
      weak.forEach((w, i) => {
        doc.write(`${i + 1}. [${w.topic_id}] ${w.title} - ${w.correct}/${w.answered} (${w.accuracy_pct}%)`, { indent: 2 });
      });
    }

    doc.section('Questoes que Precisam de Atencao');
    if (!wrongQs.length) {
      doc.write('Parabens! Nenhuma questao errada pendente no banco atual.', { muted: true });
    } else {
      wrongQs.forEach((q, i) => {
        doc.write(`Questao ${i + 1} - [${q.topic_id}]`, { heading: true, size: 10.5 });
        if (q.context_text) doc.write(q.context_text, { muted: true, size: 9.5 });
        doc.write(q.stem);
        (Array.isArray(q.options) ? q.options : []).forEach((o, j) => {
          doc.write(`${LETTERS[j]}) ${o}`, { indent: 3, size: 9.5, gap: 0.5 });
        });
        doc.write(`Gabarito oficial: ${LETTERS[q.correct_index]}`, { heading: true, size: 9.8 });
        if (q.explanation) doc.write(`Explicacao: ${q.explanation}`, { size: 9.5 });
        if (q.legal_ref) doc.write(`Base legal/tecnica: ${q.legal_ref}`, { muted: true, size: 9 });
        doc.divider();
      });
    }

    doc.section('Sugestao de Pedido para Gemini / ChatGPT');
    doc.write('Anexe este PDF e peca: "Explique por que errei cada conceito acima no contexto da banca VUNESP, aponte as pegadinhas e crie 5 questoes parecidas para eu treinar. Use apenas normas vigentes (SUS, COFEN 736/2024, Resolucoes SS-SP)."', { size: 9.5 });

    return deliverPdf(doc.pdf, `Caderno-Erros-${user.slug || 'estudante'}-${stamp}`, {
      preferShare: opts.preferShare,
      shareTitle: 'Caderno de Erros - Enfermeira SMS VUNESP',
      shareText: 'Caderno de erros e pontos fracos para revisar com Gemini/ChatGPT.'
    });
  }

  async function notesBook(snapshot, opts = {}) {
    const user = snapshot.user || {};
    const withNotes = (snapshot.topics || []).filter((t) => t.progress && t.progress.notes && t.progress.notes.trim());
    const stamp = todayStamp();

    const doc = createDoc(
      `Minhas Anotacoes de Estudo - ${user.display_name || 'Aluna'}`,
      `Gerado em ${new Date().toLocaleString('pt-BR')} | ${withNotes.length} topicos com anotacoes pessoais`
    );

    if (!withNotes.length) {
      doc.write('Voce ainda nao escreveu anotacoes pessoais nos topicos. Abra qualquer um dos 49 topicos, toque em "Progresso & Anotacoes" e salve seus resumos para exportar aqui!', { muted: true });
    } else {
      for (const t of withNotes) {
        const p = t.progress || {};
        const st = STATUS_NAMES[p.status] || p.status;
        doc.section(`[${t.id}] ${t.title}`);
        doc.write(`Status: ${st} | Confianca: ${p.confidence ? p.confidence + '/5' : '-'} | Tempo: ${p.study_minutes || 0} min`, { muted: true, size: 9.2 });
        doc.write(p.notes.trim());
      }
    }

    return deliverPdf(doc.pdf, `Anotacoes-${user.slug || 'estudante'}-${stamp}`, {
      preferShare: opts.preferShare,
      shareTitle: 'Minhas Anotacoes de Estudo - Enfermeira SMS',
      shareText: 'Minhas anotacoes pessoais dos topicos do edital 03/2026.'
    });
  }

  return {
    topic,
    attempt,
    dossier,
    errorsBook,
    notesBook,
    buildAIPrompt,
    canNativeShare
  };
})();
