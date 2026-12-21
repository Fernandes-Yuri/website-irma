# 🏥 Estudos — Enfermeira SMS Jandira/SP

Plataforma completa de estudos para o cargo de **Enfermeira do Sistema Municipal de Saúde** do Concurso Público **03/2026** da Prefeitura Municipal de Jandira/SP (Banca: **Fundação VUNESP**, código `PJAN2603`).

O repositório reúne **duas versões** do aplicativo:

1. **PWA principal offline-first + Backend Go/PostgreSQL** (`firebase-web/` + `backend/`): contas de usuário, sincronização offline-first com fila `outbox`, 49 fichas de estudo, 420 questões (incluindo 3 simulados fechados), 197 flashcards com repetição espaçada **SM-2**, player de podcast offline, relatórios em PDF e painel administrativo.
2. **Versão estática original na raiz** (`index.html`, `css/`, `js/`, `assets/`, `pdfs/`): página única 100% client-side, sem login, sem banco de dados e sem persistência — basta abrir no navegador ou publicar em qualquer hospedagem estática (Vercel / GitHub Pages).

---

## ✨ Funcionalidades do PWA principal (`firebase-web/`)

| Módulo | O que oferece |
| --- | --- |
| **Início** | Resumo do concurso, progresso geral, meta diária e acesso rápido às atividades |
| **49 Tópicos** | Fichas de estudo do Anexo II (Língua Portuguesa, Política de Saúde e Enfermagem) com filtros por disciplina, status e busca |
| **Simulados** | Modo estudo (correção imediata comentada) ou modo prova; **Simulado rápido** (sheet de confirmação para 5, 10, 15 ou 20 questões), treino por disciplina/tópico e **3 simulados fechados** de 50 questões cada |
| **Flashcards (SM-2)** | 197 cartões com algoritmo de repetição espaçada SuperMemo 2 e previsão de intervalo por avaliação |
| **Podcast & Editais** | Player estilo Spotify com suporte offline, controle de velocidade/seek e acesso aos editais em PDF (`Edital_03_2026_VUNESP.pdf` e `Edital_001_2023.pdf`) |
| **Relatórios & Exportação** | Desempenho por disciplina, tópicos fracos e exportação de relatório em PDF gerada no navegador (`jsPDF`) |
| **Conta & Offline-first** | Login, cadastro aberto, troca de senha, cache local e sincronização automática quando a conexão volta |
| **Painel Admin** | Visão geral de estudantes, ajuste de metas diárias, reset de senha, limpeza de sessões e gestão dos episódios da Fábrica de Áudios |
| **Instalação PWA** | Aviso universal de instalação (Android, iOS, navegadores mobile), atalhos na tela inicial e service worker |

---

## 📊 Banco de conteúdo (`content/`)

| Coleção | Quantidade (IDs únicos) | Arquivos |
| --- | ---: | --- |
| **Tópicos / fichas** | **49** | `content/topics/topics.json` (base) + lotes complementares (`p1_*`, `onda2_*`) |
| **Flashcards (SM-2)** | **197** | `content/flashcards/*.json` |
| **Questões** | **420** | 270 no banco geral (`questions.json`, `p1_*`, `onda2_*`) + 3 simulados fechados de 50 questões (`simulado_fechado_1.json` a `3.json`) |
| **Episódios de áudio** | **5** | Catalogados em `content/audios/episodes.json` (`ep-01-edital` aprovado/estático; `ep-02` a `ep-05` em `content/audios/scripts/`, aguardando revisão/aprovação conforme `REVISAO_ROTEIROS.md`) |

> As questões e fichas são **autorais**, elaboradas a partir do Anexo II do Edital 03/2026 — não substituem provas oficiais nem o edital vigente.

---

## 🏗️ Arquitetura e estrutura do repositório

```text
.
├── firebase-web/                 # PWA principal (Firebase Hosting, target: enfermeira)
│   ├── index.html
│   ├── css/                      # tokens, layout, components, study
│   ├── js/                       # api, store, app, study, audio, pwa, reports, admin, vendor/jspdf
│   ├── assets/icons/             # Ícones PWA (logo Lâmpada de Florence)
│   ├── pdfs/                     # Edital 03/2026 (VUNESP) e Edital 001/2023 (INDEPAC)
│   ├── manifest.json
│   └── sw.js                     # Service worker (offline-first)
├── backend/                      # API REST em Go 1.23 + PostgreSQL 16 (pgx/v5)
│   ├── cmd/estudos-api/main.go   # CLI: serve | migrate | seed | create-user
│   ├── internal/
│   │   ├── auth/                 # bcrypt, tokens/hash, normalização de slug, rate limiter
│   │   ├── config/               # Variáveis de ambiente
│   │   ├── db/                   # Conexão pgxpool, migrations e seed de conteúdo
│   │   ├── httpapi/              # Rotas HTTP, CORS, middlewares, handlers de estudo e admin
│   │   └── sm2/                  # Algoritmo de repetição espaçada SM-2
│   └── migrations/               # 001 a 005 embarcadas no binário (embed.go)
├── content/                      # Tópicos, questões, simulados fechados, flashcards e roteiros de áudio
├── scripts/
│   ├── validate_content.py       # Validação estrutural do conteúdo JSON sem banco de dados
│   ├── audit_text_content.py     # Auditoria textual do conteúdo
│   └── audio/                    # Fábrica Autônoma de Áudios (4 camadas)
│       ├── factory.py            # Orquestrador: evidência → construtor → validador → auditor → Polly
│       ├── sound_designer.py     # Pós-processamento ffmpeg (-16 LUFS)
│       ├── generate_audios.py    # Geração via AWS Polly
│       ├── publish_audios.py     # Publicação de áudios
│       └── validate_audio_scripts.py
├── infra/
│   ├── estudos-ec2.yaml          # CloudFormation: EC2 t4g.micro ARM64 + Postgres 16 + Caddy + SSM
│   └── audio-factory/Dockerfile
├── .github/workflows/backend.yml # CI Go (mod tidy, vet, test -race) + build linux/arm64
├── firebase.json / .firebaserc   # Configuração do Firebase Hosting
├── vercel.json                   # Atalhos/redirects para a versão estática
└── index.html, css/, js/, assets/, pdfs/, manifest.json, sw.js  # Versão estática original
```

---

## ⚙️ Backend Go (`backend/`)

- **Stack:** Go 1.23, `github.com/jackc/pgx/v5`, `golang.org/x/crypto` (bcrypt), `golang.org/x/text`.
- **Migrations embarcadas:** `001_initial_schema.sql` até `005_audio_factory_runs.sql`.
- **Subcomandos da CLI (`estudos-api`):**
  - `serve` — aplica migrations e sobe o servidor HTTP
  - `migrate` — aplica apenas as migrations
  - `seed --content-dir <caminho>` — aplica migrations e importa tópicos, questões e flashcards
  - `create-user --slug <id> --name <nome> --role <student|admin> --code <senha>` — cria ou atualiza usuário (também aceita `ACCESS_CODE` ou `BCRYPT_HASH` via env)

### Variáveis de ambiente

| Variável | Obrigatória | Padrão | Descrição |
| --- | :---: | --- | --- |
| `DATABASE_URL` | Sim | — | String de conexão PostgreSQL |
| `LISTEN_ADDR` | Não | `127.0.0.1:8080` | Endereço de bind (ou `PORT`) |
| `CORS_ORIGINS` | Não | Origens Firebase/Vercel/localhost | Lista separada por vírgula |
| `SESSION_TTL_DAYS` | Não | `30` | Validade das sessões (1 a 365 dias) |
| `AUDIO_DIR` | Não | `/var/lib/estudos-irma/audios` | Diretório local de áudios |
| `MEDIA_SIGN_SECRET` | Não | Derivado de `DATABASE_URL` | Segredo para assinatura de streaming de áudio |

### Principais endpoints

- **Saúde:** `GET /healthz`
- **Autenticação:** `POST /v1/auth/session`, `POST /v1/auth/register`, `PUT /v1/auth/password`, `DELETE /v1/auth/session`, `GET /v1/me`
- **Sincronização:** `GET /v1/sync/bootstrap`
- **Tópicos:** `GET /v1/topics`, `GET /v1/topics/{topicId}`, `PUT /v1/topics/{topicId}/progress`
- **Simulados e análise:** `POST /v1/quizzes/generate`, `POST /v1/quizzes/attempts`, `GET /v1/quizzes/attempts`, `GET /v1/quizzes/attempts/{id}`, `GET /v1/analytics/weak-topics`
- **Flashcards (SM-2):** `GET /v1/flashcards/due`, `POST /v1/flashcards/{id}/review`
- **Áudios:** `GET /v1/audios`, `GET /v1/audios/{id}/stream`
- **Admin:** `GET /v1/admin/overview`, `PUT /v1/admin/students/{slug}/goal`, `POST /v1/admin/students/{slug}/reset-password`, `POST /v1/admin/sessions/cleanup`, `GET /v1/admin/audio-factory`, `POST /v1/admin/audios/{id}/toggle`

### Build, testes e validação local

```bash
# Validar conteúdo JSON (sem precisar de banco)
python3 scripts/validate_content.py

# Testes e build do backend Go
cd backend
go vet ./...
go test -race ./...
go build -o estudos-api ./cmd/estudos-api
```

O workflow [`.github/workflows/backend.yml`](.github/workflows/backend.yml) executa `go mod tidy`, `go vet`, `go test -race -v ./...` e gera o binário cross-compilado `linux/arm64` como artefato.

---

## 🎙️ Fábrica Autônoma de Áudios (`scripts/audio/`)

Pipeline em 4 camadas para gerar pílulas de revisão em áudio com verificação factual:

1. **Camada 0 — Evidência:** reúne fontes reais do repositório e referências do Edital 03/2026.
2. **Camada 1 — Construtor:** gera roteiro conversacional e mapa `claims[]` com citações literais (TokenRouter, com fallback `deepseek-flash`).
3. **Camada 2 — Validador determinístico (Python):** verifica schema, citações literais no pacote de evidências e referências a normas revogadas (ex.: COFEN 358/2009 → 736/2024; SS-SP 88/2024 → 119/2026).
4. **Camada 3 — Auditor Hostil:** revisa com `deepseek-v4-pro`, exigindo aprovação sem alucinações antes de sintetizar áudio (evita gasto desnecessário no Polly).
5. **Camada 4 — Execução:** síntese no **AWS Polly** (voz `Carolina`, engine `generative`, `us-east-1`), normalização de áudio via `ffmpeg` (`-16 LUFS`), publicação e registro em `audio_factory_runs`.

> A regra de revisão humana dos roteiros e as referências oficiais de cada episódio ficam documentadas em [`content/audios/REVISAO_ROTEIROS.md`](content/audios/REVISAO_ROTEIROS.md).

---

## ☁️ Infraestrutura (`infra/` e Firebase)

- **Frontend PWA:** configurado em `firebase.json` e `.firebaserc` para **Firebase Hosting** (`public: firebase-web`, `target: enfermeira`, headers de segurança e cache diferenciados para HTML/JS/CSS vs. mídia).
- **Backend + Banco:** template CloudFormation [`infra/estudos-ec2.yaml`](infra/estudos-ec2.yaml) provisiona uma EC2 **ARM64 (`t4g.micro`)** com Ubuntu 24.04 LTS, volume GP3 criptografado (12 GB), PostgreSQL 16 restrito a `127.0.0.1`, Caddy para HTTPS automático e acesso administrativo via **AWS SSM Session Manager** (portas 22 e 5432 fechadas no Security Group; IAM role restrita a `polly:SynthesizeSpeech`).

---

## 🗂️ Versão estática original (raiz do repositório)

A raiz mantém a primeira versão do projeto — um site estático **sem backend, sem login e sem `localStorage`**:

- **Banco:** 50 questões autorais em `js/questoes.js` (`15 LP`, `10 PS`, `25 CE`).
- **Áudio:** duas narrações locais em `assets/` (`audio_francisca.mp3` e `audio_thalita.mp3`).
- **PDFs:** `pdfs/Edital_03_2026_VUNESP.pdf` e `pdfs/Edital_001_2023.pdf`, mais geração local de relatório/roteiros via `jsPDF`.
- **Uso:** abra `index.html` diretamente no navegador (`file://`) ou publique em GitHub Pages / Vercel (o `vercel.json` define atalhos como `/simulado`, `/podcast`, `/conteudo`, `/edital` e `/edital-2023`).

---

## 📋 Dados de referência do concurso

| Item | Detalhe |
| --- | --- |
| **Banca / Código** | Fundação VUNESP — `PJAN2603` (Edital 03/2026) |
| **Vagas** | 46 (44 ampla concorrência + 2 PCD) |
| **Taxa de inscrição** | R$ 115,00 |
| **Remuneração estimada** | R$ 3.682,37 (vencimento R$ 3.358,17 + 20% insalubridade sobre mínimo de R$ 1.621,00) + cartão alimentação e auxílio transporte |
| **Regime / Jornada** | Estatutário (Lei Municipal 152/1968) — 30h semanais ou 12x36h (150h/mês) |
| **Requisito** | Ensino Superior em Enfermagem + registro no COREN |
| **Inscrições** | 16/11/2026 a 04/01/2027 |
| **Prova objetiva** | 21/02/2027 (prevista) — 50 questões, 5 alternativas (15 LP + 10 PS + 25 CE), 3h |
| **Histórico 2023** | Concurso 001/2023 (INDEPAC): 40 questões (4 alt.), 1 vaga, 7 classificados, corte 80,00 e média 74,3 |

> Material de estudo independente, sem vínculo com a Prefeitura de Jandira ou com a VUNESP. Consulte sempre o edital oficial e suas retificações (`vunesp.com.br/PJAN2603` e `portal.jandira.sp.gov.br`).

---

*Atualizado em dezembro de 2026.*
