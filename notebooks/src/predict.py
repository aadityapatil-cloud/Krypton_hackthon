"""Step 7: PII detection + redaction with the saved model.

    python predict.py --model_dir outputs/privacyshield-distilbert/best_model --text "My name is ..."
    python predict.py --model_dir ... --file essay.txt --json
Python:  from predict import PIIRedactor; r = PIIRedactor(model_dir); r.redact(text)
"""
import argparse
import json
import os
import re

import numpy as np
import torch
from transformers import AutoModelForTokenClassification, AutoTokenizer

from pii_data import chunk_words, load_label_maps

TRAIL = ".,;:!?\"'"   # punctuation glued to words by whitespace tokenisation; kept out of redaction spans


class PIIRedactor:
    def __init__(self, model_dir, device=None, o_threshold=None, batch_size=8):
        """o_threshold: if P(O) < threshold the best non-O label wins (raises recall; try 0.9-0.99)."""
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.tok = AutoTokenizer.from_pretrained(model_dir)
        self.model = AutoModelForTokenClassification.from_pretrained(model_dir).to(self.device).eval()
        self.label2id, self.id2label, meta = load_label_maps(os.path.join(model_dir, "label_mappings.json"))
        self.max_length, self.stride = meta.get("max_length", 256), meta.get("stride", 64)
        self.o_id, self.o_threshold, self.batch_size = self.label2id["O"], o_threshold, batch_size

    @torch.inference_mode()
    def _word_probs(self, words):
        chunks = chunk_words(self.tok, [words], self.max_length, self.stride)
        probs = np.zeros((len(words), len(self.id2label)), dtype=np.float32)
        probs[:, self.o_id] = 1.0
        best = np.full(len(words), -1)
        for s in range(0, len(chunks), self.batch_size):
            batch = chunks[s : s + self.batch_size]
            L = max(len(c["input_ids"]) for c in batch)
            ids = torch.full((len(batch), L), self.tok.pad_token_id)
            mask = torch.zeros((len(batch), L), dtype=torch.long)
            for i, c in enumerate(batch):
                ids[i, : len(c["input_ids"])] = torch.tensor(c["input_ids"])
                mask[i, : len(c["input_ids"])] = 1
            with torch.autocast(self.device, dtype=torch.float16, enabled=self.device == "cuda"):
                logits = self.model(input_ids=ids.to(self.device), attention_mask=mask.to(self.device)).logits
            p = torch.softmax(logits.float(), -1).cpu().numpy()
            for i, c in enumerate(batch):
                n = len(c["input_ids"])
                for j, (w, f) in enumerate(zip(c["word_ids"], c["first"])):
                    if f and min(j, n - 1 - j) > best[w]:      # prefer the window where the word is most central
                        best[w], probs[w] = min(j, n - 1 - j), p[i, j]
        return probs

    def _word_labels(self, probs):
        labels = []
        for p in probs:
            if self.o_threshold is not None and p[self.o_id] < self.o_threshold:
                q = p.copy(); q[self.o_id] = -1
                labels.append(int(q.argmax()))
            else:
                labels.append(int(p.argmax()))
        return labels

    def predict(self, text):
        """-> list of {label, text, start, end, score} with character offsets into `text`."""
        words = [(m.group(), m.start(), m.end()) for m in re.finditer(r"\S+", text)]   # == text.split()
        if not words:
            return []
        probs = self._word_probs([w[0] for w in words])
        ids = self._word_labels(probs)
        spans, cur = [], None
        for i, lid in enumerate(ids):
            lab = self.id2label[lid]
            if lab == "O":
                cur = None
            elif lab.startswith("B-") or cur is None or cur["label"] != lab[2:]:
                cur = {"label": lab[2:], "w0": i, "w1": i, "ps": [probs[i, lid]]}
                spans.append(cur)
            else:
                cur["w1"] = i; cur["ps"].append(probs[i, lid])
        out = []
        for s in spans:
            start, end = words[s["w0"]][1], words[s["w1"]][2]
            while end > start and text[end - 1] in TRAIL:
                end -= 1
            if end > start:
                out.append({"label": s["label"], "text": text[start:end], "start": start, "end": end,
                            "score": float(np.mean(s["ps"]))})
        return out

    def redact(self, text, mask="[{label}]"):
        entities = self.predict(text)
        for e in sorted(entities, key=lambda e: -e["start"]):
            text = text[: e["start"]] + mask.format(label=e["label"]) + text[e["end"] :]
        return text, entities


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--model_dir", required=True)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--text")
    src.add_argument("--file")
    ap.add_argument("--o_threshold", type=float, default=None)
    ap.add_argument("--mask", default="[{label}]")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    text = a.text if a.text is not None else open(a.file, encoding="utf-8").read()
    redacted, ents = PIIRedactor(a.model_dir, o_threshold=a.o_threshold).redact(text, a.mask)
    if a.json:
        print(json.dumps({"redacted_text": redacted, "entities": ents}, indent=2))
    else:
        print(redacted, "\n")
        for e in ents:
            print(f"{e['label']:<15}{e['score']:.3f}  {e['text']!r}  [{e['start']}:{e['end']}]")
