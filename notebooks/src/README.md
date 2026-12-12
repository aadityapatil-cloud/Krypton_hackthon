# PrivacyShield AI – DistilBERT PII token classification

Dataset columns used: `document`, `tokens`, `labels` (stringified Python lists). Splits come from `split_manifest.csv`.
Run everything from the repo root (the folder containing `dataset/`), with these scripts copied there.

## 0. Environment (RTX 3050 6GB)
```bash
python -m venv .venv && source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install torch --index-url https://download.pytorch.org/whl/cu121
pip install -r requirements.txt
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"   # must print True
```

## 1. (Optional) audit the raw data – read-only
`python inspect_pii_dataset.py dataset/pii_dataset.csv`

## 2. Create the leakage-safe split (writes only split_manifest.csv)
`python make_splits.py dataset/pii_dataset.csv split_manifest.csv`

## 3. Check tokenizer alignment (no GPU needed, ~1 min)
`python sanity_check.py`
Asserts: [CLS]/[SEP] = -100, continuation subwords = -100, first subword carries the word label,
every word is covered by at least one window. Prints one aligned example.

## 4. Smoke test (a few minutes) – confirms GPU, memory and metrics work
`python train.py --max_train_docs 100 --epochs 1 --output_dir outputs/smoke`

## 5. Full training
`python train.py`
Defaults: max_length 256 (sliding window, stride 64), batch 4 x grad-accum 8 = effective 32, fp16, 3 epochs, lr 5e-5,
validation every epoch, best epoch kept by validation entity-F1.
Optional: `--best_metric recall` or `f5` (PII redaction favours recall), `--epochs 4`.

Outputs in `outputs/privacyshield-distilbert/`:
- `best_model/` – weights, tokenizer, `label_mappings.json` (label2id / id2label, max_length, stride)
- `val_report.txt`, `val_metrics.json` – per-entity precision/recall/F1 (seqeval)

## 6. Score the held-out test set (do this once, at the very end)
`python train.py --eval_test` (or add the flag to your final run) -> `test_report.txt`, `test_metrics.json`

## 7. Inference / redaction
```bash
python predict.py --model_dir outputs/privacyshield-distilbert/best_model --text "My name is Jane Doe, mail jane@x.com"
python predict.py --model_dir outputs/privacyshield-distilbert/best_model --file essay.txt --json --o_threshold 0.95
```
```python
from predict import PIIRedactor
r = PIIRedactor("outputs/privacyshield-distilbert/best_model", o_threshold=0.95)
redacted, entities = r.redact(text)      # entities: label, text, start, end, score
```
`--o_threshold` (e.g. 0.9–0.99) predicts a PII class whenever P(O) falls below it: more recall, less precision.
Tune it on the validation set, never on test.

## If you run out of GPU memory
| Try, in order | Command |
|---|---|
| smaller window | `--max_length 192 --stride 48` |
| smaller batch | `--train_batch_size 2 --grad_accum 16` |
| trade speed for VRAM | `--gradient_checkpointing` |
| close other GPU apps (browser, games) | – |

## Design notes
- Words are `text.split()` tokens (verified identical to your `tokens` column in all 4,434 rows), fed with `is_split_into_words=True`.
- 28 orphan `I-` tags in 26 documents (wrong `B-STREET_ADDRESS` before phone/name tokens) are repaired in memory; disable with `--no_repair_bio`. The CSV is never modified.
- Documents longer than 256 subwords become overlapping windows. Evaluation merges windows back to one prediction per word per document, then runs seqeval on whole documents, so overlap never double-counts.
- Label set is derived from the data: 10 tags (`O` + 9). `I-EMAIL`, `I-USERNAME`, `I-URL_PERSONAL` never occur in your data.
- Not used: `trailing_whitespace` and the persona columns (`name`, `email`, ...) – only used earlier for leakage grouping.
