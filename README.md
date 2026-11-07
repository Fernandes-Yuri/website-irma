# 🏥 Site de Estudos — Enfermeira SMS Jandira/SP

Site estático de estudos para o cargo de **Enfermeira do Sistema Municipal de Saúde** do Concurso Público **03/2026** da Prefeitura Municipal de Jandira/SP (Banca: Fundação VUNESP, código PJAN2603).

Não precisa de servidor, build, instalação ou conexão com a internet: é só abrir o `index.html` no navegador.

---

## 🔒 Privacidade por projeto

Este site foi feito para **não guardar nada**:

- **Sem banco de dados** e sem API — não existe backend.
- **Sem login, cadastro ou cookies.**
- **Sem localStorage / sessionStorage** — nenhuma resposta é persistida no navegador.
- **Sem analytics, pixels ou scripts de terceiros** — todas as fontes, ícones e estilos são locais ou nativos do sistema.
- **Sem requisições externas** — o áudio, os PDFs e o gerador de PDF usam apenas arquivos da própria pasta.
- **Sem dados pessoais em cache.** O site pode ser instalado como app (PWA); nesse caso o navegador guarda apenas os arquivos estáticos para abrir offline. Respostas, placar e roteiros não são armazenados.

Tudo o que a visitante faz (responder o simulado, gerar roteiros) existe **apenas na memória da aba** e desaparece ao fechá-la. Por isso a exportação do resultado é sempre oferecida: ela é a única forma de guardar algo.

---

## 📁 Estrutura

```
.
├── index.html              # Página única (HTML semântico, conteúdo em pt-BR)
├── css/
│   └── style.css           # Design system (tokens, componentes, responsivo, print)
├── js/
│   ├── questoes.js         # Banco de 50 questões (15 LP, 10 PS, 25 CE)
│   ├── script.js           # Simulado, exportação, áudio, acordeões, navegação, instalação
│   ├── pdf.js              # Gerador de PDF local (relatório e roteiros)
│   └── vendor/
│       ├── jspdf.umd.min.js
│       └── jspdf.LICENSE.txt
├── assets/
│   ├── audio_francisca.mp3  # Narração — voz Francisca (≈ 9 min, 3,2 MB)
│   ├── audio_thalita.mp3    # Narração — voz Talita (≈ 6 min, 2,1 MB)
│   └── icons/               # Ícones do app (192, 512, maskable e Apple)
├── pdfs/
│   ├── Edital_03_2026_VUNESP.pdf  # Edital vigente (85 páginas)
│   └── Edital_001_2023.pdf        # Edital da última prova (70 páginas)
├── manifest.json     # Manifesto do app (PWA)
├── sw.js                    # Service worker: arquivos em cache para abrir offline
└── README.md
```

---

## 🚀 Como usar

1. Abra o `index.html` em qualquer navegador moderno (Chrome, Firefox, Edge, Safari).
2. Funciona por **duplo clique** (protocolo `file://`) — não é necessário servidor.
3. Se quiser publicar, basta enviar o conteúdo deste repositório para GitHub Pages, Netlify, Vercel ou qualquer hospedagem estática.
4. No celular, o site pode ser **instalado na tela de início** (PWA): aparece um aviso para adicionar o atalho. A instalação e o modo offline exigem **HTTPS** (GitHub Pages funciona).

> O áudio tem duas narrações: `assets/audio_francisca.mp3` e `assets/audio_thalita.mp3`. A troca é feita no player, sem sair da página.
> Para trocar os PDFs, mantenha os nomes de arquivo usados no `index.html` ou ajuste os links.

---

## 🔗 Atalhos do Vercel

O arquivo `vercel.json` cria rotas curtas e estáveis (sem banco de dados, só redirects):

| Atalho | Vai para |
|--------|----------|
| `/enfermeira`, `/enf`, `/app` | página inicial |
| `/simulado` | seção do simulado |
| `/podcast`, `/audio` | player do podcast |
| `/conteudo`, `/roteiros` | conteúdo programático / roteiros |
| `/prova` | histórico da prova de 2023 |
| `/privacidade` | seção de privacidade |
| `/edital` | Edital 03/2026 em PDF |
| `/edital-2023` | Edital 001/2023 em PDF |

Exemplo: `https://website-irma-indol.vercel.app/enfermeira`.

> Para um link ainda menor (`enfermeira-aprova.vercel.app`), renomeie o projeto no painel do Vercel. Para `enfermeira.aprova.com.br` (ou similar), é necessário ter um domínio próprio e adicioná-lo em **Vercel → Project → Settings → Domains**. Redirects internos continuam funcionando em qualquer domínio.

---

## 🎯 O que o site tem

| Seção | Conteúdo |
|-------|----------|
| **Início** | Ficha do concurso: banca, 46 vagas, remuneração total, jornada, requisito, inscrições e taxa |
| **Podcast** | Player em destaque, logo abaixo do topo, com visual de rádio, VU, duas vozes selecionáveis, ±15 s, velocidade, volume e roteiro do episódio |
| **Instalação** | Aviso para adicionar o site à tela de início, botões no menu/rodapé e funcionamento offline após a primeira visita |
| **Aviso de privacidade** | Faixa fixa avisando que nada é salvo e que não há banco de dados |
| **Concurso** | Resumo em números, o cargo em 4 pontos, composição da remuneração e benefícios, e o que **não** faz parte da prova |
| **Conteúdo programático** | 49 tópicos do Anexo II em 3 acordeões, com roteiros de estudo em PDF por bloco e completos |
| **Prova 2023** | Notas da classificação final, cenários de corte para 2027, os dois editais e links oficiais |
| **Simulado** | 50 questões, modos de estudo/prova, correção comentada, placar por disciplina e exportação com gráficos |
| **Privacidade** | Explicação detalhada do funcionamento sem armazenamento |

### Podcast e roteiros de estudo

- Duas narrações neurais (**Francisca** e **Talita**) no mesmo player; a escolha é feita por botões no painel.
- O roteiro do episódio fica disponível em `<details>`, para leitura e acessibilidade.
- Na seção de conteúdo, cada bloco tem um **roteiro de estudo em PDF** com ordem sugerida, pontos-chave, base legal, checklist e meta de acertos; há também o roteiro completo com plano de 4 semanas. O PDF é gerado no aparelho, na hora, e baixa direto.

### Simulado

- Banco de **50 questões** alinhadas ao Anexo II do edital, **5 alternativas** por questão.
- Escolha quantidade (**10, 20 ou 50**) e foco (**Todas, Língua Portuguesa, Política de Saúde, Enfermagem**).
- **Modo estudo** (corrige na hora, com comentário) ou **modo prova** (correção só no final, permite trocar respostas).
- Mapa de questões, navegação livre, contador de respondidas/em branco e cronômetro.
- Resultado com aproveitamento, nota por disciplina, meta de 60% e correção comentada completa.
- **Exportação sempre disponível**: `.txt` (relatório legível), `.csv` (planilha, compatível com Excel) e **PDF gerado no próprio navegador** — sem passar pela impressão e sem cabeçalho/rodapé do navegador.
- **O PDF sai com gráficos**: barras de aproveitamento por disciplina, barra de acertos/erros/em branco, destaque de ponto forte e prioridade de estudo. Os números de página ficam no rodapé.
- O último resultado permanece exportável e consultável enquanto a aba estiver aberta, mesmo depois de iniciar outro simulado (botão “Ver último resultado”).
- A impressão do relatório usa uma área dedicada; imprimir a página normalmente (Ctrl+P) também funciona, com estilos próprios.

---

## 📲 Instalação no celular (PWA)

- Ao abrir o site publicado em HTTPS, aparece um **aviso/notificação** para adicionar o atalho à tela de início.
- Há também um botão **“Instalar no celular”** no rodapé e no menu mobile.
- Android/Chrome usa o prompt nativo de instalação; iPhone/iPad mostra o caminho do Safari (Compartilhar → Adicionar à Tela de Início).
- Depois da primeira visita, o service worker guarda os arquivos do site para abrir mesmo sem internet. **Nenhum dado pessoal é guardado** — apenas HTML, CSS, JS, ícones e, quando usados, áudio/PDFs em cache.

---

## 📊 Dados do concurso usados no site (foco: Enfermeira SMS)

| Item | Detalhe |
|------|---------|
| **Banca** | Fundação VUNESP |
| **Código** | PJAN2603 (Edital 03/2026) |
| **Vagas** | 46 (44 ampla concorrência + 2 PCD) |
| **Taxa de inscrição** | R$ 115,00 |
| **Vencimento inicial** | R$ 3.358,17 |
| **Insalubridade** | 20% sobre o salário mínimo vigente (R$ 324,20 com o mínimo de R$ 1.621,00) |
| **Total estimado** | **R$ 3.682,37** (vencimento + insalubridade) |
| **Outros benefícios** | Cartão Alimentação (Lei 1.638/2007, alterada pela 2.225/2018) e Auxílio Transporte (Lei 1.775/2009) |
| **Regime** | Estatutário — Lei Municipal 152/1968 |
| **Jornada** | 30h semanais ou escala 12x36h (150h/mês) |
| **Requisito** | Ensino Superior em Enfermagem + registro no COREN (sem pós-graduação) |
| **Prova objetiva** | 21/02/2027 (prevista) |
| **Estrutura** | 50 questões, 5 alternativas: 15 LP + 10 Política de Saúde + 25 Específicos |
| **Duração** | 3 horas |
| **Inscrições** | 16/11/2026 a 04/01/2027 |
| **Prova prática / títulos** | Não há |

### Remuneração e benefícios

- **Vencimento inicial:** R$ 3.358,17 (edital 03/2026).
- **Adicional de insalubridade:** 20% sobre o salário mínimo vigente (Lei Municipal 919/1993). Com o mínimo de R$ 1.621,00 (referência de 2026), são R$ 324,20.
- **Total estimado:** R$ 3.682,37 — como o adicional incide sobre o mínimo vigente na nomeação, o total pode variar.
- **Cartão Alimentação:** previsto no edital, nos termos da Lei Municipal 1.638/2007, alterada pela 2.225/2018.
- **Auxílio Transporte:** previsto no edital, nos termos da Lei Municipal 1.775/2009.
- **Regime estatutário:** Lei Municipal 152/1968 (estabilidade e direitos do servidor).
- O edital **não detalha valores** do cartão alimentação nem do auxílio transporte; consulte as leis municipais e o portal da Prefeitura.

### Histórico (Concurso 001/2023, banca INDEPAC)

- Prova de 23/04/2023, **40 questões com 4 alternativas**.
- **1 vaga**, **7 pessoas classificadas**, nota de corte **80,00** e média **74,3**.
- O site trata o corte de 2023 como referência histórica, com cenários estimados para 2027 — nunca como promessa.

---

## 🧠 Sobre o banco de questões

O arquivo `js/questoes.js` expõe `window.BANCO_QUESTOES`, um array de 50 objetos no formato:

```js
{
  id: "CE-01",                  // LP-01..15 | PS-01..10 | CE-01..25
  disciplina: "CE",             // "LP" | "PS" | "CE"
  enunciado: "Texto da questão sem numeração.",
  alternativas: ["a", "b", "c", "d", "e"], // sempre 5, sem prefixo de letra
  correta: 2,                   // índice 0..4
  explicacao: "Justificativa curta e objetiva."
}
```

⚠️ As questões são **autorais**, elaboradas a partir do conteúdo programático do edital — não são questões oficiais da prova de 2023 (o caderno de provas não é público). O banco é **representativo**: cobre as frentes principais do Anexo II, mas não esgota todos os tópicos. O simulado serve para praticar formato e conteúdo.

Para adicionar questões, basta acrescentar objetos ao array e manter a distribuição por disciplina. O contador do site e o sorteio são automáticos.

---

## 🎨 Design e acessibilidade

- Design system com tokens CSS (`css/style.css`), paleta teal clínica + âmbar, tipografia do sistema (sem fontes externas).
- Ícones em sprite SVG inline (nenhuma dependência externa).
- Layout mobile-first e responsivo de 320 px a telas grandes, sem rolagem horizontal.
- HTML semântico, skip link, foco visível, ARIA nos componentes interativos, `prefers-reduced-motion` respeitado.
- Estilos de impressão dedicados: o relatório do simulado sai limpo em PDF (A4), sem menus ou distrações; e a página inteira também tem versão de impressão legível.
- Roteiro textual do episódio em `<details>`, atendendo a quem prefere ler ou usa leitor de tela.
- A faixa de privacidade, os avisos de não armazenamento e os botões de exportação são parte permanente da interface.

---

## 📄 Fontes

- **Edital 03/2026** (PJAN2603, Quadro da Saúde) — Fundação VUNESP, 85 páginas (arquivo local em `pdfs/`).
- **Concurso 001/2023** — edital completo (arquivo local em `pdfs/`); notas e corte vêm do Edital de Classificação Final I.
- **Benefícios:** Lei Municipal 1.638/2007 (alterada pela 2.225/2018), Lei Municipal 1.775/2009, Lei Municipal 919/1993 e Lei Municipal 152/1968, conforme citadas no edital.
- **Documentos oficiais:** página do concurso na VUNESP (vunesp.com.br/PJAN2603) e portal da Prefeitura de Jandira (portal.jandira.sp.gov.br).
- **Salário mínimo 2026:** R$ 1.621,00 — Decreto nº 12.797/2025.
- Conteúdo programático transcrito do Anexo II do edital 03/2026 e conferido com os arquivos-fonte da produção.

> Material de estudo independente, sem vínculo com a Prefeitura de Jandira ou com a VUNESP. O edital oficial e suas retificações prevalecem sempre.

---

## 🔧 Notas de manutenção

- **Não reintroduza** `localStorage`, cookies, analytics ou chamadas de rede: os textos de privacidade afirmam que o site não guarda nada. Qualquer backend novo exige revisar esses textos.
- **Apenas os dois editais são distribuídos localmente.** Gabaritos, classificação e retificações ficam nos canais oficiais (Prefeitura e VUNESP) — o site não os reproduz. Para adicionar um novo documento, coloque o PDF em `pdfs/` e atualize os cards.
- Link de PDFs deve continuar com `target="_blank"`: abrir o PDF na mesma aba encerraria a sessão do simulado (não há persistência).
- Os valores de remuneração usam o salário mínimo de **R$ 1.621,00** como referência. Se o mínimo mudar, atualize o total em `index.html` e no README.
- Os gráficos do relatório são SVG gerados em `js/script.js` (`gerarGraficoBarras`, `gerarGraficoDonut`); não dependem de bibliotecas.
- O modo de impressão (fallback e Ctrl+P) depende da classe `is-printing` no `<body>`; sem ela, o Ctrl+P imprime a página normalmente.
- A instalação como app exige HTTPS; em `file://` o aviso e os botões de instalação são ocultados automaticamente.
- Fontes visuais: `--primary`, `--accent`, `--radius`, `--shadow` etc. ficam no topo de `css/style.css`.
- O JavaScript não depende de bibliotecas, exceto **jsPDF vendorizado** (`js/vendor/jspdf.umd.min.js`, licença MIT em `jspdf.LICENSE.txt`) para gerar os PDFs localmente. Ordem de carregamento: jsPDF → `pdf.js` → `questoes.js` → `script.js` (todos com `defer`).
- O player de rádio usa os IDs `audio-el`, `audio-play`, `audio-seek` etc.; o visual fica em `.radio__*` no CSS. As vozes ficam em `js/script.js` (`vozes`) e nos botões `.radio__voice`.
- O PDF é gerado por `js/pdf.js` (`GeradorPDF.relatorio` e `GeradorPDF.roteiro`); se o jsPDF não carregar, o site cai no modo impressão como reserva.
- O PWA usa `manifest.json`, `icons/` e `sw.js`. Ao publicar uma atualização, o service worker busca HTML/JS/CSS na rede primeiro; o cache guarda áudio, PDFs e imagens.
- Os roteiros de estudo são gerados no navegador por `gerarHTMLRoteiro()` e impressos pela classe `is-printing`; o conteúdo fica em `ROTEIRO_DADOS` e `PLANO_SEMANAS`.

---

*Atualizado em novembro de 2026.*
