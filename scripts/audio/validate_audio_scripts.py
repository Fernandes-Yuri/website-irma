#!/usr/bin/env python3
"""
Validador rigoroso de roteiros de audio (gate obrigatorio antes de sintetizar ou publicar).
Regras inegociaveis:
1. Todo episodio precisa ter lista nao-vazia de 'references' (norma + fonte_oficial).
2. Nenhum episodio pode ser sintetizado ou publicado sem review_status == 'approved',
   reviewed_by preenchido, reviewed_at preenchido e approved_script_sha256 igual ao hash atual do .txt.
3. Bloqueia citacao de normas revogadas (COFEN 358/2009, SS 88/2024) sem contexto explicito de revogacao.
4. Gera caderno de revisao humana (content/audios/REVISAO_ROTEIROS.md) com roteiro + referencias lado a lado.
"""
import argparse
import hashlib
import json
import os
import re
import sys

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
AUDIO_ROOT = os.path.join(REPO_ROOT, 'content', 'audios')
EPISODES_FILE = os.path.join(AUDIO_ROOT, 'episodes.json')
SCRIPTS_DIR = os.path.join(AUDIO_ROOT, 'scripts')
REVIEW_DOC = os.path.join(AUDIO_ROOT, 'REVISAO_ROTEIROS.md')


def compute_script_sha256(script_path: str) -> str:
    with open(script_path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def check_outdated_norms(text: str) -> list[str]:
    issues = []
    low = text.lower()
    if '358' in low and '2009' in low:
        if not any(w in low for w in ('revog', 'antiga', 'substitui', '736')):
            issues.append('Cita COFEN 358/2009 sem deixar claro que foi revogada pela COFEN 736/2024.')
    if '88' in low and '2024' in low and 'ss' in low:
        if not any(w in low for w in ('revog', 'antiga', '119')):
            issues.append('Cita Resolucao SS 88/2024 sem deixar claro que foi atualizada/revogada pela SS 119/2026.')
    return issues


def validate_episode(ep: dict, require_approved: bool = False) -> tuple[list[str], list[str]]:
    errors = []
    warnings = []
    eid = ep.get('id', '<sem-id>')

    refs = ep.get('references')
    if not isinstance(refs, list) or len(refs) == 0:
        errors.append(f"[{eid}] Campo 'references' obrigatorio e nao pode estar vazio.")
    else:
        for idx, r in enumerate(refs, 1):
            if not isinstance(r, dict) or not str(r.get('norma', '')).strip() or not str(r.get('fonte_oficial', '')).strip():
                errors.append(f"[{eid}] Referencia #{idx} precisa ter 'norma' e 'fonte_oficial' preenchidos.")

    status = ep.get('review_status', 'draft')
    if status not in ('draft', 'pending_review', 'approved'):
        errors.append(f"[{eid}] review_status invalido: {status!r}.")

    src = ep.get('source', 'polly')
    script_text = ''
    actual_sha = 'static'
    if src != 'static':
        spath = os.path.join(SCRIPTS_DIR, f"{eid}.txt")
        if not os.path.isfile(spath):
            errors.append(f"[{eid}] Roteiro ausente: {spath}")
        else:
            with open(spath, encoding='utf-8') as f:
                script_text = f.read().strip()
            if len(script_text) < 200:
                errors.append(f"[{eid}] Roteiro curto demais ({len(script_text)} chars).")
            actual_sha = compute_script_sha256(spath)
            for issue in check_outdated_norms(script_text):
                errors.append(f"[{eid}] {issue}")

    if status == 'approved':
        if not str(ep.get('reviewed_by', '')).strip() or not str(ep.get('reviewed_at', '')).strip():
            errors.append(f"[{eid}] Episodio 'approved' exige reviewed_by e reviewed_at preenchidos.")
        if src != 'static' and ep.get('approved_script_sha256') != actual_sha:
            errors.append(
                f"[{eid}] Roteiro foi alterado apos aprovacao (sha256 divergente). "
                f"Re-revise e aprove novamente."
            )
    else:
        msg = f"[{eid}] Status='{status}' (bloqueado para sintese/publicacao ate revisao humana)."
        if require_approved:
            errors.append(msg)
        else:
            warnings.append(msg)

    return errors, warnings


def export_review_markdown(episodes: list[dict]) -> None:
    lines = [
        '# Caderno de Revisão Humana de Roteiros de Áudio',
        '',
        '> **Regra:** nenhum áudio é sintetizado no AWS Polly nem publicado na EC2/PWA sem revisão humana explícita (`review_status: "approved"`) e fontes oficiais conferidas.',
        '',
    ]
    for ep in episodes:
        eid = ep['id']
        status = ep.get('review_status', 'draft')
        lines.append(f"## {ep.get('order_index', '-')}. `{eid}` — {ep['title']}")
        lines.append(f"- **Status:** `{status}` | **Tópico:** `{ep.get('topic_id') or 'Geral'}` | **Voz:** `{ep.get('voice')}`")
        if ep.get('reviewed_by'):
            lines.append(f"- **Revisado por:** {ep['reviewed_by']} em {ep.get('reviewed_at', '-')}")
        lines.append('')
        lines.append('### Referências oficiais declaradas')
        for r in ep.get('references', []):
            lines.append(f"- **{r['norma']}** — _{r['fonte_oficial']}_")
        lines.append('')
        if ep.get('source', 'polly') != 'static':
            spath = os.path.join(SCRIPTS_DIR, f"{eid}.txt")
            if os.path.isfile(spath):
                with open(spath, encoding='utf-8') as f:
                    txt = f.read().strip()
                sha = compute_script_sha256(spath)
                lines.append(f"### Roteiro completo (`{len(txt)} chars` · `sha256: {sha[:12]}…`)")
                lines.append('')
                lines.append(txt)
                lines.append('')
                if status != 'approved':
                    lines.append(
                        f"> Para aprovar após revisar: `python3 scripts/audio/validate_audio_scripts.py --approve {eid} --reviewer Yuri`"
                    )
                    lines.append('')
        lines.append('---')
        lines.append('')

    with open(REVIEW_DOC, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))


def main():
    parser = argparse.ArgumentParser(description='Valida roteiros/referencias de audio e gerencia aprovacao humana')
    parser.add_argument('--approve', help='ID do episodio revisado para marcar como approved')
    parser.add_argument('--reviewer', default='Yuri', help='Nome de quem revisou o roteiro')
    parser.add_argument('--strict-approved', action='store_true', help='Falha se houver episodio nao aprovado')
    args = parser.parse_args()

    with open(EPISODES_FILE, encoding='utf-8') as f:
        episodes = json.load(f)

    if args.approve:
        from datetime import date
        found = False
        for ep in episodes:
            if ep['id'] == args.approve:
                found = True
                spath = os.path.join(SCRIPTS_DIR, f"{ep['id']}.txt")
                if ep.get('source', 'polly') != 'static':
                    if not os.path.isfile(spath):
                        raise SystemExit(f"Roteiro nao encontrado: {spath}")
                    ep['approved_script_sha256'] = compute_script_sha256(spath)
                else:
                    ep['approved_script_sha256'] = 'static'
                ep['review_status'] = 'approved'
                ep['reviewed_by'] = args.reviewer
                ep['reviewed_at'] = date.today().isoformat()
                errs, _ = validate_episode(ep, require_approved=True)
                if errs:
                    for e in errs:
                        print("ERRO:", e, file=sys.stderr)
                    sys.exit(1)
                break
        if not found:
            raise SystemExit(f"Episodio nao encontrado: {args.approve}")
        with open(EPISODES_FILE, 'w', encoding='utf-8') as f:
            json.dump(episodes, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print(f"APROVADO: {args.approve} por {args.reviewer}")

    all_errors = []
    all_warnings = []
    for ep in episodes:
        errs, warns = validate_episode(ep, require_approved=args.strict_approved)
        all_errors.extend(errs)
        all_warnings.extend(warns)

    export_review_markdown(episodes)
    print(f"Caderno de revisao atualizado: {REVIEW_DOC}")

    for w in all_warnings:
        print("AVISO:", w)
    if all_errors:
        for e in all_errors:
            print("ERRO:", e, file=sys.stderr)
        sys.exit(1)
    print(f"Validacao concluida: {len(episodes)} episodios verificados ({len(all_warnings)} aguardando revisao humana).")


if __name__ == '__main__':
    main()
