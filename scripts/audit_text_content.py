#!/usr/bin/env python3
"""
Auditor Fino de Conteudo Textual (Fichas, Questoes e Flashcards) via DeepSeek Original (deepseek-v4-pro).

Audita de forma independente e cetica:
- 22 fichas P1 (normas vigentes, numeros, doses, prazos, artigos, gramatica VUNESP)
- 110 questoes P1 + 50 questoes do Simulado Fechado #3 (gabarito correto, ausencia de ambiguidade,
  coerencia entre options[correct_index] e explanation, norma vigente)
- 88 flashcards P1 (exatidao factual)

Gera relatorio estruturado em JSON e Markdown para correcao cirurgica antes da producao dos audios P1.
"""
import concurrent.futures
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SECRETS_PATH = '/home/jota/Documentos/Projeto-Estudos-Ingrid/secrets/api-keys'
DEEPSEEK_URL = 'https://api.deepseek.com/v1/chat/completions'
MODEL = 'deepseek-v4-pro'
OUT_DIR = '/home/jota/.gemini/antigravity-cli/brain/d450985e-5eb1-4c9f-a5a8-ef888e121c32/scratch/text_audit'

AUDITOR_SYSTEM = """Voce e um AUDITOR TECNICO RIGOROSO de concursos de Enfermagem (banca Fundacao VUNESP, Edital 03/2026 SMS Jandira/SP), Legislacao do SUS, Saude Publica de SP e Lingua Portuguesa normativa.

Sua missao e encontrar QUALQUER imprecisao factual, erro de gabarito, ambiguidade, norma revogada tratada como vigente, numero/dose/prazo incorreto ou erro gramatical.

Normas vigentes de referencia obrigatoria em 2026:
- Processo de Enfermagem: Resolucao COFEN 736/2024 (revogou 358/2009) — 5 etapas: Avaliacao, Diagnostico, Planejamento, Implementacao, Evolucao.
- Dimensionamento: Resolucao COFEN 743/2024 + Parecer Normativo 1/2024 (revogou 543/2017).
- Codigo de Etica: Resolucao COFEN 564/2017; Exercicio: Lei 7.498/1986 e Decreto 94.406/1987.
- SUS: CF/88 arts. 196-200, Lei 8.080/1990, Lei 8.142/1990, Decreto 7.508/2011, PNAB Portaria 2.436/2017, RAS Portaria Consolidacao 3/2017.
- CME/Seguranca: RDC ANVISA 15/2012, RDC ANVISA 36/2013, PNSP Portaria 529/2013.
- Estado de SP: SS-SP 119/2026 (revogou 88/2024), SS-SP 199/2024, SS-SP 131/2025, SS-SP 105/2026.

IMPORTANTE PARA QUESTOES:
- Confirme se `options[correct_index]` (0=A, 1=B, 2=C, 3=D, 4=E) e INDISCUTIVELMENTE a unica correta.
- Confirme se a `explanation` defende exatamente a alternativa de `correct_index` (sem erro de indice!).
- Sinalize apenas problemas REAIS (evite picuinhas estilisticas).

Responda EXCLUSIVAMENTE com JSON valido no formato:
{
  "batch_name": "...",
  "items_checked": 0,
  "status": "PASS | HAS_FINDINGS",
  "findings": [
    {
      "item_id": "CE-01 ou CE-305 ou SIM3-12 ou FC3-...",
      "severity": "CRITICAL | MODERATE | MINOR",
      "field": "summary_md | correct_index | options | explanation | legal_ref | front/back | quick_tables",
      "issue": "Descricao objetiva do erro encontrado",
      "suggested_fix": "Correcao tecnica exata"
    }
  ]
}"""


def load_ds_key() -> str:
    with open(SECRETS_PATH, encoding='utf-8') as f:
        for line in f:
            m = re.search(r'sk-[A-Za-z0-9_\-]+', line)
            if m and 'deepseek original' in line.lower():
                return m.group(0)
    raise RuntimeError("DeepSeek Original API key nao encontrada.")


def call_auditor(api_key: str, batch_name: str, kind: str, items: list[dict]) -> dict:
    user_msg = (
        f"LOTE: {batch_name} ({kind}, {len(items)} itens)\n"
        f"Seja objetivo no raciocinio interno para sempre concluir o JSON final.\n\n"
        f"CONTEUDO A AUDITAR:\n{json.dumps(items, ensure_ascii=False)}"
    )
    payload = {
        'model': MODEL,
        'messages': [
            {'role': 'system', 'content': AUDITOR_SYSTEM},
            {'role': 'user', 'content': user_msg},
        ],
        'temperature': 0.0,
        'max_tokens': 16384,
        'response_format': {'type': 'json_object'},
    }
    req = urllib.request.Request(
        DEEPSEEK_URL,
        data=json.dumps(payload).encode('utf-8'),
        headers={
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
            'User-Agent': 'estudos-irma-text-auditor/1.0',
        },
        method='POST',
    )
    t0 = time.time()
    for attempt in range(1, 3):
        try:
            with urllib.request.urlopen(req, timeout=240) as r:
                body = json.loads(r.read().decode('utf-8'))
                ch = body['choices'][0]
                content = (ch.get('message') or {}).get('content')
                if not content:
                    raise RuntimeError(f"Conteudo vazio (finish={ch.get('finish_reason')})")
                res = json.loads(content)
                res['elapsed_sec'] = round(time.time() - t0, 1)
                res['batch_name'] = batch_name
                return res
        except Exception as exc:
            if attempt == 2:
                return {
                    'batch_name': batch_name,
                    'items_checked': len(items),
                    'status': 'ERROR',
                    'error': str(exc),
                    'findings': [],
                }
            time.sleep(2)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    api_key = load_ds_key()

    def load(rel):
        with open(os.path.join(REPO_ROOT, rel), encoding='utf-8') as f:
            return json.load(f)

    batches = []

    # 1. 22 Fichas P1 (em 4 lotes de 5-6 fichas)
    t_ce1 = load('content/topics/p1_ce_part1_topics.json')
    t_ce2 = load('content/topics/p1_ce_part2_topics.json')
    t_pslp = load('content/topics/p1_ps_lp_topics.json')
    batches.append(('fichas_ce_p1_part1', 'topics', t_ce1))
    batches.append(('fichas_ce_p1_part2', 'topics', t_ce2))
    batches.append(('fichas_ps_p1', 'topics', [x for x in t_pslp if x['discipline'] == 'PS']))
    batches.append(('fichas_lp_p1', 'topics', [x for x in t_pslp if x['discipline'] == 'LP']))

    # 2. 110 Questoes P1 (em 6 lotes de 15-25 questoes)
    q_ce1 = load('content/questions/p1_ce_part1_questions.json')
    q_ce2 = load('content/questions/p1_ce_part2_questions.json')
    q_pslp = load('content/questions/p1_ps_lp_questions.json')
    batches.append(('questoes_ce_p1_1a', 'questions', q_ce1[:15]))
    batches.append(('questoes_ce_p1_1b', 'questions', q_ce1[15:]))
    batches.append(('questoes_ce_p1_2a', 'questions', q_ce2[:15]))
    batches.append(('questoes_ce_p1_2b', 'questions', q_ce2[15:]))
    batches.append(('questoes_ps_p1', 'questions', [x for x in q_pslp if x['discipline'] == 'PS']))
    batches.append(('questoes_lp_p1', 'questions', [x for x in q_pslp if x['discipline'] == 'LP']))

    # 3. 50 Questoes Simulado Fechado #3 (em 3 lotes: LP 15, PS 10, CE 25 em 2 metades)
    sim3 = load('content/questions/simulado_fechado_3.json')
    batches.append(('sim3_lp', 'questions', sim3[:15]))
    batches.append(('sim3_ps', 'questions', sim3[15:25]))
    batches.append(('sim3_ce_a', 'questions', sim3[25:38]))
    batches.append(('sim3_ce_b', 'questions', sim3[38:]))

    # 4. 88 Flashcards P1 (em 3 lotes)
    batches.append(('flashcards_ce_p1_1', 'flashcards', load('content/flashcards/p1_ce_part1_flashcards.json')))
    batches.append(('flashcards_ce_p1_2', 'flashcards', load('content/flashcards/p1_ce_part2_flashcards.json')))
    batches.append(('flashcards_ps_lp_p1', 'flashcards', load('content/flashcards/p1_ps_lp_flashcards.json')))

    print(f"Iniciando auditoria fina de {len(batches)} lotes com {MODEL} (4 workers paralelos)...", flush=True)
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(call_auditor, api_key, b[0], b[1], b[2]): b[0] for b in batches}
        for fut in concurrent.futures.as_completed(futs):
            res = fut.result()
            results.append(res)
            n_f = len(res.get('findings') or [])
            crit = sum(1 for x in (res.get('findings') or []) if str(x.get('severity')).upper() == 'CRITICAL')
            mod = sum(1 for x in (res.get('findings') or []) if str(x.get('severity')).upper() == 'MODERATE')
            print(
                f"  [{res['batch_name']}] status={res.get('status')} findings={n_f} "
                f"(CRIT={crit}, MOD={mod}) ({res.get('elapsed_sec', '?')}s)",
                flush=True,
            )

    results.sort(key=lambda r: r['batch_name'])
    out_json = os.path.join(OUT_DIR, 'audit_report.json')
    with open(out_json, 'w', encoding='utf-8') as f:
        json.dump(results, f, ensure_ascii=False, indent=2)

    # Resumo consolidado
    all_findings = []
    for r in results:
        for fd in (r.get('findings') or []):
            fd_copy = dict(fd)
            fd_copy['batch'] = r['batch_name']
            all_findings.append(fd_copy)

    crit_list = [x for x in all_findings if str(x.get('severity')).upper() == 'CRITICAL']
    mod_list = [x for x in all_findings if str(x.get('severity')).upper() == 'MODERATE']
    min_list = [x for x in all_findings if str(x.get('severity')).upper() == 'MINOR']
    errors = [r for r in results if r.get('status') == 'ERROR']

    md_lines = [
        '# Relatorio de Auditoria Fina Textual (DeepSeek Original v4-pro)',
        '',
        f'- **Lotes auditados:** {len(results)} ({len(errors)} erros de API)',
        f'- **Total de apontamentos:** {len(all_findings)} (`CRITICAL`: {len(crit_list)}, `MODERATE`: {len(mod_list)}, `MINOR`: {len(min_list)})',
        '',
    ]
    for sev_label, items in [('CRITICAL', crit_list), ('MODERATE', mod_list), ('MINOR', min_list)]:
        if not items:
            continue
        md_lines.append(f'## {sev_label} ({len(items)})')
        for it in items:
            md_lines.append(
                f"- **[{it.get('item_id')}]** (`{it.get('batch')}` · `{it.get('field')}`): "
                f"{it.get('issue')} -> **Correcao:** {it.get('suggested_fix')}"
            )
        md_lines.append('')

    out_md = os.path.join(OUT_DIR, 'audit_report.md')
    with open(out_md, 'w', encoding='utf-8') as f:
        f.write('\n'.join(md_lines))

    print(f"\n=== RESUMO FINAL ===")
    print(f"CRITICAL={len(crit_list)} | MODERATE={len(mod_list)} | MINOR={len(min_list)} | API_ERRORS={len(errors)}")
    print(f"Relatorio salvo em: {out_md}")


if __name__ == '__main__':
    main()
