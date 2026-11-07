/* ============================================================
   Enfermeira SMS · Jandira/SP
   Lógica da página — sem cookies, sem armazenamento local e sem requisições.
   Tudo roda na memória desta aba.
   ============================================================ */

(() => {
    'use strict';

    /* ---------- Atalhos ---------- */
    const $ = (seletor, escopo = document) => escopo.querySelector(seletor);
    const $$ = (seletor, escopo = document) => Array.from(escopo.querySelectorAll(seletor));

    const DISCIPLINAS = {
        LP: { sigla: 'LP', nome: 'Língua Portuguesa', curto: 'Língua Portuguesa' },
        PS: { sigla: 'PS', nome: 'Política de Saúde', curto: 'Política de Saúde' },
        CE: { sigla: 'CE', nome: 'Conhecimentos Específicos', curto: 'Enfermagem' }
    };

    const LETRAS = ['A', 'B', 'C', 'D', 'E', 'F'];
    const META_PERCENTUAL = 60;

    const CORES_DISCIPLINAS_PDF = {
        LP: [15, 118, 110],
        PS: [29, 78, 216],
        CE: [124, 45, 18]
    };

    const estado = {
        banco: [],
        simulado: {
            qtd: 50,
            disciplina: 'todas',
            corrigir: true,
            fila: [],
            respostas: [],
            indice: 0,
            inicio: 0,
            timerId: null,
            resultado: null,
            ultimoResultado: null,
            tentativas: 0,
            melhorPct: 0,
            proximoNumero: 1
        }
    };

    /* ---------- Utilidades ---------- */
    const formatarNumero = (n) => String(n).padStart(2, '0');

    function formatarTempo(segundosTotais) {
        const total = Math.max(0, Math.round(segundosTotais));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        return h > 0
            ? `${h}:${formatarNumero(m)}:${formatarNumero(s)}`
            : `${m}:${formatarNumero(s)}`;
    }

    function formatarDataHora(data) {
        try {
            return new Intl.DateTimeFormat('pt-BR', {
                dateStyle: 'short',
                timeStyle: 'short'
            }).format(data);
        } catch (erro) {
            return data.toLocaleString('pt-BR');
        }
    }

    function carimboArquivo(data) {
        return [
            data.getFullYear(),
            formatarNumero(data.getMonth() + 1),
            formatarNumero(data.getDate())
        ].join('') + '-' + [
            formatarNumero(data.getHours()),
            formatarNumero(data.getMinutes())
        ].join('');
    }

    function embaralhar(lista) {
        const copia = lista.slice();
        for (let i = copia.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [copia[i], copia[j]] = [copia[j], copia[i]];
        }
        return copia;
    }

    function escaparHTML(texto) {
        return String(texto)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function criarIcone(id) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'icon');
        svg.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#' + id);
        svg.appendChild(use);
        return svg;
    }

    function trocarIcone(botao, id) {
        const use = botao ? botao.querySelector('use') : null;
        if (use) use.setAttribute('href', '#' + id);
    }

    function focar(elemento) {
        if (!elemento) return;
        if (!elemento.hasAttribute('tabindex')) elemento.setAttribute('tabindex', '-1');
        elemento.focus({ preventScroll: true });
    }

    function textoDisc(q) {
        return (DISCIPLINAS[q.disciplina] && DISCIPLINAS[q.disciplina].nome) || 'Geral';
    }

    function textoCurtoDisc(q) {
        return (DISCIPLINAS[q.disciplina] && DISCIPLINAS[q.disciplina].curto) || 'Geral';
    }

    // "1 simulado" / "2 simulados" sem "(s)"
    function pluralizar(quantidade, singular, plural) {
        return `${quantidade} ${quantidade === 1 ? singular : plural}`;
    }

    // Rola até um elemento considerando a barra fixa do topo
    function rolarParaElemento(elemento) {
        if (!elemento) return;
        const navbar = document.getElementById('navbar');
        const alturaBarra = navbar ? navbar.offsetHeight : 72;
        const topo = elemento.getBoundingClientRect().top + window.scrollY - alturaBarra - 18;
        window.scrollTo({ top: Math.max(0, topo), behavior: 'smooth' });
    }

    // Preenche a área de impressão, abre o diálogo e limpa depois
    function imprimirHTML(html) {
        const area = document.getElementById('print-area');
        if (!area) return;
        area.innerHTML = html;
        document.body.classList.add('is-printing');
        const limpar = () => {
            document.body.classList.remove('is-printing');
            area.innerHTML = '';
            window.removeEventListener('afterprint', limpar);
        };
        window.addEventListener('afterprint', limpar);
        window.setTimeout(() => {
            window.print();
            window.setTimeout(limpar, 3000);
        }, 80);
    }

    /* ============================================================
       NAVEGAÇÃO / SCROLL
       ============================================================ */
    function iniciarNavegacao() {
        const navbar = $('#navbar');
        const botaoMenu = $('#nav-toggle');
        const menu = $('#nav-menu');
        const links = $$('.nav-link');
        const barraProgresso = $('#scroll-progress');
        const botaoTopo = $('#back-to-top');
        const secoes = ['inicio', 'audio', 'concurso', 'conteudo', 'prova', 'simulado', 'privacidade']
            .map((id) => document.getElementById(id))
            .filter(Boolean);

        function fecharMenu() {
            if (!menu || !botaoMenu) return;
            menu.classList.remove('is-open');
            botaoMenu.setAttribute('aria-expanded', 'false');
            botaoMenu.setAttribute('aria-label', 'Abrir menu');
        }

        function alternarMenu() {
            if (!menu || !botaoMenu) return;
            const aberto = menu.classList.toggle('is-open');
            botaoMenu.setAttribute('aria-expanded', aberto ? 'true' : 'false');
            botaoMenu.setAttribute('aria-label', aberto ? 'Fechar menu' : 'Abrir menu');
        }

        if (botaoMenu && menu) {
            botaoMenu.addEventListener('click', alternarMenu);
            links.forEach((link) => link.addEventListener('click', fecharMenu));
            document.addEventListener('click', (evento) => {
                if (!menu.classList.contains('is-open')) return;
                if (evento.target.closest('#nav-menu') || evento.target.closest('#nav-toggle')) return;
                fecharMenu();
            });
            document.addEventListener('keydown', (evento) => {
                if (evento.key === 'Escape') fecharMenu();
            });
            window.addEventListener('resize', () => {
                if (window.innerWidth >= 1024) fecharMenu();
            });
        }

        if (botaoTopo) {
            botaoTopo.addEventListener('click', () => {
                window.scrollTo({ top: 0, behavior: 'smooth' });
                const primeiroLink = $('.brand');
                focar(primeiroLink);
            });
        }

        let agendado = false;

        function aoRolar() {
            if (agendado) return;
            agendado = true;
            window.requestAnimationFrame(() => {
                agendado = false;
                const y = window.scrollY || document.documentElement.scrollTop;

                if (navbar) navbar.classList.toggle('is-scrolled', y > 8);

                if (botaoTopo) botaoTopo.hidden = y < 600;

                if (barraProgresso) {
                    const altura = document.documentElement.scrollHeight - window.innerHeight;
                    const pct = altura > 0 ? Math.min(100, (y / altura) * 100) : 0;
                    barraProgresso.style.width = pct + '%';
                }

                let atual = secoes.length ? secoes[0].id : '';
                const limite = (navbar ? navbar.offsetHeight : 72) + 140;
                secoes.forEach((secao) => {
                    if (secao.getBoundingClientRect().top <= limite) atual = secao.id;
                });
                if (window.innerHeight + y >= document.documentElement.scrollHeight - 4 && secoes.length) {
                    atual = secoes[secoes.length - 1].id;
                }

                links.forEach((link) => {
                    const alvo = link.getAttribute('href');
                    const ativo = alvo === '#' + atual;
                    link.classList.toggle('is-active', ativo);
                    if (ativo) {
                        link.setAttribute('aria-current', 'true');
                    } else {
                        link.removeAttribute('aria-current');
                    }
                });
            });
        }

        window.addEventListener('scroll', aoRolar, { passive: true });
        window.addEventListener('resize', aoRolar);
        aoRolar();
    }

    /* ============================================================
       ACORDEÕES + CONTEÚDO PROGRAMÁTICO
       ============================================================ */
    function iniciarConteudo() {
        const acordeoes = $$('.acc');

        acordeoes.forEach((acc) => {
            const botao = $('.acc__head', acc);
            const painel = $('.acc__panel', acc);
            if (!botao || !painel) return;

            botao.addEventListener('click', () => {
                const aberto = botao.getAttribute('aria-expanded') === 'true';
                definirAcordeao(botao, painel, !aberto);
            });
        });

        // Abre o primeiro bloco por padrão (o conteúdo fica visível sem clique extra)
        const primeiro = acordeoes[0];
        if (primeiro) {
            const botao = $('.acc__head', primeiro);
            const painel = $('.acc__panel', primeiro);
            if (botao && painel) definirAcordeao(botao, painel, true);
        }

        // Painéis que já nascem fechados começam inertes
        acordeoes.forEach((acc) => {
            const botao = $('.acc__head', acc);
            const painel = $('.acc__panel', acc);
            if (botao && painel) painel.inert = botao.getAttribute('aria-expanded') !== 'true';
        });

        function definirAcordeao(botao, painel, abrir) {
            botao.setAttribute('aria-expanded', abrir ? 'true' : 'false');
            // Enquanto fechado, o conteúdo não deve receber foco nem aparecer para leitores de tela
            painel.inert = !abrir;
            if (abrir) {
                painel.style.maxHeight = painel.scrollHeight + 'px';
            } else {
                if (painel.style.maxHeight === 'none') {
                    painel.style.maxHeight = painel.scrollHeight + 'px';
                    void painel.offsetHeight;
                }
                painel.style.maxHeight = '0px';
            }
        }

        // Recalcula a altura dos painéis abertos quando a tela muda de tamanho
        window.addEventListener('resize', () => {
            $$('.acc__head[aria-expanded="true"]').forEach((botao) => {
                const painel = document.getElementById(botao.getAttribute('aria-controls'));
                if (painel) painel.style.maxHeight = painel.scrollHeight + 'px';
            });
        });

        // Garante a altura correta depois que fontes e layout terminam de carregar
        window.addEventListener('load', () => {
            $$('.acc__head[aria-expanded="true"]').forEach((botao) => {
                const painel = document.getElementById(botao.getAttribute('aria-controls'));
                if (painel) painel.style.maxHeight = painel.scrollHeight + 'px';
            });
        });
    }

    /* ============================================================
       ROTEIROS DE ESTUDO (PDF via impressão)
       ============================================================ */
    const ROTEIRO_DADOS = {
        LP: {
            nome: 'Língua Portuguesa',
            questoes: 15,
            meta: 9,
            objetivo: 'Ler com precisão, reconhecer a intenção do texto e dominar a norma-padrão nos usos cobrados pela banca.',
            pontos: [
                'Interpretação: ideia central, inferências, finalidade e tom do texto.',
                'Coesão e coerência: conectivos, retomadas e progressão das ideias.',
                'Pontuação: vírgula, orações coordenadas e subordinadas.',
                'Concordância verbal e nominal; regência verbal e nominal; crase; colocação pronominal.',
                'Classes de palavras e sentido próprio ou figurado.'
            ],
            como: [
                'Leia um texto curto por dia e resuma a ideia central em três linhas.',
                'Faça 10 questões por dia e anote o motivo de cada erro.',
                'Estude a regra só depois de errar — regra com exemplo fixa melhor.',
                'No fim de semana, releia apenas as questões que errou.'
            ]
        },
        PS: {
            nome: 'Política de Saúde',
            questoes: 10,
            meta: 6,
            objetivo: 'Entender o SUS, seus marcos legais e como a atenção primária, as redes e a vigilância se organizam.',
            pontos: [
                'Lei 8.080/1990: princípios, diretrizes e organização do SUS.',
                'Lei 8.142/1990: participação social e financiamento.',
                'Decreto 7.508/2011: portas de entrada e Redes de Atenção à Saúde.',
                'PNAB (Portaria 2.436/2017), Estratégia Saúde da Família e Portaria de Consolidação GM/MS 3/2017.',
                'Vigilância em saúde, epidemiologia, indicadores, equidade, humanização e ética.'
            ],
            como: [
                'Leia cada lei marcando princípios, competências e conceitos-chave.',
                'Monte um mapa mental do SUS por lei.',
                'Resolva 5 questões logo após estudar cada lei.',
                'Explique em voz alta o que é porta de entrada e o que é RAS.'
            ]
        },
        CE: {
            nome: 'Conhecimentos Específicos de Enfermagem',
            questoes: 25,
            meta: 15,
            objetivo: 'Dominar a assistência de enfermagem nos ciclos de vida, as urgências, a imunização e a legislação profissional.',
            pontos: [
                'SAE e processo de enfermagem (COFEN 358/2009).',
                'Urgências e emergências: RCP, OVACE, AVC, hipoglicemia, queimaduras e intoxicações.',
                'Imunização: calendário, cadeia de frio, ESAVI e bloqueio vacinal.',
                'Saúde da mulher, da criança e do adulto (HAS e diabetes).',
                'Código de Ética (COFEN 564/2017), Lei 7.498/1986, notificação compulsória e Código Sanitário (Lei 10.083/1998).',
                'Segurança do paciente, desinfecção/esterilização e cuidados paliativos.'
            ],
            como: [
                'Estude em blocos de 30 minutos e feche cada bloco com 5 questões.',
                'Priorize urgências e imunização: são temas recorrentes.',
                'Relacione cada conduta à norma ou lei correspondente.',
                'Refaça as questões erradas depois de 48 horas.'
            ]
        }
    };

    const PLANO_SEMANAS = [
        { semana: 'Semana 1', lp: 'Leitura e interpretação; classes de palavras', ps: 'SUS; Leis 8.080/1990 e 8.142/1990', ce: 'Fundamentos, SAE e ética profissional' },
        { semana: 'Semana 2', lp: 'Pontuação e concordância', ps: 'Decreto 7.508/2011 e Redes de Atenção', ce: 'Urgências e emergências' },
        { semana: 'Semana 3', lp: 'Regência, crase e colocação pronominal', ps: 'APS, ESF e vigilância em saúde', ce: 'Imunização, cadeia de frio, mulher e criança' },
        { semana: 'Semana 4', lp: 'Revisão dos erros e questões', ps: 'Indicadores, equidade e humanização', ce: 'HAS, diabetes, paliativos e segurança do paciente' }
    ];

    function topicosDoBloco(sigla) {
        return $$(`.topics[data-topic-group="${sigla}"] .topic-item`).map((item) => item.textContent.trim());
    }

    function blocoRoteiro(sigla) {
        const dados = ROTEIRO_DADOS[sigla];
        if (!dados) return '';
        const topicos = topicosDoBloco(sigla);
        const checklist = topicos.map((topico) => `<li>${escaparHTML(topico)}</li>`).join('');
        const pontos = dados.pontos.map((ponto) => `<li>${escaparHTML(ponto)}</li>`).join('');
        const como = dados.como.map((dica) => `<li>${escaparHTML(dica)}</li>`).join('');
        return `
            <section class="study-block">
                <h2>${escaparHTML(dados.nome)} — ${dados.questoes} questões</h2>
                <p class="study-objetivo">${escaparHTML(dados.objetivo)}</p>
                <h3>Checklist de tópicos do edital</h3>
                <ul class="study-check">${checklist}</ul>
                <h3>Pontos-chave e base legal</h3>
                <ul>${pontos}</ul>
                <h3>Como estudar</h3>
                <ul>${como}</ul>
                <p class="study-meta">Meta no simulado: acertar ${dados.meta} de ${dados.questoes} questões (60%).</p>
            </section>`;
    }

    function gerarHTMLRoteiro(escolha) {
        const siglas = escolha === 'todos' ? ['LP', 'PS', 'CE'] : [escolha];
        const nomes = siglas.map((sigla) => ROTEIRO_DADOS[sigla] ? ROTEIRO_DADOS[sigla].nome : sigla);
        const titulo = escolha === 'todos' ? 'Roteiro completo de estudo' : `Roteiro de estudo — ${nomes[0]}`;
        const plano = PLANO_SEMANAS.map((linha) => `<tr><td>${linha.semana}</td><td>${linha.lp}</td><td>${linha.ps}</td><td>${linha.ce}</td></tr>`).join('');
        const blocos = siglas.map(blocoRoteiro).join('');
        return `
            <div class="study-report">
                <header>
                    <h1>${escaparHTML(titulo)}</h1>
                    <p class="study-sub">Enfermeira SMS · Jandira/SP · Concurso 03/2026 (VUNESP) · gerado em ${escaparHTML(formatarDataHora(new Date()))}</p>
                </header>
                <p>Este roteiro organiza o conteúdo do Anexo II em ordem de estudo. Use o checklist para marcar o que já revisou no papel e feche cada semana com questões do simulado. O edital oficial e suas retificações prevalecem sobre este material.</p>
                <div class="study-plan">
                    <h2>Plano sugerido de 4 semanas</h2>
                    <table>
                        <thead><tr><th>Período</th><th>Língua Portuguesa</th><th>Política de Saúde</th><th>Enfermagem</th></tr></thead>
                        <tbody>${plano}</tbody>
                    </table>
                </div>
                ${blocos}
                <footer>Roteiro gerado no navegador. O site não salva e não envia nenhuma informação. Material de estudo independente, sem vínculo com a Prefeitura de Jandira ou com a VUNESP.</footer>
            </div>`;
    }

    function dadosRoteiroPDF(escolha) {
        const siglas = escolha === 'todos' ? ['LP', 'PS', 'CE'] : [escolha];
        const data = new Date();
        return {
            titulo: escolha === 'todos'
                ? 'Roteiro completo de estudo'
                : `Roteiro de estudo — ${ROTEIRO_DADOS[escolha].nome}`,
            subtitulo: 'Enfermeira SMS · Jandira/SP · Concurso 03/2026 (VUNESP)',
            geradoEm: formatarDataHora(data),
            plano: PLANO_SEMANAS,
            blocos: siglas.map((sigla) => ({
                nome: ROTEIRO_DADOS[sigla].nome,
                questoes: ROTEIRO_DADOS[sigla].questoes,
                meta: ROTEIRO_DADOS[sigla].meta,
                objetivo: ROTEIRO_DADOS[sigla].objetivo,
                checklist: topicosDoBloco(sigla),
                pontos: ROTEIRO_DADOS[sigla].pontos,
                como: ROTEIRO_DADOS[sigla].como
            })),
            arquivo: `roteiro-estudo-enfermeira-${escolha.toLowerCase()}-${window.GeradorPDF.carimbo(data)}.pdf`
        };
    }


    function iniciarRoteiros() {
        document.addEventListener('click', (evento) => {
            const botao = evento.target.closest('[data-roteiro]');
            if (!botao) return;
            const escolha = botao.dataset.roteiro;
            if (!escolha) return;
            const temGerador = window.GeradorPDF && window.GeradorPDF.disponivel();
            const gerou = temGerador && window.GeradorPDF.roteiro(dadosRoteiroPDF(escolha));
            if (!gerou) imprimirHTML(gerarHTMLRoteiro(escolha));
        });
    }

    /* ============================================================
       PLAYER DE ÁUDIO
       ============================================================ */
    function iniciarAudio() {
        const audio = $('#audio-el');
        const player = $('#audio-player');
        if (!audio || !player) return;

        const botaoPlay = $('#audio-play');
        const botaoVoltar = $('#audio-back');
        const botaoAvancar = $('#audio-forward');
        const botaoMudo = $('#audio-mute');
        const botaoVelocidade = $('#audio-speed');
        const seek = $('#audio-seek');
        const volume = $('#audio-volume');
        const tempoAtual = $('#audio-current');
        const tempoTotal = $('#audio-duration');
        const status = $('#audio-status');

        let ultimoVolume = 1;
        const velocidades = [0.75, 1, 1.25, 1.5, 1.75, 2];
        let indiceVelocidade = 1;

        function definirStatus(texto) {
            if (status) status.textContent = texto;
        }

        function atualizarDuracao() {
            if (!tempoTotal) return;
            if (Number.isFinite(audio.duration) && audio.duration > 0) {
                tempoTotal.textContent = formatarTempo(audio.duration);
            } else {
                tempoTotal.textContent = '--:--';
            }
        }

        function atualizarTempo() {
            if (tempoAtual) tempoAtual.textContent = formatarTempo(audio.currentTime);
            if (seek && Number.isFinite(audio.duration) && audio.duration > 0) {
                seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
                seek.style.setProperty('--pct', ((audio.currentTime / audio.duration) * 100).toFixed(1) + '%');
                seek.setAttribute('aria-valuetext', `${formatarTempo(audio.currentTime)} de ${formatarTempo(audio.duration)}`);
            }
        }

        function atualizarBotaoPlay() {
            if (!botaoPlay) return;
            const tocando = !audio.paused;
            trocarIcone(botaoPlay, tocando ? 'i-pause' : 'i-play');
            botaoPlay.setAttribute('aria-label', tocando ? 'Pausar áudio' : 'Reproduzir áudio');
            botaoPlay.setAttribute('aria-pressed', tocando ? 'true' : 'false');
            player.classList.toggle('is-playing', tocando);
        }

        function alternarPlay() {
            if (audio.paused) {
                const tentativa = audio.play();
                if (tentativa && typeof tentativa.catch === 'function') {
                    tentativa.catch(() => {
                        definirStatus('Não foi possível iniciar a reprodução. Verifique se o arquivo de áudio existe.');
                    });
                }
            } else {
                audio.pause();
            }
        }

        if (botaoPlay) botaoPlay.addEventListener('click', alternarPlay);

        if (botaoVoltar) {
            botaoVoltar.addEventListener('click', () => {
                audio.currentTime = Math.max(0, audio.currentTime - 15);
            });
        }

        if (botaoAvancar) {
            botaoAvancar.addEventListener('click', () => {
                if (!Number.isFinite(audio.duration)) return;
                audio.currentTime = Math.min(audio.duration, audio.currentTime + 15);
            });
        }

        if (seek) {
            seek.addEventListener('input', () => {
                if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
                audio.currentTime = (Number(seek.value) / 1000) * audio.duration;
            });
        }

        if (volume) {
            volume.addEventListener('input', () => {
                const valor = Number(volume.value);
                audio.volume = valor;
                if (volume) volume.style.setProperty('--pct', (valor * 100) + '%');
                if (valor > 0) {
                    ultimoVolume = valor;
                    trocarIcone(botaoMudo, 'i-volume');
                    if (botaoMudo) botaoMudo.setAttribute('aria-label', 'Silenciar áudio');
                } else {
                    trocarIcone(botaoMudo, 'i-volume-x');
                    if (botaoMudo) botaoMudo.setAttribute('aria-label', 'Ativar som');
                }
            });
        }

        if (botaoMudo) {
            botaoMudo.addEventListener('click', () => {
                if (audio.volume > 0) {
                    ultimoVolume = audio.volume;
                    audio.volume = 0;
                    if (volume) {
                        volume.value = '0';
                        volume.style.setProperty('--pct', '0%');
                    }
                    trocarIcone(botaoMudo, 'i-volume-x');
                    botaoMudo.setAttribute('aria-label', 'Ativar som');
                } else {
                    audio.volume = ultimoVolume || 1;
                    if (volume) {
                        volume.value = String(audio.volume);
                        volume.style.setProperty('--pct', (audio.volume * 100) + '%');
                    }
                    trocarIcone(botaoMudo, 'i-volume');
                    botaoMudo.setAttribute('aria-label', 'Silenciar áudio');
                }
            });
        }

        if (botaoVelocidade) {
            botaoVelocidade.addEventListener('click', () => {
                indiceVelocidade = (indiceVelocidade + 1) % velocidades.length;
                audio.playbackRate = velocidades[indiceVelocidade];
                botaoVelocidade.textContent = velocidades[indiceVelocidade] + '×';
                botaoVelocidade.setAttribute('aria-label', 'Velocidade de reprodução: ' + velocidades[indiceVelocidade] + '×');
            });
        }

        const vozes = {
            francisca: { arquivo: 'assets/audio_francisca.mp3', nome: 'Francisca' },
            thalita: { arquivo: 'assets/audio_thalita.mp3', nome: 'Talita' }
        };
        const botoesVoz = $$('.radio__voice');
        let vozAtual = 'francisca';

        function aplicarVoz(chave) {
            const voz = vozes[chave];
            if (!voz) return;
            const estavaTocando = !audio.paused;
            audio.pause();
            audio.src = voz.arquivo;
            audio.currentTime = 0;
            audio.load();
            botoesVoz.forEach((botao) => {
                const ativo = botao.dataset.voz === chave;
                botao.classList.toggle('is-active', ativo);
                botao.setAttribute('aria-checked', ativo ? 'true' : 'false');
            });
            if (tempoAtual) tempoAtual.textContent = '0:00';
            if (tempoTotal) tempoTotal.textContent = '--:--';
            if (seek) {
                seek.value = '0';
                seek.style.setProperty('--pct', '0%');
            }
            definirStatus(`Voz de ${voz.nome} selecionada.`);
            if (estavaTocando) audio.play().catch(() => {});
        }

        botoesVoz.forEach((botao) => {
            botao.addEventListener('click', () => {
                const chave = botao.dataset.voz;
                if (!chave || chave === vozAtual) return;
                vozAtual = chave;
                aplicarVoz(chave);
            });
        });

        const grupoVozes = $('.radio__voices');
        if (grupoVozes) {
            grupoVozes.addEventListener('keydown', (evento) => {
                if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(evento.key)) return;
                const indice = botoesVoz.indexOf(document.activeElement);
                if (indice < 0) return;
                evento.preventDefault();
                const passo = (evento.key === 'ArrowRight' || evento.key === 'ArrowDown') ? 1 : -1;
                const alvo = botoesVoz[(indice + passo + botoesVoz.length) % botoesVoz.length];
                alvo.focus();
                alvo.click();
            });
        }

        audio.addEventListener('loadedmetadata', () => {
            atualizarDuracao();
            const nomeVoz = (vozes[vozAtual] && vozes[vozAtual].nome) || '';
            definirStatus(nomeVoz ? `Voz de ${nomeVoz} pronta para ouvir.` : 'Áudio pronto para ouvir.');
        });

        audio.addEventListener('play', () => {
            atualizarBotaoPlay();
            definirStatus('Reproduzindo…');
        });

        audio.addEventListener('pause', () => {
            atualizarBotaoPlay();
            if (!audio.ended) definirStatus('Áudio pausado.');
        });

        audio.addEventListener('timeupdate', atualizarTempo);

        audio.addEventListener('ended', () => {
            atualizarBotaoPlay();
            if (seek) {
                seek.value = '0';
                seek.style.setProperty('--pct', '0%');
                seek.setAttribute('aria-valuetext', '0:00 de ' + formatarTempo(audio.duration || 0));
            }
            if (tempoAtual) tempoAtual.textContent = '0:00';
            definirStatus('Áudio concluído. Bons estudos!');
        });

        audio.addEventListener('error', () => {
            definirStatus('Não foi possível carregar o áudio. Verifique se o arquivo da voz selecionada está na pasta assets/.');
        });

        audio.addEventListener('durationchange', atualizarDuracao);
        atualizarDuracao();
        if (volume) volume.style.setProperty('--pct', (audio.volume * 100) + '%');
    }

    /* ============================================================
       SIMULADO — banco, telas e estado
       ============================================================ */
    function iniciarSimulado() {
        const bancoBruto = Array.isArray(window.BANCO_QUESTOES) ? window.BANCO_QUESTOES : [];
        estado.banco = bancoBruto.filter((q) => q
            && typeof q.enunciado === 'string'
            && Array.isArray(q.alternativas)
            && q.alternativas.length >= 2
            && Number.isInteger(q.correta)
            && q.correta >= 0
            && q.correta < q.alternativas.length);

        const el = {
            setup: $('#sim-setup'),
            runner: $('#sim-runner'),
            resultado: $('#sim-result'),
            chipsQtd: $('#sim-qtd'),
            chipsDisciplina: $('#sim-disciplina'),
            corrigir: $('#sim-corrigir'),
            infoBanco: $('#sim-bank-info'),
            erro: $('#sim-erro'),
            iniciar: $('#sim-iniciar'),
            badge: $('#sim-disciplina-badge'),
            num: $('#sim-num'),
            total: $('#sim-total'),
            timer: $('#sim-timer'),
            barra: $('#sim-progress'),
            respondidas: $('#sim-respondidas'),
            emBranco: $('#sim-em-branco'),
            enunciado: $('#sim-enunciado'),
            alternativas: $('#sim-alternativas'),
            feedback: $('#sim-feedback'),
            anterior: $('#sim-prev'),
            proxima: $('#sim-next'),
            finalizar: $('#sim-finish'),
            confirmar: $('#sim-confirm'),
            confirmarTexto: $('#sim-confirm-text'),
            confirmarSim: $('#sim-confirm-yes'),
            confirmarNao: $('#sim-confirm-no'),
            paleta: $('#sim-palette'),
            anel: $('#sim-score-ring'),
            pct: $('#sim-score-pct'),
            acertos: $('#sim-score-num'),
            totalResultado: $('#sim-score-total'),
            mensagem: $('#sim-score-msg'),
            subtitulo: $('#sim-score-sub'),
            breakdown: $('#sim-breakdown'),
            revisao: $('#sim-review'),
            revisaoContagem: $('#sim-review-count'),
            refazer: $('#sim-refazer'),
            novo: $('#sim-novo'),
            ultimoAbrir: $('#ultimo-abrir'),
            ultimoMeta: $('#ultimo-meta'),
            ultimoData: $('#ultimo-data'),
            printArea: $('#print-area')
        };

        if (!el.setup || !el.runner || !el.resultado) return;

        function mostrarTela(tela) {
            el.setup.hidden = tela !== 'setup';
            el.runner.hidden = tela !== 'runner';
            el.resultado.hidden = tela !== 'resultado';
            if (tela === 'runner') {
                el.confirmar.hidden = true;
            }
            // Evita que o botão “voltar ao topo” cubra controles no celular durante o simulado
            document.body.classList.toggle('sim-em-andamento', tela !== 'setup');
            if (el.ultimoAbrir) {
                el.ultimoAbrir.hidden = tela !== 'setup' || !estado.simulado.ultimoResultado;
            }
        }

        function atualizarInfoBanco() {
            if (!el.infoBanco) return;
            const disponiveis = estado.banco.filter((q) =>
                estado.simulado.disciplina === 'todas' || q.disciplina === estado.simulado.disciplina
            ).length;

            if (!estado.banco.length) {
                el.infoBanco.textContent = 'Banco de questões não carregado.';
                if (el.iniciar) el.iniciar.disabled = true;
                return;
            }

            const nomes = estado.banco.reduce((acc, q) => {
                acc[q.disciplina] = (acc[q.disciplina] || 0) + 1;
                return acc;
            }, {});

            const resumo = ['LP', 'PS', 'CE']
                .filter((d) => nomes[d])
                .map((d) => `${nomes[d]} de ${DISCIPLINAS[d].curto}`)
                .join(' · ');

            if (el.iniciar) el.iniciar.disabled = false;

            if (estado.simulado.disciplina !== 'todas') {
                const foco = DISCIPLINAS[estado.simulado.disciplina].curto;
                el.infoBanco.textContent = estado.simulado.qtd > disponiveis
                    ? `Há ${disponiveis} questões de ${foco} no banco. O simulado usará todas as ${disponiveis}.`
                    : `${disponiveis} questões de ${foco} disponíveis · 5 alternativas · 3 horas.`;
                return;
            }

            el.infoBanco.textContent = estado.simulado.qtd > disponiveis
                ? `Há ${disponiveis} questões no banco. O simulado usará todas as ${disponiveis}.`
                : `Banco com ${estado.banco.length} questões (${resumo}) · 5 alternativas · 3 horas.`;
        }

        function selecionarChip(grupo, botao) {
            $$('.chip', grupo).forEach((chip) => {
                const ativo = chip === botao;
                chip.classList.toggle('is-active', ativo);
                chip.setAttribute('aria-checked', ativo ? 'true' : 'false');
            });
        }

        if (el.chipsQtd) {
            el.chipsQtd.addEventListener('click', (evento) => {
                const botao = evento.target.closest('.chip');
                if (!botao) return;
                selecionarChip(el.chipsQtd, botao);
                estado.simulado.qtd = Number(botao.dataset.qtd) || 10;
                atualizarInfoBanco();
            });
        }

        function navegarChipsPorSetas(grupo) {
            if (!grupo) return;
            grupo.addEventListener('keydown', (evento) => {
                const teclas = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
                if (!teclas.includes(evento.key)) return;
                const chips = $$('.chip', grupo);
                const indice = chips.indexOf(document.activeElement);
                if (indice < 0) return;
                evento.preventDefault();
                let alvo = indice;
                if (evento.key === 'ArrowRight' || evento.key === 'ArrowDown') {
                    alvo = (indice + 1) % chips.length;
                } else if (evento.key === 'ArrowLeft' || evento.key === 'ArrowUp') {
                    alvo = (indice - 1 + chips.length) % chips.length;
                } else if (evento.key === 'Home') {
                    alvo = 0;
                } else {
                    alvo = chips.length - 1;
                }
                chips[alvo].focus();
                chips[alvo].click();
            });
        }

        navegarChipsPorSetas(el.chipsQtd);
        navegarChipsPorSetas(el.chipsDisciplina);

        if (el.chipsDisciplina) {
            el.chipsDisciplina.addEventListener('click', (evento) => {
                const botao = evento.target.closest('.chip');
                if (!botao) return;
                selecionarChip(el.chipsDisciplina, botao);
                estado.simulado.disciplina = botao.dataset.disciplina || 'todas';
                atualizarInfoBanco();
            });
        }

        if (el.corrigir) {
            el.corrigir.checked = true;
            el.corrigir.addEventListener('change', () => {
                estado.simulado.corrigir = el.corrigir.checked;
            });
        }

        function validarBanco() {
            if (estado.banco.length) return true;
            if (el.erro) {
                el.erro.hidden = false;
                el.erro.textContent = 'O banco de questões não foi carregado. Verifique se o arquivo js/questoes.js está na pasta do site.';
            }
            return false;
        }

        function iniciarSimulado() {
            if (!validarBanco()) return;

            const filtro = estado.simulado.disciplina === 'todas'
                ? estado.banco
                : estado.banco.filter((q) => q.disciplina === estado.simulado.disciplina);

            const fila = embaralhar(filtro).slice(0, Math.min(estado.simulado.qtd, filtro.length));
            if (!fila.length) {
                if (el.erro) {
                    el.erro.hidden = false;
                    el.erro.textContent = 'Não há questões para este foco. Escolha outra disciplina.';
                }
                return;
            }

            estado.simulado.fila = fila;
            estado.simulado.respostas = new Array(fila.length).fill(null);
            estado.simulado.indice = 0;
            estado.simulado.inicio = Date.now();
            estado.simulado.resultado = null;

            if (el.erro) el.erro.hidden = true;
            if (el.confirmar) el.confirmar.hidden = true;

            limparTimer();
            estado.simulado.timerId = window.setInterval(atualizarTimer, 1000);

            mostrarTela('runner');
            renderizarPaleta();
            renderizarQuestao();
            atualizarTimer();
            focar(el.enunciado);

            rolarParaElemento(el.runner);
        }

        function limparTimer() {
            if (estado.simulado.timerId) {
                window.clearInterval(estado.simulado.timerId);
                estado.simulado.timerId = null;
            }
        }

        function tempoDecorrido() {
            return Math.round((Date.now() - estado.simulado.inicio) / 1000);
        }

        function atualizarTimer() {
            if (el.timer) el.timer.textContent = formatarTempo(tempoDecorrido());
        }

        function renderizarQuestao() {
            const { fila, respostas, indice } = estado.simulado;
            const questao = fila[indice];
            if (!questao) return;

            if (el.num) el.num.textContent = String(indice + 1);
            if (el.total) el.total.textContent = String(fila.length);
            if (el.badge) el.badge.textContent = textoCurtoDisc(questao);
            if (el.enunciado) el.enunciado.textContent = questao.enunciado;

            const resposta = respostas[indice];
            const travado = estado.simulado.corrigir && resposta !== null;

            if (el.alternativas) {
                el.alternativas.innerHTML = '';
                el.alternativas.classList.toggle('is-locked', travado);

                questao.alternativas.forEach((alternativa, i) => {
                    const botao = document.createElement('button');
                    botao.type = 'button';
                    botao.className = 'option';
                    botao.setAttribute('role', 'radio');
                    botao.dataset.indice = String(i);

                    const letra = document.createElement('span');
                    letra.className = 'option__letter';
                    letra.textContent = LETRAS[i] || String(i + 1);

                    const texto = document.createElement('span');
                    texto.className = 'option__text';
                    texto.textContent = alternativa;

                    botao.append(letra, texto);
                    botao.addEventListener('click', () => selecionarAlternativa(i));
                    el.alternativas.appendChild(botao);
                });
            }

            aplicarEstadosAlternativas();
            renderizarFeedback();
            atualizarNavegacao();
            atualizarProgresso();
            focar(el.enunciado);
        }

        function aplicarEstadosAlternativas() {
            if (!el.alternativas) return;
            const { fila, respostas, indice } = estado.simulado;
            const questao = fila[indice];
            if (!questao) return;

            const resposta = respostas[indice];
            const travado = estado.simulado.corrigir && resposta !== null;

            $$('.option', el.alternativas).forEach((botao, i) => {
                botao.classList.remove('is-selected', 'is-correct', 'is-wrong', 'is-blocked');
                const selecionada = resposta === i;
                botao.classList.toggle('is-selected', selecionada);
                botao.setAttribute('aria-checked', selecionada ? 'true' : 'false');
                botao.setAttribute('aria-disabled', travado ? 'true' : 'false');
                botao.classList.toggle('is-blocked', travado);

                if (travado) {
                    if (i === questao.correta) botao.classList.add('is-correct');
                    else if (selecionada) botao.classList.add('is-wrong');
                }
            });

            el.alternativas.classList.toggle('is-locked', travado);
        }

        function selecionarAlternativa(indiceAlternativa) {
            const { fila, respostas, indice } = estado.simulado;
            const questao = fila[indice];
            if (!questao) return;
            if (estado.simulado.corrigir && respostas[indice] !== null) return;

            respostas[indice] = indiceAlternativa;
            aplicarEstadosAlternativas();
            renderizarFeedback();
            atualizarProgresso();
            atualizarNavegacao();
            renderizarPaleta();
        }

        function renderizarFeedback() {
            if (!el.feedback) return;
            const { fila, respostas, indice } = estado.simulado;
            const questao = fila[indice];
            if (!questao) return;

            const resposta = respostas[indice];
            const mostrar = estado.simulado.corrigir && resposta !== null;

            el.feedback.innerHTML = '';
            el.feedback.hidden = !mostrar;
            if (!mostrar) return;

            const acertou = resposta === questao.correta;
            el.feedback.className = 'feedback ' + (acertou ? 'feedback--ok' : 'feedback--err');
            el.feedback.appendChild(criarIcone(acertou ? 'i-check-circle' : 'i-x'));

            const corpo = document.createElement('div');
            const titulo = document.createElement('strong');
            titulo.textContent = acertou ? 'Resposta correta!' : 'Resposta incorreta.';
            corpo.appendChild(titulo);

            if (!acertou) {
                const correta = document.createElement('p');
                correta.textContent = `A alternativa correta é a ${LETRAS[questao.correta]}: ${questao.alternativas[questao.correta]}`;
                corpo.appendChild(correta);
            }

            if (questao.explicacao) {
                const exp = document.createElement('p');
                exp.textContent = questao.explicacao;
                exp.style.marginTop = '6px';
                corpo.appendChild(exp);
            }

            el.feedback.appendChild(corpo);
        }

        function atualizarProgresso() {
            const { fila, respostas, indice } = estado.simulado;
            const respondidas = respostas.filter((r) => r !== null).length;
            const brancos = fila.length - respondidas;

            if (el.respondidas) el.respondidas.textContent = String(respondidas);
            if (el.emBranco) el.emBranco.textContent = String(brancos);
            if (el.barra) {
                const pct = fila.length ? Math.round(((indice + 1) / fila.length) * 100) : 0;
                el.barra.style.width = pct + '%';
                const barraPai = el.barra.closest('[role="progressbar"]');
                if (barraPai) barraPai.setAttribute('aria-valuenow', String(pct));
            }
        }

        function atualizarNavegacao() {
            const { fila, indice } = estado.simulado;
            if (el.anterior) el.anterior.disabled = indice === 0;
            if (el.proxima) {
                const ultima = indice >= fila.length - 1;
                el.proxima.disabled = ultima;
            }
        }

        function renderizarPaleta() {
            if (!el.paleta) return;
            const { fila, respostas, indice } = estado.simulado;
            el.paleta.innerHTML = '';

            fila.forEach((questao, i) => {
                const resposta = respostas[i];
                const botao = document.createElement('button');
                botao.type = 'button';
                botao.className = 'palette__btn';
                botao.textContent = String(i + 1);

                if (i === indice) {
                    botao.classList.add('is-current');
                    botao.setAttribute('aria-current', 'true');
                }
                if (resposta !== null) {
                    botao.classList.add('is-answered');
                    if (estado.simulado.corrigir) {
                        botao.classList.add(resposta === questao.correta ? 'is-correct' : 'is-wrong');
                    }
                }

                const situacao = resposta === null
                    ? 'em branco'
                    : (estado.simulado.corrigir
                        ? (resposta === questao.correta ? 'correta' : 'incorreta')
                        : 'respondida');
                botao.setAttribute('aria-label', `Ir para a questão ${i + 1} (${situacao})`);

                botao.addEventListener('click', () => irParaQuestao(i, true));
                el.paleta.appendChild(botao);
            });
        }

        function irParaQuestao(indice, rolarAteEnunciado) {
            const { fila } = estado.simulado;
            const alvo = Math.max(0, Math.min(fila.length - 1, indice));
            if (alvo === estado.simulado.indice) return;
            estado.simulado.indice = alvo;
            renderizarPaleta();
            renderizarQuestao();

            // A paleta fica abaixo do cartão: ao escolher uma questão por ela, garante que o
            // enunciado apareça na tela (essencial no celular).
            if (rolarAteEnunciado) rolarParaElemento(el.enunciado);
        }

        function proximaQuestao() {
            const { fila, indice } = estado.simulado;
            if (indice < fila.length - 1) irParaQuestao(indice + 1, false);
        }

        function questaoAnterior() {
            const { indice } = estado.simulado;
            if (indice > 0) irParaQuestao(indice - 1, false);
        }

        function pedirFinalizacao() {
            const { fila, respostas } = estado.simulado;
            const brancos = respostas.filter((r) => r === null).length;

            if (brancos === 0) {
                finalizar();
                return;
            }

            if (el.confirmarTexto) {
                el.confirmarTexto.textContent = brancos === 1
                    ? 'Você deixou 1 questão em branco. Questões em branco contam como erro no resultado. Deseja finalizar agora?'
                    : `Você deixou ${brancos} questões em branco. Questões em branco contam como erro no resultado. Deseja finalizar agora?`;
            }
            if (el.confirmar) el.confirmar.hidden = false;
            focar(el.confirmarSim);
        }

        function finalizar() {
            const { fila, respostas } = estado.simulado;
            if (!fila.length) return;

            limparTimer();
            const tempo = tempoDecorrido();

            const detalhes = fila.map((questao, i) => {
                const resposta = respostas[i];
                return {
                    id: questao.id,
                    disciplina: questao.disciplina,
                    enunciado: questao.enunciado,
                    alternativas: questao.alternativas.slice(),
                    correta: questao.correta,
                    explicacao: questao.explicacao || '',
                    resposta,
                    acertou: resposta === questao.correta
                };
            });

            const acertos = detalhes.filter((d) => d.acertou).length;
            const brancos = detalhes.filter((d) => d.resposta === null).length;
            const pct = Math.round((acertos / detalhes.length) * 100);

            const porDisciplina = ['LP', 'PS', 'CE']
                .filter((sigla) => detalhes.some((d) => d.disciplina === sigla))
                .map((sigla) => {
                    const itens = detalhes.filter((d) => d.disciplina === sigla);
                    return {
                        sigla,
                        nome: DISCIPLINAS[sigla].nome,
                        total: itens.length,
                        acertos: itens.filter((d) => d.acertou).length
                    };
                });

            const resultado = {
                data: new Date(),
                tempo,
                total: detalhes.length,
                acertos,
                erros: detalhes.length - acertos - brancos,
                brancos,
                pct,
                meta: Math.round(detalhes.length * (META_PERCENTUAL / 100)),
                porDisciplina,
                detalhes,
                filtro: estado.simulado.disciplina,
                corrigir: estado.simulado.corrigir
            };

            estado.simulado.resultado = resultado;
            estado.simulado.ultimoResultado = resultado;
            estado.simulado.tentativas += 1;
            estado.simulado.melhorPct = Math.max(estado.simulado.melhorPct, pct);

            mostrarTela('resultado');
            renderizarResultado(resultado);
            atualizarCartaoUltimo(resultado);
            habilitarExportacao(true);

            rolarParaElemento(el.resultado);
            focar($('#sim-result-title') || el.resultado);
        }

        function renderizarResultado(resultado) {
            if (el.anel) el.anel.style.setProperty('--pct', String(resultado.pct));
            if (el.pct) el.pct.textContent = resultado.pct + '%';
            if (el.acertos) el.acertos.textContent = String(resultado.acertos);
            if (el.totalResultado) el.totalResultado.textContent = String(resultado.total);

            let mensagem = '';
            let cor = '';
            if (resultado.pct >= 80) {
                mensagem = 'Desempenho forte. Mantenha o ritmo e revise apenas os pontos que errou.';
                cor = 'var(--success)';
            } else if (resultado.pct >= META_PERCENTUAL) {
                mensagem = 'Você atingiu a meta de 60%. Agora é ajustar as disciplinas com menor aproveitamento.';
                cor = 'var(--success)';
            } else if (resultado.pct >= 40) {
                mensagem = 'Base em construção. Priorize as disciplinas com menor aproveitamento e refaça o simulado.';
                cor = 'var(--accent-dark)';
            } else {
                mensagem = 'Hora de reforçar o conteúdo. Comece pelos tópicos das questões que errou.';
                cor = 'var(--danger)';
            }

            if (el.mensagem) {
                el.mensagem.textContent = mensagem;
                el.mensagem.style.color = cor;
            }

            if (el.subtitulo) {
                el.subtitulo.textContent = `Meta de ${META_PERCENTUAL}% (${resultado.meta} acertos) · Tempo: ${formatarTempo(resultado.tempo)} · ${resultado.brancos} em branco · ${pluralizar(resultado.erros, 'erro', 'erros')}`;
            }

            if (el.breakdown) {
                el.breakdown.innerHTML = '';
                resultado.porDisciplina.forEach((item) => {
                    const linha = document.createElement('div');
                    linha.className = 'bd-row';

                    const rotulo = document.createElement('span');
                    rotulo.className = 'bd-row__label';
                    const marca = document.createElement('i');
                    marca.className = item.sigla.toLowerCase();
                    rotulo.append(marca, document.createTextNode(DISCIPLINAS[item.sigla].curto));

                    const barra = document.createElement('span');
                    barra.className = 'bd-row__bar';
                    const preenchimento = document.createElement('span');
                    const pctItem = item.total ? Math.round((item.acertos / item.total) * 100) : 0;
                    preenchimento.style.width = pctItem + '%';
                    barra.appendChild(preenchimento);

                    const valor = document.createElement('span');
                    valor.className = 'bd-row__value';
                    valor.textContent = `${item.acertos}/${item.total} (${pctItem}%)`;

                    linha.append(rotulo, barra, valor);
                    el.breakdown.appendChild(linha);
                });
            }

            if (el.revisao) {
                el.revisao.innerHTML = '';
                resultado.detalhes.forEach((detalhe, i) => {
                    el.revisao.appendChild(criarRevisaoItem(detalhe, i));
                });
            }

            if (el.revisaoContagem) {
                el.revisaoContagem.textContent = `${resultado.total} questões`;
            }
        }

        function criarRevisaoItem(detalhe, indice) {
            const item = document.createElement('div');
            item.className = 'review-item ' + (detalhe.resposta === null
                ? 'is-blank'
                : (detalhe.acertou ? 'is-ok' : 'is-err'));

            const cabecalho = document.createElement('div');
            cabecalho.className = 'review-item__head';

            const numero = document.createElement('span');
            numero.textContent = `Questão ${indice + 1} · ${detalhe.id || '—'} · ${DISCIPLINAS[detalhe.disciplina] ? DISCIPLINAS[detalhe.disciplina].nome : 'Geral'}`;

            const situacao = document.createElement('span');
            const classe = detalhe.resposta === null ? 'blank' : (detalhe.acertou ? 'ok' : 'err');
            situacao.className = 'review-item__status ' + classe;
            situacao.appendChild(criarIcone(detalhe.resposta === null ? 'i-info' : (detalhe.acertou ? 'i-check' : 'i-x')));
            const rotuloSituacao = document.createElement('span');
            rotuloSituacao.textContent = detalhe.resposta === null ? 'Em branco' : (detalhe.acertou ? 'Acertou' : 'Errou');
            situacao.appendChild(rotuloSituacao);

            cabecalho.append(numero, situacao);

            const enunciado = document.createElement('p');
            enunciado.className = 'review-item__q';
            enunciado.textContent = detalhe.enunciado;

            const opcoes = document.createElement('div');
            opcoes.className = 'review-item__opts';

            detalhe.alternativas.forEach((alternativa, i) => {
                const linha = document.createElement('div');
                linha.className = 'review-opt';
                if (i === detalhe.correta) linha.classList.add('is-correct');
                if (detalhe.resposta === i && !detalhe.acertou) linha.classList.add('is-picked-wrong');

                const letra = document.createElement('span');
                letra.className = 'review-opt__letter';
                letra.textContent = LETRAS[i] || String(i + 1);

                const texto = document.createElement('span');
                texto.textContent = alternativa;

                linha.append(letra, texto);
                opcoes.appendChild(linha);
            });

            item.append(cabecalho, enunciado, opcoes);

            if (detalhe.explicacao) {
                const explicacao = document.createElement('p');
                explicacao.className = 'review-item__expl';
                const forte = document.createElement('strong');
                forte.textContent = 'Comentário: ';
                explicacao.append(forte, document.createTextNode(detalhe.explicacao));
                item.appendChild(explicacao);
            }

            return item;
        }

        function atualizarCartaoUltimo(resultado) {
            if (el.ultimoMeta) {
                el.ultimoMeta.textContent = `Último simulado: ${resultado.acertos} de ${resultado.total} acertos (${resultado.pct}%) — meta de ${resultado.meta}.`;
            }
            if (el.ultimoData) {
                const tentativas = estado.simulado.tentativas;
                el.ultimoData.hidden = false;
                el.ultimoData.textContent = `Concluído em ${formatarDataHora(resultado.data)} · ${pluralizar(tentativas, 'simulado', 'simulados')} nesta sessão · melhor aproveitamento: ${estado.simulado.melhorPct}%.`;
            }
        }

        function habilitarExportacao(habilitada) {
            $$('[data-export]').forEach((botao) => {
                botao.disabled = !habilitada;
            });
        }

        /* ---------- Exportação ---------- */
        function resultadoParaExportar() {
            return estado.simulado.resultado || estado.simulado.ultimoResultado;
        }

        function descreverFiltro(filtro) {
            if (filtro === 'todas') return 'Todas as disciplinas';
            return (DISCIPLINAS[filtro] && DISCIPLINAS[filtro].nome) || filtro;
        }

        function pctDisciplina(item) {
            return item.total ? Math.round((item.acertos / item.total) * 100) : 0;
        }

        function corDisciplina(sigla) {
            if (sigla === 'LP') return '#0f766e';
            if (sigla === 'PS') return '#1d4ed8';
            return '#7c2d12';
        }

        function destaquesDesempenho(resultado) {
            const comQuestoes = resultado.porDisciplina.filter((d) => d.total > 0);
            if (!comQuestoes.length) return null;
            const ordenado = comQuestoes.slice().sort((a, b) => pctDisciplina(b) - pctDisciplina(a));
            const melhor = ordenado[0];
            const pior = ordenado[ordenado.length - 1];
            return {
                melhor,
                pior,
                pctMelhor: pctDisciplina(melhor),
                pctPior: pctDisciplina(pior),
                unica: comQuestoes.length === 1
            };
        }

        function gerarGraficoBarras(resultado) {
            const largura = 440;
            const alturaLinha = 38;
            const margemEsq = 150;
            const areaBarra = 218;
            const altura = resultado.porDisciplina.length * alturaLinha + 6;
            const partes = [];
            partes.push(`<svg viewBox="0 0 ${largura} ${altura}" role="img" aria-label="Aproveitamento por disciplina" xmlns="http://www.w3.org/2000/svg">`);
            resultado.porDisciplina.forEach((item, i) => {
                const y = 6 + i * alturaLinha;
                const pct = pctDisciplina(item);
                const larguraBarra = Math.max(3, Math.round((areaBarra * pct) / 100));
                const cor = corDisciplina(item.sigla);
                partes.push(`<text x="0" y="${y + 14}" font-family="Arial, sans-serif" font-size="9.5" fill="#0a2427" font-weight="600">${escaparHTML(item.nome)}</text>`);
                partes.push(`<rect x="${margemEsq}" y="${y + 4}" width="${areaBarra}" height="15" rx="7.5" fill="#e7f0ee"/>`);
                partes.push(`<rect x="${margemEsq}" y="${y + 4}" width="${larguraBarra}" height="15" rx="7.5" fill="${cor}"/>`);
                partes.push(`<text x="${margemEsq + areaBarra + 10}" y="${y + 14}" font-family="Arial, sans-serif" font-size="10" font-weight="700" fill="#0a2427">${pct}%</text>`);
                partes.push(`<text x="${margemEsq + areaBarra + 10}" y="${y + 27}" font-family="Arial, sans-serif" font-size="8" fill="#55706f">${item.acertos}/${item.total}</text>`);
            });
            partes.push('</svg>');
            return partes.join('');
        }

        function gerarGraficoDonut(resultado) {
            const total = resultado.total || 1;
            const raio = 42;
            const circunferencia = 2 * Math.PI * raio;
            const fatias = [
                { valor: resultado.acertos, cor: '#0f766e' },
                { valor: resultado.erros, cor: '#b91c1c' },
                { valor: resultado.brancos, cor: '#94a3b8' }
            ];
            let deslocamento = 0;
            const segmentos = fatias.map((fatia) => {
                if (fatia.valor <= 0) return '';
                const comprimento = (fatia.valor / total) * circunferencia;
                const trecho = `<circle cx="60" cy="60" r="${raio}" fill="none" stroke="${fatia.cor}" stroke-width="16" stroke-dasharray="${comprimento.toFixed(2)} ${(circunferencia - comprimento).toFixed(2)}" stroke-dashoffset="${(-deslocamento).toFixed(2)}" transform="rotate(-90 60 60)"/>`;
                deslocamento += comprimento;
                return trecho;
            }).join('');
            return `<svg viewBox="0 0 120 120" role="img" aria-label="Acertos, erros e questões em branco" xmlns="http://www.w3.org/2000/svg">
                <circle cx="60" cy="60" r="${raio}" fill="none" stroke="#e7f0ee" stroke-width="16"/>
                ${segmentos}
                <text x="60" y="59" text-anchor="middle" font-family="Arial, sans-serif" font-size="17" font-weight="800" fill="#0a2427">${resultado.pct}%</text>
                <text x="60" y="72" text-anchor="middle" font-family="Arial, sans-serif" font-size="7" fill="#55706f">ACERTOS</text>
            </svg>`;
        }

        function legendaDonut(resultado) {
            return [
                { rotulo: 'Acertos', valor: resultado.acertos, cor: '#0f766e' },
                { rotulo: 'Erros', valor: resultado.erros, cor: '#b91c1c' },
                { rotulo: 'Em branco', valor: resultado.brancos, cor: '#94a3b8' }
            ].map((item) => `<li><i style="background:${item.cor}"></i><span>${item.rotulo}: ${item.valor}</span></li>`).join('');
        }

        function linhasDestaques(resultado) {
            const destaques = destaquesDesempenho(resultado);
            if (!destaques) return [];
            if (destaques.unica) {
                return [`Simulado focado em ${escaparHTML(destaques.melhor.nome)} (${destaques.pctMelhor}% de aproveitamento). Para comparar áreas, faça um simulado com todas as disciplinas.`];
            }
            const linhas = [
                `<strong>Ponto forte:</strong> ${escaparHTML(destaques.melhor.nome)} — ${destaques.pctMelhor}% de aproveitamento.`,
                `<strong>Prioridade de estudo:</strong> ${escaparHTML(destaques.pior.nome)} — ${destaques.pctPior}% de aproveitamento.`
            ];
            if (destaques.pctPior < 60) {
                linhas.push(`A área com menor aproveitamento está abaixo da meta de 60%. Reforce esse bloco antes do próximo simulado.`);
            }
            return linhas;
        }

        function nomeBase(resultado) {
            return `simulado-enfermeira-jandira-${carimboArquivo(resultado.data)}`;
        }

        function baixarArquivo(nome, tipo, conteudo) {
            const blob = new Blob([conteudo], { type: tipo });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = nome;
            link.rel = 'noopener';
            document.body.appendChild(link);
            link.click();
            window.setTimeout(() => {
                URL.revokeObjectURL(url);
                link.remove();
            }, 1500);
        }

        function gerarTexto(resultado) {
            const linhas = [];
            const push = (...args) => linhas.push(...args);

            push('============================================================');
            push('SIMULADO — ENFERMEIRA DO SISTEMA MUNICIPAL DE SAÚDE');
            push('Prefeitura de Jandira/SP · Concurso 03/2026 (VUNESP)');
            push('============================================================');
            push('');
            push(`Data do simulado: ${formatarDataHora(resultado.data)}`);
            push(`Filtro: ${descreverFiltro(resultado.filtro)}`);
            push(`Correção: ${resultado.corrigir ? 'imediata (modo estudo)' : 'somente ao final (modo prova)'}`);
            push(`Tempo: ${formatarTempo(resultado.tempo)}`);
            push('');
            push('------------------------------------------------------------');
            push('RESULTADO');
            push('------------------------------------------------------------');
            push(`Acertos: ${resultado.acertos} de ${resultado.total} (${resultado.pct}%)`);
            push(`Erros: ${resultado.erros}`);
            push(`Em branco: ${resultado.brancos}`);
            push(`Meta de referência (60%): ${resultado.meta} acertos`);
            push('');
            push('DESEMPENHO POR DISCIPLINA');
            resultado.porDisciplina.forEach((item) => {
                push(`- ${item.nome}: ${item.acertos}/${item.total} (${pctDisciplina(item)}%)`);
            });
            push('');
            const destaquesTxt = destaquesDesempenho(resultado);
            if (destaquesTxt) {
                push('PONTOS FORTES E A REFORÇAR');
                if (destaquesTxt.unica) {
                    push(`- Simulado focado em ${destaquesTxt.melhor.nome}: ${destaquesTxt.pctMelhor}% de aproveitamento.`);
                } else {
                    push(`- Ponto forte: ${destaquesTxt.melhor.nome} (${destaquesTxt.pctMelhor}%)`);
                    push(`- Prioridade de estudo: ${destaquesTxt.pior.nome} (${destaquesTxt.pctPior}%)`);
                }
                push('');
            }
            push('------------------------------------------------------------');
            push('CORREÇÃO COMENTADA');
            push('------------------------------------------------------------');

            resultado.detalhes.forEach((detalhe, i) => {
                push('');
                push(`Questão ${i + 1} · ${detalhe.id || '—'} · ${textoDisc(detalhe)}`);
                push(`Enunciado: ${detalhe.enunciado}`);
                detalhe.alternativas.forEach((alternativa, j) => {
                    push(`  ${LETRAS[j] || j + 1}) ${alternativa}`);
                });
                push(`Sua resposta: ${detalhe.resposta === null ? 'EM BRANCO' : `${LETRAS[detalhe.resposta]}) ${detalhe.alternativas[detalhe.resposta]}`}`);
                push(`Resposta correta: ${LETRAS[detalhe.correta]}) ${detalhe.alternativas[detalhe.correta]}`);
                push(`Situação: ${detalhe.resposta === null ? 'EM BRANCO' : (detalhe.acertou ? 'ACERTOU' : 'ERROU')}`);
                if (detalhe.explicacao) push(`Comentário: ${detalhe.explicacao}`);
            });

            push('');
            push('============================================================');
            push('Relatório gerado no navegador. O site não salva e não envia');
            push('nenhuma informação. Guarde este arquivo antes de fechar a aba.');
            push('============================================================');
            push('');

            return linhas.join('\n');
        }

        function celulaCSV(valor) {
            return '"' + String(valor === null || valor === undefined ? '' : valor).replace(/"/g, '""') + '"';
        }

        function gerarCSV(resultado) {
            const linhas = [];
            linhas.push([
                'Questao', 'ID', 'Disciplina', 'Enunciado', 'SuaResposta', 'RespostaCorreta',
                'Situacao', 'Comentario'
            ].map(celulaCSV).join(';'));

            resultado.detalhes.forEach((detalhe, i) => {
                const situacao = detalhe.resposta === null ? 'Em branco' : (detalhe.acertou ? 'Acertou' : 'Errou');
                linhas.push([
                    i + 1,
                    detalhe.id || '',
                    textoDisc(detalhe),
                    detalhe.enunciado,
                    detalhe.resposta === null ? 'Em branco' : `${LETRAS[detalhe.resposta]}) ${detalhe.alternativas[detalhe.resposta]}`,
                    `${LETRAS[detalhe.correta]}) ${detalhe.alternativas[detalhe.correta]}`,
                    situacao,
                    detalhe.explicacao || ''
                ].map(celulaCSV).join(';'));
            });

            return '\uFEFF' + linhas.join('\r\n');
        }

        function gerarHTMLImpressao(resultado) {
            const partes = [];
            const pctDisc = (item) => (item.total ? Math.round((item.acertos / item.total) * 100) : 0);

            partes.push('<div class="print-report">');
            partes.push('<header>');
            partes.push('<h1>Simulado — Enfermeira SMS · Jandira/SP</h1>');
            partes.push(`<p class="print-sub">Concurso 03/2026 (VUNESP) · Relatório gerado em ${escaparHTML(formatarDataHora(resultado.data))}</p>`);
            partes.push('</header>');

            partes.push('<div class="print-summary">');
            partes.push(`<span><strong>Acertos:</strong> ${resultado.acertos} de ${resultado.total} (${resultado.pct}%)</span>`);
            partes.push(`<span><strong>Erros:</strong> ${resultado.erros}</span>`);
            partes.push(`<span><strong>Em branco:</strong> ${resultado.brancos}</span>`);
            partes.push(`<span><strong>Tempo:</strong> ${escaparHTML(formatarTempo(resultado.tempo))}</span>`);
            partes.push(`<span><strong>Meta (60%):</strong> ${resultado.meta} acertos</span>`);
            partes.push('</div>');

            partes.push(`<p><strong>Filtro:</strong> ${escaparHTML(descreverFiltro(resultado.filtro))} · <strong>Modo:</strong> ${resultado.corrigir ? 'estudo (correção imediata)' : 'prova (correção ao final)'}</p>`);

            partes.push('<h2>Desempenho visual</h2>');
            partes.push('<div class="print-charts">');
            partes.push('<div class="print-chart"><h3>Aproveitamento por disciplina</h3>' + gerarGraficoBarras(resultado) + '</div>');
            partes.push('<div class="print-chart"><h3>Acertos, erros e brancos</h3><div class="print-donut">' + gerarGraficoDonut(resultado) + '<ul class="print-legend">' + legendaDonut(resultado) + '</ul></div></div>');
            partes.push('</div>');
            const destaques = linhasDestaques(resultado);
            if (destaques.length) {
                partes.push('<div class="print-insight">' + destaques.map((linha) => `<p>${linha}</p>`).join('') + '<p class="print-insight-note">Gráficos calculados a partir das ' + resultado.total + ' questões deste simulado.</p></div>');
            }

            partes.push('<h2>Desempenho por disciplina</h2>');
            partes.push('<table class="print-table"><thead><tr><th>Disciplina</th><th>Acertos</th><th>Aproveitamento</th></tr></thead><tbody>');
            resultado.porDisciplina.forEach((item) => {
                partes.push(`<tr><td>${escaparHTML(item.nome)}</td><td>${item.acertos} de ${item.total}</td><td>${pctDisc(item)}%</td></tr>`);
            });
            partes.push('</tbody></table>');

            partes.push('<h2>Correção comentada</h2>');
            resultado.detalhes.forEach((detalhe, i) => {
                const situacao = detalhe.resposta === null ? 'Em branco' : (detalhe.acertou ? 'Acertou' : 'Errou');
                const classe = detalhe.resposta === null ? '' : (detalhe.acertou ? 'ok' : 'err');
                partes.push('<div class="print-q">');
                partes.push(`<div class="print-q-head"><span>Questão ${i + 1} · ${escaparHTML(detalhe.id || '—')} · ${escaparHTML(textoDisc(detalhe))}</span><span class="${classe}">${situacao}</span></div>`);
                partes.push(`<div class="print-q-text">${escaparHTML(detalhe.enunciado)}</div>`);
                detalhe.alternativas.forEach((alternativa, j) => {
                    const correta = j === detalhe.correta;
                    const escolhida = detalhe.resposta === j;
                    const marca = correta ? 'ok' : (escolhida ? 'err' : '');
                    const prefixo = correta ? 'Correta' : (escolhida ? 'Sua resposta' : 'Alternativa');
                    partes.push(`<div class="print-q-line ${marca}">${prefixo}: ${escaparHTML(LETRAS[j] || j + 1)}) ${escaparHTML(alternativa)}</div>`);
                });
                if (detalhe.explicacao) {
                    partes.push(`<div class="expl"><strong>Comentário:</strong> ${escaparHTML(detalhe.explicacao)}</div>`);
                }
                partes.push('</div>');
            });

            partes.push('<footer>Relatório gerado no navegador. O site não salva e não envia nenhuma informação. Guarde este arquivo antes de fechar a aba.</footer>');
            partes.push('</div>');

            return partes.join('');
        }

        function imprimirResultado(resultado) {
            imprimirHTML(gerarHTMLImpressao(resultado));
        }

        function dadosRelatorioPDF(resultado) {
            const data = resultado.data instanceof Date ? resultado.data : new Date();
            const destaques = linhasDestaques(resultado).map((linha) => linha.replace(/<[^>]+>/g, ''));
            return {
                subtitulo: 'Enfermeira SMS · Jandira/SP · Concurso 03/2026 (VUNESP)',
                geradoEm: formatarDataHora(data),
                filtro: descreverFiltro(resultado.filtro),
                modo: resultado.corrigir ? 'estudo (correção imediata)' : 'prova (correção ao final)',
                tempo: formatarTempo(resultado.tempo),
                total: resultado.total,
                acertos: resultado.acertos,
                erros: resultado.erros,
                brancos: resultado.brancos,
                pct: resultado.pct,
                meta: resultado.meta,
                disciplinas: resultado.porDisciplina.map((item) => ({
                    nome: item.nome,
                    sigla: item.sigla,
                    acertos: item.acertos,
                    total: item.total,
                    pct: pctDisciplina(item),
                    cor: CORES_DISCIPLINAS_PDF[item.sigla] || CORES_DISCIPLINAS_PDF.LP
                })),
                destaques,
                questoes: resultado.detalhes.map((detalhe, indice) => ({
                    numero: indice + 1,
                    id: detalhe.id || '',
                    disciplina: textoDisc(detalhe),
                    enunciado: detalhe.enunciado,
                    alternativas: detalhe.alternativas,
                    correta: detalhe.correta,
                    resposta: detalhe.resposta,
                    acertou: detalhe.acertou,
                    explicacao: detalhe.explicacao || ''
                })),
                arquivo: `relatorio-simulado-enfermeira-${window.GeradorPDF.carimbo(data)}.pdf`
            };
        }

        function exportar(tipo) {
            const resultado = resultadoParaExportar();
            if (!resultado) return;

            if (tipo === 'txt') {
                baixarArquivo(nomeBase(resultado) + '.txt', 'text/plain;charset=utf-8', gerarTexto(resultado));
            } else if (tipo === 'csv') {
                baixarArquivo(nomeBase(resultado) + '.csv', 'text/csv;charset=utf-8', gerarCSV(resultado));
            } else if (tipo === 'pdf') {
                const temGerador = window.GeradorPDF && window.GeradorPDF.disponivel();
                const gerou = temGerador && window.GeradorPDF.relatorio(dadosRelatorioPDF(resultado));
                if (!gerou) imprimirResultado(resultado);
            }
        }

        if (el.alternativas) {
            el.alternativas.addEventListener('keydown', (evento) => {
                const teclas = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
                if (!teclas.includes(evento.key)) return;
                const opcoes = $$('.option', el.alternativas);
                const indice = opcoes.indexOf(document.activeElement);
                if (indice < 0) return;
                evento.preventDefault();
                let alvo = indice;
                if (evento.key === 'ArrowDown' || evento.key === 'ArrowRight') {
                    alvo = (indice + 1) % opcoes.length;
                } else if (evento.key === 'ArrowUp' || evento.key === 'ArrowLeft') {
                    alvo = (indice - 1 + opcoes.length) % opcoes.length;
                } else if (evento.key === 'Home') {
                    alvo = 0;
                } else {
                    alvo = opcoes.length - 1;
                }
                opcoes[alvo].focus();
            });
        }

        document.addEventListener('click', (evento) => {
            const botao = evento.target.closest('[data-export]');
            if (!botao || botao.disabled) return;
            exportar(botao.dataset.export);
        });

        /* ---------- Controles gerais ---------- */
        if (el.iniciar) el.iniciar.addEventListener('click', iniciarSimulado);

        if (el.anterior) el.anterior.addEventListener('click', questaoAnterior);
        if (el.proxima) el.proxima.addEventListener('click', proximaQuestao);
        if (el.finalizar) el.finalizar.addEventListener('click', pedirFinalizacao);

        if (el.confirmarSim) {
            el.confirmarSim.addEventListener('click', () => {
                el.confirmar.hidden = true;
                finalizar();
            });
        }

        if (el.confirmarNao) {
            el.confirmarNao.addEventListener('click', () => {
                el.confirmar.hidden = true;
                focar(el.enunciado);
            });
        }

        if (el.refazer) {
            el.refazer.addEventListener('click', () => {
                estado.simulado.resultado = null;
                iniciarSimulado();
            });
        }

        if (el.ultimoAbrir) {
            el.ultimoAbrir.addEventListener('click', () => {
                const resultado = estado.simulado.ultimoResultado;
                if (!resultado) return;
                estado.simulado.resultado = resultado;
                mostrarTela('resultado');
                renderizarResultado(resultado);
                habilitarExportacao(true);
                rolarParaElemento(el.resultado);
                focar($('#sim-result-title') || el.resultado);
            });
        }

        if (el.novo) {
            el.novo.addEventListener('click', () => {
                estado.simulado.resultado = null;
                mostrarTela('setup');
                atualizarInfoBanco();
                rolarParaElemento(el.setup);
                focar(el.setup);
            });
        }

        document.addEventListener('keydown', (evento) => {
            if (evento.key !== 'Escape') return;
            if (el.confirmar && !el.confirmar.hidden) {
                el.confirmar.hidden = true;
                focar(el.enunciado);
            }
        });

        habilitarExportacao(false);
        mostrarTela('setup');
        atualizarInfoBanco();
    }

    /* ============================================================
       INSTALAÇÃO NO CELULAR (PWA)
       ============================================================ */
    function iniciarInstalacao() {
        const banner = $('#install-banner');
        const titulo = $('#install-title');
        const descricao = $('#install-desc');
        const aceitar = $('#install-accept');
        const fechar = $('#install-close');
        const botoes = $$('[data-instalar]');

        let eventoPrompt = null;
        let dispensado = false;

        const protocoloValido = location.protocol === 'https:'
            || location.hostname === 'localhost'
            || location.hostname === '127.0.0.1';
        const emApp = () => {
            const porMedia = typeof window.matchMedia === 'function'
                && window.matchMedia('(display-mode: standalone)').matches;
            return porMedia || window.navigator.standalone === true;
        };
        const ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
            || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        // O aviso automático é voltado ao celular; no desktop o botão do rodapé continua disponível.
        const alvoMobile = (typeof window.matchMedia === 'function'
            && window.matchMedia('(max-width: 820px)').matches) || 'ontouchstart' in window;

        function esconderBanner() {
            if (banner) banner.hidden = true;
        }

        function mostrarBanner() {
            if (!banner || dispensado || emApp()) return;
            banner.hidden = false;
        }

        function mostrarInstrucoes() {
            if (titulo) titulo.textContent = ehIOS ? 'Adicione à Tela de Início' : 'Adicione à tela inicial';
            if (descricao) {
                descricao.innerHTML = ehIOS
                    ? 'No Safari, toque em <strong>Compartilhar</strong> e escolha <strong>Adicionar à Tela de Início</strong>.'
                    : 'Abra o menu do navegador e escolha <strong>Adicionar à tela inicial</strong> (ou “Instalar app”).';
            }
            if (aceitar) aceitar.hidden = true;
            mostrarBanner();
        }

        function restaurarBanner() {
            if (titulo) titulo.textContent = 'Instale o site no seu celular';
            if (descricao) descricao.textContent = 'Adicione à tela de início e abra com um toque, como um app — sem procurar no navegador.';
            if (aceitar) aceitar.hidden = false;
        }

        async function acionarInstalacao() {
            if (emApp()) {
                esconderBanner();
                return;
            }
            dispensado = false;
            if (eventoPrompt) {
                eventoPrompt.prompt();
                const escolha = await eventoPrompt.userChoice;
                eventoPrompt = null;
                esconderBanner();
                if (escolha && escolha.outcome === 'dismissed') restaurarBanner();
                return;
            }
            mostrarInstrucoes();
        }

        window.addEventListener('beforeinstallprompt', (evento) => {
            evento.preventDefault();
            eventoPrompt = evento;
            dispensado = false;
            restaurarBanner();
            if (alvoMobile) mostrarBanner();
        });

        window.addEventListener('appinstalled', () => {
            esconderBanner();
            botoes.forEach((botao) => { botao.hidden = true; });
        });

        if (aceitar) aceitar.addEventListener('click', acionarInstalacao);
        if (fechar) {
            fechar.addEventListener('click', () => {
                dispensado = true;
                esconderBanner();
            });
        }
        botoes.forEach((botao) => botao.addEventListener('click', acionarInstalacao));

        if (!protocoloValido) {
            botoes.forEach((botao) => { botao.hidden = true; });
            return;
        }

        if (emApp()) {
            botoes.forEach((botao) => { botao.hidden = true; });
            return;
        }

        if (alvoMobile) window.setTimeout(mostrarBanner, 4000);

        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('./sw.js').catch(() => {
                // Sem service worker (ex.: ambiente local sem HTTPS) o site segue funcionando normalmente.
            });
        }
    }

    /* ============================================================
       INICIALIZAÇÃO
       ============================================================ */
    function iniciar() {
        iniciarNavegacao();
        iniciarConteudo();
        iniciarRoteiros();
        iniciarAudio();
        iniciarSimulado();
        iniciarInstalacao();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciar);
    } else {
        iniciar();
    }
})();
