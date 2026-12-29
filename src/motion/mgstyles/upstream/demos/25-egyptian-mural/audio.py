#!/usr/bin/env python3
"""25-egyptian-mural — 称心审判 / WEIGHING OF THE HEART

Standalone procedural score (48 kHz stereo WAV, exactly 10.000 s).
It reads cues.json, the same clock the film uses, so every pluck, drum,
heartbeat, wing pulse, title character and the wedjat's blink lands on
the frame it belongs to.

Sound world: a small New Kingdom chamber ensemble heard through a wall —
  * oud-like plucked strings in D Hijaz (D Eb F# G A Bb C D)
  * a breathy ney-like flute that answers the scales and the verdict
  * frame-drum doum / tek, quiet riq shakers, soft bronze bells
  * a low drone on D/A, and a low pulse under the flight of the heart
No external audio library is required (numpy + stdlib wave only).

Usage:
    python audio.py                 -> out/audio.wav
    python audio.py --out FILE.wav
"""
from __future__ import annotations

import argparse
import json
import math
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SR = 48000


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(HERE / "out" / "audio.wav"))
    ap.add_argument("--cues", default=str(HERE / "cues.json"))
    args = ap.parse_args()

    C = json.loads(Path(args.cues).read_text(encoding="utf-8"))
    E = C["events"]
    DUR = float(C["duration"])
    N = int(round(DUR * SR))
    rng = np.random.default_rng(20261227)

    mix = np.zeros((N, 2), dtype=np.float64)

    # ---------------------------------------------------------------- utilities
    def add(sig: np.ndarray, at: float, gain: float = 1.0, pan: float = 0.0) -> None:
        """Mix a mono signal at `at` seconds. Equal-power pan, pan in [-1, 1]."""
        i0 = int(round(at * SR))
        if i0 >= N:
            return
        if i0 < 0:
            sig = sig[-i0:]
            i0 = 0
        sig = np.asarray(sig, dtype=np.float64)[: N - i0]
        ang = (max(-1.0, min(1.0, pan)) + 1.0) * math.pi / 4.0
        mix[i0:i0 + len(sig), 0] += sig * gain * math.cos(ang)
        mix[i0:i0 + len(sig), 1] += sig * gain * math.sin(ang)

    def add_stereo(sig2: np.ndarray, at: float, gain: float = 1.0) -> None:
        i0 = int(round(at * SR))
        if i0 >= N:
            return
        sig2 = np.asarray(sig2, dtype=np.float64)[: N - i0]
        mix[i0:i0 + len(sig2)] += sig2 * gain

    def midi(m: float) -> float:
        return 440.0 * 2.0 ** ((m - 69.0) / 12.0)

    def env_ar(n: int, a: float, r: float) -> np.ndarray:
        t = np.arange(n) / SR
        e = np.ones(n)
        if a > 0:
            e *= np.clip(t / a, 0, 1) ** 1.5
        if r > 0:
            e *= np.clip((n / SR - t) / r, 0, 1)
        return e

    def noise_bp(n: int, lo: float, hi: float, seed: int) -> np.ndarray:
        r = np.random.default_rng(seed)
        x = r.standard_normal(n)
        X = np.fft.rfft(x)
        f = np.fft.rfftfreq(n, 1.0 / SR)
        X[(f < lo) | (f > hi)] = 0
        y = np.fft.irfft(X, n)
        p = np.max(np.abs(y))
        return y / (p + 1e-12)

    # ---------------------------------------------------------------- instruments
    def oud(freq: float, dur: float = 0.65, bright: float = 0.72, seed: int = 1) -> np.ndarray:
        """Plucked double-course string: two slightly detuned harmonic stacks."""
        n = int((dur + 0.14) * SR)
        t = np.arange(n) / SR
        out = np.zeros(n)
        for det, weight in ((1.0016, 0.56), (0.9987, 0.44)):
            f = freq * det
            for k in range(1, 11):
                if f * k > 9000:
                    break
                amp = (bright ** (k - 1)) / (k ** 1.12)
                dec = 2.9 + 1.45 * k
                out += weight * amp * np.exp(-dec * t) * np.sin(2 * math.pi * f * k * t + 0.13 * k)
        # dry plectrum tick
        nt = min(n, int(0.03 * SR))
        tick = noise_bp(nt, 1800, 5200, seed) * np.exp(-np.arange(nt) / SR * 180)
        out[:nt] += 0.24 * tick
        out *= env_ar(n, 0.0025, 0.12)
        return out

    def ney(freq: float, dur: float, vel: float = 0.6, seed: int = 7, glide_from: float | None = None) -> np.ndarray:
        """Breathy reed flute: sine + 2nd/3rd partial, slow vibrato, breath noise."""
        tail = 0.28
        n = int((dur + tail) * SR)
        t = np.arange(n) / SR
        # phrase envelope: breath attack, few vibrato cycles in, soft release
        env = np.clip(t / 0.085, 0, 1) * np.clip((dur + tail - t) / 0.24, 0, 1)
        env *= 0.82 + 0.18 * np.clip((dur - t) / max(0.05, dur * 0.55), 0, 1)
        vib_depth = np.clip((t - 0.12) / 0.35, 0, 1) * 0.011
        if glide_from is not None:
            gl = np.exp(-t / 0.055)
            f = freq * (glide_from / freq) ** gl
        else:
            f = np.full(n, freq)
        # instantaneous frequency with vibrato
        finst = f * (1.0 + vib_depth * np.sin(2 * math.pi * 5.1 * t + 0.3))
        phase = 2 * math.pi * np.cumsum(finst) / SR
        sig = np.sin(phase) + 0.26 * np.sin(2 * phase + 0.3) + 0.075 * np.sin(3 * phase + 0.7)
        # breath: band-limited noise, strongest at the attack
        breath = noise_bp(n, 1400, 5200, seed) * (0.24 + 0.20 * np.exp(-t / 0.13))
        breath *= env * np.exp(-t * 0.55)
        sig = sig * env + 0.26 * breath
        return vel * sig

    def doum(gain: float = 1.0, soft: bool = False) -> np.ndarray:
        dur = 0.55
        n = int(dur * SR)
        t = np.arange(n) / SR
        f = 58.0 + 46.0 * np.exp(-t * 26.0)
        ph = 2 * math.pi * np.cumsum(f) / SR
        env = (1 - np.exp(-t * 420)) * np.exp(-t * (8.8 if soft else 10.5))
        sig = np.sin(ph) * env
        sig += 0.32 * np.sin(2 * ph + 0.2) * np.exp(-t * 23) * env
        nt = min(n, int(0.035 * SR))
        sig[:nt] += noise_bp(nt, 160, 700, 51) * np.exp(-np.arange(nt) / SR * 150) * 0.35
        return gain * sig

    def tek(gain: float = 1.0, seed: int = 3) -> np.ndarray:
        n = int(0.16 * SR)
        t = np.arange(n) / SR
        sig = noise_bp(n, 1300, 4800, seed) * np.exp(-t * 78)
        sig += 0.65 * np.sin(2 * math.pi * 930 * t) * np.exp(-t * 65)
        sig += 0.28 * np.sin(2 * math.pi * 1820 * t + 0.2) * np.exp(-t * 95)
        return gain * sig * 0.82

    def shaker(gain: float = 1.0, seed: int = 5) -> np.ndarray:
        n = int(0.10 * SR)
        t = np.arange(n) / SR
        sig = noise_bp(n, 4200, 11000, seed) * np.exp(-t * 58)
        return gain * sig * 0.7

    def bell(freq: float, dur: float = 1.2, bright: float = 0.6) -> np.ndarray:
        n = int(dur * SR)
        t = np.arange(n) / SR
        out = np.zeros(n)
        parts = ((1.0, 1.0, 2.4), (2.01, 0.42, 3.6), (2.76, 0.28, 5.2), (4.07, 0.16, 7.2), (5.43, 0.11, 9.0))
        for ratio, amp, dec in parts:
            f = freq * ratio
            if f > 15000:
                continue
            out += amp * (0.55 + bright * 0.45) * np.exp(-t * dec) * np.sin(2 * math.pi * f * t + 0.07 * ratio)
        out *= env_ar(n, 0.004, min(0.4, dur * 0.4))
        return out

    def cymbal(gain: float = 1.0, dur: float = 0.7, seed: int = 11) -> np.ndarray:
        n = int(dur * SR)
        t = np.arange(n) / SR
        sig = noise_bp(n, 2800, 11000, seed) * np.exp(-t * 7.5)
        sig += 0.22 * np.sin(2 * math.pi * 5300 * t) * np.exp(-t * 6.0)
        sig *= env_ar(n, 0.002, 0.2)
        return gain * sig

    def heartbeat(gain: float = 1.0, second: bool = False) -> np.ndarray:
        n = int(0.32 * SR)
        t = np.arange(n) / SR
        f = (50.0 if second else 58.0) + 22.0 * np.exp(-t * 24)
        ph = 2 * math.pi * np.cumsum(f) / SR
        env = (1 - np.exp(-t * 180)) * np.exp(-t * 16)
        sig = np.sin(ph) * env
        sig += 0.35 * np.sin(2 * ph) * np.exp(-t * 26) * env
        return gain * sig

    def flight_swoosh(dur: float) -> np.ndarray:
        n = int(dur * SR)
        t = np.arange(n) / SR
        u = t / dur
        env = np.sin(math.pi * u) ** 1.6
        # band-limited noise that brightens toward the middle
        lo = noise_bp(n, 240, 900, 77)
        hi = noise_bp(n, 900, 4200, 78)
        sig = (lo * (1 - u) + hi * u * 0.85) * env
        # small rising sine "thread" under the arc
        f = 190.0 + 260.0 * u ** 1.4
        sig += 0.22 * np.sin(2 * math.pi * np.cumsum(f) / SR) * env
        # stereo arc, left to just left of centre
        pan = np.linspace(-0.62, -0.30, n)
        ang = (pan + 1.0) * math.pi / 4.0
        return 0.55 * sig[:, None] * np.stack([np.cos(ang), np.sin(ang)], axis=1)

    # ---------------------------------------------------------------- 1. drone
    # Low D/A drone, fades up with the wing and out under the final plaque.
    t_all = np.arange(N) / SR
    drone_env = np.clip((t_all - 0.35) / 0.7, 0, 1) * np.clip((DUR - 0.15 - t_all) / 0.55, 0, 1)
    drone = (
        0.50 * np.sin(2 * math.pi * 73.416 * t_all)
        + 0.34 * np.sin(2 * math.pi * 110.0 * t_all + 0.4 + 0.015 * np.sin(2 * math.pi * 0.23 * t_all))
        + 0.20 * np.sin(2 * math.pi * 146.832 * t_all + 0.9)
        + 0.08 * np.sin(2 * math.pi * 220.0 * t_all + 1.7)
    )
    add_stereo(np.stack([drone * 0.80, drone * 1.0], axis=1) * drone_env[:, None], 0.0, 0.046)

    # ---------------------------------------------------------------- 2. intro: ink columns + assessors (0.5–2.0)
    # Oud arpeggio starts as the winged sun unfolds.
    intro_notes = [62, 69, 66, 69, 62, 69, 63, 69]  # D4 A4 F#4 A4 D4 A4 Eb4 A4
    for i, m in enumerate(intro_notes):
        tt = 0.5 + i * 0.25
        g = 0.20 + 0.012 * i
        add(oud(midi(m), 0.55, 0.66 + 0.02 * (i % 2), seed=100 + i), tt, g, pan=-0.18 + 0.045 * i)

    # Light frame drum from the assessor row onward.
    for tt, kind, g in (
        (0.5, "d", 0.27), (1.0, "t", 0.12), (1.25, "t", 0.10), (1.5, "d", 0.24), (1.75, "t", 0.12),
    ):
        if kind == "d":
            add(doum(soft=True), tt, g, pan=-0.05)
        else:
            add(tek(seed=round(tt * 31)), tt, g, pan=0.15)
    # Wing opening flutter: a quiet fan of bells on .5 / .625 / .75 / .875 / 1.0.
    for i, (tt, f) in enumerate(((0.5, 587.33), (0.625, 698.46), (0.75, 880.0), (0.875, 739.99), (1.0, 880.0))):
        add(bell(f, 0.85, 0.5), tt, 0.060 - i * 0.005, pan=0.45 - i * 0.08)
    for i in range(8):  # assessor arrivals: soft wooden taps, 8 per 2 beats
        add(tek(seed=220 + i), 0.2917 + i * 0.0833, 0.045, pan=-0.62 + i * 0.083)

    # ---------------------------------------------------------------- 3. the heart (2.0–4.0)
    # Heartbeat under the chest; the second beat is softer, like a surprise.
    add(heartbeat(1.0), 1.75, 0.34, pan=-0.56)
    add(heartbeat(0.75, second=True), 1.88, 0.22, pan=-0.56)
    add(heartbeat(1.0), 2.0, 0.42, pan=-0.56)
    add(heartbeat(0.82, second=True), 2.15, 0.28, pan=-0.56)

    # Flight arc: stereo swoosh across 2.0 → 2.5.
    add_stereo(flight_swoosh(0.5), 2.0, 0.33)
    # Four discrete "wing beats" on the pose steps (2.0833, 2.2083, 2.3333, 2.4583).
    for i in range(4):
        add(shaker(seed=300 + i), 2.0 + 0.0833 + i * 0.125, 0.10, pan=-0.55 + 0.05 * i)

    # Landing in the pan: bronze chime (left) + small drum + low thump.
    add(bell(440.0, 1.1, 0.58), 2.5, 0.24, pan=-0.34)
    add(bell(880.0, 0.8, 0.5), 2.5, 0.10, pan=-0.24)
    add(doum(soft=False), 2.5, 0.30, pan=-0.2)
    add(cymbal(0.8, 0.5, seed=41), 2.5, 0.065, pan=-0.28)

    # Balance sway (2.5–4.0): gentle rocking — a soft alternating tek / tick, fading out.
    for i, t_sway in enumerate((2.625, 2.875, 3.125, 3.375, 3.625, 3.875)):
        g = 0.085 * (1.0 - i * 0.12)
        add(tek(seed=400 + i), t_sway, g, pan=-0.25 if i % 2 == 0 else 0.25)

    # Ammit's two jaw snaps: 2.5–2.9 and 4.0–4.25 (soft wooden tek + tiny gong).
    add(tek(seed=61, gain=0.95), 2.75, 0.27, pan=0.16)
    add(bell(196.0, 0.55, 0.36), 2.75, 0.11, pan=0.18)
    add(tek(seed=62, gain=0.70), 4.125, 0.13, pan=0.16)

    # Oud ostinato bar 2 (2.0–4.0): D4 A4 F#4 A4 G4 F#4 Eb4 D4
    for i, m in enumerate([62, 69, 66, 69, 67, 66, 63, 62]):
        tt = 2.0 + i * 0.25
        add(oud(midi(m), 0.62, 0.72, seed=500 + i), tt, 0.175 + 0.012 * (i in (1, 3)), pan=-0.08 + 0.03 * (i % 3))
    # Ney answers the landing: A4 ... Bb4 A4 G4 F#4
    for tt, m, d, g, gl in (
        (2.5, 69, 0.46, 0.20, None), (3.0, 70, 0.24, 0.18, None),
        (3.25, 69, 0.24, 0.18, None), (3.5, 67, 0.24, 0.17, None), (3.75, 66, 0.25, 0.18, None),
    ):
        add(ney(midi(m), d, g, seed=600 + round(tt * 20), glide_from=midi(gl) if gl else None), tt, 1.0, pan=0.14)

    # ---------------------------------------------------------------- 4. balance & verdict (4.0–6.0)
    # Maqsum frame-drum: DUM TEK - TEK DUM - TEK -
    for bar in (4.0, 6.0):
        for off, kind, g in ((0.0, "d", 0.58), (0.25, "t", 0.25), (0.75, "t", 0.29), (1.0, "d", 0.44), (1.5, "t", 0.27), (1.75, "t", 0.10)):
            tt = bar + off
            if tt >= 8.0:
                continue
            if kind == "d":
                add(doum(), tt, g, pan=-0.06)
            else:
                add(tek(seed=700 + round(tt * 20)), tt, g, pan=0.22 if off != 1.0 else -0.12)
    # Balance lands with a clear bronze + frame-drum downbeat.
    add(doum(gain=1.2), 4.0, 0.72, pan=-0.05)
    add(cymbal(1.0, 0.85, seed=71), 4.0, 0.13, pan=-0.22)
    add(bell(587.33, 1.15, 0.62), 4.0, 0.21, pan=-0.02)
    add(bell(880.0, 0.9, 0.55), 4.0, 0.12, pan=0.20)
    add(bell(1174.66, 0.8, 0.5), 4.125, 0.075, pan=0.34)

    # Riq shaker starts at the balance, 16th-note offbeats, crescendo into the verdict.
    for k in range(32):
        tt = 4.0 + k * 0.125
        if tt >= 8.0:
            break
        if k % 2 == 1 or tt < 5.0:
            g = 0.030 + 0.030 * ((tt - 4.0) / 4.0) ** 1.3
            add(shaker(seed=800 + k), tt, g * (1.0 if k % 2 else 0.65), pan=0.35 if k % 2 else -0.28)

    # Oud bar 3 (4.0–6.0): D4 A4 F#4 G4 A4 Bb4 A4 F#4
    for i, m in enumerate([62, 69, 66, 67, 69, 70, 69, 66]):
        tt = 4.0 + i * 0.25
        add(oud(midi(m), 0.62, 0.75, seed=900 + i), tt, 0.18 + (0.025 if i in (1, 3, 5) else 0.0), pan=-0.12 + 0.04 * (i % 3))

    # Ney bar 3: F#4 G4 A4 Bb4 A4
    for tt, m, d, g in ((4.0, 66, 0.48, 0.19), (4.5, 67, 0.24, 0.18), (4.75, 69, 0.48, 0.21), (5.25, 70, 0.24, 0.20), (5.5, 69, 0.48, 0.20)):
        add(ney(midi(m), d, g, seed=950 + round(tt * 20)), tt, 1.0, pan=0.14)

    # Wing pulse at 5.75: feather-soft flurry.
    for i, f in enumerate((880.0, 987.77, 1174.66, 1318.51)):
        add(bell(f, 0.5, 0.45), 5.75 + i * 0.0625, 0.045, pan=0.52 - i * 0.05)
    add_stereo(np.column_stack([noise_bp(int(0.35 * SR), 1800, 5000, 120), noise_bp(int(0.35 * SR), 1800, 5000, 121)]) * (np.sin(math.pi * np.arange(int(0.35 * SR)) / int(0.35 * SR))[:, None] ** 2), 5.73, 0.055)

    # ---------------------------------------------------------------- 5. the verdict (6.0–8.0)
    # Big downbeat: chord, bronze, shaker, low impact.
    add(doum(gain=1.3), 6.0, 0.78, pan=-0.04)
    add(cymbal(1.05, 1.0, seed=91), 6.0, 0.145, pan=0.10)
    for note, g, pan in ((146.83, 0.30, 0.0), (220.0, 0.22, 0.0), (293.66, 0.18, -0.08), (369.99, 0.16, 0.08), (440.0, 0.12, 0.16)):
        add(oud(note, 0.95, 0.78, seed=1000 + int(note)), 6.0, g, pan=pan)
    for i, (f, pan) in enumerate(((740.0, 0.44), (880.0, 0.30), (1174.66, 0.16), (1479.98, 0.02))):
        add(bell(f, 1.25, 0.58), 6.0 + i * 0.0625, 0.085, pan=pan)

    # Oud bar 4 (6.0–8.0): D4 F#4 A4 D5 C5 Bb4 A4 F#4 — climb to the verdict.
    for i, m in enumerate([62, 66, 69, 74, 72, 70, 69, 66]):
        tt = 6.0 + i * 0.25
        add(oud(midi(m), 0.58, 0.77, seed=1050 + i), tt, 0.175 + (0.02 if i in (2, 4) else 0.0), pan=-0.10 + 0.04 * (i % 3))

    # Ney climbs: A4 Bb4 C5 D5, then holds a bright D5 and relaxes to A4.
    for tt, m, d, g in ((6.0, 69, 0.30, 0.20), (6.25, 70, 0.24, 0.21), (6.5, 72, 0.25, 0.22), (6.75, 74, 0.72, 0.25), (7.5, 69, 0.5, 0.20)):
        add(ney(midi(m), d, g, seed=1100 + round(tt * 20)), tt, 1.0, pan=0.12)
    # Wing pulse at 6.75: wider than the first — bell arpeggio, right side.
    for i, f in enumerate((587.33, 698.46, 739.99, 880.0, 987.77, 1174.66)):
        add(bell(f, 0.6, 0.48), 6.75 + i * 0.055, 0.05, pan=0.58 - i * 0.035)

    # Build to the title: 16th tek taps, crescendo 7.5 → 8.0, with a rising ney pick-up.
    for k in range(12):
        tt = 7.5 + k * 0.0416667
        add(tek(seed=1200 + k, gain=0.6), tt, 0.035 + 0.085 * (k / 11.0) ** 1.4, pan=0.20 - 0.04 * (k % 2))
    add(doum(soft=True), 7.75, 0.30, pan=0.0)
    add(heartbeat(0.85), 7.875, 0.25, pan=0.0)

    # ---------------------------------------------------------------- 6. title plaque (8.0–10.0)
    # Four title characters land on four chimes; pan follows charX: 668→932.
    for i, (m, pan, g) in enumerate(((74, -0.22, 0.22), (78, -0.08, 0.18), (81, 0.08, 0.19), (86, 0.22, 0.23))):
        tt = 8.0 + i * 0.125
        add(bell(midi(m), 1.4, 0.66), tt, g, pan=pan)
        add(oud(midi(m - 12), 0.9, 0.72, seed=1300 + i), tt, 0.17, pan=pan * 0.4)
    # Final D chord on the 8.75 hold: low D3/A3/D4 + warm ney D4, then a soft closing bell.
    add(doum(gain=1.15), 8.0, 0.52, pan=0.0)
    add(cymbal(0.9, 1.1, seed=99), 8.0, 0.085, pan=0.0)
    for note, g in ((50, 0.28), (57, 0.17), (62, 0.16), (66, 0.13), (69, 0.12), (74, 0.10)):
        add(oud(midi(note), 1.25, 0.72, seed=1400 + note), 8.0 + (note % 3) * 0.008, g, pan=-0.10 + (note % 5) * 0.045)
    add(ney(midi(74), 0.85, 0.15, seed=1501), 8.0, 1.0, pan=0.10)
    add(ney(midi(69), 0.55, 0.12, seed=1502), 8.875, 1.0, pan=-0.08)
    add(bell(880.0, 1.15, 0.55), 8.5, 0.10, pan=0.20)
    add(bell(1174.66, 1.0, 0.5), 8.625, 0.065, pan=-0.20)
    # The wedjat blinks at 9.625: two-note sparkle.
    add(bell(1760.0, 0.5, 0.62), 9.625, 0.065, pan=-0.44)
    add(bell(2349.32, 0.45, 0.6), 9.665, 0.045, pan=-0.40)
    # A last low frame-drum tap to close the bar.
    add(doum(soft=True), 9.5, 0.19, pan=0.0)

    # ---------------------------------------------------------------- 7. room + master
    # Small stone-room reflection: a few short, quiet feedback-less taps.
    wet = mix.copy()
    for delay_s, g, swap in ((0.037, 0.10, True), (0.061, 0.075, True), (0.093, 0.052, False), (0.137, 0.034, False)):
        d = int(delay_s * SR)
        src = mix[:-d, ::-1] if swap else mix[:-d]
        wet[d:] += src * g
    mix[:] = wet

    # Gentle tape-ish saturation then peak normalise to -1 dBFS (no clipping).
    mix[:] = np.tanh(mix * 1.15) / 1.15
    # 12 ms fade-in / 300 ms fade-out to avoid clicks at the WAV boundaries.
    fi = int(0.012 * SR)
    fo = int(0.30 * SR)
    mix[:fi] *= np.linspace(0.0, 1.0, fi)[:, None] ** 2
    mix[-fo:] *= np.linspace(1.0, 0.0, fo)[:, None] ** 1.5
    peak = float(np.max(np.abs(mix)))
    target = 10 ** (-1.0 / 20.0)
    if peak > 0:
        mix *= target / peak
    # Remove any residual DC.
    mix -= mix.mean(axis=0, keepdims=True)
    peak = float(np.max(np.abs(mix)))
    if peak > target * 1.0001:
        mix *= target / peak

    pcm = np.int16(np.clip(mix, -1.0, 1.0) * 32767.0)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())

    rms = float(np.sqrt(np.mean(mix ** 2)))
    print(f"Wrote {out} ({len(pcm) / SR:.3f} s, 48 kHz stereo, peak {20 * math.log10(max(peak, 1e-12)):.2f} dBFS, RMS {20 * math.log10(max(rms, 1e-12)):.2f} dBFS)")


if __name__ == "__main__":
    main()
