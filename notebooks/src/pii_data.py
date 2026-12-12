"""
PrivacyShield AI - data utilities (torch-free so they can be tested anywhere).

Columns actually used from pii_dataset.csv:
    document : str  (UUID, unique per row)
    tokens   : str  (Python-list literal of whitespace-split words)
    labels   : str  (Python-list literal of BIO tags, one per token)
Every other column (text, trailing_whitespace, prompt, name, email, ...) is ignored.
Split assignment comes from split_manifest.csv (columns: document, split).
"""
import ast
import json

import numpy as np
import pandas as pd

CSV_COLUMNS = ["document", "tokens", "labels"]
SPLITS = ("train", "val", "test")


# ----------------------------------------------------------------- loading ---
def repair_bio(labels):
    """Fix orphan I- tags (found in 26 docs of the raw data).

    Observed error: a wrong B-STREET_ADDRESS sitting in front of I-PHONE_NUM / I-NAME_STUDENT.
      * previous tag is a (single-token) B-Y with Y != X  -> relabel it as I-X if the token
        before it is already X, otherwise B-X
      * previous tag is O or I-Y                          -> turn the orphan I-X into B-X
    Returns (new_labels, number_of_fixes). The original list is not modified.
    """
    out, fixes = list(labels), 0
    for j, lab in enumerate(out):
        if not lab.startswith("I-"):
            continue
        ent = lab[2:]
        prev = out[j - 1] if j > 0 else "O"
        if prev != "O" and prev[2:] == ent:
            continue
        fixes += 1
        if prev.startswith("B-"):
            pprev = out[j - 2] if j > 1 else "O"
            out[j - 1] = ("I-" if pprev != "O" and pprev[2:] == ent else "B-") + ent
        else:
            out[j] = "B-" + ent
    return out, fixes


def load_documents(csv_path, manifest_path, repair=True, max_train_docs=None):
    """Return ({'train': [...], 'val': [...], 'test': [...]}, info). The CSV is only read."""
    df = pd.read_csv(csv_path, usecols=CSV_COLUMNS, dtype=str, keep_default_na=False, na_values=[])
    man = pd.read_csv(manifest_path, usecols=["document", "split"], dtype=str)
    if set(man.document) != set(df.document):
        raise ValueError("split_manifest.csv and the CSV do not contain the same document ids.")
    if not set(man.split) <= set(SPLITS):
        raise ValueError(f"Unexpected split names: {set(man.split) - set(SPLITS)}")
    split_of = dict(zip(man.document, man.split))

    docs = {s: [] for s in SPLITS}
    n_fixed_docs = n_fixed_tags = 0
    for doc_id, tok_s, lab_s in zip(df.document, df.tokens, df.labels):
        tokens, labels = ast.literal_eval(tok_s), ast.literal_eval(lab_s)
        if len(tokens) != len(labels):
            raise ValueError(f"{doc_id}: {len(tokens)} tokens vs {len(labels)} labels")
        if repair:
            labels, k = repair_bio(labels)
            n_fixed_docs += k > 0
            n_fixed_tags += k
        docs[split_of[doc_id]].append({"document": doc_id, "tokens": tokens, "labels": labels})
    if max_train_docs:  # smoke-test helper
        docs["train"] = docs["train"][:max_train_docs]
        docs["val"] = docs["val"][: max(20, max_train_docs // 5)]
        docs["test"] = docs["test"][: max(20, max_train_docs // 5)]
    return docs, {"bio_fixed_docs": int(n_fixed_docs), "bio_fixed_tags": int(n_fixed_tags)}


def build_label_maps(docs_by_split):
    """Label list derived from the data itself: 'O' first, then B-/I- per entity (alphabetical)."""
    tags = {l for ds in docs_by_split.values() for d in ds for l in d["labels"]} - {"O"}
    labels = ["O"] + sorted(tags, key=lambda t: (t[2:], t[0]))
    label2id = {l: i for i, l in enumerate(labels)}
    return label2id, {i: l for l, i in label2id.items()}


def save_label_maps(path, label2id, extra=None):
    payload = {"label2id": label2id, "id2label": {str(i): l for l, i in label2id.items()}}
    payload.update(extra or {})
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)


def load_label_maps(path):
    with open(path, encoding="utf-8") as f:
        p = json.load(f)
    return p["label2id"], {int(k): v for k, v in p["id2label"].items()}, p


# --------------------------------------------------- tokenisation / alignment ---
def chunk_words(tokenizer, word_lists, max_length, stride, batch_docs=256):
    """Tokenise pre-split words with a sliding window (docs can exceed max_length subwords).

    Returns one dict per chunk: doc (index into word_lists), input_ids, word_ids
    (None for [CLS]/[SEP]), and first (True only on the FIRST subword of each word).
    """
    if not getattr(tokenizer, "is_fast", False):
        raise ValueError("A fast tokenizer is required (word_ids() is used for alignment).")
    chunks = []
    for s in range(0, len(word_lists), batch_docs):
        enc = tokenizer(
            word_lists[s : s + batch_docs],
            is_split_into_words=True,
            truncation=True,
            max_length=max_length,
            stride=stride,
            return_overflowing_tokens=True,
        )
        for i, ids in enumerate(enc["input_ids"]):
            wids = enc.word_ids(i)
            first, prev = [], None
            for w in wids:
                first.append(w is not None and w != prev)
                prev = w
            chunks.append({"doc": s + enc["overflow_to_sample_mapping"][i],
                           "input_ids": ids, "word_ids": wids, "first": first})
    return chunks


def make_label_ids(chunk, word_labels, label2id):
    """-100 for [CLS]/[SEP] and for every non-first subword; word label on the first subword."""
    return [label2id[word_labels[w]] if f else -100 for w, f in zip(chunk["word_ids"], chunk["first"])]


# --------------------------------------------------------------- evaluation ---
def aggregate_word_predictions(chunks, pred_ids, word_counts, num_labels_default=0):
    """Merge overlapping windows -> one label id per word. Where windows overlap, keep the
    prediction from the window in which the word is furthest from the window edge."""
    pred = [np.full(n, num_labels_default, dtype=np.int64) for n in word_counts]
    best = [np.full(n, -1) for n in word_counts]
    for ci, c in enumerate(chunks):
        row, L = pred_ids[ci], len(c["input_ids"])
        for j, (w, f) in enumerate(zip(c["word_ids"], c["first"])):
            if f:
                score = min(j, L - 1 - j)
                if score > best[c["doc"]][w]:
                    best[c["doc"]][w], pred[c["doc"]][w] = score, row[j]
    uncovered = sum(int((b < 0).sum()) for b in best)
    return pred, uncovered


class SeqevalEvaluator:
    """Entity-level precision/recall/F1 on WORD-level sequences, one sequence per document."""

    def __init__(self, chunks, docs, id2label):
        self.chunks, self.docs, self.id2label = chunks, docs, id2label
        self.counts = [len(d["tokens"]) for d in docs]
        self.o_id = {v: k for k, v in id2label.items()}["O"]

    def y_pred(self, pred_ids):
        pred, uncovered = aggregate_word_predictions(self.chunks, pred_ids, self.counts, self.o_id)
        if uncovered:
            print(f"[warn] {uncovered} words not covered by any window (treated as O)")
        return [[self.id2label[int(i)] for i in p] for p in pred]

    def compute(self, pred_ids, full_report=False):
        from seqeval.metrics import classification_report, f1_score, precision_score, recall_score
        from seqeval.scheme import IOB2

        y_true, y_pred = [d["labels"] for d in self.docs], self.y_pred(pred_ids)
        p, r, f1 = precision_score(y_true, y_pred), recall_score(y_true, y_pred), f1_score(y_true, y_pred)
        out = {
            "precision": p, "recall": r, "f1": f1,
            "f5": (26 * p * r / (25 * p + r)) if (25 * p + r) else 0.0,  # recall-weighted
            "f1_strict_iob2": f1_score(y_true, y_pred, mode="strict", scheme=IOB2),
        }
        rep = classification_report(y_true, y_pred, output_dict=True, zero_division=0)
        for ent, m in rep.items():
            if ent not in ("micro avg", "macro avg", "weighted avg"):
                out[f"{ent}_precision"], out[f"{ent}_recall"], out[f"{ent}_f1"] = (
                    m["precision"], m["recall"], m["f1-score"])
        if full_report:
            out["_text_report"] = classification_report(y_true, y_pred, digits=4, zero_division=0)
        return out
