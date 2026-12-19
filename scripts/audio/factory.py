#!/usr/bin/env python3
"""
Fabrica Autonoma de Audios Anti-Alucinacao (4 Camadas) — Enfermeira SMS Jandira/SP.

Camada 0: Evidence Gatherer (fontes reais verificadas: PostgreSQL/repo + Edital 03/2026)
Camada 1: Agente Construtor (TokenRouter -> DeepSeek Free, custo US$ 0,00)
          Gera roteiro conversacional em blocos + mapa obrigatorio de claims[] com citacoes literais.
Camada 2: Validador Deterministico em Python (zero IA)
          Checa schema, citacoes literais no evidence_pack, normas revogadas e limites.
Camada 3: Agente Auditor Hostil (DeepSeek Original -> deepseek-v4-pro)
          Exige verdict=APPROVED + hallucination_risk=NONE + unsupported_claims=[] + factual_score>=95.
          Ate 2 rodadas de revisao gratis no Construtor; se falhar -> QUARENTENA (zero gasto Polly).
Camada 4: Executor Autonomo (Polly Carolina Generative us-east-1 + sound_designer ffmpeg -16 LUFS
          + Upload R2 + /var/lib/estudos-irma/audios/ + Upsert PostgreSQL + trilha audio_factory_runs).
"""
import argparse
import configparser
import datetime
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import sound_designer  # noqa: E402

TOKENROUTER_URL = 'https://api.tokenrouter.com/v1/chat/completions'
TOKENROUTER_MODELS = [
    'deepseek/deepseek-v4.1-flash-1214-free',
]
DEEPSEEK_URL = 'https://api.deepseek.com/v1/chat/completions'
DEEPSEEK_BUILDER_FALLBACK_MODEL = 'deepseek-flash'
DEEPSEEK_AUDITOR_MODEL = 'deepseek-v4-pro'

POLLY_REGION = 'us-east-1'
POLLY_VOICE = 'Carolina'
POLLY_ENGINE = 'generative'
POLLY_COST_PER_CHAR = 30.0 / 1_000_000.0  # US$ 30 / 1M chars
AUDITOR_EST_COST_PER_ROUND = 0.012

REVOKED_NORM_CHECKS = [
    (
        re.compile(r'358\s*/\s*2009', re.I),
        re.compile(r'revogad|substitu[ií]d|antig|736\s*/\s*2024', re.I),
        'Citou Resolucao COFEN 358/2009 sem deixar claro que foi revogada pela COFEN 736/2024.',
    ),
    (
        re.compile(r'SS[- ]?SP?\s*(?:n[º°o.]?\s*)?88\s*/\s*2024|Resolu[cç][aã]o\s+SS\s+88', re.I),
        re.compile(r'revogad|substitu[ií]d|antig|119\s*/\s*2026', re.I),
        'Citou Resolucao SS-SP 88/2024 sem deixar claro que foi revogada pela SS-SP 119/2026.',
    ),
]


def load_kv_env(path: str) -> dict:
    d = {}
    if not path or not os.path.isfile(path):
        return d
    with open(path, encoding='utf-8') as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith('#') or '=' not in s:
                continue
            k, v = s.split('=', 1)
            d[k.strip()] = v.strip().strip('"').strip("'")
    return d


def load_runtime_config() -> dict:
    cfg = {}
    # 1. EC2 production paths (/etc/estudos-irma/)
    cfg.update(load_kv_env('/etc/estudos-irma/ai-factory.env'))
    cfg.update(load_kv_env('/etc/estudos-irma/r2-backup.env'))

    # 2. Local developer secrets fallback
    secrets_dir = os.environ.get('ESTUDOS_SECRETS_DIR', '/home/jota/Documentos/Projeto-Estudos-Ingrid/secrets')
    api_keys_file = os.path.join(secrets_dir, 'api-keys')
    if os.path.isfile(api_keys_file):
        with open(api_keys_file, encoding='utf-8') as f:
            for line in f:
                m = re.search(r'sk-[A-Za-z0-9_\-]+', line)
                if not m:
                    continue
                low = line.lower()
                if 'deepseek original' in low and not cfg.get('DEEPSEEK_API_KEY'):
                    cfg['DEEPSEEK_API_KEY'] = m.group(0)
                elif 'tokenrouter' in low and not cfg.get('TOKENROUTER_API_KEY'):
                    cfg['TOKENROUTER_API_KEY'] = m.group(0)

    r2_local = os.path.join(secrets_dir, 'r2-estudos-irma-backup.env')
    if os.path.isfile(r2_local):
        for k, v in load_kv_env(r2_local).items():
            cfg.setdefault(k, v)

    aws_cred_file = os.path.join(secrets_dir, 'aws-conta-397759110014.credentials')
    if os.path.isfile(aws_cred_file) and not cfg.get('AWS_ACCESS_KEY_ID'):
        cp = configparser.ConfigParser()
        cp.read(aws_cred_file)
        if cp.has_option('default', 'aws_access_key_id'):
            cfg['AWS_ACCESS_KEY_ID'] = cp.get('default', 'aws_access_key_id').strip()
            cfg['AWS_SECRET_ACCESS_KEY'] = cp.get('default', 'aws_secret_access_key').strip()

    # 3. Environment variable overrides
    for k in (
        'TOKENROUTER_API_KEY', 'DEEPSEEK_API_KEY',
        'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY',
        'CF_R2_ENDPOINT_URL', 'CF_R2_ACCESS_KEY_ID', 'CF_R2_SECRET_ACCESS_KEY', 'CF_R2_BUCKET_NAME',
        'AUDIO_STORAGE_DIR', 'AUDIO_STATE_DIR', 'DATABASE_URL',
    ):
        if os.environ.get(k):
            cfg[k] = os.environ[k]

    cfg.setdefault('AUDIO_STORAGE_DIR', '/var/lib/estudos-irma/audios')
    cfg.setdefault('AUDIO_STATE_DIR', '/var/lib/estudos-irma/factory')
    return cfg


def is_ec2_pg_available() -> bool:
    return os.path.isdir('/var/lib/estudos-irma') and os.path.exists('/usr/bin/psql')


def pg_query_json(sql: str) -> list[dict]:
    wrapped = f"SELECT COALESCE(json_agg(t), '[]'::json) FROM ({sql}) t;"
    p = subprocess.run(
        ['sudo', '-u', 'postgres', 'psql', '-d', 'estudos_irma', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', wrapped],
        capture_output=True, text=True, check=True,
    )
    out = p.stdout.strip()
    return json.loads(out) if out else []


def pg_exec(sql: str) -> None:
    p = subprocess.run(
        ['sudo', '-u', 'postgres', 'psql', '-d', 'estudos_irma', '-v', 'ON_ERROR_STOP=1'],
        input=sql, text=True, capture_output=True,
    )
    if p.returncode != 0:
        raise RuntimeError(f"PostgreSQL error: {p.stderr.strip()}")


def sql_lit(v) -> str:
    if v is None:
        return 'NULL'
    return "'" + str(v).replace("'", "''") + "'"


# ================= CAMADA 0: EVIDENCE GATHERER =================
def load_topic_and_evidence(topic_id: str, repo_root: str) -> tuple[dict, list[dict]]:
    topic_id = topic_id.strip().upper()
    topic = None
    questions = []
    flashcards = []

    if is_ec2_pg_available():
        rows = pg_query_json(f"""
            SELECT id, discipline, order_index, title, priority,
                   summary_md, key_points_json, legal_refs_json, vunesp_traps_json, quick_tables_json
            FROM topics WHERE id = {sql_lit(topic_id)}
        """)
        if rows:
            r = rows[0]
            topic = {
                'id': r['id'],
                'discipline': r['discipline'],
                'order_index': r['order_index'],
                'title': r['title'],
                'priority': r['priority'],
                'summary_md': r.get('summary_md') or '',
                'key_points': r.get('key_points_json') or [],
                'legal_refs': r.get('legal_refs_json') or [],
                'vunesp_traps': r.get('vunesp_traps_json') or [],
                'quick_tables': r.get('quick_tables_json') or [],
            }
            questions = pg_query_json(f"""
                SELECT id, stem, explanation, legal_ref, options_json, correct_index
                FROM questions
                WHERE topic_id = {sql_lit(topic_id)} AND active = true
                  AND source NOT LIKE 'simulado_fechado_%'
                ORDER BY id LIMIT 8
            """)
            flashcards = pg_query_json(f"""
                SELECT id, front, back, hint
                FROM flashcards
                WHERE topic_id = {sql_lit(topic_id)} AND active = true
                ORDER BY order_index LIMIT 8
            """)
    else:
        # Local repo JSON fallback
        for fname in ('topics.json', 'onda2_topics.json'):
            fp = os.path.join(repo_root, 'content', 'topics', fname)
            if not os.path.isfile(fp):
                continue
            with open(fp, encoding='utf-8') as f:
                raw = json.load(f)
            items = raw.get('topics', raw) if isinstance(raw, dict) else raw
            for it in items:
                if str(it.get('id', '')).upper() == topic_id:
                    topic = it
                    break
            if topic:
                break

        for fname in ('questions.json', 'onda2_questions.json'):
            fp = os.path.join(repo_root, 'content', 'questions', fname)
            if not os.path.isfile(fp):
                continue
            with open(fp, encoding='utf-8') as f:
                raw = json.load(f)
            items = raw.get('questions', raw) if isinstance(raw, dict) else raw
            for q in items:
                if str(q.get('topic_id', '')).upper() == topic_id and len(questions) < 8:
                    questions.append(q)

        for fname in ('flashcards.json', 'onda2_flashcards.json'):
            fp = os.path.join(repo_root, 'content', 'flashcards', fname)
            if not os.path.isfile(fp):
                continue
            with open(fp, encoding='utf-8') as f:
                raw = json.load(f)
            items = raw.get('flashcards', raw) if isinstance(raw, dict) else raw
            for fc in items:
                if str(fc.get('topic_id', '')).upper() == topic_id and len(flashcards) < 8:
                    flashcards.append(fc)

    if not topic:
        raise ValueError(f"Topico {topic_id} nao encontrado no banco nem no repositorio.")
    if not (topic.get('summary_md') or '').strip():
        raise ValueError(f"Topico {topic_id} ainda nao possui ficha de estudo verificada (summary_md).")

    evidence = []

    evidence.append({
        'id': 'E1',
        'source': 'Edital de Abertura 03/2026 - Prefeitura de Jandira/SP (Fundacao VUNESP, codigo PJAN2603)',
        'content': (
            f"Concurso para Enfermeira do Sistema Municipal de Saude de Jandira/SP. "
            f"46 vagas, prova objetiva em 21/02/2027 com 50 questoes (10 Lingua Portuguesa, "
            f"10 Politica de Saude, 30 Conhecimentos Especificos). "
            f"Topico oficial do Anexo II: [{topic['id']}] ({topic['discipline']}) {topic['title']}."
        ),
    })

    sheet_parts = [f"RESUMO TECNICO:\n{topic['summary_md'].strip()}"]
    if topic.get('key_points'):
        sheet_parts.append("PONTOS-CHAVE:\n- " + "\n- ".join(str(x) for x in topic['key_points']))
    if topic.get('quick_tables'):
        tbl_txt = []
        for tb in topic['quick_tables']:
            hdr = tb.get('headers', [])
            rows_s = [" | ".join(f"{hdr[i] if i < len(hdr) else i}: {c}" for i, c in enumerate(r)) for r in tb.get('rows', [])]
            tbl_txt.append(f"Tabela - {tb.get('title', '')}:\n" + "\n".join(rows_s))
        sheet_parts.append("\n".join(tbl_txt))
    evidence.append({
        'id': 'E2',
        'source': f"Ficha Tecnica Verificada do Topico {topic['id']} (baseada no Edital 03/2026)",
        'content': "\n\n".join(sheet_parts),
    })

    if topic.get('vunesp_traps'):
        evidence.append({
            'id': 'E3',
            'source': f"Pegadinhas Classicas da Banca VUNESP para {topic['id']}",
            'content': "\n".join(f"- {x}" for x in topic['vunesp_traps']),
        })

    if topic.get('legal_refs'):
        evidence.append({
            'id': 'E4',
            'source': f"Referencias Legais e Normativas Oficiais de {topic['id']}",
            'content': "\n".join(f"- {x}" for x in topic['legal_refs']),
        })

    if questions:
        q_lines = []
        for q in questions[:6]:
            opts = q.get('options_json') or q.get('options') or []
            cidx = int(q.get('correct_index', 0))
            ans = opts[cidx] if 0 <= cidx < len(opts) else ''
            q_lines.append(
                f"Questao: {q.get('stem', '')}\n"
                f"Resposta correta: {ans}\n"
                f"Explicacao: {q.get('explanation', '')}\n"
                f"Referencia: {q.get('legal_ref', '')}"
            )
        evidence.append({
            'id': 'E5',
            'source': f"Banco de Questoes Verificadas do Topico {topic['id']}",
            'content': "\n---\n".join(q_lines),
        })

    if flashcards:
        fc_lines = [f"P: {c.get('front', '')} | R: {c.get('back', '')}" for c in flashcards[:6]]
        evidence.append({
            'id': 'E6',
            'source': f"Flashcards de Memorizacao Verificados de {topic['id']}",
            'content': "\n".join(fc_lines),
        })

    return topic, evidence


# ================= HTTP LLM CALLER =================
def call_openai_compat(url: str, api_key: str, model: str, messages: list[dict], temperature: float = 0.2, max_tokens: int = 12000, timeout: int = 180) -> str:
    payload = {
        'model': model,
        'messages': messages,
        'temperature': temperature,
        'max_tokens': max_tokens,
        'response_format': {'type': 'json_object'},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode('utf-8'),
        headers={
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
            'User-Agent': 'estudos-irma-factory/1.0',
        },
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = json.loads(r.read().decode('utf-8'))
            ch = body['choices'][0]
            msg = ch.get('message') or {}
            content = msg.get('content')
            if not content or not str(content).strip():
                rlen = len(msg.get('reasoning_content') or msg.get('reasoning') or '')
                raise RuntimeError(f"Conteudo vazio de {model} (finish_reason={ch.get('finish_reason')}, reasoning_chars={rlen})")
            return str(content)
    except urllib.error.HTTPError as e:
        err = e.read().decode('utf-8', errors='replace')[:300]
        raise RuntimeError(f"LLM HTTP {e.code} ({model}): {err}")


def extract_json_object(raw_text: str) -> dict:
    txt = raw_text.strip()
    # Strip <think>...</think> if present
    txt = re.sub(r'<think>.*?</think>', '', txt, flags=re.S).strip()
    # Extract fenced json block if present
    m = re.search(r'```(?:json)?\s*(\{.*\})\s*```', txt, flags=re.S)
    if m:
        txt = m.group(1)
    else:
        start = txt.find('{')
        end = txt.rfind('}')
        if start != -1 and end > start:
            txt = txt[start:end + 1]
    return json.loads(txt)


# ================= VARIACAO CRIATIVA DE ABERTURA E FECHAMENTO =================
OPENING_STYLES = [
    ("pergunta_prova", "Comece direto com uma pergunta intrigante de prova VUNESP que desperte curiosidade, sem saudacao padrao."),
    ("chegada_acolhedora", "Comece com uma saudacao leve e acolhedora de colega para colega (sem usar nome proprio!), convidando a ouvir com calma."),
    ("direto_ao_ponto", "Comece direto no assunto central do edital, explicando em 1 frase por que esse tema garante pontos preciosos em Jandira."),
    ("mito_vs_norma", "Comece contrastando uma confusao comum de candidatos com o que a norma vigente realmente exige."),
    ("pausa_estudo", "Comece como uma pausa estrategica de revisao rapida no fone de ouvido (ex.: 'Bora aproveitar estes minutos para destravar...')."),
    ("foco_edital", "Comece destacando um detalhe curioso ou especifico do Edital 03/2026 sobre este topico."),
    ("saudacao_energia", "Comece com uma saudacao breve e animada para quem esta na reta de preparacao para a SMS de Jandira, sem usar nome proprio."),
    ("alerta_banca", "Comece chamando atencao para como a banca VUNESP costuma cobrar esse assunto nas questoes."),
    ("conexao_pratica", "Comece conectando o tema com o olhar do enfermeiro na rotina do servico municipal de saude, sem inventar casos ficticios."),
    ("revisao_leve", "Comece convidando a pessoa ouvinte a respirar fundo e transformar um tema denso em pontos claros e memorizaveis."),
]

CLOSING_ANGLES = [
    ("resumo_tres_pilares", "Feche amarrando 3 pilares essenciais especificos deste tema e termine com uma frase criativa ligada ao universo do assunto."),
    ("frase_ancora", "Feche com uma frase-ancora curta para lembrar na hora da prova sobre este topico exato e uma despedida natural vinculada ao tema."),
    ("conexao_vaga", "Feche resumindo o ponto que mais diferencia quem acerta este tema na VUNESP e encerre conectando o assunto a atuacao em Jandira."),
    ("checklist_mental", "Feche propondo um mini checklist mental de 3 pontos deste assunto e despeça-se de forma leve e original."),
    ("provocacao_fixacao", "Feche deixando uma pergunta rapida de auto-revisao ligada ao tema para a ouvinte responder mentalmente ao pausar o audio."),
    ("confianca_tecnica", "Feche reforçando o dominio tecnico especifico conquistado neste tema (citando o nucleo do assunto) e termine de forma calorosa sem cliches."),
]


def choose_creative_brief(topic_id: str, state_dir: str) -> tuple[tuple[str, str], tuple[str, str]]:
    hist_path = os.path.join(state_dir, 'style_history.json')
    hist = {'openings': [], 'closings': []}
    if os.path.isfile(hist_path):
        try:
            with open(hist_path, encoding='utf-8') as f:
                data = json.load(f)
                if isinstance(data, dict):
                    hist['openings'] = data.get('openings', [])
                    hist['closings'] = data.get('closings', [])
        except Exception:
            pass

    blocked_open = set(hist['openings'][-4:])
    blocked_close = set(hist['closings'][-4:])
    open_cands = [x for x in OPENING_STYLES if x[0] not in blocked_open] or OPENING_STYLES
    close_cands = [x for x in CLOSING_ANGLES if x[0] not in blocked_close] or CLOSING_ANGLES

    seed = hashlib.sha256(f"{topic_id}:{len(hist['openings'])}:{int(time.time() // 60)}".encode()).hexdigest()
    op = open_cands[int(seed[:8], 16) % len(open_cands)]
    cl = close_cands[int(seed[8:16], 16) % len(close_cands)]

    try:
        os.makedirs(state_dir, exist_ok=True)
        hist['openings'] = (hist['openings'] + [op[0]])[-30:]
        hist['closings'] = (hist['closings'] + [cl[0]])[-30:]
        with open(hist_path, 'w', encoding='utf-8') as f:
            json.dump(hist, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return op, cl


def fetch_recent_edges(exclude_episode_id: str = '', limit: int = 8) -> tuple[list[str], list[str]]:
    if not is_ec2_pg_available():
        return [], []
    rows = pg_query_json(f"""
        SELECT id, transcript FROM audio_episodes
        WHERE transcript <> '' AND id <> {sql_lit(exclude_episode_id)}
        ORDER BY updated_at DESC LIMIT {int(limit)}
    """)
    openings, closings = [], []
    for r in rows:
        tr = (r.get('transcript') or '').strip()
        if not tr:
            continue
        first_sent = re.split(r'(?<=[.!?])\s+', tr)[0][:180].strip()
        sents = [s.strip() for s in re.split(r'(?<=[.!?])\s+', tr) if s.strip()]
        last_sent = sents[-1][-180:].strip() if sents else ''
        if first_sent:
            openings.append(first_sent)
        if last_sent:
            closings.append(last_sent)
    return openings, closings


# ================= CAMADA 1: CONSTRUTOR (TOKENROUTER FREE) =================
BUILDER_SYSTEM = """Voce e um roteirista senior de podcasts educacionais para concursos de Enfermagem (banca VUNESP).
O podcast e voltado a candidatas e candidatos que estudam para Enfermeira do Sistema Municipal de Saude de Jandira/SP (Edital 03/2026) — e pode ser compartilhado livremente entre amigas e colegas de profissao.

REGRAS ABSOLUTAS ANTI-ALUCINACAO E DE ESTILO:
1. Voce SO pode afirmar fatos, numeros, prazos, doses, leis, resolucoes, atribuicoes e conceitos que estejam EXPLICITAMENTE presentes no EVIDENCE_PACK fornecido.
2. PROIBIDO inventar historias, casos clinicos ficticios, estatisticas, datas, artigos de lei ou nomes de normas que nao estejam no EVIDENCE_PACK.
   PROIBIDO tambem usar palavras restritivas absolutas ("apenas", "somente", "unicamente", "exclusivamente") quando a evidencia apresentar apenas uma selecao ou exemplos e nao declarar literalmente exclusividade.
3. PROIBIDO CITAR NOMES PROPRIOS DE OUVINTES (NUNCA escreva nem fale "Ingrid" ou qualquer nome pessoal). Fale sempre com "voce" de forma natural, acolhedora e inclusiva, como quem conversa com colegas da enfermagem — sem pressao e sem culpa.
4. CRIATIVIDADE OBRIGATORIA NA ABERTURA E NO FECHAMENTO:
   - NUNCA repita a mesma saudacao padrao de inicio de outros episodios; siga o estilo de abertura sorteado para este episodio.
   - NUNCA use fechamento generico igual em todos os audios; o fechamento DEVE ser criativo e conectado ao contexto especifico do tema tratado neste episodio.
5. O texto dos blocos sera lido diretamente por sintese de voz (AWS Polly Generative): NAO use markdown (**negrito**, #, listas com hifen), NAO use URLs, NAO use SSML, NAO use emojis. Use frases curtas, pontuacao clara e transicoes naturais de fala.
   UNICA MARCACAO ESPECIAL PERMITIDA: sempre que voce fizer uma pergunta direta para a ouvinte pensar antes de revelar a resposta (na abertura, em um conceito ou na pegadinha VUNESP), insira exatamente o marcador [PAUSA_PERGUNTA] logo apos o ponto de interrogacao e antes da resposta! Exemplo: "Na ordem, quais sao as vias? [PAUSA_PERGUNTA] Se voce pensou intramuscular e oral, acertou." Use de 1 a 3 marcadores [PAUSA_PERGUNTA] por episodio para dar tempo real de pensamento com efeito sonoro suave.
6. Tamanho total somado dos blocos: entre 3.200 e 4.500 caracteres (aprox. 4 a 5 minutos de audio).
7. Divida o roteiro em 4 ou 5 blocos com tipos exatos dentro de: "abertura", "conceito", "pegadinha", "fechamento".
   - Sempre comece com "abertura", tenha 1 ou 2 blocos "conceito", 1 bloco "pegadinha" (armadilhas da VUNESP) e termine com "fechamento" (resumo criativo e contextualizado ao assunto).
8. No campo "claims", agrupe as principais afirmacoes factuais/normativas feitas no roteiro em 10 a 18 itens objetivos, cada um apontando o "evidence_id" exato (ex: "E2") e uma "exact_quote" COPIADA LITERALMENTE (substring fiel) daquela evidencia!

Responda EXCLUSIVAMENTE com um JSON valido no formato:
{
  "title": "Titulo curto e claro do episodio (max 72 chars)",
  "description": "Resumo de 1 frase do que este episodio revisa (max 160 chars)",
  "blocks": [
    {"type": "abertura", "text": "..."},
    {"type": "conceito", "text": "..."},
    {"type": "conceito", "text": "..."},
    {"type": "pegadinha", "text": "..."},
    {"type": "fechamento", "text": "..."}
  ],
  "claims": [
    {"claim": "Afirmacao factual feita no roteiro", "evidence_id": "E2", "exact_quote": "trecho literal copiado de E2"}
  ],
  "references": [
    {"norma": "Nome da norma/documento", "fonte_oficial": "Orgao oficial"}
  ]
}"""


def run_builder(
    cfg: dict,
    topic: dict,
    evidence: list[dict],
    opening_style: tuple[str, str],
    closing_angle: tuple[str, str],
    recent_openings: list[str],
    recent_closings: list[str],
    feedback: str = '',
    prev_draft: dict | None = None,
) -> tuple[dict, str]:
    ev_text = json.dumps(evidence, ensure_ascii=False, indent=2)
    creative_box = (
        f"DIRECAO CRIATIVA OBRIGATORIA DESTE EPISODIO:\n"
        f"- Estilo de abertura ({opening_style[0]}): {opening_style[1]}\n"
        f"- Estilo de fechamento ({closing_angle[0]}): {closing_angle[1]}\n"
        f"- Lembrete: NAO cite o nome 'Ingrid' nem nenhum nome proprio de ouvinte.\n"
    )
    if recent_openings:
        creative_box += "- Aberturas ja usadas recentemente (PROIBIDO repetir ou imitar): " + " | ".join(recent_openings[:5]) + "\n"
    if recent_closings:
        creative_box += "- Fechamentos ja usados recentemente (PROIBIDO repetir ou imitar): " + " | ".join(recent_closings[:5]) + "\n"

    user_msg = (
        f"TOPICO ALVO: {topic['id']} - {topic['title']} (Disciplina: {topic['discipline']})\n\n"
        f"{creative_box}\n"
        f"EVIDENCE_PACK:\n{ev_text}"
    )
    if prev_draft and feedback:
        user_msg += (
            f"\n\nROTEIRO DA RODADA ANTERIOR (mantenha o que ja foi aprovado e faca apenas as correcoes cirurgicas abaixo):\n"
            f"{json.dumps(prev_draft, ensure_ascii=False, indent=2)}"
        )
    if feedback:
        user_msg += f"\n\nCORRECOES OBRIGATORIAS DA TENTATIVA ANTERIOR (corrija 100% destes pontos):\n{feedback}"

    builder_msgs = [
        {'role': 'system', 'content': BUILDER_SYSTEM},
        {'role': 'user', 'content': user_msg},
    ]
    last_err = None
    for model in TOKENROUTER_MODELS:
        try:
            raw = call_openai_compat(
                TOKENROUTER_URL,
                cfg['TOKENROUTER_API_KEY'],
                model,
                builder_msgs,
                temperature=0.35,
                max_tokens=16000,
                timeout=150,
            )
            return extract_json_object(raw), model
        except Exception as exc:
            last_err = exc
            print(f"  [Builder] Falha em {model}: {exc}", flush=True)
            time.sleep(1.5)

    # Fallback de resiliencia: se o TokenRouter Free estiver degradado/timeout, usa deepseek-flash
    # (modelo distinto do Auditor deepseek-v4-pro; continua passando 100% pelas Camadas 2 e 3)
    if cfg.get('DEEPSEEK_API_KEY'):
        print(f"  [Builder] TokenRouter indisponivel; acionando fallback {DEEPSEEK_BUILDER_FALLBACK_MODEL}...", flush=True)
        try:
            raw = call_openai_compat(
                DEEPSEEK_URL,
                cfg['DEEPSEEK_API_KEY'],
                DEEPSEEK_BUILDER_FALLBACK_MODEL,
                builder_msgs,
                temperature=0.35,
                max_tokens=16000,
                timeout=180,
            )
            return extract_json_object(raw), f"deepseek-original/{DEEPSEEK_BUILDER_FALLBACK_MODEL}"
        except Exception as exc:
            last_err = exc
            print(f"  [Builder] Falha no fallback {DEEPSEEK_BUILDER_FALLBACK_MODEL}: {exc}", flush=True)

    raise RuntimeError(f"Todos os modelos do Construtor falharam: {last_err}")


# ================= CAMADA 2: VALIDADOR DETERMINISTICO =================
def _norm_words(s: str) -> set[str]:
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode('ascii').lower()
    return {w for w in re.findall(r'[a-z0-9]+', s) if len(w) >= 3}


def _jaccard(a: str, b: str) -> float:
    wa, wb = _norm_words(a), _norm_words(b)
    if not wa or not wb:
        return 0.0
    return len(wa & wb) / len(wa | wb)


def validate_deterministic(
    draft: dict,
    evidence: list[dict],
    recent_openings: list[str] | None = None,
    recent_closings: list[str] | None = None,
) -> list[str]:
    errors = []
    ev_map = {e['id']: e['content'] for e in evidence}

    if not isinstance(draft, dict):
        return ['Resposta nao e um objeto JSON valido.']

    title = str(draft.get('title', '')).strip()
    desc = str(draft.get('description', '')).strip()
    if len(title) < 6 or len(title) > 95:
        errors.append(f'Titulo fora do limite (6..95 chars): len={len(title)}.')
    if len(desc) < 15 or len(desc) > 220:
        errors.append(f'Descricao fora do limite (15..220 chars): len={len(desc)}.')

    blocks = draft.get('blocks')
    if not isinstance(blocks, list) or len(blocks) < 3 or len(blocks) > 6:
        errors.append('blocks deve ser uma lista de 3 a 6 blocos.')
        blocks = []

    allowed_types = {'abertura', 'conceito', 'pegadinha', 'fechamento'}
    full_parts = []
    for i, b in enumerate(blocks):
        if not isinstance(b, dict):
            errors.append(f'Bloco {i} invalido.')
            continue
        btype = str(b.get('type', '')).strip()
        btext = str(b.get('text', '')).strip()
        if btype not in allowed_types:
            errors.append(f'Bloco {i} tem tipo invalido: {btype}.')
        if len(btext) < 120:
            errors.append(f'Bloco {i} ({btype}) muito curto ({len(btext)} chars).')
        if re.search(r'(\*\*|__|##|<speak|</speak|<break|https?://|www\.)', btext, re.I):
            errors.append(f'Bloco {i} ({btype}) contem markdown, SSML ou URL proibida na fala.')
        full_parts.append(btext)

    full_script = '\n\n'.join(full_parts)
    total_chars = len(full_script)
    if total_chars < 2400 or total_chars > 5200:
        errors.append(f'Tamanho total do roteiro fora da faixa ideal 2400..5200 chars (atual: {total_chars}).')

    # Regra de pausa interativa entre pergunta e resposta ([PAUSA_PERGUNTA])
    pause_tags = re.findall(r'\[PAUSA_PERGUNTA\]', full_script)
    if len(pause_tags) < 1:
        errors.append('Inclua pelo menos 1 momento interativo com o marcador [PAUSA_PERGUNTA] exatamente entre uma pergunta de revisao e a sua resposta.')
    elif len(pause_tags) > 4:
        errors.append(f'Muitos marcadores [PAUSA_PERGUNTA] ({len(pause_tags)}); use no maximo 3 por episodio.')

    # Regra estrita: zero mencao ao nome pessoal "Ingrid" (material compartilhavel entre colegas)
    if re.search(r'\bingrid\b', f'{title} {desc} {full_script}', re.I):
        errors.append('PROIBIDO citar o nome "Ingrid" no titulo, descricao ou roteiro. Reescreva de forma neutra com "voce".')

    # Anti-repeticao de abertura e fechamento em relacao aos episodios recentes
    if full_parts:
        first_sent = re.split(r'(?<=[.!?])\s+', full_parts[0])[0][:180].strip()
        for prev in (recent_openings or []):
            if _jaccard(first_sent, prev) >= 0.55:
                errors.append(f'Abertura muito parecida com episodio anterior ({prev[:70]}...). Crie uma saudacao/gancho diferente.')
                break
        last_sents = [s.strip() for s in re.split(r'(?<=[.!?])\s+', full_parts[-1]) if s.strip()]
        last_sent = last_sents[-1][-180:].strip() if last_sents else ''
        for prev in (recent_closings or []):
            if _jaccard(last_sent, prev) >= 0.55:
                errors.append(f'Fechamento muito parecido com episodio anterior ({prev[:70]}...). Crie um encerramento criativo ligado ao contexto deste assunto.')
                break

    # Normas revogadas
    for pat, ctx_pat, msg in REVOKED_NORM_CHECKS:
        if pat.search(full_script) and not ctx_pat.search(full_script):
            errors.append(msg)

    # Claims grounding check
    claims = draft.get('claims')
    if not isinstance(claims, list) or len(claims) < 4:
        errors.append('Campo claims deve listar pelo menos 4 afirmacoes factuais ancoradas no EVIDENCE_PACK.')
    else:
        bad_quotes = 0
        for idx, c in enumerate(claims):
            if not isinstance(c, dict):
                errors.append(f'Claim {idx} malformada.')
                continue
            eid_raw = str(c.get('evidence_id', '')).strip().upper()
            eid = f'E{eid_raw}' if eid_raw.isdigit() else eid_raw
            quote = str(c.get('exact_quote', '')).strip()
            if eid not in ev_map:
                errors.append(f'Claim {idx} cita evidence_id inexistente: {eid_raw}.')
                continue
            ev_txt = ev_map[eid]
            # Aceita correspondencia literal direta (mesmo em citacoes curtas como "SS 105/2026")
            if len(quote) >= 6 and quote.lower() in ev_txt.lower():
                continue
            q_words = _norm_words(quote)
            if len(q_words) < 2:
                bad_quotes += 1
                errors.append(f'Claim {idx} ({eid}) tem citacao curta demais ou nao encontrada: {quote!r}.')
                continue
            ev_words = _norm_words(ev_txt)
            overlap = len(q_words & ev_words) / max(1, len(q_words))
            if overlap < 0.65:
                bad_quotes += 1
                errors.append(f'Claim {idx} ({eid}) tem citacao nao encontrada fielmente na evidencia (overlap={overlap:.0%}).')
        if bad_quotes > 0 and not any('citacao nao encontrada' in e for e in errors):
            errors.append(f'{bad_quotes} claims com citacoes muito curtas ou sem lastro.')

    refs = draft.get('references')
    if not isinstance(refs, list) or len(refs) < 1:
        errors.append('references deve conter pelo menos 1 referencia oficial.')

    return errors


# ================= CAMADA 3: AUDITOR HOSTIL (DEEPSEEK ORIGINAL) =================
AUDITOR_SYSTEM = """Voce e um AUDITOR TECNICO HOSTIL E IMPLACAVEL de conteudo de Enfermagem e Legislacao do SUS para concursos publicos (banca VUNESP).
Sua unica missao e PROTEGER a aluna contra alucinacoes, historias inventadas, normas revogadas ou distorcoes factuais.

Voce recebera:
1. EVIDENCE_PACK (unicas fontes confiaveis permitidas)
2. ROTEIRO_PROPOSTO (blocos de fala + lista de claims produzida por outro modelo)

Audite RIGOROSAMENTE:
1. Cada frase factual, prazo, numero, dose, competencia, atribuicao ou nome de lei no ROTEIRO_PROPOSTO esta 100% sustentado pelo EVIDENCE_PACK?
2. O modelo construtor inventou alguma historia, estatistica, caso clinico ficticio ou dado "de memoria" fora do EVIDENCE_PACK? (Exemplos didaticos claramente genericos de fala como "imagine que voce esta na hora da prova" sao OK; dados tecnicos, normas, numeros ou casos clinicos inventados sao PROIBIDOS.)
3. Ha qualquer contradicao normativa (ex.: COFEN 358/2009 como vigente, SS-SP 88/2024 como vigente, data de prova errada)?
4. O texto esta natural, claro, sem citar o nome proprio "Ingrid" (deve ser neutro para qualquer candidata/candidato), com abertura natural e fechamento contextualizado ao assunto, limpo para ser narrado em voz alta? (Nota: a marcacao [PAUSA_PERGUNTA] entre uma pergunta e a resposta e valida e sera substituida por pausa sonora na pos-producao.)

CRITERIO DE VEREDITO:
- "APPROVED": SOMENTE se 100% das afirmacoes factuais tiverem lastro no EVIDENCE_PACK, hallucination_risk == "NONE", unsupported_claims == [] e factual_score >= 95.
- "NEEDS_REVISION": se houver 1 ou mais afirmacoes sem lastro, distorcoes ou exageros corrigiveis (liste exatamente o que corrigir).
- "REJECTED": se o roteiro tiver alucinacao grave ou invencao grosseira.

Seja objetivo no seu raciocinio interno (audite bloco a bloco de forma concisa, sem reescrever o roteiro inteiro no pensamento) para sempre concluir e devolver o JSON final.

Responda EXCLUSIVAMENTE com um JSON valido:
{
  "verdict": "APPROVED | NEEDS_REVISION | REJECTED",
  "factual_score": 0,
  "hallucination_risk": "NONE | LOW | HIGH",
  "unsupported_claims": ["frase exata problematica + motivo"],
  "revision_instructions": "Instrucoes objetivas para corrigir (vazio se APPROVED)",
  "audit_summary": "Resumo tecnico da auditoria em 2 frases"
}"""


def run_auditor(cfg: dict, topic: dict, evidence: list[dict], draft: dict) -> dict:
    payload_msg = (
        f"TOPICO: {topic['id']} - {topic['title']}\n\n"
        f"EVIDENCE_PACK:\n{json.dumps(evidence, ensure_ascii=False, indent=2)}\n\n"
        f"ROTEIRO_PROPOSTO:\n{json.dumps(draft, ensure_ascii=False, indent=2)}"
    )
    raw = call_openai_compat(
        DEEPSEEK_URL,
        cfg['DEEPSEEK_API_KEY'],
        DEEPSEEK_AUDITOR_MODEL,
        [
            {'role': 'system', 'content': AUDITOR_SYSTEM},
            {'role': 'user', 'content': payload_msg},
        ],
        temperature=0.0,
        max_tokens=16384,
    )
    res = extract_json_object(raw)
    res['factual_score'] = int(res.get('factual_score', 0))
    res['verdict'] = str(res.get('verdict', 'REJECTED')).strip().upper()
    res['hallucination_risk'] = str(res.get('hallucination_risk', 'HIGH')).strip().upper()
    if not isinstance(res.get('unsupported_claims'), list):
        res['unsupported_claims'] = ['Auditoria retornou campo unsupported_claims invalido']
    return res


def passes_hard_audit_gate(audit: dict) -> bool:
    return (
        audit.get('verdict') == 'APPROVED'
        and audit.get('hallucination_risk') == 'NONE'
        and len(audit.get('unsupported_claims', [])) == 0
        and int(audit.get('factual_score', 0)) >= 95
    )


# ================= CAMADA 4: POLLY + MIXER + R2 + EC2 + POSTGRES =================
def chunk_text_for_polly(text: str, max_chars: int = 2700) -> list[str]:
    text = text.strip()
    if len(text) <= max_chars:
        return [text]
    chunks, cur = [], ''
    for sent in re.split(r'(?<=[.!?])\s+', text):
        if len(cur) + len(sent) + 1 <= max_chars:
            cur = (cur + ' ' + sent).strip()
        else:
            if cur:
                chunks.append(cur)
            cur = sent
    if cur:
        chunks.append(cur)
    return chunks


def mp3_duration_seconds(path: str) -> int:
    ffprobe = None
    for cand in ('/usr/bin/ffprobe', '/usr/local/bin/ffprobe'):
        if os.path.isfile(cand):
            ffprobe = cand
            break
    if ffprobe:
        p = subprocess.run(
            [ffprobe, '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', path],
            capture_output=True, text=True,
        )
        if p.returncode == 0 and p.stdout.strip():
            return max(1, int(round(float(p.stdout.strip()))))
    # Fallback estimate (64kbps mono -> 8000 bytes/sec)
    return max(1, int(round(os.path.getsize(path) / 8000.0)))


def synthesize_and_mix(cfg: dict, topic: dict, draft: dict, out_mp3: str) -> tuple[int, dict]:
    import boto3

    polly_kwargs = {'region_name': POLLY_REGION}
    if cfg.get('AWS_ACCESS_KEY_ID') and cfg.get('AWS_SECRET_ACCESS_KEY'):
        polly_kwargs['aws_access_key_id'] = cfg['AWS_ACCESS_KEY_ID']
        polly_kwargs['aws_secret_access_key'] = cfg['AWS_SECRET_ACCESS_KEY']
    polly = boto3.client('polly', **polly_kwargs)

    total_chars = 0
    history_path = os.path.join(cfg['AUDIO_STATE_DIR'], 'sound_history.json')
    cue_cache = os.path.join(cfg['AUDIO_STATE_DIR'], 'cues')
    sound_plan = sound_designer.choose_sound_plan(topic['id'], topic['discipline'], history_path=history_path)

    with tempfile.TemporaryDirectory(prefix='estudos_polly_') as tmp:
        block_mp3s = []
        block_types = []
        seg_num = 0
        for idx, b in enumerate(draft['blocks']):
            btype = b['type']
            btext = b['text'].strip()
            subparts = [p.strip() for p in re.split(r'\[PAUSA_PERGUNTA\]', btext)]
            for sub_i, subpart in enumerate(subparts):
                if sub_i > 0:
                    # Pausa de pensamento com efeito sonoro variado exatamente entre pergunta e resposta
                    block_mp3s.append('')
                    block_types.append('pausa_pergunta')
                if not subpart:
                    continue
                chunks = chunk_text_for_polly(subpart)
                part_path = os.path.join(tmp, f'seg_{seg_num:02d}_{btype}.mp3')
                seg_num += 1
                with open(part_path, 'wb') as out_f:
                    for ch in chunks:
                        total_chars += len(ch)
                        resp = polly.synthesize_speech(
                            Engine=POLLY_ENGINE,
                            LanguageCode='pt-BR',
                            VoiceId=POLLY_VOICE,
                            OutputFormat='mp3',
                            SampleRate='24000',
                            Text=ch,
                        )
                        out_f.write(resp['AudioStream'].read())
                block_mp3s.append(part_path)
                block_types.append(btype if sub_i == 0 else 'continuacao')

        mix_meta = sound_designer.assemble_episode(
            block_mp3s=block_mp3s,
            block_types=block_types,
            sound_plan=sound_plan,
            output_mp3=out_mp3,
            cue_cache_dir=cue_cache,
        )

    return total_chars, mix_meta


def upload_to_r2(cfg: dict, local_mp3: str, file_name: str) -> None:
    import boto3
    from botocore.config import Config

    s3 = boto3.client(
        's3',
        endpoint_url=cfg['CF_R2_ENDPOINT_URL'],
        aws_access_key_id=cfg['CF_R2_ACCESS_KEY_ID'],
        aws_secret_access_key=cfg['CF_R2_SECRET_ACCESS_KEY'],
        region_name='auto',
        config=Config(signature_version='s3v4'),
    )
    key = f'media/audios/{file_name}'
    s3.upload_file(local_mp3, cfg['CF_R2_BUCKET_NAME'], key, ExtraArgs={'ContentType': 'audio/mpeg'})


def check_daily_budget(max_daily_usd: float) -> float:
    if not is_ec2_pg_available():
        return 0.0
    rows = pg_query_json("""
        SELECT COALESCE(SUM(estimated_cost_usd), 0)::float8 AS spent
        FROM audio_factory_runs
        WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC')
    """)
    spent = float(rows[0]['spent']) if rows else 0.0
    if spent >= max_daily_usd:
        raise RuntimeError(f"Teto diario de orcamento atingido: US$ {spent:.4f} >= US$ {max_daily_usd:.2f}")
    return spent


def pick_next_topics(limit: int) -> list[str]:
    if not is_ec2_pg_available():
        return []
    rows = pg_query_json(f"""
        SELECT t.id
        FROM topics t
        LEFT JOIN audio_episodes a ON a.topic_id = t.id AND a.active = true
        LEFT JOIN (
            SELECT topic_id, COUNT(*) FILTER (WHERE status = 'quarantined') AS q_cnt
            FROM audio_factory_runs
            GROUP BY topic_id
        ) r ON r.topic_id = t.id
        WHERE a.id IS NULL
          AND t.summary_md <> ''
          AND COALESCE(r.q_cnt, 0) < 2
        ORDER BY t.priority ASC,
                 CASE t.discipline WHEN 'CE' THEN 1 WHEN 'PS' THEN 2 ELSE 3 END,
                 t.order_index ASC
        LIMIT {int(limit)}
    """)
    return [r['id'] for r in rows]


def record_run(
    episode_id: str,
    topic_id: str,
    status: str,
    builder_model: str,
    builder_attempts: int,
    auditor_rounds: int,
    audit: dict,
    sound_profile: str = '',
    polly_chars: int = 0,
    cost_usd: float = 0.0,
    error_message: str = '',
) -> None:
    if not is_ec2_pg_available():
        return
    pg_exec(f"""
        INSERT INTO audio_factory_runs (
            episode_id, topic_id, status, builder_model, auditor_model,
            builder_attempts, auditor_rounds, factual_score, hallucination_risk,
            sound_profile, polly_chars, estimated_cost_usd,
            audit_summary, audit_report_json, error_message, finished_at
        ) VALUES (
            {sql_lit(episode_id)}, {sql_lit(topic_id)}, {sql_lit(status)},
            {sql_lit(builder_model)}, {sql_lit(DEEPSEEK_AUDITOR_MODEL)},
            {int(builder_attempts)}, {int(auditor_rounds)},
            {int(audit.get('factual_score', 0))}, {sql_lit(audit.get('hallucination_risk', 'UNKNOWN'))},
            {sql_lit(sound_profile)}, {int(polly_chars)}, {cost_usd:.4f},
            {sql_lit(audit.get('audit_summary', ''))},
            {sql_lit(json.dumps(audit, ensure_ascii=False))}::jsonb,
            {sql_lit(error_message)}, now()
        );
    """)


def process_topic(cfg: dict, topic_id: str, repo_root: str, dry_run: bool = False, force: bool = False, max_daily_usd: float = 1.0) -> dict:
    topic_id = topic_id.strip().upper()
    episode_id = f"ep-auto-{topic_id.lower()}"
    file_name = f"{episode_id}.mp3"

    if not dry_run:
        spent = check_daily_budget(max_daily_usd)
        print(f"[Budget] Gasto hoje: US$ {spent:.4f} / limite US$ {max_daily_usd:.2f}", flush=True)

    if is_ec2_pg_available() and not force and not dry_run:
        exists = pg_query_json(f"SELECT id FROM audio_episodes WHERE topic_id = {sql_lit(topic_id)} AND active = true")
        if exists:
            print(f"[Skip] Topico {topic_id} ja possui episodio ativo ({exists[0]['id']}).", flush=True)
            return {'topic_id': topic_id, 'status': 'skipped'}

    print(f"\n=== [{topic_id}] Camada 0: Evidence Gatherer ===", flush=True)
    topic, evidence = load_topic_and_evidence(topic_id, repo_root)
    print(f"  Evidencias carregadas: {[e['id'] for e in evidence]}", flush=True)

    opening_style, closing_angle = choose_creative_brief(topic_id, cfg['AUDIO_STATE_DIR'])
    recent_openings, recent_closings = fetch_recent_edges(exclude_episode_id=episode_id)
    print(f"  Estilo criativo: abertura={opening_style[0]} | fechamento={closing_angle[0]}", flush=True)

    builder_attempts = 0
    auditor_rounds = 0
    builder_model = TOKENROUTER_MODELS[0]
    feedback = ''
    draft = None
    last_audit = {'verdict': 'REJECTED', 'factual_score': 0, 'hallucination_risk': 'HIGH', 'unsupported_claims': []}

    for audit_round in range(1, 4):
        # Loop de construcao + validacao deterministica gratis (ate 3 tentativas por rodada de auditoria)
        det_ok = False
        for det_try in range(1, 4):
            builder_attempts += 1
            print(f"=== [{topic_id}] Camada 1: Construtor FREE (tentativa {builder_attempts}) ===", flush=True)
            draft, builder_model = run_builder(
                cfg, topic, evidence,
                opening_style=opening_style,
                closing_angle=closing_angle,
                recent_openings=recent_openings,
                recent_closings=recent_closings,
                feedback=feedback,
                prev_draft=draft,
            )
            det_errors = validate_deterministic(draft, evidence, recent_openings, recent_closings)
            if not det_errors:
                det_ok = True
                total_chars = sum(len(b['text']) for b in draft['blocks'])
                print(f"  [Camada 2 OK] {len(draft['blocks'])} blocos, {total_chars} chars, {len(draft['claims'])} claims ancoradas ({builder_model})", flush=True)
                break
            print(f"  [Camada 2 REPROVOU] {det_errors}", flush=True)
            feedback = "Falhas na validacao deterministica:\n- " + "\n- ".join(det_errors)

        if not det_ok:
            last_audit = {
                'verdict': 'REJECTED',
                'factual_score': 0,
                'hallucination_risk': 'HIGH',
                'unsupported_claims': [feedback],
                'audit_summary': 'Reprovado na Camada 2 (validacao deterministica de citacoes/estrutura).',
            }
            break

        auditor_rounds += 1
        print(f"=== [{topic_id}] Camada 3: Auditor Hostil ({DEEPSEEK_AUDITOR_MODEL}, rodada {auditor_rounds}) ===", flush=True)
        last_audit = run_auditor(cfg, topic, evidence, draft)
        print(
            f"  [Auditoria] verdict={last_audit['verdict']} score={last_audit['factual_score']}/100 "
            f"risk={last_audit['hallucination_risk']} unsupported={len(last_audit['unsupported_claims'])}",
            flush=True,
        )

        if passes_hard_audit_gate(last_audit):
            print(f"  [APROVADO] Passou no gate rigoroso anti-alucinacao!", flush=True)
            break

        if last_audit['verdict'] == 'REJECTED':
            print(f"  [REJEITADO] Quarentena imediata: {last_audit.get('audit_summary')}", flush=True)
            break

        feedback = (
            f"O Auditor reprovou a rodada {auditor_rounds} (score {last_audit['factual_score']}/100):\n"
            f"Afirmacoes sem lastro: {json.dumps(last_audit['unsupported_claims'], ensure_ascii=False)}\n"
            f"Instrucoes: {last_audit.get('revision_instructions', '')}"
        )

    if not passes_hard_audit_gate(last_audit) or not draft:
        cost_usd = auditor_rounds * AUDITOR_EST_COST_PER_ROUND
        record_run(
            episode_id, topic_id, 'quarantined', builder_model,
            builder_attempts, auditor_rounds, last_audit, cost_usd=cost_usd,
        )
        print(f"=== [{topic_id}] QUARENTENA (nao gastou AWS Polly) ===", flush=True)
        return {'topic_id': topic_id, 'status': 'quarantined', 'audit': last_audit}

    transcript = '\n\n'.join(
        re.sub(r'\s*\[PAUSA_PERGUNTA\]\s*', ' ... ', b['text'].strip())
        for b in draft['blocks']
    )

    if dry_run:
        out_dir = os.path.join(repo_root, 'content', 'audios', 'out')
        os.makedirs(out_dir, exist_ok=True)
        report_path = os.path.join(out_dir, f'{episode_id}.dryrun.json')
        with open(report_path, 'w', encoding='utf-8') as f:
            json.dump({'topic_id': topic_id, 'draft': draft, 'audit': last_audit, 'builder_model': builder_model}, f, ensure_ascii=False, indent=2)
        print(f"=== [{topic_id}] DRY-RUN APROVADO -> {report_path} ===", flush=True)
        return {'topic_id': topic_id, 'status': 'dry_run_approved', 'audit': last_audit, 'report': report_path}

    # Camada 4: Executor Autonomo (Polly Carolina + Mixer + R2 + EC2 + Postgres)
    print(f"=== [{topic_id}] Camada 4: Polly ({POLLY_VOICE} Generative) + Pos-Producao Variada ===", flush=True)
    os.makedirs(cfg['AUDIO_STORAGE_DIR'], exist_ok=True)
    os.makedirs(cfg['AUDIO_STATE_DIR'], exist_ok=True)
    final_mp3 = os.path.join(cfg['AUDIO_STORAGE_DIR'], file_name)

    polly_chars, mix_meta = synthesize_and_mix(cfg, topic, draft, final_mp3)
    os.chmod(final_mp3, 0o644)
    try:
        import grp
        gid = grp.getgrnam('estudos').gr_gid
        os.chown(final_mp3, 0, gid)
    except Exception:
        pass

    dur_sec = mp3_duration_seconds(final_mp3)
    size_bytes = os.path.getsize(final_mp3)
    cost_usd = round(polly_chars * POLLY_COST_PER_CHAR + auditor_rounds * AUDITOR_EST_COST_PER_ROUND, 4)
    print(
        f"  [Audio OK] {file_name} | {dur_sec}s | {size_bytes/1024:.1f} KB | "
        f"perfil={mix_meta['profile']} stingers={mix_meta['stingers_used']} | custo~US$ {cost_usd:.4f}",
        flush=True,
    )

    upload_to_r2(cfg, final_mp3, file_name)
    print(f"  [R2 OK] r2://{cfg['CF_R2_BUCKET_NAME']}/media/audios/{file_name}", flush=True)

    reviewed_at = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d')
    reviewed_by = f"{DEEPSEEK_AUDITOR_MODEL} (auditor IA · nota {last_audit['factual_score']}/100)"
    order_idx = 10 + int(topic.get('order_index', 1)) + ({'CE': 0, 'PS': 40, 'LP': 70}.get(topic['discipline'], 90))

    if is_ec2_pg_available():
        pg_exec(f"""
            INSERT INTO audio_episodes (
                id, topic_id, discipline, title, description, voice,
                duration_seconds, file_name, file_size_bytes, order_index, active,
                references_json, transcript, reviewed_by, reviewed_at, updated_at
            ) VALUES (
                {sql_lit(episode_id)}, {sql_lit(topic_id)}, {sql_lit(topic['discipline'])},
                {sql_lit(draft['title'].strip())}, {sql_lit(draft['description'].strip())},
                {sql_lit(POLLY_VOICE)}, {int(dur_sec)}, {sql_lit(file_name)}, {int(size_bytes)},
                {int(order_idx)}, true,
                {sql_lit(json.dumps(draft['references'], ensure_ascii=False))}::jsonb,
                {sql_lit(transcript)}, {sql_lit(reviewed_by)}, {sql_lit(reviewed_at)}, now()
            )
            ON CONFLICT (id) DO UPDATE SET
                title            = EXCLUDED.title,
                description      = EXCLUDED.description,
                voice            = EXCLUDED.voice,
                duration_seconds = EXCLUDED.duration_seconds,
                file_name        = EXCLUDED.file_name,
                file_size_bytes  = EXCLUDED.file_size_bytes,
                order_index      = EXCLUDED.order_index,
                active           = true,
                references_json  = EXCLUDED.references_json,
                transcript       = EXCLUDED.transcript,
                reviewed_by      = EXCLUDED.reviewed_by,
                reviewed_at      = EXCLUDED.reviewed_at,
                updated_at       = now();
        """)

    audit_full = dict(last_audit)
    audit_full['sound_mix'] = mix_meta
    audit_full['claims_count'] = len(draft.get('claims', []))
    audit_full['script_sha256'] = hashlib.sha256(transcript.encode('utf-8')).hexdigest()

    record_run(
        episode_id, topic_id, 'published', builder_model,
        builder_attempts, auditor_rounds, audit_full,
        sound_profile=mix_meta['profile'],
        polly_chars=polly_chars,
        cost_usd=cost_usd,
    )
    print(f"=== [{topic_id}] PUBLICADO NO PWA ({episode_id}) ===", flush=True)
    return {
        'topic_id': topic_id,
        'episode_id': episode_id,
        'status': 'published',
        'duration_seconds': dur_sec,
        'factual_score': last_audit['factual_score'],
        'sound_profile': mix_meta['profile'],
        'estimated_cost_usd': cost_usd,
    }


def main():
    parser = argparse.ArgumentParser(description='Fabrica Autonoma de Audios Anti-Alucinacao')
    parser.add_argument('--topic', help='ID de um topico especifico (ex: CE-01)')
    parser.add_argument('--next', type=int, default=0, help='Gera automaticamente os proximos N topicos pendentes')
    parser.add_argument('--dry-run', action='store_true', help='Roda apenas Camadas 0-3 (sem gastar AWS Polly)')
    parser.add_argument('--force', action='store_true', help='Regera mesmo se o topico ja tiver audio')
    parser.add_argument('--max-daily-usd', type=float, default=1.00, help='Teto diario de gasto em USD')
    args = parser.parse_args()

    if not args.topic and args.next <= 0:
        parser.error('Informe --topic <ID> ou --next <N>')

    cfg = load_runtime_config()
    for req_k in ('TOKENROUTER_API_KEY', 'DEEPSEEK_API_KEY'):
        if not cfg.get(req_k):
            raise RuntimeError(f"Chave ausente: {req_k}")

    repo_root = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..'))

    # Lock exclusivo para nunca rodar 2 instancias concorrentes na EC2
    lock_dir = cfg['AUDIO_STATE_DIR'] if os.path.isdir('/var/lib/estudos-irma') else tempfile.gettempdir()
    os.makedirs(lock_dir, exist_ok=True)
    lock_file = open(os.path.join(lock_dir, 'factory.lock'), 'w')
    try:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("Outra execucao da fabrica ja esta em andamento. Saindo com seguranca.", flush=True)
        sys.exit(0)

    targets = [args.topic] if args.topic else pick_next_topics(args.next)
    if not targets:
        print("Nenhum topico pendente na fila!", flush=True)
        return

    results = []
    for tid in targets:
        try:
            r = process_topic(cfg, tid, repo_root, dry_run=args.dry_run, force=args.force, max_daily_usd=args.max_daily_usd)
            results.append(r)
        except Exception as exc:
            print(f"ERRO no topico {tid}: {exc}", file=sys.stderr, flush=True)
            record_run(f"ep-auto-{tid.lower()}", tid, 'failed', '', 0, 0, {}, error_message=str(exc))
            results.append({'topic_id': tid, 'status': 'failed', 'error': str(exc)})

    print("\n=== RESUMO DO LOTE ===")
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
