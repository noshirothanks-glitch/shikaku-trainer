# -*- coding: utf-8 -*-
"""通勤用の音声(MP3)を分野ごとに作る。画面ロック中でも再生できる。
形式: 「問題」→ 考える間(PAUSE秒) →「答え」→ 短い間

声の種類:
  VOICEVOX(自然な声。既定)  環境変数 VV_DIR に以下を置く
      ort/…/lib/libvoicevox_onnxruntime.so   (VOICEVOX/onnxruntime-builder のリリース)
      vvmrepo/vvms/*.vvm                     (VOICEVOX/voicevox_vvm)
    pip で voicevox_core(VOICEVOX/voicevox_core のリリースのwheel)と pyopenjtalk(辞書用)を入れる
  Open JTalk(機械的な声。予備)  python3 tools/make_audio.py --engine openjtalk

  python3 tools/make_audio.py                     # 既定の声(冥鳴ひまり)
  python3 tools/make_audio.py --voice no7         # 声を変える(VOICES参照)
"""
import argparse, glob, io, json, os, subprocess, sys, tempfile, wave
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from content import CATS, TERMS, MCQS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "audio")
PAUSE = 3.0
GAP = 1.2

# キー: (vvmファイル, スタイルID, クレジット表記)
VOICES = {
    "himari": ("1.vvm", 14, "VOICEVOX:冥鳴ひまり"),
    "no7": ("6.vvm", 30, "VOICEVOX:No.7"),
    "ryusei": ("15.vvm", 13, "VOICEVOX:青山龍星"),
    "takehiro": ("4.vvm", 11, "VOICEVOX:玄野武宏"),
}


def normalize(text):
    # 記号を読み上げやすい言葉に直す
    return (text.replace("÷", "わる").replace("×", "かける").replace("＝", "イコール").replace("＋", "たす")
            .replace("→", "、").replace("／", "、").replace("O(n²)", "オーダー、エヌの2乗").replace("n²", "エヌの2乗")
            .replace("O(n log n)", "オーダー、エヌログエヌ").replace("O(log n)", "オーダー、ログエヌ")
            .replace("O(n)", "オーダー、エヌ").replace("O(1)", "オーダー、いち").replace("≦", "以下"))


class OpenJTalkEngine:
    credit = "Open JTalk"

    def __init__(self):
        import pyopenjtalk
        self.p = pyopenjtalk
        self.sr = 48000

    def say(self, text):
        t = normalize(text).replace("（", "、").replace("）", "、")
        x, sr = self.p.tts(t)
        return x.astype(np.float64)


class VoicevoxEngine:
    def __init__(self, voice):
        import pyopenjtalk
        from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile
        base = os.environ.get("VV_DIR", "/tmp/vv")
        lib = glob.glob(os.path.join(base, "ort", "*", "lib", "libvoicevox_onnxruntime.so"))
        if not lib:
            sys.exit(f"VOICEVOX の ONNX Runtime が見つかりません: {base}/ort/*/lib/")
        ort = Onnxruntime.load_once(filename=lib[0])
        dic = os.path.join(os.path.dirname(pyopenjtalk.__file__), "open_jtalk_dic_utf_8-1.11")
        self.syn = Synthesizer(ort, OpenJtalk(dic))
        vvm, self.style, self.credit = VOICES[voice]
        with VoiceModelFile.open(os.path.join(base, "vvmrepo", "vvms", vvm)) as m:
            self.syn.load_voice_model(m)
        self.sr = 24000

    def say(self, text):
        q = self.syn.create_audio_query(normalize(text), self.style)
        q.speed_scale = 1.1
        q.output_sampling_rate = self.sr
        q.pre_phoneme_length = 0.05
        q.post_phoneme_length = 0.05
        wav = self.syn.synthesis(q, self.style)
        with wave.open(io.BytesIO(wav)) as w:
            assert w.getframerate() == self.sr and w.getsampwidth() == 2
            x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64)
        return x


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", choices=["voicevox", "openjtalk"], default="voicevox")
    ap.add_argument("--voice", choices=list(VOICES), default="himari")
    args = ap.parse_args()
    eng = VoicevoxEngine(args.voice) if args.engine == "voicevox" else OpenJTalkEngine()
    SR = eng.sr

    def silence(sec):
        return np.zeros(int(SR * sec))

    def chime():
        t = np.linspace(0, 0.12, int(SR * 0.12), False)
        return np.sin(2 * np.pi * 880 * t) * 3000 * np.exp(-t * 25)

    def write_mp3(samples, path):
        peak = np.max(np.abs(samples)) or 1
        samples = samples * min(1.0, 30000 / peak)  # 音割れ防止
        samples = samples.astype(np.int16)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            w = wave.open(tmp.name, "wb")
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes(samples.tobytes()); w.close()
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name, "-ac", "1", "-ar", "24000",
                            "-b:a", "48k", path], check=True)
        os.unlink(tmp.name)
        return len(samples) / SR

    os.makedirs(OUT, exist_ok=True)
    tracks = []
    mcq_by_cat = {}
    for m in MCQS:
        if m.get("code"):
            continue  # プログラムは耳では追えないので除外
        mcq_by_cat.setdefault(m["cat"], []).append(m)
    for i, cat in enumerate(CATS):
        items = [(q, a) for c, q, a in TERMS if c == cat]
        qs = mcq_by_cat.get(cat, [])
        if not items and not qs:
            continue
        parts = [eng.say(f"{cat}。用語の確認です。問題のあと、答えを思い出してください。"), silence(1.0)]
        for q, a in items:
            parts += [chime(), silence(0.25), eng.say(q), silence(PAUSE), eng.say(a), silence(GAP)]
        if qs:
            parts += [silence(0.6), eng.say("続いて、計算と判断のポイントです。"), silence(0.8)]
            for m in qs:
                parts += [chime(), silence(0.25), eng.say(m["q"]), silence(PAUSE),
                          eng.say("答えは、" + m["choices"][m["ans"]] + "。" + m["exp"]), silence(GAP)]
        parts.append(eng.say("以上です。おつかれさまでした。"))
        fname = f"{i + 1:02d}.mp3"
        dur = write_mp3(np.concatenate(parts), os.path.join(OUT, fname))
        tracks.append({"file": "audio/" + fname, "cat": cat, "count": len(items) + len(qs), "sec": round(dur)})
        print(fname, cat, len(items) + len(qs), f"{dur/60:.1f}min", flush=True)
    with open(os.path.join(ROOT, "data", "audio.js"), "w", encoding="utf-8") as f:
        f.write("// 自動生成: tools/make_audio.py\nwindow.AUDIO_TRACKS = ")
        f.write(json.dumps(tracks, ensure_ascii=False))
        f.write(";\nwindow.AUDIO_CREDIT = ")
        f.write(json.dumps(eng.credit, ensure_ascii=False))
        f.write(";\n")


if __name__ == "__main__":
    main()
