#!/usr/bin/env python3
"""
Generate original, loop-friendly cozy ambient audio tracks (CC0 1.0)
for Cozy Tavern and encode them as lightweight MP3 files in public/audio/ambient/.

Usage:
  python3 scripts/generate-ambient-audio.py
"""

from __future__ import annotations

import math
import os
import random
import struct
import subprocess
import tempfile
import wave
from pathlib import Path

SAMPLE_RATE = 24000
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "audio" / "ambient"


def midi_to_freq(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def lowpass_inplace(samples: list[float], cutoff_hz: float) -> None:
    rc = 1.0 / (2.0 * math.pi * cutoff_hz)
    dt = 1.0 / SAMPLE_RATE
    alpha = dt / (rc + dt)
    prev = 0.0
    for i, x in enumerate(samples):
        prev = prev + alpha * (x - prev)
        samples[i] = prev


def add_tone(
    buf: list[float],
    start_sec: float,
    dur_sec: float,
    freq: float,
    amp: float,
    attack_sec: float = 0.02,
    harmonics: tuple[tuple[float, float], ...] = ((1.0, 1.0), (2.0, 0.28), (3.0, 0.08)),
    vibrato_hz: float = 0.0,
    vibrato_depth: float = 0.0,
) -> None:
    n_total = len(buf)
    start_idx = int(start_sec * SAMPLE_RATE)
    end_idx = min(n_total, int((start_sec + dur_sec) * SAMPLE_RATE))
    if end_idx <= start_idx:
        return
    attack_samples = max(1, int(attack_sec * SAMPLE_RATE))
    length = end_idx - start_idx
    two_pi = 2.0 * math.pi
    for i in range(length):
        t = i / SAMPLE_RATE
        env = min(1.0, i / attack_samples) * math.exp(-3.4 * t / max(dur_sec, 0.05))
        if i > length - 600:
            env *= (length - i) / 600.0
        f = freq * (1.0 + vibrato_depth * math.sin(two_pi * vibrato_hz * t)) if vibrato_hz else freq
        val = 0.0
        for mult, weight in harmonics:
            val += weight * math.sin(two_pi * f * mult * t)
        buf[start_idx + i] += val * amp * env


def add_soft_brush(buf: list[float], start_sec: float, amp: float, rng: random.Random) -> None:
    start_idx = int(start_sec * SAMPLE_RATE)
    dur_samples = int(0.065 * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + dur_samples)
    for i in range(start_idx, end_idx):
        env = math.exp(-5.0 * (i - start_idx) / max(dur_samples, 1))
        buf[i] += (rng.random() * 2.0 - 1.0) * amp * env


def add_warm_kick(buf: list[float], start_sec: float, amp: float) -> None:
    start_idx = int(start_sec * SAMPLE_RATE)
    dur_samples = int(0.18 * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + dur_samples)
    phase = 0.0
    for i in range(start_idx, end_idx):
        t = (i - start_idx) / SAMPLE_RATE
        freq = 92.0 * math.exp(-18.0 * t) + 46.0
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        env = math.exp(-14.0 * t)
        buf[i] += math.sin(phase) * amp * env


def apply_loop_fade(buf: list[float], fade_sec: float = 0.35) -> None:
    fade_n = min(len(buf) // 4, int(fade_sec * SAMPLE_RATE))
    for i in range(fade_n):
        w = 0.5 - 0.5 * math.cos(math.pi * i / fade_n)
        buf[i] *= w
        buf[-1 - i] *= w


def normalize(buf: list[float], peak: float = 0.48) -> None:
    max_val = max((abs(x) for x in buf), default=1.0)
    if max_val > 1e-6:
        scale = peak / max_val
        for i in range(len(buf)):
            buf[i] *= scale


def render_cafe_jazz_piano() -> tuple[list[float], int]:
    """32s warm cafe jazz piano ii-V-I-vi progression at 84 BPM."""
    duration = 32
    buf = [0.0] * (duration * SAMPLE_RATE)
    rng = random.Random(3101)
    beat = 60.0 / 84.0
    chords = [
        # Dm9, G13, Cmaj9, A7b13
        ([50, 57, 60, 64, 69], [72, 74, 76, 72]),
        ([43, 53, 59, 64, 69], [71, 74, 72, 69]),
        ([48, 55, 59, 62, 67], [71, 72, 76, 74]),
        ([45, 55, 61, 65, 69], [72, 69, 67, 64]),
    ]
    piano_harm = ((1.0, 1.0), (2.0, 0.36), (3.0, 0.12), (4.0, 0.04))
    bass_harm = ((1.0, 1.0), (2.0, 0.25))

    bar_sec = beat * 4.0
    n_bars = int(duration / bar_sec)
    for bar in range(n_bars):
        voicing, melody = chords[bar % len(chords)]
        t0 = bar * bar_sec
        # Walking warm upright bass
        add_tone(buf, t0, beat * 2.1, midi_to_freq(voicing[0] - 12), 0.22, 0.015, bass_harm)
        add_tone(buf, t0 + beat * 2.0, beat * 2.0, midi_to_freq(voicing[0] - 5), 0.18, 0.015, bass_harm)
        # Comping piano chords on beat 1 and syncopated 2.5
        for idx, note in enumerate(voicing[1:]):
            add_tone(buf, t0 + idx * 0.018, beat * 2.6, midi_to_freq(note), 0.11, 0.012, piano_harm)
            add_tone(buf, t0 + beat * 2.5 + idx * 0.015, beat * 1.6, midi_to_freq(note), 0.085, 0.012, piano_harm)
        # Gentle improvised top line
        for step, m_note in enumerate(melody):
            if (bar + step) % 3 != 2:
                add_tone(buf, t0 + step * beat + 0.08, beat * 1.25, midi_to_freq(m_note), 0.075, 0.01, piano_harm)
        # Soft brushed swing hi-hat
        for b in range(4):
            add_soft_brush(buf, t0 + b * beat, 0.018 if b % 2 == 1 else 0.01, rng)
            if b % 2 == 1:
                add_soft_brush(buf, t0 + (b + 0.66) * beat, 0.008, rng)

    lowpass_inplace(buf, 3400.0)
    apply_loop_fade(buf)
    normalize(buf, 0.45)
    return buf, duration


def render_winter_lofi() -> tuple[list[float], int]:
    """32s mellow winter lo-fi Rhodes chords with soft pulse and vinyl warmth."""
    duration = 32
    buf = [0.0] * (duration * SAMPLE_RATE)
    rng = random.Random(3102)
    beat = 60.0 / 76.0
    chords = [
        [53, 60, 64, 67, 72],  # Fmaj9
        [52, 59, 62, 67, 71],  # Em7
        [50, 57, 60, 64, 69],  # Dm9
        [48, 55, 59, 64, 67],  # Cmaj7
    ]
    rhodes_harm = ((1.0, 1.0), (2.0, 0.16), (3.0, 0.05))
    bar_sec = beat * 4.0
    n_bars = int(duration / bar_sec)
    for bar in range(n_bars):
        voicing = chords[bar % len(chords)]
        t0 = bar * bar_sec
        for idx, note in enumerate(voicing):
            add_tone(
                buf,
                t0 + idx * 0.025,
                bar_sec * 0.96,
                midi_to_freq(note),
                0.105,
                0.04,
                rhodes_harm,
                vibrato_hz=3.2,
                vibrato_depth=0.0022,
            )
        # Mellow lo-fi beat
        add_warm_kick(buf, t0, 0.24)
        add_warm_kick(buf, t0 + beat * 2.5, 0.18)
        add_soft_brush(buf, t0 + beat * 1.0, 0.022, rng)
        add_soft_brush(buf, t0 + beat * 3.0, 0.024, rng)
        # Gentle bell sparkle
        sparkle = voicing[-1] + (12 if bar % 2 == 0 else 7)
        add_tone(buf, t0 + beat * 1.5, beat * 1.4, midi_to_freq(sparkle), 0.04, 0.015, ((1.0, 1.0), (2.0, 0.1)))

    # Subtle cozy vinyl dust
    for _ in range(duration * 14):
        idx = rng.randrange(0, len(buf) - 20)
        amp = rng.uniform(0.004, 0.016)
        buf[idx] += amp
        buf[idx + 1] -= amp * 0.6

    lowpass_inplace(buf, 2600.0)
    apply_loop_fade(buf)
    normalize(buf, 0.44)
    return buf, duration


def render_chillhop_lounge() -> tuple[list[float], int]:
    """32s warm jazzy chillhop lounge at 80 BPM."""
    duration = 32
    buf = [0.0] * (duration * SAMPLE_RATE)
    rng = random.Random(3103)
    beat = 60.0 / 80.0
    chords = [
        [45, 55, 59, 60, 64],  # Am9
        [50, 57, 60, 64, 67],  # Dm11
        [43, 53, 57, 59, 64],  # G13
        [48, 55, 59, 62, 64],  # Cmaj9
    ]
    keys_harm = ((1.0, 1.0), (2.0, 0.22), (3.0, 0.09))
    bar_sec = beat * 4.0
    n_bars = int(duration / bar_sec)
    for bar in range(n_bars):
        voicing = chords[bar % len(chords)]
        t0 = bar * bar_sec
        add_tone(buf, t0, bar_sec * 0.9, midi_to_freq(voicing[0] - 12), 0.22, 0.03, ((1.0, 1.0), (2.0, 0.15)))
        for idx, note in enumerate(voicing[1:]):
            add_tone(buf, t0 + idx * 0.02, beat * 2.2, midi_to_freq(note), 0.1, 0.02, keys_harm)
            add_tone(buf, t0 + beat * 2.25 + idx * 0.02, beat * 1.75, midi_to_freq(note), 0.085, 0.02, keys_harm)
        add_warm_kick(buf, t0, 0.22)
        add_warm_kick(buf, t0 + beat * 2.0, 0.16)
        for sub in range(8):
            add_soft_brush(buf, t0 + sub * beat * 0.5, 0.012 if sub % 2 == 0 else 0.007, rng)

    lowpass_inplace(buf, 3000.0)
    apply_loop_fade(buf)
    normalize(buf, 0.44)
    return buf, duration


def render_winter_hearth() -> tuple[list[float], int]:
    """28s gentle crackling winter hearth ambience with warm harmonic drone."""
    duration = 28
    n = duration * SAMPLE_RATE
    buf = [0.0] * n
    rng = random.Random(3104)

    # Warm brown-noise hearth rumble
    rumble = 0.0
    for i in range(n):
        rumble = 0.992 * rumble + (rng.random() * 2.0 - 1.0) * 0.04
        buf[i] = rumble

    # Soft wood crackles and pops
    for _ in range(duration * 18):
        idx = rng.randrange(0, n - 120)
        pop_len = rng.randint(12, 70)
        amp = rng.uniform(0.025, 0.11)
        for j in range(pop_len):
            env = math.exp(-6.0 * j / pop_len)
            buf[idx + j] += (rng.random() * 2.0 - 1.0) * amp * env

    # Sparse warm hearth pad chords (C2, G2, E3, B3)
    pad_harm = ((1.0, 1.0), (2.0, 0.15))
    for bar, notes in enumerate(([48, 55, 64], [45, 52, 60], [41, 53, 60], [43, 55, 59])):
        t0 = bar * 7.0
        for note in notes:
            add_tone(buf, t0, 6.8, midi_to_freq(note), 0.045, 1.2, pad_harm)

    lowpass_inplace(buf, 2200.0)
    apply_loop_fade(buf, 0.6)
    normalize(buf, 0.40)
    return buf, duration


TRACK_GENERATORS = [
    ("cafe-jazz-piano.mp3", render_cafe_jazz_piano),
    ("winter-lofi-beats.mp3", render_winter_lofi),
    ("chillhop-hearth-lounge.mp3", render_chillhop_lounge),
    ("winter-hearth-ambience.mp3", render_winter_hearth),
]


def write_mp3(samples: list[float], out_path: Path) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        wav_path = tmp.name
    try:
        with wave.open(wav_path, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(SAMPLE_RATE)
            pcm = bytearray(len(samples) * 2)
            for i, s in enumerate(samples):
                clamped = max(-1.0, min(1.0, s))
                struct.pack_into("<h", pcm, i * 2, int(clamped * 32767))
            wf.writeframes(pcm)

        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-i",
                wav_path,
                "-codec:a",
                "libmp3lame",
                "-b:a",
                "64k",
                "-ar",
                str(SAMPLE_RATE),
                str(out_path),
            ],
            check=True,
        )
    finally:
        if os.path.exists(wav_path):
            os.unlink(wav_path)


def main() -> None:
    for filename, fn in TRACK_GENERATORS:
        samples, duration = fn()
        out_path = OUT_DIR / filename
        write_mp3(samples, out_path)
        size_kb = out_path.stat().st_size / 1024
        print(f"Generated {out_path.relative_to(ROOT)} ({duration}s, {size_kb:.1f} KiB)")


if __name__ == "__main__":
    main()
