#!/usr/bin/env python3
"""
Motor de Pos-Producao Sonora Variada (Anti-Repeticao) para Podcasts de Estudo.

- Sintetiza micro-vinhetas musicais suaves e limpas em WAV (zero copyright, zero peso no repo)
- Garante rotacao deterministica sem repetir o mesmo perfil em episodios consecutivos
- Monta os blocos falados nos cortes exatos com pausas naturais de respiracao,
  stingers sutis (-18 dB) apenas nos pivôs estruturais e normalizacao EBU R128 (-16 LUFS) via ffmpeg.
"""
import hashlib
import json
import math
import os
import shutil
import struct
import subprocess
import tempfile
import wave

SAMPLE_RATE = 24000

# Paletas sonoras distintas — rotacionadas para nunca soar repetitivo
PROFILES = [
    {
        'name': 'warm_pad_subtle',
        'intro': 'intro_warm_pad',
        'pivot_pegadinha': 'stinger_soft_alert',
        'pivot_fechamento': None,
        'outro': 'outro_soft_fade',
        'pause_sec': 0.65,
    },
    {
        'name': 'clean_conversation',
        'intro': 'intro_minimal_pulse',
        'pivot_pegadinha': None,
        'pivot_fechamento': None,
        'outro': None,
        'pause_sec': 0.72,
    },
    {
        'name': 'marimba_fresh',
        'intro': 'intro_marimba_rise',
        'pivot_pegadinha': 'stinger_page_drop',
        'pivot_fechamento': 'stinger_resolve',
        'outro': 'outro_soft_fade',
        'pause_sec': 0.60,
    },
    {
        'name': 'piano_calm',
        'intro': 'intro_piano_bell',
        'pivot_pegadinha': 'stinger_chime_up',
        'pivot_fechamento': None,
        'outro': 'outro_minimal_end',
        'pause_sec': 0.68,
    },
    {
        'name': 'editorial_minimal',
        'intro': None,
        'pivot_pegadinha': 'stinger_soft_alert',
        'pivot_fechamento': 'stinger_resolve',
        'outro': 'outro_minimal_end',
        'pause_sec': 0.62,
    },
]


def _write_wav(path: str, samples: list[float], sample_rate: int = SAMPLE_RATE) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with wave.open(path, 'wb') as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for s in samples:
            v = max(-0.98, min(0.98, s))
            frames += struct.pack('<h', int(v * 32767))
        wf.writeframes(bytes(frames))


def _env_adsr(t: float, dur: float, attack: float = 0.04, decay_tau: float = 0.45) -> float:
    if t < 0 or t > dur:
        return 0.0
    a = min(1.0, t / max(1e-4, attack))
    tail_start = max(0.0, dur - 0.12)
    tail = 1.0 if t < tail_start else max(0.0, (dur - t) / 0.12)
    return a * math.exp(-t / max(1e-3, decay_tau)) * tail


def _warm_tone(freq: float, t: float) -> float:
    # Fundamental + soft 2nd & 3rd harmonics for warm acoustic feel (no harsh beep)
    return (
        0.72 * math.sin(2.0 * math.pi * freq * t)
        + 0.20 * math.sin(2.0 * math.pi * freq * 2.0 * t)
        + 0.08 * math.sin(2.0 * math.pi * freq * 3.0 * t)
    )


def _synth_chord(freqs: list[float], dur: float, gain: float = 0.14, attack: float = 0.18, tau: float = 0.9) -> list[float]:
    n = int(dur * SAMPLE_RATE)
    out = [0.0] * n
    scale = gain / max(1, len(freqs))
    for i in range(n):
        t = i / SAMPLE_RATE
        env = _env_adsr(t, dur, attack=attack, decay_tau=tau)
        val = sum(_warm_tone(f, t) for f in freqs)
        out[i] = val * env * scale
    return out


def _synth_notes(notes: list[tuple[float, float, float]], dur: float, gain: float = 0.13) -> list[float]:
    """notes = list of (start_sec, freq_hz, tau_sec)"""
    n = int(dur * SAMPLE_RATE)
    out = [0.0] * n
    for start, freq, tau in notes:
        s_idx = int(start * SAMPLE_RATE)
        for i in range(s_idx, n):
            t = (i - s_idx) / SAMPLE_RATE
            env = _env_adsr(t, dur - start, attack=0.015, decay_tau=tau)
            out[i] += _warm_tone(freq, t) * env * gain
    return out


THINK_CUES = [
    'think_soft_ticks',
    'think_pluck_count',
    'think_mellow_swell',
    'think_glass_pulse',
]


def ensure_cue_wav(cue_name: str, cache_dir: str) -> str:
    path = os.path.join(cache_dir, f'{cue_name}.wav')
    if os.path.isfile(path):
        return path

    if cue_name == 'intro_warm_pad':
        # Cmaj9 soft swell (C4, E4, G4, B4, D5)
        samples = _synth_chord([261.63, 329.63, 392.00, 493.88, 587.33], dur=1.55, gain=0.14, attack=0.25, tau=0.85)
    elif cue_name == 'intro_marimba_rise':
        # Soft plucked D4 -> F#4 -> A4 -> D5
        samples = _synth_notes([
            (0.00, 293.66, 0.28),
            (0.16, 369.99, 0.28),
            (0.32, 440.00, 0.32),
            (0.50, 587.33, 0.55),
        ], dur=1.35, gain=0.12)
    elif cue_name == 'intro_piano_bell':
        # Gmaj7 warm bell
        samples = _synth_chord([196.00, 246.94, 293.66, 369.99, 493.88], dur=1.45, gain=0.13, attack=0.05, tau=0.65)
    elif cue_name == 'intro_minimal_pulse':
        # Subtle two-note opening (A3 -> E4)
        samples = _synth_notes([
            (0.00, 220.00, 0.32),
            (0.22, 329.63, 0.45),
        ], dur=0.95, gain=0.11)
    elif cue_name == 'stinger_chime_up':
        # Gentle ascending fifth (E4 -> B4)
        samples = _synth_notes([
            (0.00, 329.63, 0.22),
            (0.14, 493.88, 0.35),
        ], dur=0.65, gain=0.10)
    elif cue_name == 'stinger_soft_alert':
        # Warm attention cue before VUNESP traps (F4 -> A4 -> C5, soft)
        samples = _synth_notes([
            (0.00, 349.23, 0.18),
            (0.12, 440.00, 0.22),
            (0.24, 523.25, 0.35),
        ], dur=0.72, gain=0.10)
    elif cue_name == 'stinger_page_drop':
        # Single soft woody marimba tap (G4)
        samples = _synth_notes([(0.00, 392.00, 0.20)], dur=0.45, gain=0.10)
    elif cue_name == 'stinger_resolve':
        # Calm resolving interval (G4 -> C5)
        samples = _synth_notes([
            (0.00, 392.00, 0.25),
            (0.18, 523.25, 0.48),
        ], dur=0.80, gain=0.10)
    elif cue_name == 'outro_soft_fade':
        # Gentle descending cadence (E5 -> C5 -> G4 + Cmaj pad)
        samples = _synth_notes([
            (0.00, 659.25, 0.35),
            (0.20, 523.25, 0.40),
            (0.42, 392.00, 0.70),
            (0.42, 261.63, 0.85),
        ], dur=1.55, gain=0.11)
    elif cue_name == 'outro_minimal_end':
        samples = _synth_chord([261.63, 329.63, 392.00], dur=1.10, gain=0.10, attack=0.06, tau=0.55)
    elif cue_name == 'think_soft_ticks':
        # 3 toques suaves tipo marimba/madeira (tempo de pensar) + leve brilho de revelacao (~2.1s)
        samples = _synth_notes([
            (0.22, 330.00, 0.11),
            (0.76, 330.00, 0.11),
            (1.30, 392.00, 0.12),
            (1.78, 523.25, 0.24),
        ], dur=2.15, gain=0.12)
    elif cue_name == 'think_pluck_count':
        # 3 notas ascendentes suaves "1... 2... 3..." para a ouvinte formular a resposta (~2.1s)
        samples = _synth_notes([
            (0.20, 293.66, 0.18),
            (0.75, 369.99, 0.18),
            (1.30, 440.00, 0.20),
            (1.80, 587.33, 0.26),
        ], dur=2.20, gain=0.11)
    elif cue_name == 'think_mellow_swell':
        # Acorde calmo respirando enquanto pensa + toque sutil antes da resposta (~2.1s)
        base = _synth_chord([293.66, 369.99, 440.00, 554.37], dur=1.75, gain=0.10, attack=0.35, tau=0.95)
        ping = _synth_notes([(1.65, 587.33, 0.28)], dur=2.15, gain=0.11)
        samples = [ping[i] + (base[i] if i < len(base) else 0.0) for i in range(len(ping))]
    elif cue_name == 'think_glass_pulse':
        # 2 pulsos cristalinos espacados, minimalista e elegante (~2.0s)
        samples = _synth_notes([
            (0.28, 440.00, 0.30),
            (1.05, 523.25, 0.32),
            (1.68, 659.25, 0.24),
        ], dur=2.05, gain=0.10)
    else:
        samples = [0.0] * int(0.4 * SAMPLE_RATE)

    _write_wav(path, samples)
    return path


def make_silence_wav(path: str, seconds: float) -> str:
    n = max(1, int(seconds * SAMPLE_RATE))
    _write_wav(path, [0.0] * n)
    return path


def choose_sound_plan(topic_id: str, discipline: str, history_path: str | None = None) -> dict:
    """
    Seleciona um perfil sonoro evitando repetir qualquer um dos 2 ultimos perfis usados.
    """
    recent = []
    if history_path and os.path.isfile(history_path):
        try:
            with open(history_path, encoding='utf-8') as f:
                recent = json.load(f)
        except Exception:
            recent = []

    blocked = set(recent[-2:])
    candidates = [p for p in PROFILES if p['name'] not in blocked] or PROFILES
    h = int(hashlib.sha256(f'{topic_id}:{discipline}'.encode()).hexdigest()[:8], 16)
    chosen = dict(candidates[h % len(candidates)])

    if history_path:
        os.makedirs(os.path.dirname(history_path), exist_ok=True)
        recent.append(chosen['name'])
        with open(history_path, 'w', encoding='utf-8') as f:
            json.dump(recent[-20:], f)
    return chosen


def assemble_episode(
    block_mp3s: list[str],
    block_types: list[str],
    sound_plan: dict,
    output_mp3: str,
    cue_cache_dir: str | None = None,
) -> dict:
    """
    Monta os blocos sintetizados nos pontos exatos de corte com transicoes sutis e
    normalizacao EBU R128 (-16 LUFS) usando ffmpeg.
    """
    os.makedirs(os.path.dirname(os.path.abspath(output_mp3)), exist_ok=True)
    ffmpeg_bin = shutil.which('ffmpeg')

    if not ffmpeg_bin:
        # Fallback limpo caso rode sem ffmpeg instalado (concatena frames MP3 24kHz da Polly)
        with open(output_mp3, 'wb') as out:
            for p in block_mp3s:
                if not p:
                    continue
                with open(p, 'rb') as f:
                    out.write(f.read())
        return {'mixed_with_ffmpeg': False, 'profile': sound_plan['name'], 'stingers_used': []}

    stingers_used = []
    pause_sec = float(sound_plan.get('pause_sec', 0.65))
    think_offset = int(hashlib.sha256(sound_plan['name'].encode()).hexdigest()[:4], 16)
    think_count = 0

    with tempfile.TemporaryDirectory(prefix='estudos_mix_') as tmp:
        cues_dir = cue_cache_dir or os.path.join(tmp, 'cues')
        os.makedirs(cues_dir, exist_ok=True)

        timeline_wavs: list[str] = []
        idx = 0

        def add_audio(src_path: str, is_cue: bool = False) -> None:
            nonlocal idx
            wav_path = os.path.join(tmp, f'seg_{idx:03d}.wav')
            idx += 1
            cmd = [ffmpeg_bin, '-y', '-v', 'error', '-i', src_path]
            if is_cue:
                cmd += ['-af', 'volume=0.95,aresample=24000']
            else:
                # Trim harsh silence at Polly edges while keeping natural breathing
                cmd += ['-af', 'aresample=24000']
            cmd += ['-ac', '1', '-ar', str(SAMPLE_RATE), '-c:a', 'pcm_s16le', wav_path]
            subprocess.run(cmd, check=True)
            timeline_wavs.append(wav_path)

        def add_pause(sec: float) -> None:
            nonlocal idx
            p_wav = os.path.join(tmp, f'seg_{idx:03d}.wav')
            idx += 1
            make_silence_wav(p_wav, sec)
            timeline_wavs.append(p_wav)

        # Intro sutil (opcional conforme perfil)
        if sound_plan.get('intro'):
            add_audio(ensure_cue_wav(sound_plan['intro'], cues_dir), is_cue=True)
            stingers_used.append(sound_plan['intro'])
            add_pause(0.18)

        # Blocos falados nos cortes exatos + pausas interativas [PAUSA_PERGUNTA]
        stinger_budget = 2
        prev_was_think = False
        spoken_idx = 0
        for mp3_path, btype in zip(block_mp3s, block_types):
            if btype == 'pausa_pergunta':
                cue_name = THINK_CUES[(think_offset + think_count) % len(THINK_CUES)]
                think_count += 1
                add_pause(0.18)
                add_audio(ensure_cue_wav(cue_name, cues_dir), is_cue=True)
                stingers_used.append(cue_name)
                add_pause(0.22)
                prev_was_think = True
                continue

            if spoken_idx > 0 and not prev_was_think:
                cue_key = None
                if btype == 'pegadinha' and sound_plan.get('pivot_pegadinha') and stinger_budget > 0:
                    cue_key = sound_plan['pivot_pegadinha']
                elif btype == 'fechamento' and sound_plan.get('pivot_fechamento') and stinger_budget > 0:
                    cue_key = sound_plan['pivot_fechamento']

                if cue_key:
                    add_pause(0.28)
                    add_audio(ensure_cue_wav(cue_key, cues_dir), is_cue=True)
                    stingers_used.append(cue_key)
                    stinger_budget -= 1
                    add_pause(0.25)
                else:
                    add_pause(pause_sec)

            prev_was_think = False
            if mp3_path:
                add_audio(mp3_path, is_cue=False)
                spoken_idx += 1

        # Outro suave (opcional conforme perfil)
        if sound_plan.get('outro'):
            add_pause(0.30)
            add_audio(ensure_cue_wav(sound_plan['outro'], cues_dir), is_cue=True)
            stingers_used.append(sound_plan['outro'])
        else:
            add_pause(0.35)

        concat_list = os.path.join(tmp, 'concat.txt')
        with open(concat_list, 'w', encoding='utf-8') as f:
            for w in timeline_wavs:
                f.write(f"file '{w}'\n")

        raw_wav = os.path.join(tmp, 'raw.wav')
        subprocess.run([
            ffmpeg_bin, '-y', '-v', 'error',
            '-f', 'concat', '-safe', '0', '-i', concat_list,
            '-c', 'copy', raw_wav
        ], check=True)

        # EBU R128 loudness normalization + clean 64kbps mono MP3 (ideal for voice on mobile!)
        subprocess.run([
            ffmpeg_bin, '-y', '-v', 'error',
            '-i', raw_wav,
            '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
            '-ac', '1', '-ar', str(SAMPLE_RATE),
            '-c:a', 'libmp3lame', '-b:a', '64k',
            output_mp3
        ], check=True)

    return {
        'mixed_with_ffmpeg': True,
        'profile': sound_plan['name'],
        'stingers_used': stingers_used,
    }
