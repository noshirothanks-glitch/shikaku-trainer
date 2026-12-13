# -*- coding: utf-8 -*-
"""content.py から data/cards.js を生成する。  python3 tools/build_cards.py"""
import hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from content import CATS, TERMS, MCQS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def cid(prefix, text):
    return prefix + hashlib.sha1(text.encode("utf-8")).hexdigest()[:10]


def build():
    cards = []
    for cat, q, a in TERMS:
        assert cat in CATS, cat
        cards.append({"id": cid("t", q), "type": "term", "cat": cat, "q": q, "a": a})
    for m in MCQS:
        assert m["cat"] in CATS, m["cat"]
        assert 0 <= m["ans"] < len(m["choices"]) == 4, m["q"]
        c = {"id": cid("m", m["q"] + m.get("code", "")), "type": "mcq", "cat": m["cat"], "q": m["q"],
             "choices": m["choices"], "ans": m["ans"], "exp": m["exp"]}
        if m.get("code"):
            c["code"] = m["code"]
        cards.append(c)
    ids = [c["id"] for c in cards]
    assert len(ids) == len(set(ids)), "duplicate id"
    return cards


if __name__ == "__main__":
    cards = build()
    with open(os.path.join(ROOT, "data", "cards.js"), "w", encoding="utf-8") as f:
        f.write("// 自動生成: tools/build_cards.py\nwindow.SEED_CATS = ")
        f.write(json.dumps(CATS, ensure_ascii=False))
        f.write(";\nwindow.SEED_CARDS = ")
        f.write(json.dumps(cards, ensure_ascii=False, indent=0))
        f.write(";\n")
    print(len(cards), "cards:", sum(c["type"] == "term" for c in cards), "terms,",
          sum(c["type"] == "mcq" for c in cards), "mcq")
