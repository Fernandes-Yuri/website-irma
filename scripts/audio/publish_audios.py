#!/usr/bin/env python3
"""
Publica os MP3s gerados em content/audios/out/:
1. Upload duravel para Cloudflare R2 (r2://estudos-irma-backup/media/audios/)
2. Sync para /var/lib/estudos-irma/audios/ na EC2 (via SSM)
3. Upsert idempotente na tabela PostgreSQL audio_episodes
"""
import base64
import configparser
import json
import os
import shutil
import subprocess
import sys
import time

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_DIR = os.path.join(REPO_ROOT, 'content', 'audios', 'out')
MANIFEST_PATH = os.path.join(OUT_DIR, 'manifest.generated.json')
SECRETS_DIR = os.environ.get(
    'ESTUDOS_SECRETS_DIR',
    '/home/jota/Documentos/Projeto-Estudos-Ingrid/secrets',
)
INSTANCE_ID = os.environ.get('ESTUDOS_INSTANCE_ID', 'i-02e9f2563a95d6db8')
AWS_REGION = 'us-east-2'


def load_env(path: str) -> dict:
    d = {}
    with open(path, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith('#') and '=' in line:
                k, v = line.split('=', 1)
                d[k.strip()] = v.strip().strip('"').strip("'")
    return d


def main():
    if not os.path.isfile(MANIFEST_PATH):
        raise FileNotFoundError(f"Execute generate_audios.py primeiro ({MANIFEST_PATH} ausente)")

    with open(MANIFEST_PATH, encoding='utf-8') as f:
        manifest = json.load(f)
    if not manifest:
        print("Nenhum episodio no manifesto.")
        return

    # GATE OBRIGATORIO: bloqueia publicacao de qualquer item nao aprovado ou sem referencias
    for ep in manifest:
        if ep.get('review_status') != 'approved' or not ep.get('references'):
            raise RuntimeError(
                f"PUBLICACAO BLOQUEADA: episodio {ep.get('id')} nao esta com review_status='approved' e referencias validadas."
            )

    aws_bin = shutil.which('aws') or '/home/jota/.local/bin/aws'

    # 1. Upload MP3s to Cloudflare R2 (media/audios/)
    r2 = load_env(os.path.join(SECRETS_DIR, 'r2-estudos-irma-backup.env'))
    r2_env = os.environ.copy()
    r2_env['AWS_ACCESS_KEY_ID'] = r2['CF_R2_ACCESS_KEY_ID']
    r2_env['AWS_SECRET_ACCESS_KEY'] = r2['CF_R2_SECRET_ACCESS_KEY']
    r2_env['AWS_DEFAULT_REGION'] = 'auto'
    r2_env['AWS_CONFIG_FILE'] = '/dev/null'
    r2_env['AWS_SHARED_CREDENTIALS_FILE'] = '/dev/null'
    r2_env.pop('AWS_SESSION_TOKEN', None)
    r2_env.pop('AWS_PROFILE', None)

    for ep in manifest:
        fpath = os.path.join(OUT_DIR, ep['file_name'])
        key = f"media/audios/{ep['file_name']}"
        p = subprocess.run([
            aws_bin, 's3api', 'put-object',
            '--endpoint-url', r2['CF_R2_ENDPOINT_URL'],
            '--bucket', r2['CF_R2_BUCKET_NAME'],
            '--key', key,
            '--content-type', 'audio/mpeg',
            '--body', fpath,
        ], env=r2_env, capture_output=True, text=True, timeout=60)
        if p.returncode != 0:
            raise RuntimeError(f"Erro upload R2 {key}: {p.stderr.strip()}")
        print(f"[R2] Uploaded r2://{r2['CF_R2_BUCKET_NAME']}/{key} ({ep['file_size_bytes']/1024:.1f} KB)")

    # 2. Sync to EC2 + upsert PostgreSQL audio_episodes via SSM
    cp = configparser.ConfigParser()
    cp.read(os.path.join(SECRETS_DIR, 'aws-conta-397759110014.credentials'))
    aws_env = os.environ.copy()
    aws_env['AWS_ACCESS_KEY_ID'] = cp.get('default', 'aws_access_key_id').strip()
    aws_env['AWS_SECRET_ACCESS_KEY'] = cp.get('default', 'aws_secret_access_key').strip()
    aws_env['AWS_CONFIG_FILE'] = '/dev/null'
    aws_env['AWS_SHARED_CREDENTIALS_FILE'] = '/dev/null'
    aws_env['AWS_DEFAULT_REGION'] = AWS_REGION
    aws_env.pop('AWS_SESSION_TOKEN', None)
    aws_env.pop('AWS_PROFILE', None)

    manifest_b64 = base64.b64encode(json.dumps(manifest, ensure_ascii=False).encode('utf-8')).decode()
    remote_cmd = r"""
set -eu
install -d -m 755 -o root -g estudos /var/lib/estudos-irma/audios
echo '__MANIFEST_B64__' | base64 -d > /tmp/audio-manifest.json

python3 - << 'PY'
import json, os, boto3
from botocore.config import Config

env = {}
with open('/etc/estudos-irma/r2-backup.env') as f:
    for line in f:
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip()

s3 = boto3.client(
    's3',
    endpoint_url=env['CF_R2_ENDPOINT_URL'],
    aws_access_key_id=env['CF_R2_ACCESS_KEY_ID'],
    aws_secret_access_key=env['CF_R2_SECRET_ACCESS_KEY'],
    region_name='auto',
    config=Config(signature_version='s3v4'),
)

with open('/tmp/audio-manifest.json', encoding='utf-8') as f:
    episodes = json.load(f)

for ep in episodes:
    dst = os.path.join('/var/lib/estudos-irma/audios', ep['file_name'])
    s3.download_file(env['CF_R2_BUCKET_NAME'], 'media/audios/' + ep['file_name'], dst)
    os.chmod(dst, 0o644)
    print('Synced:', dst, os.path.getsize(dst))
PY

chown -R root:estudos /var/lib/estudos-irma/audios

python3 - << 'PY'
import json, subprocess

with open('/tmp/audio-manifest.json', encoding='utf-8') as f:
    episodes = json.load(f)

def sql_lit(v):
    if v is None:
        return 'NULL'
    return "'" + str(v).replace("'", "''") + "'"

stmts = ["BEGIN;"]
for ep in episodes:
    stmts.append(f'''
INSERT INTO audio_episodes (
    id, topic_id, discipline, title, description, voice,
    duration_seconds, file_name, file_size_bytes, order_index, active,
    references_json, transcript, reviewed_by, reviewed_at, updated_at
) VALUES (
    {sql_lit(ep['id'])}, {sql_lit(ep.get('topic_id'))}, {sql_lit(ep.get('discipline'))},
    {sql_lit(ep['title'])}, {sql_lit(ep.get('description', ''))}, {sql_lit(ep.get('voice', 'Carolina'))},
    {int(ep['duration_seconds'])}, {sql_lit(ep['file_name'])}, {int(ep['file_size_bytes'])},
    {int(ep.get('order_index', 1))}, {'true' if ep.get('active', True) else 'false'},
    {sql_lit(json.dumps(ep.get('references', []), ensure_ascii=False))}::jsonb,
    {sql_lit(ep.get('transcript', ''))},
    {sql_lit(ep.get('reviewed_by', ''))},
    {sql_lit(ep.get('reviewed_at', ''))},
    now()
)
ON CONFLICT (id) DO UPDATE SET
    topic_id         = EXCLUDED.topic_id,
    discipline       = EXCLUDED.discipline,
    title            = EXCLUDED.title,
    description      = EXCLUDED.description,
    voice            = EXCLUDED.voice,
    duration_seconds = EXCLUDED.duration_seconds,
    file_name        = EXCLUDED.file_name,
    file_size_bytes  = EXCLUDED.file_size_bytes,
    order_index      = EXCLUDED.order_index,
    active           = EXCLUDED.active,
    references_json  = EXCLUDED.references_json,
    transcript       = EXCLUDED.transcript,
    reviewed_by      = EXCLUDED.reviewed_by,
    reviewed_at      = EXCLUDED.reviewed_at,
    updated_at       = now();
''')
stmts.append("COMMIT;")
sql = "\n".join(stmts)
p = subprocess.run(['sudo', '-u', 'postgres', 'psql', '-d', 'estudos_irma', '-v', 'ON_ERROR_STOP=1'],
                   input=sql, text=True, capture_output=True)
if p.returncode != 0:
    raise SystemExit(p.stderr)
print(f"Upserted {len(episodes)} audio_episodes in PostgreSQL.")
PY

rm -f /tmp/audio-manifest.json
""".replace('__MANIFEST_B64__', manifest_b64)

    p = subprocess.run([
        aws_bin, 'ssm', 'send-command',
        '--region', AWS_REGION, '--output', 'json',
        '--instance-ids', INSTANCE_ID,
        '--document-name', 'AWS-RunShellScript',
        '--parameters', json.dumps({'commands': [remote_cmd]}),
    ], env=aws_env, capture_output=True, text=True, timeout=30)
    if p.returncode != 0:
        raise RuntimeError(p.stderr)
    cid = json.loads(p.stdout)['Command']['CommandId']

    for _ in range(30):
        time.sleep(2)
        p2 = subprocess.run([
            aws_bin, 'ssm', 'get-command-invocation',
            '--region', AWS_REGION, '--output', 'json',
            '--command-id', cid, '--instance-id', INSTANCE_ID,
        ], env=aws_env, capture_output=True, text=True, timeout=20)
        inv = json.loads(p2.stdout)
        if inv['Status'] in ('Success', 'Failed', 'Cancelled', 'TimedOut'):
            if inv['Status'] != 'Success':
                raise RuntimeError(f"SSM falhou: {inv.get('StandardErrorContent')}")
            print(inv.get('StandardOutputContent', '').strip())
            break


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f"ERRO: {exc}", file=sys.stderr)
        sys.exit(1)
