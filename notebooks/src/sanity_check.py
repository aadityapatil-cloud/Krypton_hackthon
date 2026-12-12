"""Step 3: verify tokenizer alignment on your real data BEFORE training (no GPU, no model needed)."""
import argparse
from transformers import AutoTokenizer
from pii_data import (build_label_maps, chunk_words, load_documents, make_label_ids)

ap = argparse.ArgumentParser()
ap.add_argument("--csv", default="dataset/pii_dataset.csv")
ap.add_argument("--manifest", default="split_manifest.csv")
ap.add_argument("--model_name", default="distilbert/distilbert-base-cased")
ap.add_argument("--max_length", type=int, default=256)
ap.add_argument("--stride", type=int, default=64)
ap.add_argument("--n_docs", type=int, default=300)
a = ap.parse_args()

docs, info = load_documents(a.csv, a.manifest)
print("BIO repair:", info)
print({s: len(d) for s, d in docs.items()})
label2id, id2label = build_label_maps(docs)
print("label2id:", label2id)

tok = AutoTokenizer.from_pretrained(a.model_name)
sample = docs["train"][: a.n_docs]
chunks = chunk_words(tok, [d["tokens"] for d in sample], a.max_length, a.stride)
print(f"{len(sample)} docs -> {len(chunks)} windows (max_length={a.max_length}, stride={a.stride})")

covered = [set() for _ in sample]
for c in chunks:
    labs = make_label_ids(c, sample[c["doc"]]["labels"], label2id)
    ids = c["input_ids"]
    assert len(labs) == len(ids) <= a.max_length
    for j, (w, f, l) in enumerate(zip(c["word_ids"], c["first"], labs)):
        if w is None:                      # [CLS]/[SEP]
            assert l == -100 and ids[j] in tok.all_special_ids
        elif not f:                        # continuation subword
            assert l == -100
        else:                              # first subword carries the word's label
            assert l == label2id[sample[c["doc"]]["labels"][w]]
            covered[c["doc"]].add(w)
assert all(len(cv) == len(d["tokens"]) for cv, d in zip(covered, sample)), "some words not covered by any window"
print("OK: specials=-100, continuation subwords=-100, every word labelled in >=1 window")

# show one aligned PII example
for c in chunks:
    d = sample[c["doc"]]
    hit = [j for j, (w, f) in enumerate(zip(c["word_ids"], c["first"])) if f and d["labels"][w] != "O"]
    if hit:
        labs = make_label_ids(c, d["labels"], label2id)
        toks = tok.convert_ids_to_tokens(c["input_ids"])
        lo = max(0, hit[0] - 3)
        print(f"\n{'subword':<16}{'word_id':<9}{'label id':<10}label")
        for j in range(lo, min(len(toks), lo + 22)):
            print(f"{toks[j]:<16}{str(c['word_ids'][j]):<9}{labs[j]:<10}{id2label.get(labs[j], 'IGNORED (-100)')}")
        break
lens = [len(c["input_ids"]) for c in chunks]
print(f"\nwindows/doc mean={len(chunks)/len(sample):.2f}  longest window={max(lens)}")
