#!/usr/bin/env python3
"""
Fabrica de pilulas de audio usando AWS Polly (Carolina / Generative em us-east-1).
- Cache por SHA-256 do roteiro + voz + engine (nunca gasta credito a toa se o texto nao mudou)
- Chunking seguro <= 2500 chars respeitando paragrafos e frases
- Medicao exata da duracao MP3 em Python puro (sem depender de ffprobe/ffmpeg)
"""
import argparse
import configparser
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

from validate_audio_scripts import validate_episode, compute_script_sha256

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
AUDIO_ROOT = os.path.join(REPO_ROOT, 'content', 'audios')
SCRIPTS_DIR = os.path.join(AUDIO_ROOT, 'scripts')
OUT_DIR = os.path.join(AUDIO_ROOT, 'out')
EPISODES_FILE = os.path.join(AUDIO_ROOT, 'episodes.json')
AWS_CREDS_FILE = os.environ.get(
    'ESTUDOS_AWS_CREDENTIALS',
    '/home/jota/Documentos/Projeto-Estudos-Ingrid/secrets/aws-conta-397759110014.credentials',
)

MAX_CHUNK_CHARS = 2500


def mp3_duration_seconds(path: str) -> int:
    with open(path, 'rb') as f:
        data = f.read()
    br_v2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
    br_v1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
    sr_v2 = [22050, 24000, 16000, 0]
    sr_v1 = [44100, 48000, 32000, 0]

    i = 0
    total = 0.0
    n = len(data)
    while i < n - 4:
        if data[i] == 0xFF and (data[i + 1] & 0xE0) == 0xE0:
            ver = (data[i + 1] >> 3) & 0x03
            layer = (data[i + 1] >> 1) & 0x03
            br_idx = (data[i + 2] >> 4) & 0x0F
            sr_idx = (data[i + 2] >> 2) & 0x03
            pad = (data[i + 2] >> 1) & 0x01
            if layer == 1 and br_idx not in (0, 15) and sr_idx != 3:
                if ver == 3:
                    br, sr, spf = br_v1[br_idx] * 1000, sr_v1[sr_idx], 1152
                    flen = (144 * br) // sr + pad
                elif ver == 2:
                    br, sr, spf = br_v2[br_idx] * 1000, sr_v2[sr_idx], 576
                    flen = (72 * br) // sr + pad
                else:
                    i += 1
                    continue
                if flen > 0:
                    total += spf / sr
                    i += flen
                    continue
        i += 1
    return int(round(total))


def strip_id3v2(mp3_bytes: bytes) -> bytes:
    if len(mp3_bytes) >= 10 and mp3_bytes[:3] == b'ID3':
        size = (
            ((mp3_bytes[6] & 0x7F) << 21)
            | ((mp3_bytes[7] & 0x7F) << 14)
            | ((mp3_bytes[8] & 0x7F) << 7)
            | (mp3_bytes[9] & 0x7F)
        )
        return mp3_bytes[10 + size:]
    return mp3_bytes


def chunk_text(text: str, max_chars: int = MAX_CHUNK_CHARS) -> list[str]:
    paras = [p.strip() for p in re.split(r'\n\s*\n', text.strip()) if p.strip()]
    chunks: list[str] = []
    cur = ''
    for p in paras:
        if len(p) > max_chars:
            # Split long paragraph by sentence boundary
            sentences = re.split(r'(?<=[.!?])\s+', p)
            for s in sentences:
                if cur and len(cur) + len(s) + 1 > max_chars:
                    chunks.append(cur.strip())
                    cur = s
                else:
                    cur = (cur + ' ' + s).strip()
        elif cur and len(cur) + len(p) + 2 > max_chars:
            chunks.append(cur.strip())
            cur = p
        else:
            cur = (cur + '\n\n' + p).strip() if cur else p
    if cur:
        chunks.append(cur.strip())
    return chunks


def load_aws_env() -> dict:
    cp = configparser.ConfigParser()
    if not os.path.exists(AWS_CREDS_FILE):
        raise FileNotFoundError(f"Credenciais AWS nao encontradas em {AWS_CREDS_FILE}")
    cp.read(AWS_CREDS_FILE)
    env = os.environ.copy()
    env['AWS_ACCESS_KEY_ID'] = cp.get('default', 'aws_access_key_id').strip()
    env['AWS_SECRET_ACCESS_KEY'] = cp.get('default', 'aws_secret_access_key').strip()
    env['AWS_CONFIG_FILE'] = '/dev/null'
    env['AWS_SHARED_CREDENTIALS_FILE'] = '/dev/null'
    env.pop('AWS_SESSION_TOKEN', None)
    env.pop('AWS_PROFILE', None)
    return env


def synthesize_polly(env: dict, text: str, voice: str, engine: str, region: str, out_path: str) -> int:
    chunks = chunk_text(text)
    parts: list[bytes] = []
    total_chars = 0
    for idx, chunk in enumerate(chunks, 1):
        tmp_path = f"{out_path}.part{idx}.mp3"
        total_chars += len(chunk)
        p = subprocess.run([
            shutil.which('aws') or '/home/jota/.local/bin/aws',
            'polly', 'synthesize-speech',
            '--region', region,
            '--engine', engine,
            '--voice-id', voice,
            '--language-code', 'pt-BR',
            '--output-format', 'mp3',
            '--text', chunk,
            tmp_path,
        ], env=env, capture_output=True, text=True, timeout=60)
        if p.returncode != 0:
            raise RuntimeError(f"Polly erro (chunk {idx}/{len(chunks)}): {p.stderr.strip()}")
        with open(tmp_path, 'rb') as f:
            raw = f.read()
        os.remove(tmp_path)
        parts.append(raw if idx == 1 else strip_id3v2(raw))

    with open(out_path, 'wb') as f:
        for b in parts:
            f.write(b)
    return total_chars


def main():
    parser = argparse.ArgumentParser(description='Gera MP3s de revisao ativa com AWS Polly Carolina Generative')
    parser.add_argument('--only', help='Gerar apenas um episode id especifico')
    parser.add_argument('--force', action='store_true', help='Ignora cache SHA-256 e gera novamente')
    args = parser.parse_args()

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(EPISODES_FILE, encoding='utf-8') as f:
        episodes = json.load(f)

    aws_env = None
    manifest = []
    total_synthesized_chars = 0

    for ep in episodes:
        if args.only and ep['id'] != args.only:
            continue

        # GATE OBRIGATORIO: nunca sintetiza episodio sem revisao humana aprovada + referencias + sha256 integro
        errs, _ = validate_episode(ep, require_approved=True)
        if errs:
            print(f"[BLOQUEADO] {ep['id']} nao aprovado para sintese:")
            for e in errs:
                print(f"            - {e}")
            continue

        out_mp3 = os.path.join(OUT_DIR, ep['file_name'])
        hash_file = out_mp3 + '.sha256'
        src_type = ep.get('source', 'polly')

        if src_type == 'static':
            static_src = os.path.join(REPO_ROOT, ep['static_path'])
            if not os.path.isfile(static_src):
                raise FileNotFoundError(f"Arquivo estatico ausente: {static_src}")
            shutil.copy2(static_src, out_mp3)
            print(f"[STATIC] {ep['id']} -> {ep['file_name']}")
        else:
            script_path = os.path.join(SCRIPTS_DIR, f"{ep['id']}.txt")
            if not os.path.isfile(script_path):
                print(f"[SKIP] Roteiro nao encontrado ainda: {script_path}")
                continue
            with open(script_path, encoding='utf-8') as f:
                text = f.read().strip()
            voice = ep.get('voice', 'Carolina')
            engine = ep.get('engine', 'generative')
            region = ep.get('region', 'us-east-1')

            digest = hashlib.sha256(f"{voice}|{engine}|{region}|{text}".encode('utf-8')).hexdigest()
            cached_hash = open(hash_file).read().strip() if os.path.isfile(hash_file) else ''
            if not args.force and os.path.isfile(out_mp3) and cached_hash == digest:
                print(f"[CACHE] {ep['id']} ({voice}/{engine}) inalterado")
            else:
                if aws_env is None:
                    aws_env = load_aws_env()
                chars = synthesize_polly(aws_env, text, voice, engine, region, out_mp3)
                total_synthesized_chars += chars
                with open(hash_file, 'w', encoding='utf-8') as f:
                    f.write(digest)
                print(f"[POLLY] {ep['id']} ({voice}/{engine}) -> {chars} chars sintetizados")

        transcript_text = ''
        if src_type != 'static':
            with open(os.path.join(SCRIPTS_DIR, f"{ep['id']}.txt"), encoding='utf-8') as f:
                transcript_text = f.read().strip()

        dur = mp3_duration_seconds(out_mp3)
        size = os.path.getsize(out_mp3)
        manifest.append({
            'id': ep['id'],
            'topic_id': ep.get('topic_id'),
            'discipline': ep.get('discipline'),
            'title': ep['title'],
            'description': ep.get('description', ''),
            'voice': ep.get('voice', 'Carolina'),
            'duration_seconds': dur,
            'file_name': ep['file_name'],
            'file_size_bytes': size,
            'order_index': ep.get('order_index', 1),
            'active': ep.get('active', True),
            'references': ep.get('references', []),
            'transcript': transcript_text,
            'review_status': ep.get('review_status'),
            'reviewed_by': ep.get('reviewed_by', ''),
            'reviewed_at': ep.get('reviewed_at', ''),
        })
        print(f"        duracao={dur}s ({dur//60}m{dur%60:02d}s) | tamanho={size/1024:.1f} KB")

    manifest_path = os.path.join(OUT_DIR, 'manifest.generated.json')
    with open(manifest_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    est_cost = (total_synthesized_chars / 1_000_000.0) * 30.0
    print(f"\nConcluido: {len(manifest)} episodios prontos | {total_synthesized_chars} chars novos (~US$ {est_cost:.4f})")


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f"ERRO: {exc}", file=sys.stderr)
        sys.exit(1)
