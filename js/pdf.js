/* ============================================================
   Gerador de PDF — relatório do simulado e roteiros de estudo
   Usa jsPDF local (js/vendor/jspdf.umd.min.js). Sem impressão,
   sem cabeçalho/rodapé do navegador e sem nenhuma requisição.
   ============================================================ */

(() => {
    'use strict';

    const A4 = { w: 595.28, h: 841.89 };
    const M = { t: 46, r: 44, b: 58, l: 46 };
    const LARGURA = A4.w - M.l - M.r;

    const CORES = {
        ink: [10, 36, 39],
        muted: [85, 112, 111],
        line: [215, 228, 225],
        primary: [15, 118, 110],
        primaryDark: [11, 107, 98],
        primarySoft: [231, 248, 245],
        graySoft: [241, 245, 244],
        green: [4, 120, 87],
        greenSoft: [231, 248, 239],
        red: [185, 28, 28],
        redSoft: [254, 242, 242],
        white: [255, 255, 255]
    };

    const LETRAS = ['A', 'B', 'C', 'D', 'E'];

    function disponivel() {
        return !!(window.jspdf && window.jspdf.jsPDF);
    }

    function carimbo(data) {
        const p = (n) => String(n).padStart(2, '0');
        return `${data.getFullYear()}${p(data.getMonth() + 1)}${p(data.getDate())}-${p(data.getHours())}${p(data.getMinutes())}`;
    }

    function dataHora(data) {
        try {
            return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(data);
        } catch (erro) {
            return data.toLocaleString('pt-BR');
        }
    }

    /* ---------- Camada de layout ---------- */
    function Pdf(doc) {
        this.doc = doc;
        this.y = M.t;
        doc.setLineHeightFactor(1.38);
    }

    Pdf.prototype.fundo = function (rgb) {
        this.doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    };

    Pdf.prototype.textoCor = function (rgb) {
        this.doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    };

    Pdf.prototype.linhaCor = function (rgb) {
        this.doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
    };

    Pdf.prototype.fonte = function (estilo, tamanho) {
        this.doc.setFont('helvetica', estilo);
        this.doc.setFontSize(tamanho);
    };

    Pdf.prototype.novaPagina = function () {
        this.doc.addPage();
        this.y = M.t;
    };

    Pdf.prototype.quebra = function (altura) {
        if (this.y + altura > A4.h - M.b) this.novaPagina();
    };

    Pdf.prototype.texto = function (conteudo, opcoes) {
        const opt = opcoes || {};
        const tamanho = opt.size || 10;
        const estilo = opt.style || 'normal';
        const rgb = opt.color || CORES.ink;
        const recuo = opt.indent || 0;
        const largura = opt.width || (LARGURA - recuo);
        this.fonte(estilo, tamanho);
        this.textoCor(rgb);
        const linhas = this.doc.splitTextToSize(String(conteudo), largura);
        const alturaLinha = tamanho * 1.38;
        const altura = linhas.length * alturaLinha;
        this.quebra(altura);
        this.doc.text(linhas, M.l + recuo, this.y + tamanho);
        this.y += altura + (opt.gap || 0);
    };

    Pdf.prototype.titulo = function (conteudo, tamanho) {
        const size = tamanho || 18;
        this.quebra(size * 1.8);
        this.fonte('bold', size);
        this.textoCor(CORES.ink);
        this.doc.text(conteudo, M.l, this.y + size);
        this.y += size + 6;
    };

    Pdf.prototype.linhaDivisoria = function (gapAntes, gapDepois) {
        this.y += gapAntes || 0;
        this.linhaCor(CORES.line);
        this.doc.setLineWidth(0.8);
        this.doc.line(M.l, this.y, A4.w - M.r, this.y);
        this.y += gapDepois || 0;
    };

    Pdf.prototype.secao = function (conteudo) {
        this.quebra(40);
        this.y += 10;
        this.linhaDivisoria(0, 14);
        this.fonte('bold', 12.5);
        this.textoCor(CORES.ink);
        this.doc.text(conteudo, M.l, this.y + 12);
        this.y += 22;
    };

    /* ---------- Componentes ---------- */
    Pdf.prototype.cartoesResumo = function (itens) {
        const gap = 8;
        const largura = (LARGURA - gap * (itens.length - 1)) / itens.length;
        const altura = 52;
        this.quebra(altura + 6);
        itens.forEach((item, i) => {
            const x = M.l + i * (largura + gap);
            this.fundo(item.fundo || CORES.primarySoft);
            this.doc.roundedRect(x, this.y, largura, altura, 6, 6, 'F');
            this.fonte('bold', 16);
            this.textoCor(item.cor || CORES.primaryDark);
            this.doc.text(item.valor, x + largura / 2, this.y + 24, { align: 'center' });
            this.fonte('normal', 7.5);
            this.textoCor(CORES.muted);
            this.doc.text(item.rotulo, x + largura / 2, this.y + 40, { align: 'center' });
        });
        this.y += altura + 8;
    };

    Pdf.prototype.barraDisciplinas = function (disciplinas) {
        const alturaLinha = 24;
        const labelW = 148;
        const trackW = LARGURA - labelW - 54;
        const x0 = M.l + labelW;
        this.quebra(alturaLinha * disciplinas.length + 4);
        disciplinas.forEach((item, i) => {
            const y = this.y + i * alturaLinha;
            this.fonte('normal', 9);
            this.textoCor(CORES.ink);
            this.doc.text(item.nome, M.l, y + 11);
            this.fundo(CORES.graySoft);
            this.doc.roundedRect(x0, y + 3, trackW, 10, 5, 5, 'F');
            const largura = Math.max(0, Math.round(trackW * item.pct / 100));
            if (largura > 2) {
                this.fundo(item.cor);
                this.doc.roundedRect(x0, y + 3, largura, 10, 5, 5, 'F');
            }
            this.fonte('bold', 9);
            this.textoCor(CORES.ink);
            this.doc.text(item.pct + '%', M.l + LARGURA - 46, y + 11);
            this.fonte('normal', 7.5);
            this.textoCor(CORES.muted);
            this.doc.text(`${item.acertos}/${item.total}`, M.l + LARGURA - 46, y + 20);
        });
        this.y += alturaLinha * disciplinas.length + 4;
    };

    Pdf.prototype.barraEmpilhada = function (acertos, erros, brancos, total) {
        const altura = 13;
        const segmentos = [
            { valor: acertos, cor: CORES.green, rotulo: 'Acertos' },
            { valor: erros, cor: CORES.red, rotulo: 'Erros' },
            { valor: brancos, cor: [148, 163, 184], rotulo: 'Em branco' }
        ];
        this.quebra(altura + 34);
        let x = M.l;
        const baseY = this.y;
        segmentos.forEach((segmento) => {
            if (!segmento.valor) return;
            const largura = (LARGURA * segmento.valor) / (total || 1);
            this.fundo(segmento.cor);
            this.doc.rect(x, baseY, largura, altura, 'F');
            x += largura;
        });
        this.y += altura + 10;
        let legendaX = M.l;
        segmentos.forEach((segmento) => {
            this.fundo(segmento.cor);
            this.doc.rect(legendaX, this.y, 8, 8, 'F');
            this.fonte('normal', 8.5);
            this.textoCor(CORES.muted);
            this.doc.text(`${segmento.rotulo}: ${segmento.valor}`, legendaX + 12, this.y + 7);
            legendaX += 105;
        });
        this.y += 18;
    };

    Pdf.prototype.caixaDestaques = function (linhas) {
        this.fonte('normal', 9.5);
        const textos = linhas.map((linha) => this.doc.splitTextToSize(linha.replace(/<[^>]+>/g, ''), LARGURA - 24));
        const altura = 16 + textos.reduce((acc, linhasTexto) => acc + linhasTexto.length * 12.5 + 3, 0) + 14;
        this.quebra(altura);
        this.fundo(CORES.primarySoft);
        this.doc.roundedRect(M.l, this.y, LARGURA, altura, 6, 6, 'F');
        this.fonte('normal', 9.5);
        this.textoCor(CORES.primaryDark);
        let y = this.y + 16;
        textos.forEach((linhasTexto) => {
            this.doc.text(linhasTexto, M.l + 12, y);
            y += linhasTexto.length * 12.5 + 3;
        });
        this.y += altura + 10;
    };

    Pdf.prototype.tabela = function (cabecalhos, linhas, larguras) {
        const alturaCabecalho = 18;
        const calculaLinhas = (texto, largura) => this.doc.splitTextToSize(String(texto), largura - 10);
        const alturaLinha = (celulas) => {
            let maior = 1;
            celulas.forEach((celula, i) => {
                maior = Math.max(maior, calculaLinhas(celula, larguras[i]).length);
            });
            return maior * 11.5 + 8;
        };

        this.quebra(alturaCabecalho + 24);
        this.fundo(CORES.primarySoft);
        this.doc.rect(M.l, this.y, LARGURA, alturaCabecalho, 'F');
        let x = M.l;
        this.fonte('bold', 8.5);
        this.textoCor(CORES.ink);
        cabecalhos.forEach((cabecalho, i) => {
            this.doc.text(cabecalho, x + 5, this.y + 12);
            x += larguras[i];
        });
        this.y += alturaCabecalho;

        this.fonte('normal', 8.5);
        linhas.forEach((celulas) => {
            const altura = alturaLinha(celulas);
            this.quebra(altura + 2);
            this.linhaCor(CORES.line);
            this.doc.setLineWidth(0.5);
            this.doc.line(M.l, this.y, A4.w - M.r, this.y);
            let xCelula = M.l;
            this.fonte('normal', 8.5);
            this.textoCor(CORES.ink);
            celulas.forEach((celula, i) => {
                const linhasTexto = calculaLinhas(celula, larguras[i]);
                this.doc.text(linhasTexto, xCelula + 5, this.y + 11);
                xCelula += larguras[i];
            });
            this.y += altura;
        });
        this.linhaCor(CORES.line);
        this.doc.setLineWidth(0.5);
        this.doc.line(M.l, this.y, A4.w - M.r, this.y);
        this.y += 10;
    };

    Pdf.prototype.checklistDuasColunas = function (itens) {
        const gapColuna = 16;
        const larguraColuna = (LARGURA - gapColuna) / 2;
        const alturaLinha = 11.5;
        this.fonte('normal', 8.5);

        for (let i = 0; i < itens.length; i += 2) {
            const par = [itens[i], itens[i + 1]];
            const linhas = par.map((item) => item ? this.doc.splitTextToSize('[  ] ' + item, larguraColuna) : []);
            const maxLinhas = Math.max(1, ...linhas.map((l) => l.length));
            const altura = maxLinhas * alturaLinha + 3;
            this.quebra(altura);
            par.forEach((item, coluna) => {
                if (!item) return;
                this.fonte('normal', 8.5);
                this.textoCor(CORES.ink);
                this.doc.text(linhas[coluna], M.l + coluna * (larguraColuna + gapColuna), this.y + 9);
            });
            this.y += altura;
        }
        this.y += 4;
    };

    Pdf.prototype.lista = function (itens, tamanho) {
        itens.forEach((item) => {
            this.texto('- ' + item, { size: tamanho || 9, indent: 8, gap: 2 });
        });
    };

    Pdf.prototype.metaBox = function (texto) {
        const altura = 26;
        this.quebra(altura + 6);
        this.fundo(CORES.primarySoft);
        this.doc.roundedRect(M.l, this.y, LARGURA, altura, 5, 5, 'F');
        this.fonte('bold', 9);
        this.textoCor(CORES.primaryDark);
        this.doc.text(texto, M.l + 12, this.y + 17);
        this.y += altura + 8;
    };

    /* ---------- Rodapé com páginas ---------- */
    function finalizar(doc, textoRodape) {
        const total = doc.getNumberOfPages();
        for (let pagina = 1; pagina <= total; pagina++) {
            doc.setPage(pagina);
            doc.setDrawColor(CORES.line[0], CORES.line[1], CORES.line[2]);
            doc.setLineWidth(0.6);
            doc.line(M.l, A4.h - 38, A4.w - M.r, A4.h - 38);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(CORES.muted[0], CORES.muted[1], CORES.muted[2]);
            doc.text(textoRodape, M.l, A4.h - 24);
            doc.text(`Página ${pagina} de ${total}`, A4.w - M.r, A4.h - 24, { align: 'right' });
        }
    }

    function novoDocumento() {
        return new window.jspdf.jsPDF({ unit: 'pt', format: 'a4', compress: true });
    }

    /* ---------- Relatório do simulado ---------- */
    function desenharQuestao(pdf, questao) {
        const doc = pdf.doc;
        pdf.quebra(96);

        pdf.fonte('bold', 9);
        pdf.textoCor(CORES.muted);
        doc.text(`Questão ${questao.numero} · ${questao.id} · ${questao.disciplina}`, M.l, pdf.y + 9);

        const situacao = questao.resposta === null ? 'EM BRANCO' : (questao.acertou ? 'ACERTOU' : 'ERROU');
        const corSituacao = questao.resposta === null ? CORES.muted : (questao.acertou ? CORES.green : CORES.red);
        pdf.fonte('bold', 8.5);
        pdf.textoCor(corSituacao);
        doc.text(situacao, A4.w - M.r, pdf.y + 9, { align: 'right' });
        pdf.y += 16;

        pdf.texto(questao.enunciado, { size: 10, style: 'bold', gap: 4 });

        questao.alternativas.forEach((alternativa, i) => {
            const correta = i === questao.correta;
            const escolhida = questao.resposta === i;
            const prefixo = correta ? 'Correta: ' : (escolhida ? 'Sua resposta: ' : '');
            const cor = correta ? CORES.green : (escolhida ? CORES.red : CORES.ink);
            pdf.texto(`${prefixo}${LETRAS[i] || i + 1}) ${alternativa}`, { size: 9, color: cor, indent: 10, gap: 1.5 });
        });

        if (questao.explicacao) {
            pdf.texto(`Comentário: ${questao.explicacao}`, { size: 8.5, color: CORES.muted, indent: 10, gap: 6 });
        }

        pdf.linhaDivisoria(2, 8);
        doc.setLineWidth(0.5);
    }

    function gerarRelatorio(dados) {
        if (!disponivel()) return false;
        const doc = novoDocumento();
        const pdf = new Pdf(doc);

        // Faixa superior discreta
        pdf.fundo(CORES.primary);
        doc.rect(0, 0, A4.w, 6, 'F');

        pdf.titulo('Relatório do simulado', 19);
        pdf.texto(dados.subtitulo, { size: 9, color: CORES.muted, gap: 2 });
        pdf.texto(`Gerado em ${dados.geradoEm}`, { size: 8.5, color: CORES.muted, gap: 1 });
        pdf.texto(`Filtro: ${dados.filtro} · Modo: ${dados.modo} · Tempo: ${dados.tempo}`, { size: 8.5, color: CORES.muted, gap: 12 });

        pdf.cartoesResumo([
            { valor: `${dados.acertos}/${dados.total}`, rotulo: 'ACERTOS', cor: CORES.green, fundo: CORES.greenSoft },
            { valor: String(dados.erros), rotulo: 'ERROS', cor: CORES.red, fundo: CORES.redSoft },
            { valor: String(dados.brancos), rotulo: 'EM BRANCO', cor: CORES.muted, fundo: CORES.graySoft },
            { valor: dados.pct + '%', rotulo: 'APROVEITAMENTO', cor: CORES.primaryDark, fundo: CORES.primarySoft }
        ]);

        pdf.secao('Desempenho visual');
        pdf.texto('Aproveitamento por disciplina', { size: 10, style: 'bold', gap: 6 });
        pdf.barraDisciplinas(dados.disciplinas);
        pdf.y += 6;
        pdf.texto('Acertos, erros e questões em branco', { size: 10, style: 'bold', gap: 6 });
        pdf.barraEmpilhada(dados.acertos, dados.erros, dados.brancos, dados.total);

        if (dados.destaques && dados.destaques.length) {
            pdf.caixaDestaques(dados.destaques);
        }

        pdf.secao('Desempenho por disciplina');
        pdf.tabela(
            ['Disciplina', 'Acertos', 'Aproveitamento'],
            dados.disciplinas.map((item) => [item.nome, `${item.acertos} de ${item.total}`, `${item.pct}%`]),
            [230, 130, 145]
        );

        pdf.secao('Correção comentada');
        dados.questoes.forEach((questao) => desenharQuestao(pdf, questao));

        finalizar(doc, 'Enfermeira SMS · Jandira/SP · Concurso 03/2026 (VUNESP)');
        doc.save(dados.arquivo);
        return true;
    }

    /* ---------- Roteiro de estudo ---------- */
    function gerarRoteiro(dados) {
        if (!disponivel()) return false;
        const doc = novoDocumento();
        const pdf = new Pdf(doc);

        pdf.fundo(CORES.primary);
        doc.rect(0, 0, A4.w, 6, 'F');

        pdf.titulo(dados.titulo, 19);
        pdf.texto(dados.subtitulo, { size: 9, color: CORES.muted, gap: 2 });
        pdf.texto(`Gerado em ${dados.geradoEm}`, { size: 8.5, color: CORES.muted, gap: 10 });
        pdf.texto('Este roteiro organiza o conteúdo do Anexo II em ordem de estudo. Use o checklist para marcar o que já revisou e feche cada semana com questões do simulado. O edital oficial e suas retificações prevalecem sobre este material.', { size: 9, gap: 12 });

        pdf.secao('Plano sugerido de 4 semanas');
        pdf.tabela(
            ['Período', 'Língua Portuguesa', 'Política de Saúde', 'Enfermagem'],
            dados.plano.map((linha) => [linha.semana, linha.lp, linha.ps, linha.ce]),
            [66, 148, 145, 146]
        );

        dados.blocos.forEach((bloco) => {
            pdf.secao(bloco.nome);
            pdf.texto(bloco.objetivo, { size: 9, style: 'italic', color: CORES.muted, gap: 8 });

            pdf.texto('Checklist de tópicos do edital', { size: 10, style: 'bold', gap: 4 });
            pdf.checklistDuasColunas(bloco.checklist);

            pdf.texto('Pontos-chave e base legal', { size: 10, style: 'bold', gap: 4 });
            pdf.lista(bloco.pontos);

            pdf.y += 4;
            pdf.texto('Como estudar', { size: 10, style: 'bold', gap: 4 });
            pdf.lista(bloco.como);

            pdf.y += 4;
            pdf.metaBox(`Meta no simulado: acertar ${bloco.meta} de ${bloco.questoes} questões (60%).`);
        });

        finalizar(doc, 'Enfermeira SMS · Jandira/SP · Concurso 03/2026 (VUNESP)');
        doc.save(dados.arquivo);
        return true;
    }

    window.GeradorPDF = {
        disponivel,
        carimbo,
        dataHora,
        relatorio: gerarRelatorio,
        roteiro: gerarRoteiro
    };
})();
