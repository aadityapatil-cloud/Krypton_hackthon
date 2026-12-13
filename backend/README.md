# Automated PII Redaction & Privacy Compliance Agent

Five-model PII detection, evaluation, hybrid ensemble, redaction, and FastAPI backend built on `dataset/pii_dataset.csv`.

## Supported PII Entities
- `NAME_STUDENT`
- `EMAIL`
- `PHONE_NUM`
- `STREET_ADDRESS`
- `URL_PERSONAL`
- `USERNAME`

## Five Detectors + Hybrid
1. **GLiNER** (`urchade/gliner_multi_pii-v1`) — Pretrained zero-shot PII detector (not fine-tuned on local data).
2. **DistilBERT NER** (`distilbert-base-uncased`) — Hugging Face token classification with subword-to-BIO alignment and optional fast fine-tuning.
3. **CRF** (`sklearn-crfsuite`) — Token-level sequence labeling with lexical, orthographic, word-shape, and context window features.
4. **spaCy NER** — Custom spaCy NER pipeline trained on validated character-offset spans.
5. **Regex** — Modular rule-based detector with Indian/international phone support, date/ID false-positive filtering, and URL punctuation trimming.
6. **Hybrid** — Category-aware priority + confidence-thresholded ensemble combining available detectors.

## Quickstart (PowerShell)

```powershell
# 1. Install dependencies
pip install -r requirements.txt

# 2. Run unit tests
pytest -v

# 3. Train & run a fast 25-doc comparison across all models
python run_all_models.py --fast --train

# 4. Run predict-only on the full test split (666 docs) using saved checkpoints
python run_all_models.py --full --predict-only

# 5. Start the FastAPI backend
uvicorn api:app --host 0.0.0.0 --port 8000 --reload
```

## API Endpoints
- `GET /api/health` — Backend status and model availability.
- `GET /api/metrics` — Latest `outputs/model_comparison.json` metrics.
- `POST /api/detect` — Body: `{"text": "...", "model": "hybrid"}`.
- `POST /api/redact` — Body: `{"text": "...", "model": "hybrid", "mode": "placeholder"}`.
- `POST /api/compare` — Body: `{"text": "...", "models": ["regex", "crf", "spacy", "gliner", "distilbert"]}`.
