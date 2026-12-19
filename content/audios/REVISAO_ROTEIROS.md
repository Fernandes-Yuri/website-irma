# Caderno de Revisão Humana de Roteiros de Áudio

> **Regra:** nenhum áudio é sintetizado no AWS Polly nem publicado na EC2/PWA sem revisão humana explícita (`review_status: "approved"`) e fontes oficiais conferidas.

## 1. `ep-01-edital` — Panorama do Concurso 03/2026 (Edital VUNESP)
- **Status:** `approved` | **Tópico:** `Geral` | **Voz:** `Francisca`
- **Revisado por:** repositorio-original em 2026-11-07

### Referências oficiais declaradas
- **Edital de Concurso Publico 03/2026 (PJAN2603 - Quadro da Saude)** — _Fundacao VUNESP / Prefeitura Municipal de Jandira (pdfs/Edital_03_2026_VUNESP.pdf)_
- **Edital 001/2023 e Classificacao Final I (20/07/2023)** — _INDEPAC / Prefeitura Municipal de Jandira (pdfs/Edital_001_2023.pdf)_
- **Leis Municipais de Jandira 152/1968, 919/1993, 1.638/2007, 1.775/2009 e 2.225/2018** — _Citadas no Edital 03/2026 (regime estatutario, insalubridade e beneficios)_

---

## 2. `ep-02-sae-cofen-736` — SAE e o Novo Processo de Enfermagem (COFEN 736/2024)
- **Status:** `pending_review` | **Tópico:** `CE-01` | **Voz:** `Carolina`

### Referências oficiais declaradas
- **Resolucao COFEN n 736/2024 (revogou a Resolucao COFEN n 358/2009)** — _Conselho Federal de Enfermagem (cofen.gov.br) - 5 etapas do Processo de Enfermagem_
- **Lei Federal n 7.498/1986 (Art. 11, inciso I)** — _Planalto (planalto.gov.br) - Exercicio da Enfermagem e atividades privativas do enfermeiro_
- **Ficha de Estudo CE-01 do repositorio** — _content/topics/topics.json (id: CE-01)_

### Roteiro completo (`3568 chars` · `sha256: c73043864767…`)

Olá, Ingrid! Bem-vinda a mais uma pílula de revisão em áudio. Hoje o tema é um dos campeões absolutos da VUNESP em enfermagem: a Sistematização da Assistência de Enfermagem e o Processo de Enfermagem segundo a Resolução COFEN número 736 de 2024.

Respira fundo e presta atenção nesse ponto que derruba muita gente em concurso: a Resolução COFEN 736 de 2024 revogou oficialmente a antiga Resolução 358 de 2009. E o que mudou de mais importante? Os nomes e a organização das cinco etapas do Processo de Enfermagem!

Vamos guardar as cinco etapas novas na ponta da língua, na ordem exata:

Primeira etapa: Avaliação de Enfermagem. Antigamente se chamava Histórico ou Coleta de Dados. Hoje, na 736 de 2024, Avaliação de Enfermagem é a coleta deliberada, sistemática e contínua de dados subjetivos e objetivos da pessoa, família ou coletividade, por meio de entrevista e exame físico.

Segunda etapa: Diagnóstico de Enfermagem. É o julgamento clínico sobre as respostas humanas aos problemas de saúde ou processos de vida, a partir dos dados coletados na Avaliação.

Terceira etapa: Planejamento de Enfermagem. Aqui o enfermeiro define prioridades, resultados esperados e prescreve as intervenções de enfermagem para alcançar esses resultados.

Quarta etapa: Implementação de Enfermagem. É a realização das ações e intervenções prescritas no planejamento, que pode envolver toda a equipe de enfermagem conforme a competência legal de cada categoria.

Quinta etapa: Evolução de Enfermagem. Antigamente era chamada de Avaliação. Hoje, Evolução de Enfermagem é a verificação contínua dos resultados alcançados e da eficácia das intervenções implementadas, permitindo manter ou ajustar o plano de cuidados.

Agora, atenção a duas pegadinhas clássicas da VUNESP nesse tema:

Primeira pegadinha: a banca troca a primeira pela quinta etapa! Se o enunciado perguntar qual etapa coleta dados no início do atendimento pela Resolução 736 de 2024, a resposta é Avaliação de Enfermagem. Se perguntar qual etapa verifica os resultados alcançados ao final do ciclo, a resposta é Evolução de Enfermagem.

Segunda pegadinha: a banca diz que o Diagnóstico de Enfermagem e a Prescrição de Enfermagem podem ser feitos pelo técnico de enfermagem. Errado! Pela Lei do Exercício Profissional 7.498 de 1986 e pela COFEN 736 de 2024, o Diagnóstico de Enfermagem e a Prescrição das ações no Planejamento são atividades privativas do enfermeiro. Técnicos e auxiliares participam da execução na Implementação e podem contribuir com anotações de dados, sob supervisão do enfermeiro.

Lembre também da diferença conceitual: o Processo de Enfermagem é o método clínico em cinco etapas aplicado à assistência direta; já a Sistematização da Assistência de Enfermagem, a SAE, organiza o trabalho profissional quanto ao método, pessoal e instrumentos, tornando possível a operacionalização do Processo de Enfermagem em qualquer ambiente — seja hospital, pronto atendimento, ambulatório ou Atenção Primária.

Vamos ao nosso check-in relâmpago! Pensa na resposta antes de eu falar.

Primeira pergunta: pela Resolução COFEN 736 de 2024, quais são a primeira e a quinta etapas do Processo de Enfermagem? ... ... Resposta: a primeira é Avaliação de Enfermagem e a quinta é Evolução de Enfermagem.

Segunda pergunta: quem tem competência privativa para elaborar o Diagnóstico e a Prescrição de Enfermagem? ... ... Resposta: exclusivamente o enfermeiro.

Mandou muito bem! Quando puder, abre a ficha do tópico CE-01 no aplicativo e faz cinco questões rápidas para fixar de vez. Um passo de cada vez e você chega lá!

> Para aprovar após revisar: `python3 scripts/audio/validate_audio_scripts.py --approve ep-02-sae-cofen-736 --reviewer Yuri`

---

## 3. `ep-03-imunizacao-sp` — PNI, Calendario de Vacinacao SP e Resolucoes SS-SP
- **Status:** `pending_review` | **Tópico:** `CE-13` | **Voz:** `Carolina`

### Referências oficiais declaradas
- **Lei Federal n 6.259/1975 e Decreto n 78.231/1976** — _Planalto - Programa Nacional de Imunizacoes (PNI)_
- **Resolucao SS-SP n 131, de 16/07/2025 e Resolucao SS-SP n 105, de 26/05/2026** — _Diario Oficial do Estado de Sao Paulo (DOE-SP) / PEI-CVE-SP_
- **Instrucao Normativa do Calendario Nacional de Vacinacao (PNI vigente)** — _Ministerio da Saude (gov.br/saude)_
- **Ficha de Estudo CE-13 do repositorio** — _content/topics/topics.json (id: CE-13)_

### Roteiro completo (`3533 chars` · `sha256: 2d25617d2e32…`)

Olá, Ingrid! Nesta pílula vamos revisar um bloco que tem peso altíssimo no concurso de Jandira: Programa Nacional de Imunizações, Calendário de Vacinação do Estado de São Paulo e as Resoluções estaduais SS-SP 131 de 2025 e 105 de 2026.

Primeiro, a base legal federal que a VUNESP adora citar: o PNI foi instituído pela Lei Federal 6.259 de 1975 e regulamentado pelo Decreto 78.231 de 1976. Em São Paulo, as normas técnicas são coordenadas pelo Programa Estadual de Imunização, o PEI do Centro de Vigilância Epidemiológica, o CVE-SP, atualizado recentemente pelas Resoluções SS 131 de 2025 e SS 105 de 2026, que adequaram os calendários infantis, de adolescentes e de gestantes às diretrizes vigentes.

Vamos revisar os pontos campeões de cobrança em vacinas, vias e locais:

Ao nascer, duas vacinas são aplicadas ainda na maternidade ou o quanto antes:

A BCG, contra formas graves de tuberculose, em dose única, por via intradérmica, na inserção inferior do músculo deltoide direito. Atenção: não se revacina criança que não formou cicatriz vacinal após dose comprovada.

E a Hepatite B, aplicada ao nascer, preferencialmente nas primeiras 12 horas de vida, por via intramuscular, no vasto lateral da coxa. Essa primeira dose precoce previne a transmissão vertical da mãe para o bebê.

Depois vêm os marcos clássicos do primeiro ano de vida:

Aos 2 e 4 meses: Pentavalente (DTP, Hepatite B e Haemophilus tipo b), VIP contra poliomielite (lembrando que o esquema atual substituiu a gotinha oral pela vacina inativada injetável!), Pneumocócica 10-valente e Rotavírus humano por via oral.

Aos 3 e 5 meses: Meningocócica C conjugada.

Aos 6 meses: terceira dose de Pentavalente e VIP, além da vacina contra Influenza e Covid-19 conforme faixa etária vigente.

Aos 9 meses: Febre Amarela (com reforço aos 4 anos).

Aos 12 meses: Tríplice Viral contra sarampo, caxumba e rubéola por via subcutânea, além dos reforços de Pneumo 10 e Meningocócica ACWY ou C conforme calendário atualizado.

Aos 15 meses: primeiro reforço de DTP, VIP, Hepatite A e Tetra Viral (sarampo, caxumba, rubéola e varicela).

E atenção às gestantes, foco importante da Resolução SS 105 de 2026 e do PNI: a vacina dTpa (difteria, tétano e coqueluche acelular) deve ser aplicada a cada gestação, a partir da vigésima semana, para transferir anticorpos ao recém-nascido contra a coqueluche; além de Hepatite B (se não vacinada), Influenza e dT conforme histórico.

Duas pegadinhas da VUNESP para você nunca cair:

Pegadinha um: misturar vias de administração! BCG é sempre intradérmica no deltoide direito. Tríplice Viral e Febre Amarela são subcutâneas. Pentavalente, Hepatite B, VIP e dTpa são intramusculares. Em menores de 2 anos, o local preferencial intramuscular é o vasto lateral da coxa, nunca o glúteo.

Pegadinha dois: falsas contraindicações! Resfriado comum sem febre alta, diarreia leve, desnutrição, uso de antibiótico comum e aleitamento materno não contraindicam a vacinação. Contraindicação verdadeira para vacinas de agentes vivos atenuados inclui imunodeficiência grave e, em regra, gestação.

Check-in relâmpago!

Primeira pergunta: qual a via, o local e o momento preferencial da vacina BCG? ... ... Resposta: via intradérmica, inserção inferior do deltoide direito, preferencialmente ao nascer.

Segunda pergunta: a partir de qual semana de gestação se recomenda a vacina dTpa a cada gravidez? ... ... Resposta: a partir da vigésima semana de gestação.

Excelente! Depois dá uma olhada nas tabelas rápidas do tópico CE-13 no app. Vamos juntas!

> Para aprovar após revisar: `python3 scripts/audio/validate_audio_scripts.py --approve ep-03-imunizacao-sp --reviewer Yuri`

---

## 4. `ep-04-rede-frio-esavi` — Cadeia de Frio (+2 °C a +8 °C), ESAVI e SS-SP 199/2024
- **Status:** `pending_review` | **Tópico:** `CE-14` | **Voz:** `Carolina`

### Referências oficiais declaradas
- **Manual de Rede de Frio do Programa Nacional de Imunizacoes (5a ed.)** — _Ministerio da Saude / SVS_
- **Resolucao SS-SP n 199, de 09/08/2024** — _DOE-SP / SES-SP - Funcionamento de servicos de vacinacao humana e manejo/notificacao de ESAVI_
- **Manual de Vigilancia Epidemiologica de ESAVI** — _Ministerio da Saude / PNI_
- **Ficha de Estudo CE-14 do repositorio** — _content/topics/topics.json (id: CE-14)_

### Roteiro completo (`3763 chars` · `sha256: daf9640def1b…`)

Olá, Ingrid! Hoje vamos fechar os pontos mais cobrados de Cadeia de Frio, Conservação de Imunobiológicos, ESAVI e a Resolução estadual SS-SP número 199 de 2024. Esse assunto cai quase toda vez em prova de prefeitura paulista da VUNESP!

Começando pelo número de ouro da sala de vacinação: a faixa de temperatura obrigatória para conservação dos imunobiológicos na câmara refrigerada é de mais 2 graus Celsius a mais 8 graus Celsius, buscando manter o equipamento o mais próximo possível de mais 5 graus.

A verificação e o registro da temperatura devem ser feitos no mínimo duas vezes ao dia — na abertura e no fechamento da sala — anotando temperatura atual, mínima e máxima em mapa próprio. Hoje se preconizam câmaras refrigeradas específicas para imunobiológicos; geladeiras domésticas não atendem ao padrão ideal de estabilidade térmica.

E o que fazer se houver queda de energia ou excursão de temperatura, ou seja, se o termômetro registrar abaixo de mais 2 ou acima de mais 8 graus?

Atenção à conduta exata: nunca descarte as vacinas imediatamente e nunca use vacinas sob suspeita! Você deve isolar os imunobiológicos sob suspeita em temperatura adequada (ou manter a câmara fechada monitorando o tempo de autonomia), colocar aviso de "não utilizar — sob quarentena", preencher o formulário de desvio de temperatura com máxima, mínima e tempo de exposição, e encaminhar à Vigilância Epidemiológica ou instância regional para análise técnica sobre aproveitamento ou descarte.

Lembre-se de um detalhe físico muito cobrado: vacinas adsorvidas em sais de alumínio, como Hepatite B, Pentavalente e dT, não podem congelar de jeito nenhum, porque o congelamento destrói a estrutura do adjuvante e faz perder a eficácia.

Agora vamos à Resolução SS-SP 199 de 2024 e aos ESAVI — Eventos Supostamente Atribuíveis à Vacinação ou Imunização.

A Resolução SS 199 de 2024 regulamenta o funcionamento dos serviços públicos e privados de vacinação humana no Estado de São Paulo. Ela exige responsabilidade técnica, boas práticas de rede de frio, registro nominal das doses aplicadas e um plano de contingência estruturado para intercorrências de urgência, erros de imunização e manejo e notificação de ESAVI.

Sobre a notificação de ESAVI, guarde três regras absolutas:

Regra um: qualquer suspeita de ESAVI deve ser notificada, sem precisar aguardar confirmação diagnóstica ou laboratorial.

Regra dois: a notificação não é exclusiva do médico — o enfermeiro e os demais profissionais de saúde têm dever de notificar.

Regra três: ESAVI graves, óbitos ou eventos inusitados exigem notificação imediata, em até 24 horas, para permitir investigação epidemiológica rápida e garantia da segurança da população. Erros de imunização, mesmo sem sintoma no paciente, também devem ser notificados e acompanhados.

Duas pegadinhas clássicas da VUNESP:

Pegadinha um: dizer que na falha da câmara fria o enfermeiro deve jogar fora todas as vacinas na hora. Errado! A conduta correta é segregar sob quarentena, registrar o desvio e notificar a vigilância para parecer técnico.

Pegadinha dois: dizer que a notificação de ESAVI depende de comprovação de nexo causal antes de preencher a ficha. Errado! Notifica-se a suspeita justamente para que a investigação avalie a causalidade.

Check-in relâmpago!

Primeira pergunta: qual a faixa de temperatura de conservação das vacinas na sala de vacinação? ... ... Resposta: de mais 2 graus Celsius a mais 8 graus Celsius.

Segunda pergunta: diante de uma suspeita de ESAVI grave, qual o prazo de notificação e se precisa esperar exame laboratorial? ... ... Resposta: notificação imediata em até 24 horas, sem esperar confirmação laboratorial.

Show! Quando abrir o app, confere os flashcards de CE-14 para fixar esses números sem esforço.

> Para aprovar após revisar: `python3 scripts/audio/validate_audio_scripts.py --approve ep-04-rede-frio-esavi --reviewer Yuri`

---

## 5. `ep-05-notificacao-sp` — Notificacao Compulsoria, Exantematicas e SS-SP 119/2026
- **Status:** `pending_review` | **Tópico:** `CE-16` | **Voz:** `Carolina`

### Referências oficiais declaradas
- **Resolucao SS-SP n 119, de 17/06/2026 (revogou a Resolucao SS-SP n 88/2024)** — _DOE-SP / SES-SP - Lista Estadual de Doencas e Agravos de Notificacao Compulsoria_
- **Lei Estadual n 10.083/1998 (Codigo Sanitario do Estado de Sao Paulo)** — _ALESP (al.sp.gov.br)_
- **Lei Federal n 6.259/1975 e Normas Tecnicas PEI/CVE-SP de Bloqueio Vacinal** — _Planalto / CVE-SP (saude.sp.gov.br)_
- **Fichas de Estudo CE-16 e CE-17 do repositorio** — _content/topics/topics.json (ids: CE-16, CE-17)_

### Roteiro completo (`4003 chars` · `sha256: d8d2361a268f…`)

Olá, Ingrid! Para fechar o bloco de vigilância e legislação estadual do edital de Jandira, hoje vamos revisar Doenças de Notificação Compulsória, Doenças Exantemáticas, Bloqueio Vacinal, a Resolução SS-SP número 119 de 2026 e o Código Sanitário do Estado de São Paulo, a Lei Estadual 10.083 de 1998.

Primeiro, atenção à atualização normativa paulista que está escrita com todas as letras no seu edital: em junho de 2026 foi publicada a Resolução SS-SP 119 de 2026, que atualizou a Lista de Doenças, Agravos e Eventos de Saúde Pública de Notificação Compulsória no Estado de São Paulo, revogando a antiga Resolução SS 88 de 2024 e alinhando os fluxos com o Ministério da Saúde e o CVE-SP.

Na prática de prova, a VUNESP foca em quatro pilares desse assunto:

Pilar um: quem deve notificar e quando. Pela Lei Federal 6.259 de 1975 e pelo Código Sanitário de São Paulo, a Lei 10.083 de 1998, a notificação compulsória é obrigatória para médicos, enfermeiros e outros profissionais de saúde, além dos responsáveis por estabelecimentos públicos e privados. E atenção: notifica-se sempre a suspeita clínica, não se espera a confirmação laboratorial!

Pilar dois: notificação imediata em até 24 horas versus notificação semanal.
Notificação imediata em até 24 horas vale para agravos de alto potencial epidêmico, gravidade ou risco de disseminação rápida, como: sarampo, rubéola, meningite, raiva humana, febre amarela, dengue com sinais de alarme ou óbito, botulismo, cólera, peste, poliomielite, eventos de saúde pública inusitados, surtos e ESAVI grave.
Já a notificação semanal, em até 7 dias, abrange agravos de acompanhamento contínuo sem necessidade de bloqueio em horas, como tuberculose, hanseníase, hepatites virais em geral, sífilis adquirida e gestacional, esquistossomose e toxoplasmose gestacional.

Pilar três: doenças exantemáticas e bloqueio vacinal.
O sarampo é a estrela das questões! É doença viral altamente contagiosa transmitida por aerossóis, com febre alta, tosse, coriza, conjuntivite, manchas de Koplik na mucosa oral e exantema maculopapular que começa atrás das orelhas e no rosto e desce para o corpo.
Diante de um caso suspeito de sarampo ou rubéola, além da notificação imediata em até 24 horas e coleta de sorologia, a enfermeira coordena o bloqueio vacinal seletivo! Esse bloqueio deve ser realizado preferencialmente em até 72 horas após o contato com o caso suspeito, vacinando contatos suscetíveis a partir de 6 meses de idade conforme as normas do PEI/CVE-SP e do PNI.

Pilar quatro: o Código Sanitário Paulista, Lei Estadual 10.083 de 1998. Ele integra ações de vigilância sanitária e epidemiológica no estado, garante o direito à informação em saúde, prevê o dever de notificação de agravos e estabelece que as ações sanitárias devem proteger a saúde coletiva e prevenir riscos ambientais, ocupacionais e transmissíveis.

Duas pegadinhas clássicas da VUNESP:

Pegadinha um: colocar sarampo ou meningite como notificação semanal. Nunca! Sarampo, rubéola, raiva humana e meningites são notificação imediata em até 24 horas.

Pegadinha dois: dizer que o bloqueio vacinal do sarampo só começa depois que sair o resultado positivo do exame de sangue. Errado! O bloqueio vacinal seletivo é feito diante da suspeita clínica, idealmente em até 72 horas do contato, justamente para cortar a cadeia de transmissão antes que o surto se espalhe.

Check-in relâmpago!

Primeira pergunta: qual resolução paulista de 2026 atualizou a lista de doenças de notificação compulsória em São Paulo, revogando a SS 88 de 2024? ... ... Resposta: Resolução SS-SP número 119 de 2026.

Segunda pergunta: diante de um caso suspeito de sarampo, qual o prazo da notificação e o prazo ideal para o bloqueio vacinal seletivo? ... ... Resposta: notificação imediata em até 24 horas e bloqueio vacinal seletivo em até 72 horas do contato, sem esperar confirmação laboratorial.

Parabéns por fechar todo o bloco de imunização e vigilância em áudio! Você está construindo uma base fortíssima para a prova.

> Para aprovar após revisar: `python3 scripts/audio/validate_audio_scripts.py --approve ep-05-notificacao-sp --reviewer Yuri`

---
