"""Step 4/5: fine-tune distilbert/distilbert-base-cased for PII token classification (BIO)."""
import argparse
import json
import math
import os

import numpy as np
import torch
from torch.utils.data import Dataset
from transformers import (AutoModelForTokenClassification, AutoTokenizer, DataCollatorForTokenClassification,
                          Trainer, TrainingArguments, set_seed)

from pii_data import (SeqevalEvaluator, build_label_maps, chunk_words, load_documents, make_label_ids,
                      save_label_maps)

ap = argparse.ArgumentParser()
ap.add_argument("--csv", default="dataset/pii_dataset.csv")
ap.add_argument("--manifest", default="split_manifest.csv", help="from make_splits.py")
ap.add_argument("--model_name", default="distilbert/distilbert-base-cased")
ap.add_argument("--output_dir", default="outputs/privacyshield-distilbert")
ap.add_argument("--max_length", type=int, default=256)
ap.add_argument("--stride", type=int, default=64, help="subword overlap between windows")
ap.add_argument("--epochs", type=float, default=3)
ap.add_argument("--lr", type=float, default=5e-5)
ap.add_argument("--train_batch_size", type=int, default=4)
ap.add_argument("--eval_batch_size", type=int, default=8)
ap.add_argument("--grad_accum", type=int, default=8, help="effective batch = train_batch_size * grad_accum")
ap.add_argument("--weight_decay", type=float, default=0.01)
ap.add_argument("--warmup_frac", type=float, default=0.1)
ap.add_argument("--best_metric", default="f1", choices=["f1", "recall", "f5", "precision"])
ap.add_argument("--gradient_checkpointing", action="store_true", help="saves VRAM, ~20-30%% slower")
ap.add_argument("--no_fp16", action="store_true")
ap.add_argument("--no_repair_bio", action="store_true")
ap.add_argument("--eval_test", action="store_true", help="also score the held-out test split ONCE at the end")
ap.add_argument("--max_train_docs", type=int, default=None, help="smoke test on a small subset")
ap.add_argument("--seed", type=int, default=42)
a = ap.parse_args()
set_seed(a.seed)


class ChunkDataset(Dataset):
    def __init__(self, chunks, docs, label2id):
        self.items = []
        for c in chunks:
            ids = c["input_ids"]
            self.items.append({"input_ids": ids, "attention_mask": [1] * len(ids),
                               "labels": make_label_ids(c, docs[c["doc"]]["labels"], label2id)})

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        return self.items[i]


def argmax_logits(logits, labels):  # keeps eval memory tiny: only class ids are accumulated
    return (logits[0] if isinstance(logits, tuple) else logits).argmax(dim=-1)


# ---- data ---------------------------------------------------------------------------------------
docs, info = load_documents(a.csv, a.manifest, repair=not a.no_repair_bio, max_train_docs=a.max_train_docs)
print("BIO repair:", info, "| docs:", {s: len(d) for s, d in docs.items()})
label2id, id2label = build_label_maps(docs)
print("labels:", list(label2id))

tok = AutoTokenizer.from_pretrained(a.model_name)
chunks, datasets, evaluators = {}, {}, {}
for s in ("train", "val", "test"):
    chunks[s] = chunk_words(tok, [d["tokens"] for d in docs[s]], a.max_length, a.stride)
    datasets[s] = ChunkDataset(chunks[s], docs[s], label2id)
    evaluators[s] = SeqevalEvaluator(chunks[s], docs[s], id2label)
    print(f"{s}: {len(docs[s])} docs -> {len(chunks[s])} windows")

# ---- model --------------------------------------------------------------------------------------
model = AutoModelForTokenClassification.from_pretrained(
    a.model_name, num_labels=len(label2id), id2label=id2label, label2id=label2id)

use_cuda = torch.cuda.is_available()
print("device:", torch.cuda.get_device_name(0) if use_cuda else "CPU (training will be slow!)")
steps_per_epoch = math.ceil(len(datasets["train"]) / (a.train_batch_size * a.grad_accum))
total_steps = int(steps_per_epoch * a.epochs)

args = TrainingArguments(
    output_dir=os.path.join(a.output_dir, "checkpoints"),
    num_train_epochs=a.epochs,
    learning_rate=a.lr,
    per_device_train_batch_size=a.train_batch_size,
    per_device_eval_batch_size=a.eval_batch_size,
    gradient_accumulation_steps=a.grad_accum,
    weight_decay=a.weight_decay,
    warmup_steps=int(a.warmup_frac * total_steps),
    fp16=use_cuda and not a.no_fp16,
    gradient_checkpointing=a.gradient_checkpointing,
    eval_strategy="epoch",
    save_strategy="epoch",
    save_total_limit=2,                      # best + latest only
    load_best_model_at_end=True,
    metric_for_best_model=a.best_metric,
    greater_is_better=True,
    logging_steps=25,
    dataloader_num_workers=0,                # safest on Windows / low RAM
    remove_unused_columns=False,
    report_to="none",
    seed=a.seed,
)
trainer = Trainer(
    model=model, args=args,
    train_dataset=datasets["train"], eval_dataset=datasets["val"],
    data_collator=DataCollatorForTokenClassification(tok, pad_to_multiple_of=8),
    compute_metrics=lambda p: {k: v for k, v in evaluators["val"].compute(p.predictions).items()},
    preprocess_logits_for_metrics=argmax_logits,
)
trainer.train()

# ---- save best model + label mappings ------------------------------------------------------------
best_dir = os.path.join(a.output_dir, "best_model")
trainer.save_model(best_dir)                 # best checkpoint (load_best_model_at_end=True)
tok.save_pretrained(best_dir)
save_label_maps(os.path.join(best_dir, "label_mappings.json"), label2id,
                {"base_model": a.model_name, "max_length": a.max_length, "stride": a.stride,
                 "tokenization": "text.split() words, is_split_into_words=True"})


def report(split):
    trainer.compute_metrics = None           # the in-training hook is bound to the val split; score manually
    pred = trainer.predict(datasets[split]).predictions
    m = evaluators[split].compute(pred, full_report=True)
    txt = m.pop("_text_report")
    with open(os.path.join(a.output_dir, f"{split}_report.txt"), "w") as f:
        f.write(txt)
    with open(os.path.join(a.output_dir, f"{split}_metrics.json"), "w") as f:
        json.dump(m, f, indent=2)
    print(f"\n=== {split} (entity-level, seqeval) ===\n{txt}")
    print({k: round(v, 4) for k, v in m.items() if k in ("precision", "recall", "f1", "f5", "f1_strict_iob2")})


report("val")
if a.eval_test:
    report("test")
print("\nSaved:", best_dir)
