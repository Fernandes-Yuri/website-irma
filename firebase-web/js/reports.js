window.StudyReports = (() => {
  function documentFor(title) {
    const pdf = new window.jspdf.jsPDF({ compress: true });
    let y = 0;
    function page() {
      if (y) pdf.addPage();
      pdf.setFont('helvetica', 'bold').setFontSize(10).setTextColor('#0b6b62');
      pdf.text('ENFERMAGEM    /    VUNESP                                   JANDIRA   2027', 16, 14);
      pdf.text(String(pdf.getNumberOfPages()), 194, 14, { align: 'right' });
      pdf.setDrawColor('#b6d6d3').line(16, 18, 194, 18);
      y = 27;
    }
    function write(text, heading = false) {
      if (!text) return;
      const lines = pdf.setFont('helvetica', heading ? 'bold' : 'normal')
        .setFontSize(heading ? 13 : 11).splitTextToSize(String(text).replace(/\*\*|^### /gm, ''), 176);
      if (heading && y > 263) page();
      for (const line of lines) {
        if (y > 280) page();
        pdf.setFont('helvetica', heading ? 'bold' : 'normal').setFontSize(heading ? 13 : 11)
          .setTextColor(heading ? '#075b56' : '#162b2b').text(line, 16, y);
        y += heading ? 7 : 5.4;
      }
      y += 2;
    }
    page();
    write(title, true);
    return { write, save: name => pdf.save(name + '.pdf') };
  }

  function topic(t) {
    const doc = documentFor(t.id + ' - ' + t.title);
    for (const line of t.summary_md.split('\n')) doc.write(line, line.startsWith('### '));
    for (const [title, items] of [['Pontos-chave', t.key_points], ['Pegadinhas VUNESP', t.vunesp_traps], ['Referências', t.legal_refs]]) {
      if (items?.length) doc.write(title, true);
      for (const item of items || []) doc.write('- ' + item);
    }
    for (const table of t.quick_tables || []) {
      doc.write(table.title, true);
      for (const row of table.rows) doc.write(row.map((cell, i) => table.headers[i] + ': ' + cell).join('   /   '));
    }
    doc.save('Ficha-' + t.id);
  }

  function attempt(a) {
    const doc = documentFor('Simulado - ' + Math.round(a.score_pct) + '%');
    doc.write(new Date(a.finished_at).toLocaleString('pt-BR') + '   /   ' + a.duration_seconds + ' s');
    doc.write(`${a.correct_count} acertos, ${a.wrong_count} erros e ${a.blank_count} em branco`);
    a.answers.forEach((q, i) => {
      doc.write(`Questão ${i + 1} - ${q.topic_id}`, true);
      doc.write(q.context_text);
      doc.write(q.stem);
      q.options.forEach((opt, j) => doc.write('ABCDE'[j] + ') ' + opt));
      doc.write(`Sua resposta: ${'ABCDE'[q.selected_index] || 'Em branco'}    /    Gabarito: ${'ABCDE'[q.correct_index]}`);
      doc.write(q.explanation);
      doc.write(q.legal_ref);
    });
    doc.save('Simulado-' + a.finished_at.slice(0, 10));
  }
  return { topic, attempt };
})();
