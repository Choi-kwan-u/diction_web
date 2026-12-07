"""발음 연습기 로컬 서버.

이 PC에서만 도는 프로그램이다. 페이지(정적 파일)를 서빙하고, 녹음과 대본을 받아
음소 단위로 채점한다(POST /api/score). 음성은 이 PC 밖으로 나가지 않는다.

채점 방식
  1. 대본 단어를 CMUdict로 음소열(ARPAbet)로 바꾼다.
  2. wav2vec2 음소 모델(espeak IPA 출력)로 녹음을 20ms 프레임별 음소 확률로 바꾼다.
  3. 대본 음소열을 오디오에 강제 정렬(CTC forced alignment)한다.
  4. 음소마다 "그 자리에서 그 소리가 날 확률"을 점수로 쓴다.
"""
import json
import re
import os
import struct
import sys
import threading
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import torch
import torchaudio.functional as AF
from transformers import Wav2Vec2ForCTC

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                       # index.html이 있는 폴더
DATA = os.path.join(HERE, "data")
MODEL_ID = "facebook/wav2vec2-lv-60-espeak-cv-ft"
CMUDICT_URL = "https://raw.githubusercontent.com/cmusphinx/cmudict/master/cmudict.dict"
PORT = 8000
SR = 16000
HOP = 320                                          # 모델 프레임 간격(샘플) = 20ms
CORE_S, CTX_S = 16, 2                              # 긴 녹음은 16초씩, 앞뒤 2초 문맥을 붙여 나눠 돌린다

# ---------------------------------------------------------------- 음소 표
# ARPAbet → 인정하는 모델 토큰들. 첫 번째가 화면에 보여 줄 대표 기호.
VOWELS = {"AA", "AE", "AH", "AO", "AW", "AY", "EH", "ER", "EY", "IH", "IY", "OW", "OY", "UH", "UW"}
BASE = {
    "AA": ["ɑː", "ɑ", "ɒ"], "AE": ["æ"], "AO": ["ɔː", "ɔ", "ɑː", "oː"], "AW": ["aʊ"], "AY": ["aɪ"],
    "EH": ["ɛ"], "EY": ["eɪ"], "IH": ["ɪ", "ᵻ"], "IY": ["iː", "i"], "OW": ["oʊ", "əʊ"], "OY": ["ɔɪ"],
    "UH": ["ʊ"], "UW": ["uː", "u"],
    "B": ["b"], "CH": ["tʃ"], "D": ["d", "ɾ"], "DH": ["ð"], "F": ["f"], "G": ["ɡ"], "HH": ["h"],
    "JH": ["dʒ"], "K": ["k"], "L": ["l"], "M": ["m"], "N": ["n"], "NG": ["ŋ"], "P": ["p"], "R": ["ɹ"],
    "S": ["s"], "SH": ["ʃ"], "T": ["t", "ɾ", "ʔ"], "TH": ["θ"], "V": ["v"], "W": ["w"], "Y": ["j"],
    "Z": ["z"], "ZH": ["ʒ"],
}
STRESSED = {"AH": ["ʌ", "ɐ", "ə"], "ER": ["ɜː", "ɚ", "ɹ"]}
UNSTRESSED = {"AH": ["ə", "ɐ", "ᵻ", "ʌ", "ɪ"], "ER": ["ɚ", "ɜː", "ɹ"], "IH": ["ᵻ", "ɪ", "ə"], "IY": ["i", "iː"]}
# 모음 + R이 한 토큰으로 나오는 경우 (R 뒤에 모음이 없을 때)
R_MERGE = {
    "AA": ["ɑːɹ"], "AO": ["ɔːɹ", "oːɹ"], "OW": ["oːɹ", "ɔːɹ"], "EH": ["ɛɹ"], "AE": ["ɛɹ"],
    "IH": ["ɪɹ"], "IY": ["ɪɹ"], "UH": ["ʊɹ"], "UW": ["ʊɹ"],
}


# 원어민도 문장 안에서 줄여 말하는 기능어: 약한 발음도 맞는 것으로 친다
WEAK = {
    "a": ["AH0"], "an": ["AH0 N"], "and": ["AH0 N", "N", "AH0 N D"], "the": ["DH AH0", "DH IY0"],
    "of": ["AH0 V", "AH0", "AH0 F"], "to": ["T AH0"], "for": ["F ER0"], "or": ["ER0"], "our": ["AA1 R"],
    "are": ["ER0"], "your": ["Y ER0"], "you": ["Y AH0"], "can": ["K AH0 N"], "that": ["DH AH0 T"],
    "them": ["DH AH0 M"], "have": ["HH AH0 V", "AH0 V"], "has": ["HH AH0 Z", "AH0 Z"], "had": ["HH AH0 D", "AH0 D"],
    "at": ["AH0 T"], "as": ["AH0 Z"], "was": ["W AH0 Z"], "were": ["W ER0"], "will": ["W AH0 L", "AH0 L"],
    "would": ["W AH0 D"], "from": ["F R AH0 M"], "but": ["B AH0 T"], "he": ["IY0"], "him": ["IH0 M"],
    "her": ["ER0"], "his": ["IH0 Z"], "is": ["Z", "S"], "in": ["AH0 N"], "it": ["AH0 T"], "us": ["AH0 S"],
    "been": ["B IH0 N"], "than": ["DH AH0 N"], "some": ["S AH0 M"], "there": ["DH ER0"], "do": ["D AH0"],
    "we": ["W IH0"], "be": ["B IH0"], "so": ["S AH0"], "this": ["DH AH0 S"], "with": ["W IH0 TH", "W IH0 DH"],
}


def split_phone(p):
    return (p[:-1], p[-1]) if p[-1].isdigit() else (p, "")


def variant_classes(phones, merge=True):
    """ARPAbet 한 가지 발음 → [(대표 기호, {모델 토큰}, ARPAbet)]. merge=False면 모음+R을 따로 둔다."""
    out, i, n = [], 0, len(phones)
    while i < n:
        base, stress = split_phone(phones[i])
        nxt = split_phone(phones[i + 1])[0] if i + 1 < n else None
        after = split_phone(phones[i + 2])[0] if i + 2 < n else None
        if merge and base in R_MERGE and nxt == "R" and after not in VOWELS:
            toks = R_MERGE[base]
            out.append((toks[0], set(toks), base + " R"))
            i += 2
            continue
        if merge and base == "AH" and stress == "0" and nxt == "L" and after not in VOWELS:
            out.append(("əl", {"əl", "l"}, "AH L"))
            i += 2
            continue
        if base in VOWELS and stress == "0" and base in UNSTRESSED:
            toks = UNSTRESSED[base]
        elif base in STRESSED:
            toks = STRESSED[base]
        else:
            toks = BASE[base]
        out.append((toks[0], set(toks), base))
        i += 1
    return out


class Lexicon:
    def __init__(self):
        os.makedirs(DATA, exist_ok=True)
        path = os.path.join(DATA, "cmudict.dict")
        if not os.path.exists(path):
            print("발음 사전(CMUdict)을 내려받는 중...", flush=True)
            urllib.request.urlretrieve(CMUDICT_URL, path)
        self.d = {}
        with open(path, encoding="utf-8") as f:
            for line in f:
                parts = line.split("#")[0].split()
                if len(parts) < 2:
                    continue
                word = parts[0].split("(")[0]
                self.d.setdefault(word, []).append(parts[1:])

    def variants(self, word):
        w = re.sub(r"^[^a-z0-9']+|[^a-z0-9']+$", "", word.lower().replace("’", "'")).strip("'")
        if w in self.d:
            return self.d[w] + [v.split() for v in WEAK.get(w, [])]
        for suffix in ("'s", "s"):
            if w.endswith(suffix) and w[: -len(suffix)] in self.d:
                out = []
                for v in self.d[w[: -len(suffix)]]:
                    last = split_phone(v[-1])[0]
                    if last in ("S", "Z", "SH", "ZH", "CH", "JH"):
                        out.append(v + ["AH0", "Z"])
                    elif last in ("P", "T", "K", "F", "TH"):
                        out.append(v + ["S"])
                    else:
                        out.append(v + ["Z"])
                return out
        return None

    def candidates(self, word):
        """단어 → 후보 발음 목록 [[(기호, {토큰}, ARPAbet), ...], ...] 또는 None.
        첫 번째가 기본 발음(길이가 같은 다른 발음은 자리별로 합쳐 둘 다 인정). 나머지는 점수가 낮을 때 다시 맞춰 본다."""
        vs = self.variants(word)
        if not vs:
            return None
        forms = []
        for v in vs:
            for merge in (True, False):
                f = variant_classes(v, merge)
                if f not in forms:
                    forms.append(f)
        first = forms[0]
        for other in forms[1:]:
            if len(other) == len(first):
                first = [(x[0], x[1] | y[1], x[2]) for x, y in zip(first, other)]
        return [first] + forms[1:]


# ---------------------------------------------------------------- 모델
class Scorer:
    def __init__(self):
        self.lex = Lexicon()
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        print("음소 모델을 불러오는 중 (%s)..." % self.device, flush=True)
        self.model = Wav2Vec2ForCTC.from_pretrained(MODEL_ID).to(self.device).eval()
        from huggingface_hub import hf_hub_download
        with open(hf_hub_download(MODEL_ID, "vocab.json"), encoding="utf-8") as f:
            self.vocab = json.load(f)
        self.id2tok = {i: t for t, i in self.vocab.items()}
        self.blank = self.vocab["<pad>"]
        self.special = [self.vocab[t] for t in ("<pad>", "<s>", "</s>", "<unk>") if t in self.vocab]
        self.lock = threading.Lock()

    @torch.inference_mode()
    def emissions(self, audio):
        """float32 16kHz 모노 → 프레임별 로그 확률 [T, V] (CPU)"""
        core, ctx = CORE_S * SR, CTX_S * SR
        outs = []
        for a in range(0, len(audio), core):
            b = min(a + core, len(audio))
            s, e = max(0, a - ctx), min(len(audio), b + ctx)
            seg = audio[s:e]
            if len(seg) < 400:
                continue
            seg = (seg - seg.mean()) / (seg.std() + 1e-7)
            x = torch.from_numpy(seg).to(self.device)[None]
            logits = self.model(x).logits[0]
            k0 = (a - s) // HOP
            k1 = logits.shape[0] if e == len(audio) and b == len(audio) else (b - s) // HOP
            outs.append(torch.log_softmax(logits[k0:k1].float(), dim=-1).cpu())
        return torch.cat(outs) if outs else torch.zeros((0, len(self.vocab)))

    def ids(self, cls):
        return [sorted(self.vocab[t] for t in toks if t in self.vocab) for _, toks, _ in cls]

    def align(self, lp, ids_seq):
        """프레임 로그 확률 lp[T, V]에 음소열을 강제 정렬 → 음소별 [첫 프레임, 끝 프레임] 또는 None"""
        if lp.shape[0] < 2 * len(ids_seq) + 1:
            return None
        col_of, cols, seq = {}, [lp[:, self.blank]], []      # 0번 열 = blank, 나머지 = 인정하는 토큰들의 확률 합
        for ids in ids_seq:
            key = tuple(ids)
            if key not in col_of:
                col_of[key] = len(cols)
                cols.append(torch.logsumexp(lp[:, ids], dim=-1))
            seq.append(col_of[key])
        em = torch.stack(cols, dim=1)
        ali, _ = AF.forced_align(em[None], torch.tensor([seq], dtype=torch.int32), blank=0)
        spans, prev = [], 0
        for t, c in enumerate(ali[0].tolist()):
            if c != 0 and (c != prev or not spans or spans[-1][1] != t - 1):
                spans.append([t, t])
            elif c != 0:
                spans[-1][1] = t
            prev = c
        return spans if len(spans) == len(ids_seq) else None

    def rate(self, probs, nb, cls, ids_seq, spans, lo, hi):
        """정렬된 음소마다 점수(그 자리에서 그 소리가 난 확률)와, 낮으면 대신 들린 소리를 붙인다. lo~hi = 이 단어가 쓸 수 있는 프레임 범위"""
        out = []
        for k, ((sym, _, arpa), ids) in enumerate(zip(cls, ids_seq)):
            a, b = spans[k]
            p_target = float(probs[a:b + 1][:, ids].sum(dim=-1).max())
            w0 = spans[k - 1][1] + 1 if k else lo                   # 앞 음소 끝 ~ 뒤 음소 시작 사이에서 실제로 들린 소리를 찾는다
            w1 = spans[k + 1][0] - 1 if k + 1 < len(spans) else hi
            w0, w1 = min(w0, a), max(w1, b)
            win = nb[w0:w1 + 1].clone()
            win[:, ids] = 0.0
            v, flat = win.reshape(-1).max(dim=0)
            ph = {"p": sym, "arpa": arpa, "score": round(p_target, 3)}
            if float(v) >= 0.3 and p_target < 0.5:
                ph["heard"] = self.id2tok[int(flat) % win.shape[1]]
            out.append(ph)
        return out

    def score(self, audio, words, skip=()):
        """words: 대본 단어 문자열 목록, skip: 채점에서 뺄 단어 번호(건너뛴 부분)."""
        skip = set(skip)
        result = [{"i": i, "text": w} for i, w in enumerate(words)]
        cands, order, flat_ids = {}, [], []            # order = 채점하는 단어 번호 순서
        for i, w in enumerate(words):
            if i in skip:
                result[i]["skipped"] = True
                continue
            c = self.lex.candidates(w)
            if not c:
                result[i]["oov"] = True                # 사전에 없는 단어(숫자, 이름 등)는 채점하지 않는다
                continue
            cands[i] = c
            order.append(i)
            flat_ids.extend(self.ids(c[0]))
        with self.lock:
            lp = self.emissions(audio)
        T = lp.shape[0]
        spans = self.align(lp, flat_ids) if flat_ids else None
        if spans is None:
            return {"words": result, "error": "녹음이 너무 짧거나 대본과 맞지 않습니다."}
        probs = lp.exp()
        nb = probs.clone()
        nb[:, self.special] = 0.0                      # 실제 음소 토큰만 남긴 확률

        pos, bounds = 0, {}
        for i in order:                                # 단어별 음소 구간
            n = len(cands[i][0])
            bounds[i] = (pos, pos + n)
            pos += n
        for oi, i in enumerate(order):
            s0, s1 = bounds[i]
            lo = spans[s0 - 1][1] + 1 if s0 else 0     # 앞 단어 끝 다음 ~ 뒤 단어 시작 전
            hi = spans[s1][0] - 1 if s1 < len(spans) else T - 1
            lo, hi = min(lo, spans[s0][0]), max(hi, spans[s1 - 1][1])
            cls = cands[i][0]
            sp = [[a - lo, b - lo] for a, b in spans[s0:s1]]
            phones = self.rate(probs[lo:hi + 1], nb[lo:hi + 1], cls, self.ids(cls), sp, 0, hi - lo)
            best = (sum(p["score"] for p in phones) / len(phones), phones, sp)
            if best[0] < 0.8:                          # 점수가 낮으면 다른 발음(약한 발음, 다른 사전 발음)으로도 맞춰 본다
                for cls in cands[i][1:]:
                    ids_seq = self.ids(cls)
                    sp2 = self.align(lp[lo:hi + 1], ids_seq)
                    if sp2 is None:
                        continue
                    ph2 = self.rate(probs[lo:hi + 1], nb[lo:hi + 1], cls, ids_seq, sp2, 0, hi - lo)
                    m = sum(p["score"] for p in ph2) / len(ph2)
                    if m > best[0]:
                        best = (m, ph2, sp2)
            w = result[i]
            w["score"] = round(best[0], 3)
            w["phones"] = best[1]
            w["start"] = round((lo + best[2][0][0]) * HOP / SR, 2)
            w["end"] = round((lo + best[2][-1][1] + 1) * HOP / SR, 2)
        return {"words": result, "audio_sec": round(len(audio) / SR, 2)}


# ---------------------------------------------------------------- HTTP
class Handler(SimpleHTTPRequestHandler):
    scorer = None

    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            sys.stderr.write("%s\n" % (fmt % args))

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")     # 파일을 고치면 새로고침만으로 반영되게
        super().end_headers()

    def do_GET(self):
        if self.path.startswith("/api/health"):
            self.send_json({"ok": True, "model": MODEL_ID, "device": self.scorer.device})
        else:
            super().do_GET()

    def do_POST(self):
        if not self.path.startswith("/api/score"):
            self.send_json({"error": "not found"}, 404)
            return
        try:
            body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            (n,) = struct.unpack("<I", body[:4])        # [JSON 길이 4바이트][JSON][16kHz 모노 int16 PCM]
            meta = json.loads(body[4:4 + n].decode("utf-8"))
            pcm = np.frombuffer(body[4 + n:], dtype="<i2").astype(np.float32) / 32768.0
            out = self.scorer.score(pcm, meta["words"], meta.get("skip", ()))
            self.send_json(out)
        except Exception as e:                          # 페이지가 이유를 보여 줄 수 있게 돌려준다
            self.send_json({"error": "%s: %s" % (type(e).__name__, e)}, 500)


def main():
    Handler.scorer = Scorer()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), partial(Handler, directory=ROOT))
    print("준비 완료. 크롬에서 http://localhost:%d 을 여세요. (끄려면 이 창을 닫으세요)" % PORT, flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
