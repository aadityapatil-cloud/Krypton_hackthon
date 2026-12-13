"""
PII Detection: CRF + Regex hybrid model
---------------------------------------
- Regex layer : EMAIL, PHONE_NUM, URL_PERSONAL (pattern-based entities)
- CRF layer   : NAME_STUDENT, STREET_ADDRESS, USERNAME (context-based entities)
- Final tags  : regex predictions override CRF where they match

Install:  pip install sklearn-crfsuite pandas scikit-learn
Run:      python pii_crf_regex.py --csv pii_dataset.csv
"""
import argparse
import ast
import re

import pandas as pd
import sklearn_crfsuite
from sklearn.model_selection import train_test_split
from sklearn_crfsuite import metrics

# --------------------------------------------------------------------------
# 1. REGEX LAYER
# --------------------------------------------------------------------------
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
URL_RE = re.compile(r"(?:https?://|www\.)[^\s,;<>\"')]+", re.IGNORECASE)
# Handles: (95) 94215-7906 | 0475 4429797 | +27 61 222 4762 | 555-123-4567 | 555.123.4567
PHONE_RE = re.compile(
    r"(?<![\w@.])"
    r"(?:\+?\d{1,3}[\s.\-]?)?"
    r"(?:\(\d{1,4}\)[\s.\-]?|\d{1,4}[\s.\-])?"
    r"\d{3,5}[\s.\-]?\d{3,5}(?:[\s.\-]?\d{2,5})?"
    r"(?![\w@])"
)

REGEX_RULES = [          # (pattern, entity)  -- order = priority
    (EMAIL_RE, "EMAIL"),
    (URL_RE, "URL_PERSONAL"),
    (PHONE_RE, "PHONE_NUM"),
]


def token_spans(tokens, trailing_ws):
    """Char offset (start, end) of each token in the reconstructed text."""
    spans, pos = [], 0
    for tok, ws in zip(tokens, trailing_ws):
        spans.append((pos, pos + len(tok)))
        pos += len(tok) + (1 if ws else 0)
    return spans


def regex_tag(tokens, trailing_ws):
    """Return BIO tags from regex rules ('O' where no rule matches)."""
    text = "".join(t + (" " if w else "") for t, w in zip(tokens, trailing_ws))
    spans = token_spans(tokens, trailing_ws)
    tags = ["O"] * len(tokens)
    for pattern, ent in REGEX_RULES:
        for m in pattern.finditer(text):
            s, e = m.start(), m.end()
            # strip trailing punctuation that isn't part of the entity
            while e > s and text[e - 1] in ".,;:)!?":
                e -= 1
            idx = [i for i, (a, b) in enumerate(spans) if a < e and b > s]
            if not idx or any(tags[i] != "O" for i in idx):
                continue
            if ent == "PHONE_NUM" and sum(c.isdigit() for c in text[s:e]) < 7:
                continue  # avoid matching years, zip codes, etc.
            for k, i in enumerate(idx):
                tags[i] = ("B-" if k == 0 else "I-") + ent
    return tags


# --------------------------------------------------------------------------
# 2. CRF LAYER
# --------------------------------------------------------------------------
def word_shape(w):
    w = re.sub(r"[A-Z]", "X", w)
    w = re.sub(r"[a-z]", "x", w)
    return re.sub(r"\d", "d", w)


def word_features(tokens, i, rx_tags):
    w = tokens[i]
    clean = w.strip(".,;:!?()\"'")
    f = {
        "bias": 1.0,
        "w.lower": clean.lower(),
        "w.isupper": clean.isupper(),
        "w.istitle": clean.istitle(),
        "w.isdigit": clean.isdigit(),
        "w.hasdigit": any(c.isdigit() for c in w),
        "w.shape": word_shape(clean),
        "w.len": min(len(clean), 12),
        "w.prefix3": clean[:3].lower(),
        "w.suffix3": clean[-3:].lower(),
        "w.endpunct": w[-1] in ".,;:!?" if w else False,
        "w.has@": "@" in w,
        "w.hasslash": "/" in w,
        "rx": rx_tags[i],                       # regex output as a feature
    }
    for off in (-2, -1, 1, 2):
        j = i + off
        if 0 <= j < len(tokens):
            n = tokens[j].strip(".,;:!?()\"'")
            f.update({
                f"{off}:w.lower": n.lower(),
                f"{off}:w.istitle": n.istitle(),
                f"{off}:w.isdigit": n.isdigit(),
                f"{off}:w.shape": word_shape(n),
            })
        else:
            f["BOS" if off < 0 else "EOS"] = True
    return f


def sent2features(tokens, trailing_ws):
    rx = regex_tag(tokens, trailing_ws)
    return [word_features(tokens, i, rx) for i in range(len(tokens))]


# --------------------------------------------------------------------------
# 3. DATA / TRAIN / EVAL
# --------------------------------------------------------------------------
def load(csv_path):
    df = pd.read_csv(csv_path)
    data = []
    for _, r in df.iterrows():
        tokens = ast.literal_eval(r["tokens"])
        ws = ast.literal_eval(r["trailing_whitespace"])
        labels = ast.literal_eval(r["labels"])
        data.append((tokens, ws, labels))
    return data


def predict(crf, tokens, ws):
    crf_tags = crf.predict_single(sent2features(tokens, ws))
    rx_tags = regex_tag(tokens, ws)
    # Regex overrides CRF for pattern-based entities
    return [rx if rx != "O" else c for rx, c in zip(rx_tags, crf_tags)]


def main(csv_path, max_iter):
    data = load(csv_path)
    train, test = train_test_split(data, test_size=0.2, random_state=42)

    X_train = [sent2features(t, w) for t, w, _ in train]
    y_train = [l for _, _, l in train]

    crf = sklearn_crfsuite.CRF(
        algorithm="lbfgs", c1=0.1, c2=0.1,
        max_iterations=max_iter, all_possible_transitions=True,
    )
    print(f"Training CRF on {len(train)} docs ...")
    crf.fit(X_train, y_train)

    y_true = [l for _, _, l in test]
    y_pred = [predict(crf, t, w) for t, w, _ in test]

    labels = sorted({l for seq in y_true for l in seq if l != "O"})
    print("\n=== Hybrid (CRF + Regex) — token level ===")
    print(metrics.flat_classification_report(y_true, y_pred, labels=labels, digits=3))

    # Optional: compare with CRF-only and Regex-only
    y_crf = [crf.predict_single(sent2features(t, w)) for t, w, _ in test]
    y_rx = [regex_tag(t, w) for t, w, _ in test]
    for name, yp in [("CRF only", y_crf), ("Regex only", y_rx), ("Hybrid", y_pred)]:
        f1 = metrics.flat_f1_score(y_true, yp, average="weighted", labels=labels)
        print(f"{name:11s} weighted F1: {f1:.4f}")
    return crf


def extract_pii(crf, text):
    """Run on raw text -> list of (entity_type, text)."""
    raw = text.split(" ")
    tokens = raw
    ws = [True] * (len(raw) - 1) + [False]
    tags = predict(crf, tokens, ws)
    out, cur, ent = [], [], None
    for tok, tag in zip(tokens, tags):
        if tag.startswith("B-") or (tag.startswith("I-") and ent != tag[2:]):
            if cur:
                out.append((ent, " ".join(cur)))
            cur, ent = [tok], tag[2:]
        elif tag.startswith("I-"):
            cur.append(tok)
        else:
            if cur:
                out.append((ent, " ".join(cur)))
            cur, ent = [], None
    if cur:
        out.append((ent, " ".join(cur)))
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default="pii_dataset.csv")
    ap.add_argument("--max_iter", type=int, default=100)
    args = ap.parse_args()

    model = main(args.csv, args.max_iter)

    demo = ("Hi, I am John Smith. Call me at +91 98765 43210 or email "
            "john.smith@gmail.com. I live at 12 Park Street.")
    print("\nDemo:", extract_pii(model, demo))