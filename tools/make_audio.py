# -*- coding: utf-8 -*-
"""通勤用の音声(MP3)を分野ごとに作る。画面ロック中でも再生できる。
形式: 「問題」→ 考える間(PAUSE秒) →「答え」→ 短い間
必要: pip install pyopenjtalk / ffmpeg      python3 tools/make_audio.py
"""
import json, os, subprocess, sys, tempfile, wave
import numpy as np
import pyopenjtalk

sys.path.insert(0, os.path.dirname(__file__))
from content import CATS, TERMS, MCQS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "audio")
PAUSE = 3.0
GAP = 1.2
SR = 48000


def say(text, speed=1.0):
    # 読み上げを崩す記号を整える
    t = (text.replace("（", "、").replace("）", "、").replace("÷", "わる").replace("×", "かける")
         .replace("＝", "は").replace("＋", "たす").replace("→", "、").replace("／", "、")
         .replace("O(n²)", "オーダーエヌの2乗").replace("n²", "エヌの2乗"))
    x, sr = pyopenjtalk.tts(t, speed=speed)
    assert sr == SR
    return x.astype(np.float64)


def silence(sec):
    return np.zeros(int(SR * sec))


def chime():
    t = np.linspace(0, 0.12, int(SR * 0.12), False)
    return (np.sin(2 * np.pi * 880 * t) * 3000 * np.exp(-t * 25))


def write_mp3(samples, path):
    samples = np.clip(samples, -32767, 32767).astype(np.int16)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        w = wave.open(tmp.name, "wb")
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(samples.tobytes()); w.close()
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name, "-ac", "1", "-ar", "24000",
                        "-b:a", "40k", path], check=True)
    os.unlink(tmp.name)
    return len(samples) / SR


def main():
    os.makedirs(OUT, exist_ok=True)
    tracks = []
    mcq_exp = {}
    for m in MCQS:
        if m.get("code"):
            continue  # コードは耳では追えないので除外
        mcq_exp.setdefault(m["cat"], []).append(m)
    for i, cat in enumerate(CATS):
        items = [(q, a) for c, q, a in TERMS if c == cat]
        qs = mcq_exp.get(cat, [])
        if not items and not qs:
            continue
        parts = [say(f"{cat}。用語の確認です。問題のあと、答えを思い出してください。"), silence(1.0)]
        for q, a in items:
            parts += [chime(), silence(0.2), say(q), silence(PAUSE), say(a), silence(GAP)]
        if qs:
            parts += [silence(0.6), say("続いて、計算と判断のポイントです。"), silence(0.8)]
            for m in qs:
                parts += [chime(), silence(0.2), say(m["q"]), silence(PAUSE),
                          say("答えは、" + m["choices"][m["ans"]] + "。" + m["exp"]), silence(GAP)]
        parts.append(say("以上です。おつかれさまでした。"))
        fname = f"{i + 1:02d}.mp3"
        dur = write_mp3(np.concatenate(parts), os.path.join(OUT, fname))
        tracks.append({"file": "audio/" + fname, "cat": cat, "count": len(items) + len(qs), "sec": round(dur)})
        print(fname, cat, len(items) + len(qs), f"{dur/60:.1f}min", flush=True)
    with open(os.path.join(ROOT, "data", "audio.js"), "w", encoding="utf-8") as f:
        f.write("// 自動生成: tools/make_audio.py\nwindow.AUDIO_TRACKS = ")
        f.write(json.dumps(tracks, ensure_ascii=False))
        f.write(";\n")


if __name__ == "__main__":
    main()
